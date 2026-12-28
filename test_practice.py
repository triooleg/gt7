import unittest
from copy import deepcopy

import corner_advice
from test_corner_advice import history
from ukrainian import translate


def laps():
    reports = history(brake_m=127, min_kmh=85, exit_kmh=114)
    for i, report in enumerate(reports):
        report.update(sid='race', surface='dry')
        row = report["rows"][0]
        row.update(kind="corner", ms=5300, loss_ms=300)
        row["ref"].update(entry_gear=3, entry_kmh=120)
        report["rows"] += [dict(deepcopy(row), n=2, ms=5100, loss_ms=100),
                           dict(deepcopy(row), n=3, ms=7000 if i == 2 else 5010,
                                loss_ms=2000 if i == 2 else 10)]
    return reports


class PracticeTests(unittest.TestCase):
    def test_carry_speed_until_next_bend(self):
        reports = laps()
        for report in reports:
            row = report["rows"][0]
            row["actual"].update(brake_m=120, min_kmh=90)
            row["loss_ms"] = -40
            report["rows"][1:1] = [dict(kind="straight", ms=1100, loss_ms=100,
                                             start_m=x, end_m=x+50) for x in (260, 310)]
        selected = corner_advice.advise(reports)
        self.assertEqual((selected[0]["code"], selected[0]["pair_loss_ms"]), ("exit_focus", 160))
        self.assertEqual(reports[-1]["practice"]["pair_ms"], 7500)
        self.assertEqual(translate(selected[0]["advice"]), "Збережи швидкість на виході.")
        reports[-1]["rows"][2]["reason"] = "gap"
        corner_advice.advise(reports)
        self.assertNotIn("pair_ms", row)
        self.assertNotIn("code", row)

    def test_stable_over_outlier(self):
        reports = laps()
        corner_advice.advise(reports)
        goal = reports[-1]["practice"]
        self.assertEqual((goal["n"], goal["median_ms"], goal["spread_ms"]), (1, 300, 0))
        self.assertEqual((goal["gear"], goal["speed"]), (3, 120))
        self.assertEqual((goal["source"],goal["lid"]), ("base","2"))
        self.assertIsNone(goal["pair_ms"])  # Next segment is another turn.
        self.assertEqual(goal["code"],"brake_earlier")
        self.assertEqual(reports[-1]["rows"][1]["practice_stats"]["median_ms"],100)

    def test_incompatible_and_missing_samples(self):
        for patch in [dict(reason="gap"),dict(reason="pit"),dict(surface="wet"),
                      dict(input="wheel"),dict(lid="2"),dict(reference="other")]:
            reports = laps()
            reports[1].update(patch)
            corner_advice.advise(reports)
            self.assertIsNone(reports[-1]["practice"])

    def test_apex_and_unknown_gear(self):
        reports = laps()
        for report in reports:
            row = report["rows"][0]
            row["ref"].update(min_m=154)
            row["actual"].update(brake_m=120,exit_kmh=120,min_m=156)
            row["ref"].pop("entry_gear")
        corner_advice.advise(reports)
        goal = reports[-1]["practice"]
        self.assertEqual(goal["code"], "apex")
        self.assertIsNone(goal["gear"])
        self.assertIsNone(goal["speed"])
        self.assertEqual(translate(goal["advice"]), "Зберігай швидкість в апексі.")
        for report in reports:
            row = report["rows"][0]
            row["actual"]["pad"] = dict(lift_m=98)
            row["ref"]["pad"] = dict(lift_m=109)
        corner_advice.advise(reports)
        self.assertEqual(reports[-1]["practice"]["code"], "early_lift")
        self.assertEqual(translate(reports[-1]["practice"]["advice"]), "Звір точку скидання газу.")
