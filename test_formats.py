"""TEL-03, synthetic parser inputs. No console, secrets or personal packets."""
import math
import struct
import unittest

from gt_telem.turismo_client import SpanReader

from adapter import Decoder, AUTO_FORMATS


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
        d.tick(12.999)
        self.assertEqual(d.heartbeat, b"~")
        d.tick(13)
        self.assertEqual(d.heartbeat, b"A")
        self.assertEqual(d.status()["reason"], "timeout")
        d.decode(sample(55), 13.1)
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
