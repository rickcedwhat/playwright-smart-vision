import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from benchmarks.notifications.timing import timing


class NotificationTiming(unittest.TestCase):
    def test_offsets_use_click_completion_in_the_same_trace(self):
        def action(method, call, start, end, **fields):
            return [
                dict(type="before", callId=call, method=method, startTime=start, **{"class": "Page"}),
                dict(type="after", callId=call, endTime=end, **fields),
            ]

        events = [
            *action("screenshot", "a", 4, 5),
            *action("mouseClick", "b", 10, 16),
            *action("screenshot", "c", 15, 26),
            *action("screenshot", "d", 30, 66),
            *action("mouseClick", "e", 70, 76),
            *action("screenshot", "f", 90, 91, error={"message": "closed"}),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            trial = Path(tmp)
            verifier = trial / "verifier"
            artifacts = verifier / "run-1-artifacts" / "example"
            artifacts.mkdir(parents=True)
            (verifier / "evaluation.json").write_text(json.dumps({"executions": [
                {"run": 1, "passed": False}, {"run": 2, "passed": False},
            ]}))
            with ZipFile(artifacts / "trace.zip", "w") as trace:
                trace.writestr("test.trace", "ignored")
                trace.writestr("0-trace.trace", "\n".join(map(json.dumps, events)))
                trace.writestr("1-trace.trace", "\n".join(map(json.dumps, events[-2:])))
            first, second = timing(trial)
            clicks = first["traces"][0]["clicks"]
            self.assertEqual(clicks[0]["screenshots"], [
                {"id": "d", "startMsAfterClick": 14, "endMsAfterClick": 50, "failed": False}
            ])
            self.assertTrue(clicks[1]["screenshots"][0]["failed"])
            self.assertEqual(first["traces"][1]["clicks"], [])
            self.assertEqual(second["traces"], [])
