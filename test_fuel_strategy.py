import unittest

from engineer import Engineer
from strategy import pit_window


class FuelStrategyTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        e = self.e = Engineer(self.calls.append, lambda *_: None, {"litres": True})
        e.sid, e.lap, e.now, e.tank = "race", 4, 0, 100
        e.burn.extend([10]*3)
        self.f = dict(total=8, capacity=100, fuel=21.5, speed=130, brake=0)
        e.prepare_fuel(self.f)

    def update(self, now=15, fuel=20, **kwargs):
        self.e.now = now
        self.e.fuel_update(dict(self.f, t=now, fuel=fuel, **kwargs))
        return self.e.plan

    def test_range_and_advance_notice(self):
        self.e.lap_length = 4000
        self.e.prepare_fuel(dict(self.f, fuel=36))
        self.update(fuel=34, s=600)
        text = self.calls[-1]["text"]
        self.assertIn("Запас на 3 круга", text)
        self.assertIn("Планируй заправку через два круга", text)
        self.assertEqual(self.e.range_call(10.999), " Запас меньше круга.")
        self.assertEqual(self.e.range_call(11), " Запас на 1 круг.")
        self.e.prepare_fuel(dict(self.f, fuel=81))
        self.update(now=40, fuel=79, s=600)
        self.assertIn("Запас на 7 кругов", self.calls[-1]["text"])
        self.assertNotIn("заправку", self.calls[-1]["text"])

    def test_one_instruction(self):
        self.e.lap_length = 4000
        p = self.update(s=600)
        self.assertEqual(len(self.calls), 1)
        self.assertNotIn("на этом круге", self.calls[0]["text"])
        self.assertIn("Боксы на следующем круге", self.calls[0]["text"])
        self.assertEqual(self.calls[0]["planVersion"], p["version"])
        self.assertEqual(p["source"], "distance")
        self.assertEqual((p["pit_lap"], p["target"], p["fill"]), (5, 31, 29.5))
        self.assertEqual((p["entry_fuel"], p["deficit"], p["balance"]), (1.5, 29.5, -29.5))

    def test_combined_service_revises_only_at_the_line_and_revokes_old_set(self):
        c = dict(sid="race", lap=4, setId=0, surface="dry", front=94, rear=97,
                 confidence="high", remaining=1.6, zones=3, laps=4)
        self.e.tyre_update(dict(self.f, t=4), c)
        self.assertEqual(self.e.plan["pit_lap"], 5)
        self.e.tyre_update(dict(self.f, t=0), c)
        self.assertEqual(self.e.plan["pit_lap"], 4)
        self.assertEqual(self.e.economy["line"]["distance"], 1)
        self.e.lap_length = 4000
        p = self.update(s=600)
        self.assertTrue(p["tyreCheck"])
        self.assertEqual((p["target"], p["entry_fuel"], p["fill"]), (41, 11.5, 29.5))
        self.e.tyre_update(dict(self.f, s=600, t=15, fuel=20), dict(c, setId=1))
        self.assertEqual(self.e.plan["pit_lap"], 5)
        self.assertGreater(self.e.plan["version"], p["version"])
        self.assertNotIn("tyreCheck", self.e.plan)

    def test_no_speculative_transit_or_late_refuel(self):
        for fuel, capacity, laps in [(91,100,5), (21.5,32,5), (21.5,100,1), (6,100,5)]:
            opts = (laps, fuel, 10, capacity, 1, {})
            self.assertEqual(pit_window(*opts, grip=1), pit_window(*opts))
        self.assertEqual(pit_window(8, 11, 10, 100, 1, {}, grip=3)["pit_lap"], 1)

    def test_line_and_confirmed_threat(self):
        p = self.update()
        self.assertEqual((p["source"], p["stamp"], p["pit_lap"]), ("line", 0, 5))
        self.assertNotIn("на этом круге", self.calls[0]["text"])
        self.update(16, 9)
        changed = self.update(17, 9)
        self.assertGreater(changed["version"], p["version"])
        self.assertEqual(changed["pit_lap"], 4)

    def test_profile(self):
        self.e.reference = [dict(s=i*100, fuel=40-i*.5) for i in range(11)]
        self.e.lap_length = 1000
        p = self.update(match=155, s=160, fuel=19.95)
        self.assertEqual(p["source"], "profile")
        self.assertAlmostEqual(p["deficit"], 29.5)

    def test_service(self):
        old = self.e.plan["version"]
        self.e.reason = "refuel"
        self.assertIsNone(self.update(15, 50))
        p = self.update(16, 60)
        self.assertIsNone(p)
        p = self.update(17, 60)
        self.assertGreater(p["version"], old)
        self.assertEqual(p["balance"], 9)
        self.assertIsNone(p["pit_lap"])

    def test_percent(self):
        self.e.profile.clear()
        self.e.tank = self.f["capacity"] = 50
        self.e.prepare_fuel(self.f)
        p = self.update()
        self.assertEqual(p["balance_pct"], -58)
        self.assertNotIn("литр", self.calls[0]["text"])

    def test_boundaries(self):
        def plan(laps, fuel, rate=10):
            return pit_window(laps, fuel, rate, 100, 1, {}, lap=4)
        self.assertEqual(plan(1, 0)["status"], "save")
        self.assertIsNone(plan(1, 0)["pit_lap"])
        self.assertTrue(plan(2, 0)["urgent"])
        self.assertEqual(plan(2, 21)["balance"], 0)
        self.assertIsNone(plan(2, 21)["pit_lap"])
        self.assertIsNone(plan(2, 10, 0))
        self.assertEqual(plan(15, 21)["target"], 100)
        self.assertEqual(plan(15, 21)["fill"], 99)
        self.assertEqual(plan(15, 21)["reason"], "multiple")
        self.assertIsNone(plan(None, 7)["balance"])
