import math
import unittest
from unittest.mock import patch

import planner


def calculate(live=None, **kwargs):
    config = dict(laps=5, capacity=100, fuel=24.5, reserve=1, rate=5, pace=100,
                  front="RM", rear="RM", flow=1, pit=23, tyres=6)
    config.update(kwargs)
    return planner.calculate(dict(config=config, live=live or {}))


class PlannerTests(unittest.TestCase):
    def test_saving_is_not_an_assumed_plan(self):
        result = calculate(refuel=False)
        self.assertEqual((result["target"], result["save"]), (4.7, .3))
        self.assertEqual(result["plans"], [])
        self.assertIsNone(result["achieved"])
        self.assertTrue(calculate(dict(best_rate=4.6, samples=3))["achieved"])
        self.assertEqual(calculate(fuel=26)["plans"][0]["stops"], [])

    def test_scenario_ids_and_revision(self):
        cfg = dict(laps=8, capacity=41, fuel=41, rate=5, reserve=1, pace=100, pit=22,
                   flow=2, tyres=5, front="RM", rear="RM", min_stops=2,
                   required=["RH"], allowed=["RM", "RH"])
        live = dict(sid="sample", revision=4, source_seq=175, lap=1)
        r = planner.calculate(dict(config=cfg, live=live))
        self.assertEqual([p["plan_id"] for p in r["plans"]], list("ABC"))
        self.assertEqual(r["pit_window"], r["window"])
        self.assertEqual((r["sid"], r["revision"], r["source_seq"]), ("sample",4,175))
        for plan in r["plans"]:
            self.assertEqual(len(plan["stops"]), 2)
            self.assertIn("RH", [s["compound"] for s in plan["stops"]])
        with self.assertRaises(ValueError):
            planner.calculate(dict(config=cfg, live=dict(live, source_seq=-1)))

    def test_parallel_service(self):
        for parallel, seconds in ((False, 37), (True, 31)):
            plan = calculate(fuel=18, min_stops=1, service="tyres", parallel=parallel)["plans"][0]
            self.assertEqual((plan["loss"], plan["seconds"]), (seconds, 500+seconds))
            self.assertEqual(plan["stops"][0]["add"], 8)

    def test_full_tank_three_stints(self):
        result = calculate(laps=12, capacity=41, fuel=41, rate=10)
        self.assertEqual([s["lap"] for s in result["plans"][0]["stops"]], [4,8])
        self.assertEqual(result["window"], [4,4])
        self.assertFalse(calculate(laps=12, capacity=41, fuel=41, rate=10, close=7)["plans"])

    def test_time_scenarios_and_service_cost(self):
        config = dict(laps=None, duration=2400, fuel=100, rate=2)
        plans = calculate(**config, rule="leader")["plans"]
        self.assertEqual([(p["laps"], p["seconds"]) for p in plans], [(24,2400),(25,2500)])
        plan = calculate(**config, min_stops=1, pit=101)["plans"][0]
        self.assertEqual((plan["laps"],plan["seconds"]), (23,2401))

    def test_required_compound_and_confirmed_change(self):
        cfg = dict(allowed=["RM","RH"], required=["RH"], change=True, fuel=100)
        self.assertEqual(calculate(**cfg)["plans"][0]["stops"][0]["compound"],"RH")
        self.assertFalse(calculate(dict(stops=1), **cfg)["no_stop_allowed"])
        done = calculate(dict(used=["RM","RH"], changed=True, stops=1), **cfg)
        self.assertEqual(done["plans"][0]["stops"], [])
        mixed = calculate(front="RM", rear="RH", allowed=["RM","RH","RS"], change=True, fuel=100)
        self.assertEqual(mixed["plans"][0]["stops"][0]["compound"], "RS")

    def test_no_fictitious_refuelling_time(self):
        for fields in (dict(flow=None), dict(unit="%"), dict(pit=None)):
            r = calculate(**fields)
            self.assertFalse(r["ranked"])
            self.assertEqual(r["plans"][0]["stops"][0]["add"],1.5)
            self.assertIsNone(r["plans"][0]["seconds"])

    def test_fix01_and_live_rates(self):
        cfg = dict(laps=8, rate=5, multiplier=2)
        for live in (dict(lap=4,fuel=21.5), dict(lap=4,fraction=.15,fuel=20),
                     dict(lap=4,fraction=.15,fuel=20,rate=10,samples=3)):
            r = calculate(live, **cfg)
            self.assertEqual(r["balance"], -29.5)
            s = r["plans"][0]["stops"][0]
            self.assertEqual((s["lap"], s["add"], s["to"]), (5,29.5,31))
        self.assertEqual(calculate(dict(lap=4, fuel=21.5, previous=4), **cfg)["plans"][0]["stops"][0]["lap"],4)
        missed = calculate(dict(lap=4, passed=True, fuel=12), **cfg)
        self.assertFalse(missed["plans"])
        self.assertTrue(missed["urgent"])
        self.assertTrue(calculate(dict(lap=4, fuel=3), **cfg)["urgent"])
        self.assertFalse(calculate(dict(lap=8, fuel=3), **cfg)["plans"])
        self.assertIsNone(calculate(rate=0)["range"])

    def test_rejected_config_and_limited_search(self):
        for kwargs in (dict(rate=-1),dict(laps=1.5),dict(reserve=101),dict(duration=20),
                       dict(flow=math.nan),dict(allowed=["RH"]),dict(open=4,close=3),
                       dict(refuel=False,min_stops=1,service="refuel"),dict(parallel=1)):
            with self.subTest(kwargs=kwargs),self.assertRaises(ValueError):
                calculate(**kwargs)
        with patch("planner.MAX_STATES", 1):
            self.assertFalse(calculate()["complete"])
