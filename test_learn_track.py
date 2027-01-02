"""Replay-independent tests for the private lap guide generator."""

import math
import unittest

from learn_track import make_guide


def lap(turn=1, brakes=(3, 10), straight=False):
    """Timed lap on a synthetic ring or oval, with two brake/exit events."""
    rows = []
    distance = 0
    for i in range(801):
        t = i / 50
        since = min((t - b for b in brakes if b <= t), default=10)
        speed = 108 - 27 * max(0, min(since, 2 - since))
        brake = 85 if since < .7 else 28 if since < 1 else 0
        gas = 0 if since < 1 else 50 if since < 1.5 else 100
        if i:
            distance += (speed + rows[-1]["speed"]) / 360
        rows.append(dict(car=712, lap=5, lid="trial", sid="test", t=t, seq=i,
                         speed=speed, gas=gas, brake=brake, s=distance))
    radius = distance / (2 * math.pi)
    for p in rows:
        if straight:
            # Round-ended straight of length 160 m, the brake is on the straight.
            r = (distance - 320) / (2 * math.pi)
            side, d = divmod(p["s"], distance / 2)
            angle = (d - 160) / r
            x, z = (d, 0) if d < 160 else (160 + r * math.sin(angle), r * (1 - math.cos(angle)))
            if int(side) % 2:
                x, z = 160 - x, 2 * r - z
        else:
            angle = p["s"] / radius
            x, z = radius * math.cos(angle), radius * math.sin(angle)
        p["pos"] = [x, 5, z * turn]
    return rows


class LearnedGuideTests(unittest.TestCase):
    def test_stored_guide_keeps_checks_and_pedal_marks(self):
        import json
        from learn_track import guide_frames
        rows = lap()
        for patch in ({"extra": [1,2,3]}, {"state": "pause"}, {"finished": True}, {"lid":"other"}):
            frames = rows.copy()
            frames[200] = dict(frames[200], **patch)
            compact = guide_frames((json.dumps(f),) for f in frames)
            self.assertEqual(make_guide(compact,16000,"trial"), make_guide(frames,16000,"trial"))

    def test_order_directions_and_units(self):
        for sign, side in ((1, "Правый"), (-1, "Левый")):
            rows = lap(sign)
            g = make_guide(iter(rows), 16000, "trial")
            self.assertEqual(g["version"], "learned1")
            self.assertEqual(g["car"], 712)
            self.assertEqual(g["reference"], "trial")
            self.assertEqual(g["times"], [[5, 16000]])
            self.assertAlmostEqual(g["length"], rows[-1]["s"], delta=.05)
            self.assertEqual(g["duration"], 16)
            self.assertTrue(all(len(p) == 6 for p in g["path"]))
            self.assertEqual(len(g["zones"]), 2)
            previous = 0
            for n, z in enumerate(g["zones"], 1):
                self.assertEqual((z["side"], z["n"]), (side, n))
                self.assertLess(previous, z["start"])
                self.assertLess(z["start"], z["entry"])
                self.assertLess(z["entry"], z["end"])
                previous = z["end"]
                marks = z["marks"]
                self.assertEqual([m["key"] for m in marks], ["brake", "release", "gas", "full"])
                for left, right in zip(marks, marks[1:]):
                    self.assertLess(left["s"], right["s"])
                    self.assertLess(left["t"], right["t"])
                self.assertLess(z["start"], marks[0]["t"])
                self.assertLess(marks[-1]["t"], z["end"])
                self.assertGreater(marks[0]["v"], z["v"])

    def test_windows_batched_packets(self):
        rows = lap()
        for i, row in enumerate(rows):
            row["seq"] = (2**32 - 500 + round(i * 1.2)) % 2**32
            row["t"] = (i // 2) * .04
        before = [dict(row) for row in rows]
        guide = make_guide(rows, 16000, "trial")
        self.assertEqual(len(guide["zones"]), 2)
        self.assertEqual(rows, before)
        for bad in (dict(t=0), dict(seq=rows[99]["seq"]), dict(state="pause"),
                    dict(seq=rows[99]["seq"] + 13), dict(t=2.9)):
            changed = rows.copy()
            changed[100] = dict(rows[100], **bad)
            self.assertIsNone(make_guide(changed, 16000, "trial"))
        for i, row in enumerate(rows):
            row["seq"] = i
        self.assertIsNone(make_guide(rows, 16000, "trial"))

    def test_high_resolution_packet_burst(self):
        rows = lap()
        for i, row in enumerate(rows):
            row["seq"] = round(i * 1.2)
        # Put the burst inside a stretch of consecutive sequence numbers.
        for i in range(100, 120):
            rows[i]["seq"] = rows[99]["seq"] + i - 99
        for i in range(100, 114):
            rows[i]["t"] = 2.26 + (i - 100) * .0004
        before = [dict(row) for row in rows]
        self.assertEqual(len(make_guide(rows, 16000, "trial")["zones"]), 2)
        # 961 frames at 59.94 Hz are still within 100 ms of this GT7 time.
        self.assertIsNotNone(make_guide(rows, 16125, "trial"))
        self.assertIsNone(make_guide(rows, 16200, "trial"))
        self.assertEqual(rows, before)
        for i, patch in [(101, {"t": 2.27}), (102, {"state": "pause"}),
                         (100, {"seq": rows[99]["seq"]}), (103, {"speed": 0})]:
            changed = rows.copy()
            changed[i] = dict(rows[i], **patch)
            self.assertIsNone(make_guide(changed, 16000, "trial"))

    def test_mobile_burst_only_between_pedal_events(self):
        rows = lap()
        for i, row in enumerate(rows):
            row["seq"] = round(i * 1.2)
        for i in range(100, 116):
            rows[i]["seq"] = rows[99]["seq"] + i - 99
            rows[i]["t"] = 2.29 + (i - 100) * .0006
        del rows[102:105]
        original = [dict(r) for r in rows]
        self.assertEqual(len(make_guide(rows, 16000, "trial")["zones"]), 2)
        self.assertEqual(rows, original)
        for patch in (dict(brake=10), dict(gas=80), dict(t=2.31)):
            bad = rows.copy()
            bad[102] = dict(rows[102], **patch)
            self.assertIsNone(make_guide(bad, 16000, "trial"))

    def test_invalid_lap(self):
        for bad in [dict(t=0), dict(t=math.nan), dict(pos=[1, 2]), dict(pos=[0, 5, 900]),
                    dict(pos=[math.inf, 0, 1]), dict(car=42), dict(lap=6), dict(lid="other"),
                    dict(brake=-1), dict(gas=101), dict(speed=0), dict(seq=700),
                    dict(state="pause"), dict(sid="other"), dict(finished=True)]:
            with self.subTest(bad=bad):
                rows = lap()
                rows[100].update(bad)
                self.assertIsNone(make_guide(rows, 16000, "trial"))
        rows = lap()
        self.assertIsNone(make_guide(rows[:600], 11980, "trial"))
        self.assertIsNone(make_guide(rows[:100] + rows[120:], 16000, "trial"))
        self.assertIsNone(make_guide(rows, 18000, "trial"))
        self.assertIsNone(make_guide([], 16000, "trial"))
        self.assertIsNone(make_guide(rows, None, "trial"))

    def test_no_false_turns(self):
        for rows in (lap(brakes=()), lap(brakes=(3,), straight=True),
                     lap(brakes=(.5, 14)), lap(brakes=(15,))):
            self.assertIsNone(make_guide(rows, 16000, "trial"))
        for change in ({"gas": 30}, {"brake": 7}, {"speed": 105}):
            rows = lap()
            for p in rows:
                p.update(change)
            self.assertIsNone(make_guide(rows, 16000, "trial"))

    def test_decimated_lap_and_soft_brake(self):
        rows = lap()[::2]
        for row in rows:
            row.pop("s")
            row["brake"] *= .75
        g = make_guide(rows, 16000, "trial")
        self.assertEqual(g["zones"][0]["marks"][0]["key"], "soft")


if __name__ == "__main__":
    unittest.main()
