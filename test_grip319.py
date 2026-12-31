import math
import os
import unittest
from unittest.mock import patch

from grip import Grip, yaw_balance
import test_grip


class Diagnostics(unittest.TestCase):
    def setUp(self):
        guard = patch.dict(os.environ, GT7_EXT="1")
        guard.start()
        self.addCleanup(guard.stop)

    def drive(self, wheels, *, turn=False, count=60, **kwargs):
        grip = Grip()
        for i in range(count):
            t = i/60
            angle = 20*t/80
            pos = [80*math.cos(angle), 0, 80*math.sin(angle)] if turn else [20*t, 0, 0]
            f = dict(sid="a", car=7, gear="3", lap=2, speed=72, wheelKmh=wheels, seq=i,
                     gas=0, brake=0, pos=pos, mono=t, state="running", projectionOK=True)
            f.update(kwargs)
            report = grip.update(f)
        return report

    def test_wheel_matrix(self):
        for i in range(4):
            for kind, value, pedal in (("spin", 82, "gas"), ("lock", 52, "brake")):
                wheels = [72]*4
                wheels[i] = value
                out = self.drive(wheels, **{pedal: 90})
                event, = out["wheelEvents"]
                self.assertEqual(event["wheel"], ("FL", "FR", "RL", "RR")[i])
                self.assertEqual(event["kind"], kind)
                self.assertGreaterEqual(event["durationMs"], 300)
                self.assertFalse(self.drive(wheels, **{pedal: 90}, turn=True)["wheelEvents"])
                self.assertFalse(self.drive(wheels, **{pedal: 90}, pitActive=True)["wheelEvents"])
                self.assertFalse(self.drive(wheels, **{pedal: 90}, count=36)["wheelEvents"])

    def test_invalid(self):
        for fields in (dict(gear="R"), dict(airborne=True), dict(offTrack=True),
                       dict(ext={"handbrake": {"value": 1}}), dict(speed=12)):
            out = self.drive([82]*4, gas=90, **fields)
            self.assertFalse(out["wheelEvents"])
            self.assertEqual(out["slip"], [None]*4)
        with patch.dict(os.environ, GT7_EXT="0"):
            self.assertNotIn("wheelEvents", self.drive([82]*4, gas=90))

    def test_turn(self):
        for sign in (1, -1):
            for name, ratio in (("under", .5), ("over", 1.5), ("neutral", 1)):
                self.assertEqual(name, yaw_balance(20, sign*.4*ratio, .01,
                    steer=sign*math.atan(.05), wheelbase=2.5)["candidate"])
            self.assertIsNone(yaw_balance(20, -sign*.4, .01, reference=sign*.4))
            self.assertIsNone(yaw_balance(20, sign*.4, .2, reference=sign*.4))
        aligned = dict(seq=59, verified=True, rate=.5, sideslip=.01, referenceCar=7, reference=.3)
        self.assertEqual(self.drive([72]*4, turn=True, alignedYaw=aligned)["balance"]["candidate"], "over")
        aligned["referenceCar"] = 8
        self.assertIsNone(self.drive([72]*4, turn=True, alignedYaw=aligned)["balance"])

    def test_efficiency(self):
        for slope in (False, True):
            route = test_grip.TrendTests()
            route.setUp()
            route.lap(2)
            route.lap(3, 7)
            if slope:
                for zone in route.stint.life.zones:
                    self.assertTrue(zone)
                route.stint.life.zones = [(*z[:-1], (z[-1][0], 10, z[-1][2])) for z in route.stint.life.zones]
            route.lap(4, 7)
            result = route.stint.snapshot()["brakeEfficiency"]
            if slope:
                self.assertIsNone(result)
            else:
                self.assertEqual(result["zones"], 3)
                self.assertLess(result["index"], 100)
                route.select(surface="wet")
                self.assertIsNone(route.stint.snapshot()["brakeEfficiency"])
