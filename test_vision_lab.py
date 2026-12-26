"""Local synthetic Vision only. No footage, personal settings or live process."""
from dataclasses import replace
import unittest

from vision import Fusion
from vision_lab import CONTEXT, Latest, benchmark, p95, read_pixels, synthetic


class VisionLabTests(unittest.TestCase):
    def test_only_latest(self):
        frames = Latest()
        for i in range(20):
            frames.put(synthetic(i, i/60))
        frames.close()
        self.assertEqual(frames.dropped, 19)
        self.assertEqual(frames.take().index, 19)
        self.assertIsNone(frames.take())

    def test_inference_uses_pixels_not_index(self):
        pixels = synthetic(0, 1)
        fake = replace(pixels, index=420)
        found = read_pixels(fake)
        self.assertEqual([r["type"] for r in found["candidates"]], ["position", "gap"])
        self.assertEqual([r["value"] for r in found["candidates"]], [3, 1.1])
        damaged = bytearray(pixels.gray)
        damaged[640*10+10] = 0
        found = read_pixels(replace(pixels, gray=bytes(damaged)))
        self.assertEqual([r["type"] for r in found["candidates"]], ["gap"])

    def test_disappearing_panels(self):
        for pixels in (synthetic(359, 1), replace(synthetic(0, 1), gray=b"")):
            found = read_pixels(pixels, True)
            self.assertFalse(found["visible"])
            self.assertEqual(found["candidates"], [])
        found = read_pixels(synthetic(8, 1), True)
        self.assertFalse(any(c["type"] == "radar" for c in found["candidates"]))

    def test_full_channel_order_and_sides(self):
        for i in (0, 1):
            parsed = read_pixels(synthetic(i, 1), True)
            events = Fusion().update(parsed, CONTEXT, 1.01)
            self.assertTrue(events)
            self.assertFalse(any(e["voice"] for e in events))
            actual = {(e["type"], e["target"]): e["value"] for e in events if e["accepted"]}
            self.assertEqual([actual["tyre", w] for w in ("FL", "FR", "RL", "RR")], [90,80,70,60])
            self.assertIs(actual["radar", "left"], bool(i))
            self.assertIs(actual["radar", "right"], not i)
            self.assertEqual([actual[k, None] for k in ("tcs", "fuel_map", "bias")], [3,4,-2])

    def test_trailing_gap(self):
        fusion = Fusion()
        for index in range(0, 301, 6):
            t = index / 60
            events = fusion.update(read_pixels(synthetic(index, t)), CONTEXT, t+.01)
        gap = next(e for e in events if e["type"] == "gap")
        self.assertEqual(gap["value"], .8)
        self.assertAlmostEqual(gap["closing_s"], .3, delta=.02)
        self.assertFalse(gap["voice"])

    def test_measurements_and_limits(self):
        self.assertEqual(p95({100: 18, 120: 1, 600: 1}), .12)
        self.assertIsNone(p95({}))
        for mode in ("baseline", "roi", "full"):
            result = benchmark(mode, 6, 100)
            self.assertFalse(result["voice"])
            self.assertIsNone(result["speech_p95_ms"])
            self.assertIsNone(result["udp_missing"])
            self.assertEqual(result["processed"]+result["dropped"], 6)
            self.assertIsNotNone(result["frame_p95_ms"])
        for mode, count, fps in (("real", 1, 60), ("roi", 0, 60), ("full", 1, 0)):
            with self.assertRaises(ValueError):
                benchmark(mode, count, fps)

    def test_delay_degrades_then_stops_only_lab(self):
        result = benchmark("full", 120, 100, delay_ms=25)
        self.assertTrue(result["degraded"])
        self.assertTrue(result["stopped_overload"])
        self.assertLess(result["processed"], result["requested"])
        self.assertGreater(result["dropped"], 0)
        self.assertGreater(result["secondary_skipped"], 0)
