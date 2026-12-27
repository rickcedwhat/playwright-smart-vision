import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from benchmarks.recording.transitions import analyze


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg tools required")
class RecordingTransitionTests(unittest.TestCase):
    def test_short_loading_holds_survive_and_thin_caret_is_ignored(self):
        width, height, fps = 160, 90, 60
        # Each local panel appears at a different time. The unrelated caret
        # blinks before and after the panels, outside the change bursts.
        intervals = [(30, 3), (70, 6), (110, 15), (150, 60)]
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            video = root / "source.mkv"
            raw = root / "frames.gray"
            with raw.open("wb") as stream:
                for index in range(240):
                    frame = bytearray([235]) * (width * height)
                    if 10 <= index < 19 or 222 <= index < 230:
                        for row in range(10, 24):
                            frame[row * width + 7] = 20
                    if any(start <= index < start + length for start, length in intervals):
                        for row in range(63, 73):
                            offset = row * width + 110
                            frame[offset:offset + 26] = bytes([65]) * 26
                    stream.write(frame)
            subprocess.run(
                ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray",
                 "-s", f"{width}x{height}", "-r", str(fps), "-i", str(raw),
                 "-c:v", "ffv1", str(video)], check=True,
            )
            output = root / "result"
            result = analyze(video, output)
            self.assertEqual(result["source"]["frames"], 240)
            self.assertLess(result["source"]["largestFrameGapSeconds"], 0.018)
            events = result["events"]
            self.assertEqual([event["start"]["frame"] for event in events], [30, 70, 110, 125, 150, 210])
            for start, length in intervals:
                event = next(event for event in events if event["start"]["frame"] == start)
                self.assertAlmostEqual(event["start"]["seconds"], start / fps, places=3)
                self.assertEqual(event["before"]["frame"], start - 1)
                self.assertEqual(event["after"]["frame"], start + length if length < 8 else start)
                self.assertEqual(event["scope"], "local")
                self.assertEqual(event["region"], {"x": 107, "y": 60, "width": 32, "height": 16})
                for role in ("before", "start", "peak", "after"):
                    image = output / event[role]["image"]
                    self.assertTrue(image.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"))
                self.assertNotEqual((output / event["before"]["image"]).read_bytes(),
                                    (output / event["start"]["image"]).read_bytes())
            self.assertEqual(json.loads((output / "transitions.json").read_text()), result)
            self.assertIn("candidate changes", (output / "review.html").read_text())
            with self.assertRaises(FileExistsError):
                analyze(video, output)

    def test_scene_menu_and_distant_subtle_control_survive_a_single_burst(self):
        # At 50 ms intervals these previously collapsed into one broad event:
        # its before, first, peak and last frames all omitted the open menu.
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            video = root / "actions.mkv"
            frames = []
            for i in range(7):
                frame = bytearray([30 if i == 0 else 200]) * (160 * 90)
                if i == 2:
                    for y in range(15, 42):
                        frame[y*160+20:y*160+65] = bytes([70]) * 45
                if i >= 4:
                    for y in range(60, 66):
                        frame[y*160+113:y*160+121] = bytes([172]) * 8
                # Small luminance variation should not nominate a separate event.
                frame[750:800] = bytes([frame[750] + i]) * 50
                frames.append(frame)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray",
                            "-s", "160x90", "-r", "20", "-i", "-", "-c:v", "ffv1", str(video)],
                           input=b"".join(frames), check=True)
            result = analyze(video, root / "review")
            self.assertEqual([(e["scope"], e["start"]["frame"], e["after"]["frame"])
                              for e in result["events"]], [("broad", 1, 1), ("local", 2, 3), ("local", 4, 4)])
            self.assertLess(result["events"][2]["region"]["width"], 20)

    def test_slow_local_motion_stays_local_as_its_crop_grows(self):
        # Individual changes span 12x40 pixels. The full path spans 130x40,
        # exceeding the broad-change threshold of 3,600 pixels.
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            video = root / "drift.mkv"
            frames = []
            for left in range(10, 131, 2):
                frame = bytearray([240]) * (160 * 90)
                for y in range(20, 60):
                    frame[y*160+left:y*160+left+10] = bytes([60]) * 10
                frames.append(frame)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray",
                            "-s", "160x90", "-r", "60", "-i", "-", "-c:v", "ffv1", str(video)],
                           input=b"".join(frames), check=True)
            events = analyze(video, root / "review")["events"]
            self.assertEqual(len(events), 1)
            event = events[0]
            self.assertEqual(event["scope"], "local")
            self.assertEqual((event["start"]["frame"], event["after"]["frame"]), (1, 60))
            self.assertEqual(event["region"], {"x": 7, "y": 17, "width": 136, "height": 46})

    def test_window_translation_stays_one_burst_before_a_local_change(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            video = root / "move.mkv"
            frames = []
            for i in range(6):
                frame = bytearray([240]) * (160 * 90)
                left = 5 + min(i, 4) * 10
                for y in range(15, 75):
                    frame[y*160+left:y*160+left+90] = bytes([80]) * 90
                if i == 5:
                    for y in range(21, 28):
                        frame[y*160+60:y*160+96] = bytes([220]) * 36
                frames.append(frame)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray",
                            "-s", "160x90", "-r", "20", "-i", "-", "-c:v", "ffv1", str(video)],
                           input=b"".join(frames), check=True)
            events = analyze(video, root / "review")["events"]
            self.assertEqual([(e["scope"], e["start"]["frame"], e["after"]["frame"])
                              for e in events], [("broad", 1, 4), ("local", 5, 5)])

    def test_timeline_preserves_a_gap_between_decoded_frames(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            raw = root / "frames.gray"
            raw.write_bytes(b"".join(bytes([value]) * (64 * 32)
                                     for value in [220, 220, 220, 220, 220, 220, 40, 40]))
            video = root / "gap.mkv"
            subprocess.run(
                ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray",
                 "-s", "64x32", "-r", "10", "-i", str(raw),
                 "-vf", "select='not(between(n,2,5))'", "-fps_mode", "passthrough",
                 "-c:v", "ffv1", str(video)], check=True,
            )
            result = analyze(video, root / "result")
            self.assertEqual(result["source"]["frames"], 4)
            self.assertEqual(result["source"]["largestFrameGapSeconds"], 0.5)
            self.assertIn("500.0 ms", (root / "result" / "review.html").read_text())
            self.assertEqual(len(result["events"]), 1)
            event = result["events"][0]
            self.assertEqual(event["scope"], "broad")
            self.assertEqual(event["before"]["seconds"], 0.1)
            self.assertEqual(event["start"]["seconds"], 0.6)
