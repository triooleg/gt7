"""Tyre reports are per set and never inferred from lap time alone."""
import unittest
from stint import Stint
from ukrainian import translate


class RadioTests(unittest.TestCase):
    def setUp(self):
        self.s = Stint()
        self.f = dict(lap=5, total=12, sid="test")
        self.s.update(self.f, None)
        self.c = self.s.life.condition
        self.c.update(confidence="high", zones=9, laps=4, front=94, rear=100, paceLossMs=500)
        self.s.life.update = lambda _: dict(remaining=None)

    def say(self, lap):
        return self.s.update(dict(self.f, lap=lap), None)

    def test_front_rear_and_pace(self):
        self.assertEqual(translate(self.say(5)), "Спереду менше зчеплення. Гальмуй раніше.")
        self.assertIsNone(self.say(5))
        self.c.update(rear=93)
        self.assertEqual(translate(self.say(6)), "Позаду менше зчеплення. Додавай газ плавніше.")
        self.assertEqual(translate(self.say(7)), "Темп знизився на п’ять десятих секунди.")
        self.assertIsNone(self.say(8))

    def test_forecast_and_last_lap(self):
        self.c.update(remaining=3.7)
        self.assertEqual(translate(self.say(5)), "Плануй заміну шин приблизно через 3 кола.")
        self.c.update(replace=True)
        self.assertIn("Заплануй заміну шин", translate(self.say(6)))
        self.assertIsNone(self.say(7))
        self.setUp()
        self.c.update(replace=True, remaining=.5)
        self.assertNotIn("пит", self.say(12) or "")

    def test_no_claim_from_pace_or_weak_evidence(self):
        self.c.update(front=100, rear=100, paceLossMs=4000)
        self.assertIsNone(self.say(5))
        self.c.update(confidence="medium", front=90, remaining=.5, replace=True)
        self.assertIsNone(self.say(6))
        self.c.update(confidence="high")
        before = self.s.snapshot()["revision"]
        self.s.select(dict(sid="test", stop=None, surface="wet"))
        self.assertGreater(self.s.snapshot()["revision"], before)
        self.assertIsNone(self.s.snapshot()["condition"]["front"])
        self.assertIsNone(self.say(7))
