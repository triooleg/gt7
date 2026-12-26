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
