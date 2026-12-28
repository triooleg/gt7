"""Corner advice uses synthetic, independent lap reports."""
from copy import deepcopy
import unittest

from corner_advice import advise, LINES


def history(count=3, **observations):
    ref = dict(brake_m=120, min_kmh=90, gas_m=200, exit_kmh=120, apex_ms=2500,
               lift=False, slip=False)
    row = dict(n=1, quality=1, source="base", start_m=100, end_m=260, loss_ms=320,
               ref=ref, actual=dict(ref, **observations))
    return [dict(lid=str(i), reference="base", config="track", quality=1,
                 rows=[deepcopy(row)]) for i in range(count)]


def codes(reports):
    return [r["code"] for r in advise(reports)]


class CornerAdviceTests(unittest.TestCase):
    def test_winning_chain_does_not_trigger_isolated_correction(self):
        reports = history(brake_m=127, min_kmh=85, exit_kmh=114)
        for report in reports:
            report["rows"][0].update(chain_first=1, chain_last=2, chain_loss_ms=300)
        self.assertTrue(codes(reports))
        for loss in (-100, None, 40):
            reports[-1]["rows"][0]["chain_loss_ms"] = loss
            self.assertEqual(codes(reports), [])

    def test_line_phases_and_conflicts(self):
        from ukrainian import translate
        for phase in ("entry", "exit"):
            for sign, side in ((1, "left"), (-1, "right")):
                field = phase+"_line_m"
                reports = history(exit_kmh=114)
                for report in reports:
                    report["surface"] = "dry"
                    row = report["rows"][0]
                    row["kind"] = "corner"
                    row["ref"][field] = [0]*3
                    row["actual"][field] = [sign*1.8]*3
                code = "line_"+phase+"_"+side
                self.assertEqual(codes(reports), [code])
                self.assertIn("лівіше" if sign > 0 else "правіше", translate(LINES[code]))
                row["actual"]["line_m"] = [-sign*1.5]*3
                row["ref"]["line_m"] = [0]*3
                self.assertFalse(codes(reports))

    def test_consistent_lateral_error_only(self):
        from ukrainian import translate
        for sign, expected in ((1, "line_left"), (-1, "line_right")):
            reports = history(exit_kmh=114, line_m=[sign*1.6]*3)
            for report in reports:
                report.update(surface="dry")
                row = report["rows"][0]
                row["kind"] = "corner"
                row["ref"]["line_m"] = [0]*3
            self.assertEqual(codes(reports), [expected])
            self.assertIn("апексі", translate(LINES[expected]))
            for r in reports:
                r["surface"] = "wet"
            self.assertEqual(codes(reports), [])
            for r in reports:
                r["surface"] = "dry"
            row["actual"]["line_m"][0] = 0
            self.assertEqual(codes(reports), [])

    def test_measurement_requires_valid_segment_but_not_three_laps(self):
        reports = history(1, brake_m=129, exit_kmh=112)
        row = reports[0]["rows"][0]
        self.assertEqual(advise(reports), [])
        self.assertEqual(row["delta"]["brake_m"], 9)
        self.assertEqual(row["delta"]["exit_kmh"], -8)
        self.assertNotIn("offset_m", row["delta"])
        row["reason"] = "traffic"
        advise(reports)
        self.assertNotIn("delta", row)

    def test_three_passes_without_retroactive_change(self):
        reports = history(brake_m=127, min_kmh=85, exit_kmh=114)
        self.assertEqual(advise([]), [])
        self.assertEqual(advise(reports[:2]), [])
        self.assertEqual(reports[1]["rows"][0]["confirmations"], 2)
        before = deepcopy(reports)
        self.assertEqual(codes(reports), ["brake_earlier"])
        self.assertEqual(reports[:-1], before[:-1])
        row = reports[-1]["rows"][0]
        self.assertIn("120 м", row["advice"])
        self.assertEqual(row["actual"], before[-1]["rows"][0]["actual"])
        row["actual"]["exit_kmh"] = 120
        self.assertEqual(advise(reports), [])
        self.assertNotIn("advice", row)
        self.assertNotIn("target_m", row)

    def test_early_brake_requires_pre_apex_loss_and_reserve(self):
        reports = history(brake_m=113, apex_ms=2600)
        self.assertEqual(codes(reports), ["brake_later"])
        reports[0]["rows"][0]["actual"]["apex_ms"] = 2400
        self.assertEqual(codes(reports), [])
        reports[0]["rows"][0]["actual"].update(apex_ms=2600, brake_m=104)
        self.assertEqual(codes(reports), [])

    def test_no_target_if_scattered(self):
        reports = history(gas_m=210, exit_kmh=116)
        reports[1]["rows"][0]["actual"]["gas_m"] = 216
        self.assertEqual(codes(reports), ["gas_earlier"])
        self.assertNotIn("target_m", reports[-1]["rows"][0])

    def test_wheel_evidence(self):
        for slip, lift, expected in [(True, False, []), (True, True, ["gas_smooth"]),
                                     (False, False, ["gas_earlier"])]:
            self.assertEqual(codes(history(gas_m=210, exit_kmh=114, slip=slip, lift=lift)), expected)
        for slip in (False, None):
            self.assertEqual(codes(history(slip=slip, lift=True, exit_kmh=114)), [])
            self.assertEqual(codes(history(slip=slip, lift=True, gas_m=210, exit_kmh=114)), [])

    def test_conflicting_observations(self):
        reports = history(brake_m=127, min_kmh=85, exit_kmh=114, gas_m=210)
        self.assertEqual(advise(reports), [])
        self.assertEqual(reports[-1]["rows"][0]["loss_ms"], 320)

    def test_incompatible_series(self):
        for change in (dict(config="reverse"), dict(mode="speed"), dict(reference="other"),
                       dict(sid="other"), dict(reason="gap"), dict(quality=0), dict(lid="2")):
            reports = history(gas_m=210, exit_kmh=116)
            reports[1].update(change)
            self.assertEqual(advise(reports), [], change)
        for change in (dict(source="other"), dict(n=None), dict(quality=.5), dict(reason="traffic"),
                       dict(reason="pit"), dict(reason="projection"), dict(loss_ms=-10),
                       dict(reason="gap"), dict(loss_ms=float("nan")), dict(start_m=99)):
            reports = history(gas_m=210, exit_kmh=116)
            reports[1]["rows"][0].update(change)
            self.assertEqual(advise(reports), [], change)

    def test_repeatability_and_median(self):
        reports = history(gas_m=210, exit_kmh=116)
        reports[1]["rows"][0]["actual"]["gas_m"] = 202
        self.assertEqual(advise(reports), [])
        reports[1]["rows"][0]["actual"]["gas_m"] = 210
        for report, loss in zip(reports, [149, 149, 500]):
            report["rows"][0]["loss_ms"] = loss
        self.assertEqual(advise(reports), [])

    def test_better_result_after_advice(self):
        reports = history(4, gas_m=210, exit_kmh=116)
        self.assertEqual(codes(reports[:3]), ["gas_earlier"])
        reports[-1]["rows"][0]["loss_ms"] = 220
        self.assertEqual(advise(reports), [])

    def test_top_two_weighted_by_quality_and_frequency(self):
        reports = history(5, gas_m=210, exit_kmh=116)
        for i, report in enumerate(reports):
            for n, loss, quality in ((None, 1200, 1), (2, 420, .65), (3, 400, 1), (4, 450, 1)):
                row = deepcopy(report["rows"][0])
                row.update(n=n, loss_ms=loss, quality=quality)
                if n == 4 and i < 2:
                    row["actual"]["exit_kmh"] = 120
                report["rows"].append(row)
        selected = advise(reports)
        self.assertEqual([r["n"] for r in selected], [3, 1])
        self.assertEqual(sum("code" in r for r in reports[-1]["rows"]), 2)
        self.assertTrue(all(r["advice"].startswith(LINES[r["code"]]) for r in selected))


def pedal_history(count=3, loss=320, *, actual=None, **metrics):
    reports = history(count, **metrics)
    for report in reports:
        report.update(input="sticks", surface="dry")
        row = report["rows"][0]
        row["loss_ms"] = loss
        ref = dict(rise_ms=410, release_ms=320, lifts=0, overlap_ms=160,
                   delay_ms=-160, brake_m=120, gas_m=200)
        row["ref"]["pad"] = ref
        row["actual"]["pad"] = {**ref, **(actual or {})}
    return reports


class PedalAdviceTests(unittest.TestCase):
    def test_late_release_requires_both_thresholds(self):
        reports = pedal_history(actual=dict(taper_m=152, release_m=168), min_kmh=84, exit_kmh=114)
        for report in reports:
            report["rows"][0]["ref"]["pad"].update(taper_m=144, release_m=160)
        self.assertEqual(codes(reports), ["release_earlier"])
        reports[1]["rows"][0]["actual"]["pad"]["taper_m"] = None
        self.assertEqual(codes(reports), [])

    def test_actual_minus_reference_and_count(self):
        reports = pedal_history(5, actual=dict(release_ms=170, delay_ms=90, rise_ms=None,
                                                brake_m=118.6, gas_m=204, overlap_ms=0),
                                  min_kmh=85, exit_kmh=110)
        for i in range(1, 6):
            goals = advise(reports[:i])
            row = reports[i-1]["rows"][0]
            self.assertEqual(row["confirmations"], i)
            self.assertEqual(len(goals), int(i >= 3))
            delta = row["pad_diff"]
            self.assertEqual(delta["release_ms"], -150)
            self.assertEqual(delta["delay_ms"], 250)
            self.assertEqual(delta["brake_m"], -1.4)
            self.assertEqual(delta["gas_m"], 4)
            self.assertEqual(delta["overlap_ms"], -160)
            self.assertIsNone(delta["rise_ms"])
        self.assertEqual(goals[0]["code"], "release_smooth")
        self.assertNotIn("target_m", goals[0])

    def test_neutral_pedal_patterns(self):
        for action in (dict(overlap_ms=400), dict(delay_ms=400), dict(rise_ms=70),
                       dict(release_ms=90), dict(lifts=2)):
            for loss in (0, 300):
                reports = pedal_history(loss=loss, actual=action)
                self.assertEqual(advise(reports), [])
                self.assertEqual(reports[-1]["rows"][0]["confirmations"], 0)

    def test_rapid_gas_needs_more_evidence(self):
        for loss, slip, exit_speed, expected in ((0, True, 115, []), (300, None, 115, []),
                                                 (300, True, 120, []), (300, True, 115, ["gas_smooth"])):
            reports = pedal_history(loss=loss, actual=dict(rise_ms=70), slip=slip, exit_kmh=exit_speed)
            self.assertEqual(codes(reports), expected)

    def test_repeated_lifts_with_confirmed_slip(self):
        reports = pedal_history(loss=-10, actual=dict(lifts=2), slip=True)
        self.assertEqual(codes(reports), ["gas_smooth"])
        reports[1]["rows"][0]["actual"]["slip"] = None
        self.assertEqual(codes(reports), [])
        self.assertEqual(reports[-1]["rows"][0]["confirmations"], 1)

    def test_incompatible_controls_surface_and_gaps(self):
        for changed in ("input", "surface", "tyres", "gap", "pad", "release_ms"):
            reports = pedal_history(actual=dict(release_ms=140), min_kmh=80, exit_kmh=110)
            middle = reports[1]
            if changed == "gap":
                middle["rows"][0]["reason"] = "gap"
            elif changed == "pad":
                middle["rows"][0]["actual"]["pad"] = None
            elif changed == "release_ms":
                middle["rows"][0]["ref"]["pad"]["release_ms"] = None
            else:
                middle[changed] = "other"
            self.assertEqual(advise(reports), [], changed)

    def test_one_shared_limit_and_conflict(self):
        reports = pedal_history(actual=dict(release_ms=140), min_kmh=80, exit_kmh=110)
        for report in reports:
            for n, loss in ((2, 200), (3, 500)):
                row = history(1, gas_m=210, exit_kmh=116)[0]["rows"][0]
                row.update(n=n, loss_ms=loss)
                report["rows"].append(row)
        self.assertEqual(codes(reports), ["gas_earlier", "release_smooth"])
        for report in reports:
            report["rows"][0]["actual"]["brake_m"] = 128
        self.assertEqual([r["n"] for r in advise(reports)], [3, 2])
        self.assertNotIn("advice", reports[-1]["rows"][0])


class MemoryTests(unittest.TestCase):
    def test_personal_goal_prefers_repeatable_loss_and_uses_exit(self):
        from corner_advice import advise_with_memory
        reports = history(brake_m=128, min_kmh=81, exit_kmh=112)
        for report in reports:
            row = report["rows"][0]
            row.update(kind="corner", ms=5300, loss_ms=300)
            other = dict(deepcopy(row), n=2, ms=4400, loss_ms=350)
            report["rows"].extend([dict(kind="straight", start_m=260, end_m=370,
                                        ms=2200, loss_ms=160), other])
        advise_with_memory(None, reports[:2])
        self.assertEqual(reports[1]["training_plan"],
                         dict(reason="insufficient", attempts=3, count=2))
        advise_with_memory(None, reports)
        plan = reports[-1]["training_plan"]
        self.assertEqual((plan["n"],plan["code"],plan["metric"]), (1,"brake_earlier","pair_ms"))
        self.assertEqual((plan["baseline_ms"],plan["target_ms"],plan["loss_ms"]), (7500,7270,460))
        self.assertEqual(plan["attempts"], 3)
        reports[1]["rows"][1]["reason"] = "traffic"
        advise(reports)
        plan = reports[-1]["training_plan"]
        self.assertEqual((plan["n"], plan["metric"], plan["target_ms"]), (2,"ms",4225))
        for row in reports[-1]["rows"]:
            row["loss_ms"] = -200
        advise(reports)
        self.assertEqual(reports[-1]["training_plan"]["reason"], "inconsistent")
        reports[-1]["reason"] = "gap"
        advise(reports)
        self.assertEqual(reports[-1]["training_plan"]["reason"], "invalid")

    def test_reopen_archive_and_detect_context_conflicts(self):
        from corner_advice import advise_with_memory
        from storage import SCHEMA, write_review
        from tempfile import TemporaryDirectory
        import sqlite3
        from contextlib import closing
        from pathlib import Path
        import json

        with TemporaryDirectory() as temp:
            path = Path(temp) / "laps.sqlite"
            a, b, now, later = history(4, gas_m=210, exit_kmh=116)
            with closing(sqlite3.connect(path)) as db, db:
                db.executescript(SCHEMA)
                for report in (a, b, now, later):
                    sid = "session" + report["lid"]
                    report.update(sid=sid, input="wheel", surface="dry", mode="speed",
                                  tyres=("RS","RS"), car=18, trackId="ring")
                    db.execute("INSERT INTO sessions(id,car) VALUES(?,18)", (sid,))
                    db.execute("INSERT INTO laps(id,sid,ms,reason) VALUES(?,?,80000,'candidate')",
                               (report["lid"],sid))
                    db.execute("""INSERT INTO lap_meta(lid,config,direction,reference,input,weather)
                                  VALUES(?,'ring','X+','base','wheel','dry')""", (report["lid"],))
                    write_review(db, report)
            before = path.read_bytes()
            self.assertEqual(advise_with_memory(path,[now])[0]["code"], "gas_earlier")
            self.assertEqual(now["memory_count"], 2)
            self.assertEqual(path.read_bytes(), before)
            for patch in (dict(car=2), dict(trackId="ring2"), dict(tyres=["RH","RH"]),
                          dict(mode="stable"), dict(config="other"), dict(reference="b"),
                          dict(surface="wet"),dict(input="gyro")):
                changed = dict(now, **patch)
                self.assertEqual(advise_with_memory(path,[changed]), [])
                self.assertEqual(changed["memory_count"],0)
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("UPDATE lap_meta SET direction='X-' WHERE lid=?", (a["lid"],))
                legacy = dict(b)
                legacy.pop("car")
                legacy.pop("trackId")
                db.execute("UPDATE lap_reviews SET data=? WHERE lid=?", (json.dumps(legacy),b["lid"]))
            self.assertEqual(advise_with_memory(path,[now]), [])
            self.assertEqual(now["memory_count"],1)
            self.assertEqual(advise_with_memory(path,[b,now]), [])
            self.assertEqual(now["memory_count"],0)
            self.assertEqual(advise_with_memory(path.with_suffix(".missing"), [now]), [])
