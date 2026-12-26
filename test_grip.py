import math
import unittest

from grip import Grip
from stint import Stint
from tyre_life import _braking_distance


class WheelSlipTests(unittest.TestCase):
    def setUp(self):
        self.grip = Grip()
        self.frame = dict(speed=100, sid="one", car=5, lap=2, gear="4", gas=0, brake=0,
                          wheelKmh=[108, 90, 100, 101], state="running")
        self.i = 0

    def drive(self, count=60, **updates):
        for _ in range(count):
            t = self.i/60
            f = dict(self.frame, t=t, pos=[100*t/3.6, 0, 0], seq=self.i)
            f.update(updates)
            output = self.grip.update(f)
            self.i += 1
        return output

    def test_percent_and_wheel_order(self):
        out = self.drive()
        self.assertEqual(out["slip"], [8., -10., 0., 1.])
        self.assertEqual(out["flags"], ["normal"]*4)
        for wheel in range(4):
            w = [100]*4
            w[wheel] = None
            out = self.drive(wheelKmh=w)
            self.assertIsNone(out["slip"][wheel])
            self.assertEqual(out["slip"].count(None), 1)
            w[wheel] = 110
            out = self.drive(wheelKmh=w, gas=80)
            self.assertEqual(out["flags"][wheel], "spin")
            self.assertEqual(out["flags"].count("spin"), 1)
            w[wheel] = 80
            out = self.drive(wheelKmh=w, brake=70)
            self.assertEqual(out["flags"][wheel], "lock")
            self.assertEqual(out["flags"].count("lock"), 1)

    def test_dropouts_and_turn(self):
        for change in (dict(speed=30), dict(gear="R"), dict(pitActive=True),
                       dict(offTrack=True), dict(projectionOK=False), dict(state="pause")):
            self.drive()
            self.assertEqual(self.drive(1, **change)["slip"], [None]*4)
        self.grip.reset()
        for i in range(120):
            a = 100*i/(3.6*60*75)
            out = self.drive(1, pos=[75*math.cos(a), 0, 75*math.sin(a)], gas=90)
            self.assertEqual(out["slip"], [None]*4)
        self.assertEqual(out["slipReason"], "turn")

    def test_spike_and_reverse(self):
        self.drive()
        self.assertEqual(self.drive(1, wheelKmh=[135]*4, gas=90)["slip"], [8., -10., 0., 1.])
        out = self.drive(1, pos=[26, 0, 0])
        self.assertEqual(out["slip"], [None]*4)
        self.assertEqual(self.drive(1, sid="two")["slip"], [None]*4)


class TrendTests(unittest.TestCase):
    def setUp(self):
        self.stint = Stint()
        self.stint.update(dict(sid="race", lap=1), None)
        self.select(front="RM", rear="RH")
        self.stint.update(dict(sid="race", lap=1), None)
        self.notices = []

    def select(self, **data):
        self.assertTrue(self.stint.select(dict(sid="race", stop=self.stint.stop, **data)))

    def lap(self, lap, loss=0, slower=0, fuel=45, bad=False):
        for i in range(300):
            step = i % 100
            braking = 30 <= step <= 38
            speed = 140 - min(8, max(0, step-30))*3.6*(1-loss/100)
            if step >= 40:
                speed = min(140, speed + (step-40)*1.5)
            angle = math.tau*i/300
            f = dict(sid="race", lap=lap, s=3.6*i, t=i/10*(1+slower/100), speed=speed,
                     pos=[172*math.cos(angle), 0, 172*math.sin(angle)], fuel=fuel,
                     capacity=100, gas=0 if braking else 70, brake=90 if braking else 0,
                     projectionOK=not (bad and i==135), wheelKmh=[speed*.96]*4)
            notice = self.stint.update(f, None)
            if notice:
                self.notices.append(notice)

    def test_fixed_speed_distance(self):
        trace = [(140, 0), (130, 10), (120, 24)]
        self.assertAlmostEqual(_braking_distance(trace, 135), 12)
        self.assertIsNone(_braking_distance(trace, 125))

    def test_trend_needs_pace_and_distance(self):
        for loss, pace, replace in ((0, 3, False), (7, 0, False), (7, 3, True)):
            self.setUp()
            self.lap(2)
            for lap in range(3, 7):
                self.lap(lap, loss, pace)
            snapshot = self.stint.snapshot()
            out = Grip().update({}, None, snapshot)
            self.assertEqual(out["observations"], 4)
            self.assertEqual(out["replace"], replace)
            self.assertEqual(out["pace_pct"], pace)
            self.assertEqual(out["brake_pct"], 7.5 if loss else 0.)
            self.assertEqual(len(self.notices), int(replace))

    def test_service_and_manual_confirmation(self):
        self.lap(2)
        self.lap(3)
        f = dict(sid="race", lap=3)
        service = dict(id="pit", active=True, added=5, tyres="unknown")
        self.stint.update(f, service)
        self.assertTrue(self.stint.snapshot()["confirm"])
        self.select(front="same", rear="same")
        self.stint.update(f, dict(service, active=False))
        old = self.stint.snapshot()
        self.assertNotEqual(Grip().update(f, None, old)["reason"], "service")
        self.assertEqual((old["front"], old["rear"], old["laps"], old["setLap"]),
                         ("RM", "RH", 1, 1))
        self.select(front="RM", rear="RH", newSet=True)
        new = self.stint.snapshot()
        self.assertEqual((new["laps"], new["setLap"], new["service"]), (0, 3, "changed"))
        self.assertNotEqual(old["setId"], new["setId"])

    def test_abandoned_service_and_unknown_set(self):
        f = dict(sid="race", lap=2)
        self.stint.update(f, dict(id="drive", active=True))
        self.stint.update(f, None)
        self.assertEqual(self.stint.snapshot()["front"], "RM")
        self.assertFalse(self.stint.snapshot()["confirm"])
        self.stint.update(f, dict(id="box", active=False))
        self.select(front="unknown", rear="unknown", newSet=True)
        self.assertEqual(self.stint.snapshot()["service"], "changed")
        self.assertFalse(self.stint.snapshot()["confirm"])

    def test_fuel_projection_weather_and_compound(self):
        self.lap(2)
        self.lap(3, 8, 2, fuel=80)
        self.lap(4, 8, 2, bad=True)
        self.lap(5)
        self.assertEqual(self.stint.snapshot()["laps"], 1)
        self.select(surface="wet")
        self.assertEqual(self.stint.snapshot()["laps"], 0)
        self.lap(6)
        self.lap(7)
        self.lap(8)
        self.assertEqual(self.stint.snapshot()["laps"], 1)
        self.select(front="IM", rear="W")
        self.assertEqual(self.stint.snapshot()["laps"], 0)
