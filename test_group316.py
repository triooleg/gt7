import math
import struct
import unittest

from telemetry_contract import normalize, ShiftAnalysis
from test_formats import parser, sample


def packet(gear=0x43, turbo=False, pressure=1.0, ratios=(3, 2, 1, .7)):
    raw = bytearray(sample(100))
    struct.pack_into("<fff", raw, 68, 27.5, 65, 20)
    struct.pack_into("<f", raw, 80, pressure)
    struct.pack_into("<hhh", raw, 136, 6400, 7100, 0)
    struct.pack_into("<hB", raw, 142, 1 | (16 if turbo else 0), gear)
    struct.pack_into("<4f", raw, 164, -5, -6, 7, 8)
    struct.pack_into("<4f", raw, 180, .3, .3, .3, .3)
    struct.pack_into("<8f", raw, 260, *ratios, *([0] * (8-len(ratios))))
    return raw


class GroupA(unittest.TestCase):
    def decode(self, raw):
        d = parser()
        d.group_a = True
        f = d.decode(bytes(raw), 10)
        return {k: v["value"] for k, v in normalize(f["ext"]).items() if k != "v"}

    def test_legacy_and_signed_wheels(self):
        d = parser()
        d.group_a = False
        f = d.decode(bytes(packet()), 10)
        self.assertNotIn("ext", f)
        self.assertEqual((f["fuel"], f["capacity"]), (27.5, 65))
        self.assertEqual(f["wheelKmh"], [5.4, 6.48, 7.56, 8.64])
        self.assertEqual(self.decode(packet())["wheelOmega"], [-5, -6, 7, 8])

    def test_boost_na_and_ev(self):
        self.assertIsNone(self.decode(packet())["boost"])
        for pressure in (.75, 1, 1.25):
            self.assertEqual(self.decode(packet(turbo=True, pressure=pressure))["boost"], pressure-1)
        for ratios in ((1,), (3, 2, 1), (8, 7, 6, 5, 4, 3, 2, 1)):
            raw = packet(ratios=ratios)
            if len(ratios) == 1:
                struct.pack_into("<hh", raw, 136, 0, 0)
                self.assertIsNone(self.decode(raw)["rpmHigh"])
            self.assertEqual(self.decode(raw)["gearRatios"][:len(ratios)], list(ratios))

    def test_flags_and_recommendation(self):
        for gear in (0x4f, 0x40, 0xf3, 0x03, 0xc3):
            self.assertIsNone(self.decode(packet(gear))["suggestedGear"])
        raw = packet()
        struct.pack_into("<h", raw, 142, 0xfe1)
        struct.pack_into("<f", raw, 84, math.nan)
        a = self.decode(raw)
        self.assertIsNone(a["oilPressure"])
        self.assertEqual(a["suggestedGear"], 4)
        for bit in ("limiter", "handbrake", "lights", "highBeam", "lowBeam", "asmBit", "tcsBit"):
            self.assertEqual(a[bit], 1)
        self.assertNotIn("abs", a)

    def test_shift_profile(self):
        engine = ShiftAnalysis()

        def run(car=1, slope=0, slip=0, **change):
            result = []
            for i in range(30):
                speed = 80 + i*.2
                frame = dict(state="running", sid="a", car=car, pos=[10, 1, 5], gas=100,
                             gear="2" if i<12 else "3", speed=speed, wheelKmh=[speed+slip]*4,
                             ext=normalize(dict(v=1, velocity=[10, slope, 0], gearRatios=[3,2,1,0,0,0,0,0],
                                                engagement=0 if 10 <= i < 15 else 1)))
                frame.update(change)
                engine.update(frame, i*.02)
                if "shiftGap" in frame["ext"]:
                    result.append(frame["ext"]["shiftGap"]["value"])
            return result
        for args in (dict(slip=20), dict(slope=6), dict(pitActive=True),
                     dict(coachActive=True), dict(brake=1)):
            self.assertEqual(run(**args), [])
        self.assertFalse(engine.profiles)
        self.assertEqual(run(), [])
        self.assertEqual(run(), [])
        self.assertEqual(run(car=2), [])
        self.assertEqual(run(), [100])
