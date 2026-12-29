from math import cos, sin, tau
from unittest import TestCase

from tyre_life import TyreLife


class LifeTests(TestCase):
    def setUp(self):
        self.life = TyreLife()
        self.life.update(dict(sid="A", lap=1))

    def drive(self, lap, loss, fault=None):
        for i in range(300):
            step = i % 100
            braking = 30 <= step <= 38
            speed = 140 - min(8, max(0, step-30))*3.6*(1-loss/100)
            if step >= 40:
                speed = min(140, speed + (step-40)*1.5)
            angle = tau*i/300
            f = dict(sid="A", lap=lap, s=3.6*i, t=i/10, speed=speed,
                     pos=[172*cos(angle), 0, 172*sin(angle)], fuel=45,
                     gas=0 if braking else 70, brake=90 if braking else 0,
                     wheelKmh=[speed*.96]*4)
            if i == 33 and fault:
                f.update(fault)
            self.life.update(f)
        f.update(lap=lap+1, s=0, t=0, pos=[172, 0, 0])
        return self.life.update(f)

    def test_progressive_pace_warning_without_direct_wear(self):
        from stint import Stint
        import english, ukrainian
        stint = Stint()
        calls = []
        stint.update(dict(sid="A", lap=1), None)
        for lap in range(2, 8):
            duration = 30 + (lap-2)*.2
            for i in range(300):
                angle = tau*i/300
                f = dict(sid="A", lap=lap, s=3.6*i, t=duration*i/300, speed=130,
                         pos=[172*cos(angle), 0, 172*sin(angle)], fuel=45,
                         gas=70, brake=0, wheelKmh=[130]*4)
                call = stint.update(f, None)
                if call:
                    calls.append((lap, call))
        self.assertEqual(calls, [(6, "Темп упал на 6 десятых секунды. Возможен износ шин.")])
        self.assertIn("Possible tire wear", english.translate(calls[0][1]))
        self.assertIn("Можливий знос шин", ukrainian.translate(calls[0][1]))
        stint.select(dict(sid="A",stop=None,surface="wet"))
        self.assertFalse(stint.life.pace_times)

    def test_projection(self):
        for lap in range(2, 5):
            self.assertIsNone(self.drive(lap, 2*(lap-2))["remaining"])
        self.assertEqual(self.drive(5, 6), dict(laps=4, loss=6., remaining=2.))
        self.drive(6, 8)
        self.assertEqual(self.drive(7, 10)["remaining"], 0.)
        self.assertEqual(self.life.update(dict(sid="B", lap=8)),
                         dict(laps=0, loss=None, remaining=None))

    def test_no_trend(self):
        for lap, loss in enumerate((0, 1, 0, 0, 9, 1, 6), 2):
            self.assertIsNone(self.drive(lap, loss)["remaining"])

    def test_bad_data(self):
        self.drive(2, 0)
        for lap, fault in enumerate((dict(wheelKmh=None), dict(wheelKmh=[0]*4),
                                     dict(speed=0), dict(pos=None), dict(t=99),
                                     dict(wheelKmh=[float("nan")]*4)), 3):
            self.assertEqual(self.drive(lap, 1, fault), dict(laps=1, loss=None, remaining=None))
        self.assertEqual(self.drive(9, 1, dict(pitActive=True))["laps"], 0)


class AxleTests(TestCase):
    def setUp(self):
        self.life = TyreLife()
        self.life.update(dict(sid="A", lap=1, car=7))
        self.drive(2, 0)

    def drive(self, lap, loss, *, front=True, rear=True, slow=True, gap=False,
              unavailable=False, fuel=45, reverse=False):
        # Three independent braking and acceleration zones. Constant wheel
        # temperatures cannot account for either axle's performance.
        for i in range(300):
            if gap and 15 <= i <= 22:
                continue
            k = i % 100
            braking = 20 <= k < 35
            speed = 140-3.6*min(15, max(k-20, 0))*(1-loss/100)
            if k >= 40:
                speed = min(140, speed+(k-40)*1.5*(1-loss/100))
            a = tau*i/300*(-1 if reverse else 1)
            ratio = .96-(loss/100 if front else 0) if braking else 1.
            back = 1. if braking else 1.01+(loss/100 if rear else 0)
            wheels = [speed*ratio]*2+[speed*back]*2
            self.life.update(dict(
                sid="A", lap=lap, car=7, seq=lap*300+i, t=i/10*(1+loss*.003 if slow else 1),
                s=3.6*i, pos=[172*cos(a), 0, 172*sin(a)], speed=speed,
                gas=0 if braking else 100, brake=99 if braking else 0,
                wheelKmh=None if unavailable else wheels, capacity=100, fuel=fuel,
                tyres=[82]*4))
        # Complete this lap and begin the next. The first packet has no data.
        self.life.update(dict(sid="A", lap=lap+1, car=7))
        return self.life.condition

    def test_front_only_and_remaining_at_line(self):
        for lap in range(3, 6):
            c = self.drive(lap, 2*(lap-2), rear=False)
        self.assertEqual((c["confidence"], c["front"], c["rear"]), ("high", 96., 100.))
        self.assertEqual(c["remaining"], 2.)
        self.assertFalse(c["replace"])
        self.assertGreater(c["paceLossMs"], 0)
        self.life.service(dict(sid="A", lap=6))
        self.assertIsNone(self.life.condition["remaining"])
        self.assertEqual(self.life.condition["laps"], 0)

    def test_rear_plateau_requires_pace_loss(self):
        for slow in (False, True):
            self.setUp()
            for lap in range(3, 6):
                c = self.drive(lap, 9, front=False, slow=slow)
            self.assertEqual((c["front"], c["rear"]), (100., 91.))
            self.assertEqual(c["replace"], slow)
            self.assertIsNone(c["remaining"])
            self.life.update(dict(sid="A", lap=6, car=8))
            self.assertEqual(self.life.condition["laps"], 0)

    def test_missing_lap_slope_and_local_gaps(self):
        self.drive(3, 2)
        self.assertIsNone(self.drive(4, 4, unavailable=True)["front"])
        self.drive(5, 6)
        c = self.drive(6, 8)
        self.assertEqual(c["remaining"], 1.)
        c = self.drive(7, 10, gap=True)
        self.assertGreaterEqual(c["zones"], 3)
        self.assertNotEqual(c["confidence"], "high")
        self.assertIsNone(c["remaining"])
        self.assertFalse(c["replace"])

    def test_reject_unrelated_or_incompatible_samples(self):
        self.assertIsNone(self.drive(3, 9, fuel=20)["front"])
        self.assertIsNone(self.drive(4, 9, reverse=True)["rear"])
        self.drive(5, 0)
        self.assertEqual(self.drive(6, 10)["front"], 100.)
        self.life.update(dict(sid="A", lap=7, pitActive=True))
        self.assertEqual(self.life.condition["laps"], 0)


class StintTests(TestCase):
    def test_choice_is_scoped_to_session_and_stop(self):
        from stint import Stint
        model = Stint()
        f = dict(sid="first", lap=1)
        model.update(f, None)
        current = dict(sid="first", stop=None, front="RM", rear="RH")
        self.assertTrue(model.select(current))
        self.assertFalse(model.select(dict(current, front="tyre")))
        model.update(f, dict(id="box", active=True))
        self.assertEqual(model.snapshot()["front"], "unknown")
        self.assertFalse(model.select(current))
        self.assertTrue(model.select(dict(current, stop="box", front="same", rear="same")))
        self.assertEqual(model.snapshot()["rear"], "RH")
        model.update(dict(f, sid="second"), None)
        self.assertEqual(model.snapshot()["rear"], "unknown")

    def test_recommendation_is_not_repeated(self):
        from stint import Stint
        model = Stint()
        f = dict(sid="first", lap=1)
        model.update(f, None)
        model.life.update = lambda _: dict(remaining=2.5)
        self.assertIn("2 круга", model.update(f, None))
        self.assertIsNone(model.update(f, None))
        model.life.update = lambda _: dict(remaining=.7)
        self.assertIn("пит-стопе", model.update(f, None))
        self.assertIsNone(model.update(f, None))
