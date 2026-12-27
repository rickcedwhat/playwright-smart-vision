"""Run the recording scanner on the exact screenshots from each retry search."""

import argparse
from collections import Counter
import csv
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

from benchmarks.recording.transitions import analyze

# Independent evaluator region in the 1200 x 800 notification fixture.
TOAST = (150, 432, 434, 60)
ROLES = ("before", "start", "peak", "after")


def record(root, frames, destination):
    # Use completion times as observation times. Never interpolate a frame
    # in a gap. Each image name commits to the bytes the matcher received.
    # Only traverse back to the capture root from our private staging directory.
    prefix = "../" * len(destination.parent.relative_to(root).parts)
    lines = ["ffconcat version 1.0"]
    previous = None
    for frame in frames:
        name = frame["image"]
        if not re.fullmatch(r"[0-9a-f]{64}\.png", name):
            raise ValueError("Expected a screenshot digest")
        if hashlib.sha256((root / name).read_bytes()).hexdigest() != name[:-4]:
            raise ValueError("Screenshot bytes changed")
        time = round(frame["at"] + frame["captureMs"])
        if previous is not None:
            if time <= previous:
                raise ValueError("Screenshot completions must increase")
            lines.append(f"duration {(time - previous) / 1000:.3f}")
        lines.extend([f"file {prefix}{name}", "option framerate 1000"])
        previous = time
    manifest = destination.with_suffix(".ffconcat")
    # FFmpeg resolves relative filenames against the manifest directory.
    with manifest.open("x", encoding="ascii") as stream:
        stream.write("\n".join(lines) + "\n")
    try:
        subprocess.run(["ffmpeg", "-n", "-nostdin", "-v", "error", "-f", "concat", "-safe", "0",
                        "-i", str(manifest), "-c:v", "copy", str(destination)], check=True)
    finally:
        manifest.unlink()


def classify(row, events):
    exact = {i for i, frame in enumerate(row["frames"]) if frame["exact"]}
    if not exact:
        return "absent-from-screenshots", None
    if len(exact) == len(row["frames"]):
        return "no-transition", None
    x, y, w, h = TOAST
    for event in events:
        r = event["region"]
        if (r["x"] > x or r["y"] > y or r["x"] + r["width"] < x + w or r["y"] + r["height"] < y + h):
            continue
        for role in ROLES:
            evidence = event[role]
            if evidence["frame"] in exact:
                return "surfaced", evidence["image"]
    return "missed-by-scanner", None


def summarize(root, output):
    """Keep the scanner denominator separate from runtime matches and false accepts."""
    summary = json.loads((root / "summary.json").read_text())["summary"]
    observed = Counter()
    for line in (output / "results.jsonl").read_text().splitlines():
        row = json.loads(line)
        observed[row["mode"], row["duration"], row["method"], row["scanner"]] += 1
    fields = ["mode", "duration", "method", "trials", "trialsWithExactFrame", "surfaced", "no-transition",
              "missed-by-scanner", "caught", "falseAccepts", "screenshots", "duplicates", "searches",
              "frameWakes", "meanRenderWindowMs", "meanIntervalMs", "meanCaptureMs", "meanMatchMs",
              "meanTotalMs", "meanNodeCpuMs", "meanNodeRssDeltaBytes"]
    with (output / "comparison.csv").open("x", newline="") as stream:
        writer = csv.DictWriter(stream, fields, extrasaction="ignore", lineterminator="\n")
        writer.writeheader()
        for row in summary:
            key = row["mode"], row["duration"], row["method"]
            counts = {status: observed.pop((*key, status), 0) for status in
                      ("surfaced", "no-transition", "missed-by-scanner")}
            if (sum(counts.values()) != row["trialsWithExactFrame"] or
                    sum(counts.values()) + observed.pop((*key, "absent-from-screenshots"), 0) != row["trials"]):
                raise ValueError(f"Incomplete recording evidence for {key}")
            writer.writerow({**row, **counts})
    if observed:
        raise ValueError("Unexpected recording trials")


def audit(root):
    final = root / "scanner"
    if final.exists() or final.is_symlink():
        raise FileExistsError(f"Scanner output already exists: {final}")
    # A same-filesystem rename publishes the evidence and validated CSV together.
    # An abandoned temporary directory never blocks a fresh run.
    with tempfile.TemporaryDirectory(dir=root, prefix=".scanner-") as staging:
        output = Path(staging)
        counts = scan_trials(root, output)
        summarize(root, output)
        output.rename(final)
    return counts


def scan_trials(root, output):
    counts = Counter()
    with (output / "results.jsonl").open("x", encoding="utf-8") as results:
        for number, line in enumerate((root / "runs.jsonl").read_text().splitlines(), 1):
            row = json.loads(line)
            trial = f"trial-{number:03d}"
            directory = output / trial
            source = output / (trial + ".mkv")
            record(root, row["frames"], source)
            evidence = analyze(source, directory)
            if evidence["source"]["frames"] != len(row["frames"]):
                raise ValueError("Recording changed the screenshot count")
            status, crop = classify(row, evidence["events"])
            counts[status] += 1
            result = {key: row[key] for key in ("mode", "duration", "offset", "method", "accepted", "caught")}
            result.update(scanner=status, candidates=len(evidence["events"]),
                          report=trial + "/review.html", crop=trial + "/" + crop if crop else None)
            print(json.dumps(result), file=results)
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path, help="output directory from retries.mjs --handoff")
    print(dict(audit(parser.parse_args().run.resolve())))
