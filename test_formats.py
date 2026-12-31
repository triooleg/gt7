"""TEL-03, synthetic parser inputs. No console, secrets or personal packets."""
import math
import os
from pathlib import Path
import struct
import subprocess
import sys
import unittest
from unittest.mock import patch

from gt_telem.turismo_client import SpanReader

from adapter import Decoder, AUTO_FORMATS
from format_selector import FormatSelector, PREFERENCE


def parser(mode="A"):
    d = Decoder(mode)
    # Exercise the installed library's field parser directly on synthetic data.
    # There is no encrypted test fixture and no protocol implementation here.
    d._handle_data = lambda p: d._parse_telemetry(SpanReader(p[4:], "little"))
    return d


def sample(seq, size=296):
    data = bytearray(size)
    struct.pack_into("<f", data, 0x4c, 25)
    struct.pack_into("<I", data, 0x70, seq & 0xffffffff)
    data[0x91] = 255
    return bytes(data)


class Formats(unittest.TestCase):
    @unittest.skipUnless((Path(__file__).parent / "android/app/src/main/python/mobile_engine.py").is_file(),
                         "Android bridge is not bundled in desktop runtime")
    def test_mobile_import_before_engine_path(self):
        source = Path(__file__).parent / "android/app/src/main/python/mobile_engine.py"
        subprocess.run([sys.executable, "-I", "-S", "-B", "-c",
                        "import runpy,sys; runpy.run_path(sys.argv[1]); "
                        "assert 'format_selector' not in sys.modules", str(source.resolve())],
                       check=True, timeout=15)

    def test_auto_uses_only_platform_verified_modes_and_never_cycles(self):
        # Simulated platform support is injected here only, not enabled for live use.
        d = FormatSelector("Auto", PREFERENCE, PREFERENCE)
        for i, mode in enumerate(("C", "~", "B")):
            d.tick(i * 2)
            self.assertEqual(d.heartbeat_type, mode)
            d.tick(i * 2 + 2)
        self.assertEqual(d.heartbeat_type, "A")
        self.assertEqual(d.generation, 3)
        d.tick(100)
        self.assertEqual(d.generation, 3)
        d = FormatSelector("Auto", ("A", "B", "~"), ("A", "B", "C"))
        self.assertEqual(d.heartbeat_type, "B")
        d.tick(0)
        d.tick(2, racing=True)
        self.assertEqual(d.heartbeat_type, "A")

    def test_configured_timeout_and_late_old_format(self):
        for setting, expected in [("1.25", 1.25), ("nan", 2), ("-1", 2), ("bad", 2)]:
            with patch.dict(os.environ, GT7_PROBE_SECONDS=setting):
                d = parser("B")
            d.tick(0)
            d.tick(expected - .01)
            self.assertEqual(d.status()["selected"], "B")
            d.tick(expected)
            self.assertEqual(d.status()["selected"], "A")
            with self.assertRaisesRegex(ValueError, "size"):
                d.decode(sample(99, 316), expected + .01)
            self.assertIsNone(d.status()["actual"])
            d.decode(sample(100), expected + .02)
            self.assertEqual(d.status()["actual"], "A")
            self.assertEqual(d.status()["requested"], "B")

    @unittest.skipUnless((Path(__file__).parent / "android/app/src/main/python/mobile_engine.py").is_file(),
                         "Android bridge is not bundled in desktop runtime")
    def test_bridge_reports_same_a_stream_and_fallback(self):
        from android.app.src.main.python.mobile_engine import _Decoder
        import json
        for mode in ("A", "Auto", "C"):
            desk, mobile = parser(mode), _Decoder(mode)
            for index, seq in enumerate([0xffffffff, 0, 1, 1, 0] + list(range(2, 15))):
                now = index / 60
                frame = desk.decode(sample(seq), now)
                mobile.decode(json.dumps(frame), now)
                self.assertEqual(desk.status(), mobile.status())
            for d in (desk, mobile):
                d.tick(2)
                self.assertEqual(d.status()["status"], "lost")
                self.assertIsNone(d.status()["actual"])
            self.assertEqual(desk.status(), mobile.status())
        for mode in ("B", "~"):
            d = _Decoder(mode)
            self.assertEqual(d.status()["status"], "unsupported")
            self.assertEqual(d.status()["selected"], "A")

    def test_default_and_unknown_size(self):
        self.assertEqual(Decoder().heartbeat, b"A")
        d = parser()
        self.assertIsNone(d.status()["actual"])
        for size in (0, 295, 297, 316, 324, 344, 368, 900):
            with self.subTest(size=size), self.assertRaisesRegex(ValueError, "size"):
                d.decode(bytes(size), 0)
        self.assertEqual(d.decode(sample(3), 1)["seq"], 3)
        self.assertEqual(d.status()["status"], "ready")

    def test_library_base_fields_only(self):
        base = parser().decode(sample(1), 1)
        self.assertEqual((base["speed"], base["gas"]), (90, 100))
        for mode, size in (("B", 316), ("~", 344)):
            d = parser(mode)
            data = sample(1) + bytes([1])*(size-296)
            self.assertEqual(d.decode(data, 1), base)
            self.assertEqual(d.status()["status"], "probing")
            self.assertEqual(d.status()["actual"], mode)
            self.assertEqual(d.heartbeat, mode.encode("ascii"))
            with self.assertRaisesRegex(ValueError, "size"):
                d.decode(data[:-1], 1.01)
            self.assertEqual(d.status()["streak"], 0)
            self.assertIsNone(d.telemetry)

    def test_auto_verified_only_and_wrap(self):
        self.assertEqual(AUTO_FORMATS, ("A",))
        d = parser("auto")
        self.assertEqual(d.status()["requested"], "Auto")
        for i in range(10):
            self.assertEqual(d.status()["status"], "probing")
            self.assertEqual(d.decode(sample(i-5), i/60)["seq"], (i-5) % 2**32)
        self.assertEqual(d.status()["status"], "ready")
        self.assertEqual(d.heartbeat, b"A")

    def test_unavailable(self):
        d = parser("C")
        self.assertEqual(d.heartbeat, b"A")
        self.assertEqual(d.status()["status"], "unsupported")
        with self.assertRaisesRegex(ValueError, "size"):
            d.decode(sample(3, 368), 0)
        d.decode(sample(4), .1)
        self.assertEqual(d.status()["actual"], "A")
        self.assertEqual(d.status()["reason"], "unsupported")

    def test_no_new_probe_during_race(self):
        d = parser("B")
        d.tick(1, racing=True)
        self.assertEqual(d.heartbeat, b"A")
        self.assertEqual(d.status()["reason"], "racing")
        d.tick(99)
        self.assertEqual(d.generation, 1)

    def test_timeout_and_no_cycles(self):
        d = parser("~")
        d.tick(10)
        d.tick(11.999)
        self.assertEqual(d.heartbeat, b"~")
        d.tick(12)
        self.assertEqual(d.heartbeat, b"A")
        self.assertEqual(d.status()["reason"], "timeout")
        d.decode(sample(55), 12.1)
        self.assertEqual(d.status()["status"], "fallback")
        self.assertEqual(d.status()["actual"], "A")
        d.tick(500)
        self.assertEqual(d.heartbeat, b"A")

    def test_probe_requires_contiguous_packets(self):
        d = parser("B")
        for i in range(9):
            d.decode(sample(i, 316), i/60)
        for seq in (8, 7):
            d.decode(sample(seq, 316), .2)
            self.assertEqual(d.status()["streak"], 0)
            self.assertEqual(d.status()["reason"], "sequence")
        d.decode(sample(10, 316), .21)
        self.assertEqual(d.status()["streak"], 1)
        d.decode(sample(11, 316), .61)
        self.assertEqual(d.status()["streak"], 1)
        d.tick(3)
        self.assertEqual(d.status()["reason"], "gap")
        self.assertEqual(d.heartbeat, b"A")

    def test_loss_after_probe(self):
        d = parser("B")
        for i in range(10):
            d.decode(sample(i, 316), i/60)
        self.assertEqual(d.status()["status"], "ready")
        d.tick(.5, racing=True)
        self.assertEqual(d.generation, 0)
        d.tick(1, racing=True)
        d.tick(10, racing=True)
        self.assertEqual(d.generation, 1)
        self.assertEqual(d.status()["status"], "lost")
        self.assertIsNone(d.status()["actual"])
        self.assertIsNone(d.telemetry)
        d.decode(sample(0), 11)
        self.assertEqual(d.status()["actual"], "A")
        self.assertEqual(d.status()["reason"], "lost")

    def test_base_recovers_after_duplicate_storm(self):
        d = parser()
        d.decode(sample(8), 0)
        for i in range(1, 7):
            d.decode(sample(8), i/10)
        d.tick(.75)
        self.assertEqual(d.status()["status"], "lost")
        d.decode(sample(1), .8)
        self.assertEqual(d.status()["status"], "ready")

    def test_invalid_base(self):
        d = parser()
        for off, value in ((4, math.inf), (0x3c, math.nan), (0x44, math.nan),
                           (0x48, math.inf), (0x4c, -1), (0x4c, 500)):
            data = bytearray(sample(1))
            struct.pack_into("<f", data, off, value)
            with self.subTest(off=off), self.assertRaisesRegex(ValueError, "range"):
                d.decode(bytes(data), 0)
            self.assertEqual(d.status()["streak"], 0)
        d._handle_data = lambda _: None
        with self.assertRaisesRegex(ValueError, "packet"):
            d.decode(sample(2), 1)
