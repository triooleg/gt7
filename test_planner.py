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
    def test_grip_aligns_service_with_reserve_and_rules(self):
        c = dict(sid="test", lap=5, setId=0, surface="dry", front=95, rear=97,
                 remaining=2.7, confidence="high", laps=4, zones=4, replace=False)
        live = dict(sid="test", lap=5, condition=c)
        r = calculate(live, laps=12, fuel=32, parallel=True)
        self.assertEqual(r["window"], [5, 6])
        plan = r["plans"][0]
        self.assertTrue(plan["tyreCheck"])
        self.assertEqual(plan["loss"], 32)
        self.assertEqual(len(plan["stops"]), 1)
        stop = plan["stops"][0]
        self.assertEqual((stop["lap"], stop["compound"], stop["add"], stop["to"]), (6, "RM", 9, 31))
        changes = calculate(live, laps=12, fuel=32, allowed=["RM","RH"], required=["RH"])
        self.assertEqual(changes["plans"][0]["stops"][0]["compound"], "RH")
        mixed = calculate(live, laps=12, fuel=32, allowed=["RM","RH"], rear="RH")
        self.assertEqual(mixed["plans"][0]["stops"][0]["compound"], "unknown")
        # Any of these invalidations restores the ordinary fuel window.
        for invalid in (dict(sid="x"), dict(lap=4), dict(remaining=12),
                        dict(laps=2), dict(zones=2), dict(front=99), dict(confidence="medium")):
            with self.subTest(invalid=invalid):
                p = calculate(dict(live, condition=dict(c, **invalid)), laps=12, fuel=32)["plans"][0]
                self.assertEqual(p["stops"][0]["lap"], 10)
                self.assertIsNone(p["stops"][0]["compound"])
        for config in (dict(open=7), dict(capacity=26, fuel=26), dict(weather="wet")):
            fallback = calculate(live, **dict(dict(laps=12, fuel=32), **config))["plans"][0]
            self.assertEqual(len(fallback["stops"]), 1)
            self.assertIsNone(fallback["stops"][0]["compound"])

    def test_grip_separate_stop_and_last_lap(self):
        c = dict(sid="test", lap=5, setId=0, surface="dry", front=90, rear=97,
                 remaining=1., confidence="high", laps=4, zones=4, replace=False, paceLossMs=2000)
        def schedule(**kw):
            return calculate(dict(sid="test", lap=c["lap"], condition=c, **kw),
                             laps=12, fuel=100)["plans"][0]["stops"]
        self.assertFalse(schedule())
        c.update(paceLossMs=5000)
        self.assertEqual(schedule()[0]["lap"], 5)
        c.update(remaining=None, replace=True, paceLossMs=2000)
        self.assertEqual(schedule(passed=True)[0]["lap"], 6)
        c.update(lap=12)
        self.assertFalse(schedule())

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


def history(cost=None, count=10, slope=.4, last_slope=None):
    rows = [[segment, age, 100 + age * (last_slope if segment == 2 and last_slope is not None else slope), 5]
            for segment in (0, 1, 2) for age in range(count)]
    if cost is not None:
        rows.extend([[3, age, 100 + age*slope + cost, 4] for age in range(count)])
    return dict(compound="RM", weather="dry", rows=rows)


class PaceCostTests(unittest.TestCase):
    def track(self, data=None, **kw):
        live = dict(age=0, weather="dry", history=data)
        return calculate(live, laps=10, fuel=41, flow=10, pit=19, pace_model=True, **kw)

    def test_ten_laps_and_saving_price(self):
        for cost, gain in ((.8, 12), (2.5, -5)):
            r = self.track(history(cost))
            p = r["plans"][0]
            self.assertEqual(p["loss"], 20)
            self.assertAlmostEqual(p["costs"]["gain"], gain)
            self.assertAlmostEqual(p["costs"]["saving"], 10*cost)
            self.assertEqual(p["costs"]["threshold"], 2)
            self.assertAlmostEqual(p["seconds"], 1038)
            self.assertEqual(p["costs"]["model"], "observed")
            self.assertTrue(p["costs"]["close"])
            self.assertLess(r["validation"]["error"], r["validation"]["baseline"])

    def test_baseline_and_cost_limit(self):
        r = self.track()
        p = r["plans"][0]
        self.assertEqual(p["seconds"], 1020)
        self.assertEqual(p["costs"]["model"], "constant")
        self.assertEqual(p["costs"]["threshold"], 2)
        self.assertIsNone(p["costs"]["saving"])
        self.assertIsNone(p["costs"]["gain"])
        self.assertNotIn("costs", calculate()["plans"][0])
        self.assertIsNone(self.track(history(.8), min_stops=1)["plans"][0]["costs"]["gain"])
        with patch("planner.MAX_STATES", 1):
            self.assertFalse(self.track(history(.8))["complete"])

    def test_held_out_and_extrapolation(self):
        short = self.track(history(count=6))
        self.assertEqual(short["plans"][0]["costs"]["model"], "constant")
        bad = self.track(history(last_slope=0))
        self.assertGreater(bad["validation"]["error"], bad["validation"]["baseline"])
        self.assertEqual(bad["plans"][0]["seconds"], 1020)
        for data in [dict(history(), weather="wet"), dict(history(), compound="RH"),
                     history(count=1), dict(history(), rows=history()["rows"][:10])]:
            self.assertEqual(self.track(data)["plans"][0]["seconds"], 1020)
        r = calculate(dict(age=0, weather="dry", history=history(count=3)), laps=3, fuel=50, pace_model=True)
        self.assertEqual(r["plans"][0]["costs"]["model"], "observed")

    def test_two_stints_and_speech_languages(self):
        from radio import LINES
        from ukrainian import translate
        h = history(count=3)
        h["rows"] = h["rows"][:6]
        r = calculate(dict(age=0, weather="dry", history=h), laps=3, fuel=30, pace_model=True)
        self.assertEqual(r["validation"]["stints"], 2)
        self.assertEqual(r["validation"]["held"], 3)
        self.assertEqual(r["plans"][0]["costs"]["model"], "observed")
        h["rows"].pop()
        short = calculate(dict(age=0, weather="dry", history=h), laps=3, fuel=30, pace_model=True)
        self.assertEqual(short["plans"][0]["costs"]["model"], "constant")
        for key in ("paceeco","pacepit"):
            self.assertTrue(translate(LINES[key]).startswith("За прогнозом"))

    def test_no_reset_without_replacement(self):
        r = self.track(history())
        self.assertTrue(all(abs(p["costs"]["drift"]-18)<1e-6 for p in r["plans"]))
        self.assertTrue(all(p["stops"][0]["compound"] is None for p in r["plans"]))
        changed = self.track(history(), min_stops=1, service="tyres")
        self.assertLess(changed["plans"][0]["costs"]["drift"], 18)
        self.assertEqual(changed["plans"][0]["loss"], 26)
        timed = calculate(dict(age=0, weather="dry", history=history()), laps=None,
                          duration=250, rule="leader", fuel=100, pace_model=True)
        self.assertFalse(any(p["costs"]["close"] for p in timed["plans"]))
