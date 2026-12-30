"""Synthetic laps, no personal recordings or connection to the live service."""

import json
from math import cos, sin, tau
from pathlib import Path
import sqlite3
import tempfile
import unittest

from optimal import build
from storage import SCHEMA


def lap(number, counts, car=3659):
    """Drive the same loop in sections of 120 m at different speeds."""
    rows = []
    radius = 120 * len(counts) / tau
    for section, frames in enumerate(counts):
        for i in range(frames):
            station = 120 * (section + i / frames)
            angle = station / radius
            t = 6 * i / frames
            rows.append(dict(
                seq=len(rows), t=len(rows)/60, lap=number, lid=f"lap{number}", sid="test",
                car=car, state="running", speed=120 * 60 * 3.6 / frames,
                pos=[radius*cos(angle), 0, radius*sin(angle)],
                brake=70 if 1.5 <= t < 2.4 else 0,
                gas=0 if t < 2.4 else 30 if t < 3.1 else 100,
            ))
    return rows


def profile(n):
    rows = lap(1, [360]*n)
    zones = []
    for j in range(n):
        t = j * 6
        marks = [dict(key=k, t=t+x, s=(t+x)*20)
                 for k, x in (("brake", 1.5), ("gas", 2.4), ("full", 3.1))]
        zones.append(dict(n=j+1, marks=marks, start=t+.8, entry=t+2, end=t+5.2, v=72))
    return dict(
        version="learned1", car=3659, reference="lap1", duration=rows[-1]["t"],
        length=rows[-1]["t"]*20, times=[[1, 6000*n]], zones=zones,
        path=[p["pos"] + [p["t"], p["t"]*20, p["speed"]] for p in rows[::5]],
    )


class OptimalTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "laps #1.sqlite"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.db.execute("INSERT INTO sessions(id,car) VALUES('test',3659)")
        self.db.commit()

    def insert(self, rows, reason="candidate", ms=None):
        p = rows[0]
        with self.db:
            self.db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES(?,?,?,?,?)", (
                p["lid"], p["sid"], p["lap"], ms or round(len(rows)*1000/60), reason,
            ))
            self.db.executemany("INSERT INTO samples(lid,seq,data) VALUES(?,?,?)", (
                (p["lid"], row["seq"], json.dumps(row)) for row in rows
            ))

    def test_batched_arrival_preserves_projection(self):
        from optimal import _trace, ExcludedLap
        rows = lap(1, [360, 360])
        for i in range(100, 119):
            rows[i]["t"] = 100/60 + .3 + .0004 * (i - 100)
        self.insert(rows)
        args = self.db, profile(2), "lap1", "test", 1, 12000
        self.assertEqual(len(_trace(*args, details=True)), 720)
        self.db.execute("DELETE FROM samples WHERE seq=101")
        with self.assertRaises(ExcludedLap):
            _trace(*args, details=True)

    def test_training_sections_are_specific_to_car_layout_and_direction(self):
        # Identical XYZ on purpose: no faster section from another pair may win.
        with self.db:
            self.db.execute("INSERT INTO sessions(id,car) VALUES('other',900)")
        for n, (car, layout, direction, frames) in enumerate([
            (3659, "GP", "X+", 360), (900, "GP", "X+", 300),
            (3659, "Short", "X+", 310), (3659, "GP", "X-", 320),
            (3659, "GP", "X+", 345),
        ], 1):
            rows = lap(n, [frames, 360], car)
            if car == 900:
                for row in rows:
                    row["sid"] = "other"
            self.insert(rows)
            with self.db:
                self.db.execute("INSERT INTO lap_meta(lid,config,direction) VALUES(?,?,?)",
                                (rows[0]["lid"], layout, direction))
        result = build(self.path, profile(2))
        self.assertEqual(result["laps"], 2)
        self.assertEqual(result["sections"][0]["lid"], "lap5")
        self.assertEqual(result["gain_ms"], 250)

    def test_same_crossings_different_paces(self):
        guide = profile(6)
        before = json.dumps(guide)
        self.insert(lap(1, [360]*6))
        self.insert(lap(2, [330, 390, 360, 360, 360, 360]))
        self.insert(lap(3, [390, 330, 360, 360, 360, 360]))
        contents = self.path.read_bytes()
        result = build(self.path, guide)
        self.assertEqual(self.path.read_bytes(), contents)
        self.assertEqual(json.dumps(guide), before)
        self.assertEqual(result["laps"], 3)
        self.assertEqual(result["total_ms"], 35000)
        self.assertEqual(result["gain_ms"], 1000)
        parts = result["sections"]
        self.assertEqual(len(parts), 6)
        self.assertEqual([p["lap"] for p in parts], [2, 3, 1, 1, 1, 1])
        self.assertEqual(sum(p["reference_ms"] for p in parts), 36000)
        self.assertEqual([parts[0]["start"], parts[-1]["end"]], [0, guide["duration"]])
        self.assertEqual([p["start"] for p in parts[1:]], [p["end"] for p in parts[:-1]])
        self.assertEqual(parts[1]["entry_kmh"], 79)
        for key, value in (("brake_m", 150), ("gas_m", 168), ("full_m", 182)):
            self.assertAlmostEqual(parts[1][key], value, delta=.4)

    def test_linked_turns_can_sacrifice_the_first_but_not_the_total(self):
        guide = profile(3)
        guide["zones"][0]["marks"][-1].update(t=3.6, s=72)
        for n, times in enumerate(([360]*3, [330, 400, 360], [366, 336, 390], [360, 360, 348]), 1):
            self.insert(lap(n, times))
        result = build(self.path, guide)
        self.assertEqual([p["lap"] for p in result["sections"]], [3, 3, 4])
        self.assertEqual([p["ms"] for p in result["sections"]], [6100, 5600, 5800])
        self.assertEqual(result["chains"], [dict(first=1, last=2, ms=11700, reference_ms=12000, gain_ms=300)])
        self.assertEqual(result["gain_ms"], 500)
        from corners import review
        report = review(self.path, "lap1", guide, result)
        self.assertEqual(report["chains"][0]["loss_ms"], 300)
        self.assertEqual(report["chains"][0]["actual_ms"], 12000)
        self.assertEqual(sum(r["loss_ms"] for r in report["rows"]), 500)

    def test_three_turns_are_atomic_and_boundaries_are_inclusive(self):
        guide = profile(3)
        for z in guide["zones"][:2]:
            t = z["entry"] + 1.5
            z["marks"][-1].update(t=t, s=t*20)
        self.insert(lap(1, [360]*3))
        self.insert(lap(2, [330, 360, 400]))
        self.insert(lap(3, [365, 365, 335]))
        self.insert(lap(4, [330]*3), reason="pit")
        result = build(self.path, guide)
        self.assertEqual([p["lap"] for p in result["sections"]], [3]*3)
        self.assertEqual(result["chains"][0]["last"], 3)
        self.assertEqual(result["gain_ms"], 250)
        guide["zones"][1]["marks"][0]["s"] = 271
        self.assertEqual(build(self.path, guide)["chains"][0]["first"], 2)

    def test_skip_incomplete_or_unrelated_laps(self):
        guide = profile(2)
        self.insert(lap(1, [360]*2))
        for i, reason in enumerate(["open", "pause", "partial", "gap", "jump", "refuel"], 2):
            self.insert(lap(i, [330, 360]), reason=reason)
        self.insert(lap(8, [330, 360], car=900))
        self.insert(lap(9, [330, 360]), ms=9500)
        broken = lap(10, [330, 360])
        del broken[110]
        self.insert(broken)
        for number, replacement in enumerate([
            dict(state="pause"), dict(pos=[110, 30, 12]), dict(speed=1400),
            dict(seq=-1), dict(t=0), dict(finished=True),
        ], 11):
            rows = lap(number, [330, 360])
            rows[40].update(replacement)
            self.insert(rows)
        shortcut = lap(17, [330, 360])
        for p in shortcut:
            p["pos"] = [x * .95 for x in p["pos"]]
            p["speed"] *= .95
        self.insert(shortcut)
        result = build(self.path, guide)
        self.assertEqual((result["laps"], result["total_ms"]), (1, 12000))

    def test_fallback_without_candidates_and_unavailable_pedals(self):
        guide = profile(1)
        self.assertEqual(build(self.path, guide)["total_ms"], 6000)
        self.assertEqual(build(self.path, profile(32))["total_ms"], 192000)
        rows = lap(2, [330])
        for row in rows:
            row["brake"] = None
        self.insert(rows)
        best = build(self.path, guide)["sections"][0]
        self.assertEqual(best["ms"], 5500)
        self.assertIsNone(best["brake_m"])
        self.assertIsNone(best["gas_m"])
        self.assertIsNone(best["full_m"])


if __name__ == "__main__":
    unittest.main()
