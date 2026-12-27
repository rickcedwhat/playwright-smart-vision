"""Find candidate visual transitions at the recording's decoded frame times."""

import argparse
from contextlib import contextmanager
import hashlib
import html
import json
from pathlib import Path
import statistics
import struct
import subprocess
import zlib

ANALYSIS_WIDTH = 400
PIXEL_DELTA = 24
MIN_CHANGED_PIXELS = 8
MIN_SPAN = 3
BURST_GAP_SECONDS = 0.12


def probe(recording):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_streams", "-show_frames",
         "-show_entries", "stream=width,height:frame=best_effort_timestamp_time",
         "-of", "json", str(recording)],
        check=True, capture_output=True,
    )
    info = json.loads(result.stdout)
    if not info.get("streams") or not info.get("frames"):
        raise ValueError("The recording has no decodable video frames.")
    try:
        timestamps = [float(frame["best_effort_timestamp_time"]) for frame in info["frames"]]
    except KeyError as error:
        raise ValueError("Decoded video frames need timestamps.") from error
    if any(b <= a for a, b in zip(timestamps, timestamps[1:])):
        raise ValueError("Decoded video timestamps must be strictly increasing.")
    stream = info["streams"][0]
    return stream["width"], stream["height"], timestamps


@contextmanager
def decode(recording, filter_args, pixel_format):
    command = ["ffmpeg", "-nostdin", "-v", "error", "-noautorotate", "-i", str(recording),
               "-map", "0:v:0", *filter_args, "-fps_mode", "passthrough",
               "-pix_fmt", pixel_format, "-f", "rawvideo", "-threads", "1", "pipe:1"]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as process:
        try:
            yield process.stdout
            if process.wait() != 0:
                raise ValueError("FFmpeg could not decode the recording.")
        finally:
            if process.poll() is None:
                process.kill()


def frames_from(stream, size):
    while frame := stream.read(size):
        if len(frame) != size:
            raise ValueError("FFmpeg returned an incomplete video frame.")
        yield frame


def difference(previous, current, width):
    if previous == current:
        return None
    left = width
    top = len(current) // width
    right = bottom = count = 0
    for index, (before, after) in enumerate(zip(previous, current)):
        if abs(before - after) < PIXEL_DELTA:
            continue
        y, x = divmod(index, width)
        left, top = min(left, x), min(top, y)
        right, bottom = max(right, x + 1), max(bottom, y + 1)
        count += 1
    if count < MIN_CHANGED_PIXELS or right - left < MIN_SPAN or bottom - top < MIN_SPAN:
        return None
    return count, [left, top, right, bottom]


def combine(a, b):
    return [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]


def scope(box, area):
    changed_area = (box[2] - box[0]) * (box[3] - box[1])
    return "broad" if changed_area >= area * 0.25 else "local"


def same_burst(a, b, area):
    """Keep a local change distinct from a cut or activity elsewhere."""
    if scope(a, area) != scope(b, area):
        return False
    return (max(a[0], b[0]) <= min(a[2], b[2]) + MIN_SPAN and
            max(a[1], b[1]) <= min(a[3], b[3]) + MIN_SPAN)


def scan(recording, width, height, timestamps):
    scaled_width = min(width, ANALYSIS_WIDTH)
    scaled_height = max(1, round(height * scaled_width / width))
    events = []
    previous = None
    last_bounds = None
    count = 0
    filters = ["-vf", f"scale={scaled_width}:{scaled_height}:flags=area,format=gray"]
    with decode(recording, filters, "gray") as stream:
        for index, frame in enumerate(frames_from(stream, scaled_width * scaled_height)):
            count += 1
            if index >= len(timestamps):
                raise ValueError("FFprobe and FFmpeg disagree on decoded frame count.")
            delta = difference(previous, frame, scaled_width) if previous is not None else None
            previous = frame
            if delta is None:
                continue
            changed, bounds = delta
            event = events[-1] if events else None
            if (event and timestamps[index] - timestamps[event["after"]] <= BURST_GAP_SECONDS + 1e-9
                    and same_burst(last_bounds, bounds, scaled_width * scaled_height)):
                event["after"] = index
                event["bounds"] = combine(event["bounds"], bounds)
                if changed > event["changedPixels"]:
                    event["peak"] = index
                    event["changedPixels"] = changed
            else:
                events.append({"before": index - 1, "start": index, "peak": index, "after": index,
                               "bounds": bounds, "changedPixels": changed,
                               "scope": scope(bounds, scaled_width * scaled_height)})
            # The union is only for cropping. Follow the latest change as it moves.
            last_bounds = bounds
    if count != len(timestamps):
        raise ValueError("FFprobe and FFmpeg disagree on decoded frame count.")
    for index, event in enumerate(events):
        left, top, right, bottom = event["bounds"]
        # Keep a little context and map back to the source pixel grid.
        x0, y0 = max(0, left - 3) * width // scaled_width, max(0, top - 3) * height // scaled_height
        x1 = min(width, ((right + 3) * width + scaled_width - 1) // scaled_width)
        y1 = min(height, ((bottom + 3) * height + scaled_height - 1) // scaled_height)
        event["region"] = {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0}
        del event["bounds"]
        following = events[index + 1]["start"] if index + 1 < len(events) else len(timestamps) - 1
        event["quietSeconds"] = round(timestamps[following] - timestamps[event["after"]], 6)
    return events, scaled_width, scaled_height


def png_chunk(kind, payload):
    return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))


def write_crop(path, frame, source_width, region):
    x, y, width, height = (region[key] for key in ("x", "y", "width", "height"))
    rows = bytearray()
    for row in range(y, y + height):
        start = (row * source_width + x) * 3
        rows.extend(b"\x00")
        rows.extend(frame[start:start + width * 3])
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header)
                     + png_chunk(b"IDAT", zlib.compress(rows)) + png_chunk(b"IEND", b""))


def extract_evidence(recording, output, width, height, events, timestamps):
    requested = {}
    origin = timestamps[0]
    for number, event in enumerate(events, 1):
        for label in ("before", "start", "peak", "after"):
            index = event[label]
            # Identical frame roles share one PNG in an event.
            filename = f"event-{number:03d}-frame-{index:06d}.png"
            requested.setdefault(index, {})[filename] = event["region"]
            event[label] = {"frame": index, "seconds": round(timestamps[index] - origin, 6), "image": filename}
    if not requested:
        return
    indices = sorted(requested)
    # A filter script avoids command-line length limits on longer recordings.
    script = output / ".selected-frames"
    script.write_text("select='" + "+".join(f"eq(n,{index})" for index in indices) + "'")
    try:
        help_text = subprocess.run(["ffmpeg", "-hide_banner", "-h", "full"], check=True,
                                   capture_output=True).stdout
        # Recent FFmpeg takes a file-valued -vf option. Older builds use -filter_script.
        option = "-filter_script:v" if b"-filter_script" in help_text else "-/vf"
        with decode(recording, [option, str(script)], "rgb24") as stream:
            for index, frame in zip(indices, frames_from(stream, width * height * 3), strict=True):
                for filename, region in requested[index].items():
                    write_crop(output / filename, frame, width, region)
    finally:
        script.unlink()


def render_report(output, evidence):
    sections = []
    for index, event in enumerate(evidence["events"], 1):
        views = []
        seen = set()
        for role, title in [("before", "Before"), ("start", "First change"), ("peak", "Largest change"), ("after", "Last change")]:
            frame = event[role]
            if frame["frame"] in seen:
                continue
            seen.add(frame["frame"])
            views.append(f'<figure><figcaption>{title} · {frame["seconds"]:.3f} s</figcaption>'
                         f'<img src="{frame["image"]}" alt="{title}"></figure>')
        sections.append(f'<section id="event-{index:03d}"><h2>{index}. {event["start"]["seconds"]:.3f} s · {event["scope"]} change</h2>'
                        f'<div class="frames">{"".join(views)}</div></section>')
    source = evidence["source"]
    gap = source["largestFrameGapSeconds"]
    coverage = (f"Longest gap between frames: {gap * 1000:.1f} ms." if gap is not None
                else "Only one frame was recorded. There are no transitions to compare.")
    (output / "review.html").write_text(f"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Recording transitions</title>
<style>
body{{font:16px/1.5 system-ui,sans-serif;max-width:1050px;margin:32px auto;padding:0 18px;color:#192c3e;background:#f5f8fb}}
section{{background:white;border:1px solid #d4dfe8;padding:14px;margin:12px 0}}h2{{font-size:17px;margin:0 0 8px}}
.frames{{display:flex;gap:14px;flex-wrap:wrap}}figure{{margin:0;max-width:48%}}img{{display:block;max-width:100%;height:auto}}figcaption{{font-size:13px}}
</style>
<h1>Recording transitions</h1>
<p>{html.escape(source["filename"])} · {source["frames"]} decoded frames · {len(sections)} candidate changes</p>
<p>Times are relative to the first frame. Inspect the crops to decide what changed.
Small or low-contrast changes can be missed.</p>
<p>{coverage} A brief state could fall entirely between frames. If timing matters and the
evidence is incomplete, request a better recording.</p>
<p>Review each observed state as covered, intentionally deferred or uncertain.
Record the crop and timestamp separately from the assertion and duration actually tested.</p>
<p><a href="transitions.json">Download timestamps and crop bounds (JSON)</a></p>
{''.join(sections) or '<p>No candidate changes were found.</p>'}
</html>
""", encoding="utf-8")


def analyze(recording, output):
    if output.exists():
        raise FileExistsError(f"Evidence directory already exists: {output}")
    with recording.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    width, height, timestamps = probe(recording)
    events, scan_width, scan_height = scan(recording, width, height, timestamps)
    intervals = [b - a for a, b in zip(timestamps, timestamps[1:])]
    output.mkdir()
    extract_evidence(recording, output, width, height, events, timestamps)
    with recording.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError("Recording bytes changed while analyzing the source.")
    result = {
        "schemaVersion": 1,
        "source": {"filename": recording.name, "sha256": digest,
                   "width": width, "height": height, "frames": len(timestamps),
                   "decodedSpanSeconds": round(timestamps[-1] - timestamps[0], 6),
                   "medianFrameGapSeconds": round(statistics.median(intervals), 6) if intervals else None,
                   "largestFrameGapSeconds": round(max(intervals), 6) if intervals else None},
        "analysis": {"width": scan_width, "height": scan_height, "pixelDelta": PIXEL_DELTA,
                     "minChangedPixels": MIN_CHANGED_PIXELS, "minSpan": MIN_SPAN,
                     "burstGapSeconds": BURST_GAP_SECONDS},
        "events": events,
    }
    (output / "transitions.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    render_report(output, result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, epilog="Requires FFmpeg 5.1+ and FFprobe.")
    parser.add_argument("recording", type=Path)
    parser.add_argument("output", type=Path, help="new directory for timeline, crops, and report")
    args = parser.parse_args()
    result = analyze(args.recording.resolve(), args.output)
    print(f'{len(result["events"])} candidate changes from {result["source"]["frames"]} decoded frames')
