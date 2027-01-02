import unittest
import json

from corners import loss_ms, review
import test_optimal as fixture


class CornerTests(unittest.TestCase):
    def setUp(self):
        store = fixture.OptimalTests()
        store.setUp()
        self.addCleanup(store.doCleanups)
        self.insert, self.path = store.insert, store.path
        self.guide = fixture.profile(3)
        self.insert(fixture.lap(1, [360]*3))

    def test_loose_contact_masks_one_corner_but_not_the_lap(self):
        rows = fixture.lap(2, [360]*3)
        rows[145].update(offTrack=True, tech={"review":{"off":False}})
        self.insert(rows)
        for current, reference in ((2,1),(1,2)):
            guide = dict(self.guide, reference=f"lap{reference}")
            result = review(self.path, f"lap{current}", guide)
            self.assertIsNone(result["reason"])
            turns = [r for r in result["rows"] if r["kind"] == "corner"]
            self.assertEqual([r["reason"] for r in turns], ["gap", None, None])
        for n, tech in ((3, {}), (4, {"review":{"off":True}})):
            rows = fixture.lap(n, [360]*3)
            rows[145].update(offTrack=True, tech=tech)
            self.insert(rows)
            self.assertEqual(review(self.path, f"lap{n}", self.guide)["reason"], "projection")

    def test_burst_checked_to_end_before_using_projection(self):
        for lap in (2, 3, 4):
            rows = fixture.lap(lap, [360]*3)
            for i, f in enumerate(rows):
                f["t"] = (i//2)*2/60
            if lap != 2:
                rows[-1]["t"] -= 1
            if lap == 4:
                rows[500]["pitActive"] = True
            self.insert(rows)
        self.assertTrue(review(self.path, "lap2", self.guide)["rows"])
        for lap in (3, 4):
            self.assertEqual(review(self.path, f"lap{lap}", self.guide)["reason"], "projection")

    def test_phase_losses(self):
        import os
        from unittest.mock import patch
        from lap_dashboard import lap_forecast
        self.assertIsNone(lap_forecast([1000]*5))
        self.assertEqual(lap_forecast([1000,1000,1000,1100,1100,1100])["errorMs"],100)
        from corners import phase_losses
        self.assertEqual(phase_losses(100,280,200,510),
                         dict(entry=180,middle=-80,exit=310,remainder=0))
        with patch.dict(os.environ, GT7_EXT="1"):
            self.insert(fixture.lap(2,[380,350,370]))
            reference = fixture.lap(3,[360]*3)
            for sample in reference:
                sample["speed"] = 65+abs(sample["t"]%6 - 3)
            self.insert(reference)
            self.guide["reference"] = "lap3"
            for point in self.guide["path"]:
                point[5] = 65+abs(point[3]%6 - 3)
            rows = review(self.path,"lap2",self.guide)["rows"]
            parts = [r for r in rows if r.get("phases")]
            self.assertTrue(parts)
            for row in parts:
                self.assertEqual(sum(row["phases"].values()),row["loss_ms"])

    def test_entry_gear_is_measured_not_interpolated(self):
        for i, gear in enumerate(["3", "N", 0, 12], 2):
            self.insert([dict(p,gear=gear) for p in fixture.lap(i,[360]*3)])
            rows = review(self.path, f"lap{i}", self.guide)["rows"]
            row = next(r for r in rows if r["n"] == 1)
            self.assertIsNone(row["ref"]["entry_gear"])
            self.assertEqual(row["actual"]["entry_gear"], 3 if gear == "3" else None)

    def test_constant_and_changing_delta(self):
        self.assertEqual(loss_ms(200, 524), 324)
        self.assertEqual(loss_ms(810, 810), 0)
        self.assertEqual(loss_ms(350, -150), -500)

    def test_two_modes_and_crossings(self):
        self.insert(fixture.lap(2, [330, 390, 360]))
        self.insert(fixture.lap(3, [380, 330, 360]))
        guide = self.guide
        ideal = fixture.build(self.path, guide)
        previous = json.dumps([guide, ideal])
        for plan, total in ((None, 18000), (ideal, 17000)):
            result = review(self.path, "lap2", guide, plan)
            rows = result["rows"]
            self.assertEqual((rows[0]["start_m"], rows[-1]["end_m"]), (0, round(guide["length"], 3)))
            self.assertTrue(all(a["end_m"] == b["start_m"] for a,b in zip(rows, rows[1:])))
            self.assertEqual(sum(r["loss_ms"] for r in rows), 18000-total)
            self.assertEqual(sum(r["ms"] for r in rows), 18000)
            self.assertEqual(sum(r["ref_ms"] for r in rows), total)
            second = next(r for r in rows if r["n"] == 2)
            self.assertAlmostEqual(second["actual"]["brake_m"], 150, delta=.4)
            self.assertAlmostEqual(second["actual"]["gas_m"], 168, delta=.4)
            self.assertEqual(second["source"], "lap3" if plan else "lap1")
            self.assertIsNone(second["actual"]["slip"])
            for key in ("actual", "ref"):
                self.assertIsNone(second[key]["pad"]["release_ms"])  # Brake tops out at 70%.
                self.assertLessEqual(len(second[key]["pad"]["trace"]), 80)
        self.assertEqual(previous, json.dumps([guide, ideal]))
        guide["version"] = "changed"
        self.assertNotEqual(review(self.path, "lap2", guide, ideal)["config"], result["config"])

    def test_short_divergence_only_excludes_affected_section(self):
        from optimal import _trace
        import sqlite3
        from contextlib import closing
        from math import dist
        rows = fixture.lap(2, [360]*3)
        for i in range(80, 161):
            rows[i]["pos"][1] = max(0, 10 - abs(i-120)*.25)
            rows[i]["speed"] = dist(rows[i]["pos"], rows[i-1]["pos"]) * 216
        self.insert(rows)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertIsNone(_trace(db, self.guide, "lap2", "test", 2, 18000))
        result = review(self.path, "lap2", self.guide)
        self.assertIsNone(result["reason"])
        turns = [r for r in result["rows"] if r["kind"] == "corner"]
        self.assertEqual([r["reason"] for r in turns], ["gap", None, None])
        self.assertEqual(turns[0]["quality"], 0)
        self.assertIsNone(turns[0]["actual"]["pad"])
        for i, row in enumerate(rows):
            row.update(lap=3, lid="lap3")
            row["pos"][1] = max(0, 16 - abs(i-120)*.22)
            if i:
                row["speed"] = dist(row["pos"], rows[i-1]["pos"]) * 216
        self.insert(rows)
        self.assertEqual(review(self.path, "lap3", self.guide)["reason"], "projection")

    def test_gap_pit_and_reverse(self):
        rows = fixture.lap(2, [360]*3)
        del rows[100]
        self.insert(rows)
        report = review(self.path, "lap2", self.guide)
        self.assertTrue(any(row["reason"] == "gap" and row["quality"] == 0 for row in report["rows"]))
        self.insert(fixture.lap(3, [360]*3), reason="pit")
        self.assertEqual(review(self.path,"lap3",self.guide)["reason"], "pit")
        reverse = fixture.lap(4,[360]*3)
        reverse[150]["gear"] = "R"
        self.insert(reverse)
        self.assertEqual(review(self.path,"lap4",self.guide)["reason"], "reverse")
        traffic = fixture.lap(5,[360]*3)
        traffic[140]["trafficConfirmed"] = True
        self.insert(traffic)
        self.assertEqual(review(self.path,"lap5",self.guide)["reason"], "traffic")

    def test_guide_marks_are_not_pedal_measurements(self):
        self.guide["reference"] = "offline"
        report = review(self.path, "lap1", self.guide)
        zone = next(r for r in report["rows"] if r["n"] == 1)
        self.assertIsNone(zone["ref"]["pad"])
        self.assertEqual(zone["ref"]["brake_m"], 30)
        self.assertIsNotNone(zone["actual"]["pad"])

    def test_fast_corner_without_pedals(self):
        # An unmarked bend in a long gap between two braking zones.
        self.guide["zones"].pop(1)
        for p in self.guide["path"]:
            if 135 < p[4] < 160:
                p[5] = 105
        report = review(self.path, "lap1", self.guide)
        self.assertTrue(any(row["kind"] == "fast" for row in report["rows"]))
        self.assertEqual(sum(r["ms"] for r in report["rows"]), 18000)

    def test_no_double_count_in_complex(self):
        self.guide["zones"][0]["end"] = 7
        self.guide["zones"][1]["start"] = 5
        report = review(self.path, "lap1", self.guide)
        self.assertEqual(sum(r["ms"] for r in report["rows"]), 18000)
        self.assertTrue(all(r["loss_ms"] == 0 for r in report["rows"]))
