import os
from unittest import TestCase
from unittest.mock import patch

import test_pitstop
from test_planner import calculate


class Projection(TestCase):
    def setUp(self):
        env = patch.dict(os.environ, GT7_EXT="1")
        env.start()
        self.addCleanup(env.stop)

    def test_budget(self):
        r = calculate(dict(rate=3, samples=3, pace=80, paceSpread=.4), laps=4, fuel=11, multiplier=8)
        x = r["projection"]
        self.assertEqual((x["required"],x["deficit"],x["savePct"]), (13,2,16.67))
        self.assertEqual(r["plans"][0]["fuelAtFinish"],1)
        self.assertAlmostEqual(r["plans"][0]["timeRange"][1], r["plans"][0]["seconds"]+1.6)
        self.assertEqual(calculate(rate=0)["projection"]["savePct"], 0)
        self.assertIsNone(calculate()["plans"][0]["timeRange"])
        self.assertEqual(calculate(laps=24)["plans"][0]["laps"],24)
        self.assertEqual(calculate(laps=None,duration=2700,rule="leader",rate=1,fuel=100)
                         ["projection"]["laps"],[27,28])
        self.assertEqual(calculate(laps=4, rate=3, fuel=11, refuel=False)["reason"], "fuel")

    def test_single_visit(self):
        cfg = dict(laps=4, fuel=16, rate=9, min_stops=1, close=1, service="tyres")
        stop = calculate(**cfg)["plans"][0]["stops"][0]
        self.assertEqual((stop["add"],stop["to"]), (21,28))
        complete = calculate(**cfg, pitCost="total")
        self.assertEqual(complete["plans"][0]["loss"],23)
        observed = calculate(dict(measuredFlow=3), **cfg, flow=None, parallel=True)
        self.assertEqual(observed["plans"][0]["loss"],30)
        self.assertEqual(observed["projection"]["flowSource"],"observed")

    def test_learning(self):
        for stable in (False, True):
            sim = test_pitstop.PitTests()
            sim.setUp()
            sim.enter()
            sim.feed(120,speed=0, fuel=7)
            for i in range(120):
                sim.feed(fuel=7+(i+1)/20 if stable else (12 if i>=60 else 7))
            done = sim.feed(90,speed=90)[-1]
            self.assertTrue(done["done"])
            self.assertEqual(done["entryLevel"],7)
            self.assertEqual(done["measuredFlow"],3 if stable else None)
