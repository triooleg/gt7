import unittest
from collections import deque

from engineer import Engineer
from strategy import economy_budget
from radio import LINES
from ukrainian import translate


class Economy(unittest.TestCase):
    def test_budget(self):
        a = economy_budget(21., 1., 5., [8, 4.5, 4, 4.5, 4.6, 4.4])
        self.assertEqual((a["target"], a["rate"], a["samples"]), (4, 4.5, 5))
        self.assertAlmostEqual(a["saving"], 1/9)
        self.assertAlmostEqual(a["target"] - 3.9, .1)
        self.assertEqual(a["projected"], -1.5)
        self.assertEqual(economy_budget(21., 1., 2.5, [4.5])["target"], 8)
        self.assertTrue(economy_budget(21., 1., 5., [4.5])["risk"])
        self.assertEqual(economy_budget(0.5, 1, 5, [4])["target"], 0.)
        self.assertIsNone(economy_budget(1, 1, 0, [4]))
        self.assertIsNone(economy_budget(1, 1, None, [4]))
        self.assertIsNone(economy_budget(1, 1, 2, [0]))

    def test_clean_only(self):
        e = Engineer(lambda *_: None, lambda *_: None, {})
        e.sid, e.lap, e.lid, e.now, e.tank = "race", 4, "x", 100, 50
        e.start, e.s, e.fuel0, e.prev = 0, 200, 25, {"last": 96000}
        f = dict(lap=5, fuel=21., total=8, capacity=50, last=100000)
        e.burn = deque([4.5], maxlen=5)
        for reason in ("pit","refuel","pause","jump","gap"):
            e.reason = reason
            e.close_lap(f)
            self.assertEqual(list(e.burn), [4.5])
        e.points = []
        e.reason = ""
        e.close_lap(f)
        e.start_lap(f, False)
        self.assertEqual(e.economy["lastLap"], 4)
        self.assertEqual(e.economy["actual"], 4.)
        self.assertEqual(e.economy["rate"], 4.25)
        e.start, e.s, e.prev = 0, 200, f
        e.close_lap(dict(f, lap=6))
        e.start_lap(dict(f, lap=6), False)
        self.assertIsNone(e.economy)
        self.assertTrue(e.constant_fuel)

    def test_voice(self):
        for key in ("ecopre", "ecorisk", "ecogood", "ecoover", "ecook"):
            self.assertNotIn("литр", LINES[key])
            spoken = translate(LINES[key])
            self.assertNotEqual(spoken, LINES[key])
            self.assertNotIn("літр", spoken)
        self.assertIn("Попередньо", translate(LINES["ecopre"]))
