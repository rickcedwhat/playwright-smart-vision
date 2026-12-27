import hashlib
from pathlib import Path
import shutil
import tempfile
import unittest

from benchmarks.notifications.scan_retries import classify, record
from benchmarks.recording.transitions import analyze, write_crop


class RetryHandoffTests(unittest.TestCase):
    def test_only_an_exported_frame_containing_the_full_target_counts(self):
        row = {"frames": [{"exact": False}, {"exact": True}]}
        region = {"x": 150, "y": 432, "width": 434, "height": 60}
        event = {key: {"frame": 0, "image": "before.png"} for key in ("before", "start", "peak", "after")}
        event["region"] = region
        self.assertEqual(classify(row, [event]), ("missed-by-scanner", None))
        event["start"] = {"frame": 1, "image": "start.png"}
        self.assertEqual(classify(row, [event]), ("surfaced", "start.png"))
        region["x"] += 1
        self.assertEqual(classify(row, [event]), ("missed-by-scanner", None))
        self.assertEqual(classify({"frames": [{"exact": True}]}, []), ("no-transition", None))
        self.assertEqual(classify({"frames": [{"exact": False}]}, []), ("absent-from-screenshots", None))

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg tools required")
    def test_lossless_replay_keeps_duplicates_and_actual_capture_gaps(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            frames = []
            for index, start in enumerate([0, 43, 230]):
                png = root / "frame.png"
                write_crop(png, bytes([255 if index < 2 else 0]) * (32 * 32 * 3), 32,
                           {"x": 0, "y": 0, "width": 32, "height": 32})
                name = hashlib.sha256(png.read_bytes()).hexdigest() + ".png"
                png.replace(root / name)
                frames.append({"at": start, "captureMs": 10 + index, "image": name})
            record(root, frames, root / "input.mkv")
            evidence = analyze(root / "input.mkv", root / "evidence")
            self.assertEqual(evidence["source"]["frames"], 3)
            self.assertEqual(evidence["events"][0]["before"]["seconds"], .044)
            self.assertEqual(evidence["events"][0]["start"]["seconds"], .232)
            (root / frames[0]["image"]).write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "bytes changed"):
                record(root, frames, root / "other.mkv")
