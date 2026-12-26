"""Extract screenshot request windows from the verifier's Playwright traces."""

import argparse
import json
from pathlib import Path
from zipfile import ZipFile


def windows(events):
    """Report each mouse click separately. A reviewer identifies Save settings."""
    actions = []
    ends = {}
    for event in events:
        if event["type"] == "after":
            ends[event["callId"]] = event
        elif (event["type"] == "before" and event.get("class") == "Page"
              and event.get("method") in ("mouseClick", "screenshot")):
            actions.append(event)
    clicks = []
    for action in sorted(actions, key=lambda item: item["startTime"]):
        end = ends.get(action["callId"], {})
        if action["method"] == "mouseClick":
            clicks.append({"click": action["callId"], "startMs": action["startTime"],
                           "endMs": end.get("endTime"), "failed": bool(end.get("error")),
                           "screenshots": []})
        elif clicks:
            click = clicks[-1]
            origin = click["endMs"]
            if origin is None or action["startTime"] < origin:
                continue
            stop = end.get("endTime")
            click["screenshots"].append({
                "id": action["callId"],
                "startMsAfterClick": round(action["startTime"] - origin, 1),
                "endMsAfterClick": None if stop is None else round(stop - origin, 1),
                "failed": bool(end.get("error")),
            })
    return clicks


def timing(trial):
    verifier = trial / "verifier"
    runs = json.loads((verifier / "evaluation.json").read_text())["executions"]
    for run in runs:
        number = run["run"]
        traces = []
        for archive in sorted((verifier / f"run-{number}-artifacts").rglob("trace.zip")):
            with ZipFile(archive) as trace:
                for name in trace.namelist():
                    if not name.endswith(".trace") or name == "test.trace":
                        continue
                    with trace.open(name) as stream:
                        clicks = windows(json.loads(line) for line in stream if line.strip())
                    traces.append({"file": str(archive.relative_to(trial)), "context": name, "clicks": clicks})
        yield {"run": number, "passed": run["passed"], "traces": traces}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trial", type=Path)
    print(json.dumps(list(timing(parser.parse_args().trial)), indent=2))
