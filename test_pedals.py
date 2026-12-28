import unittest

from pedals import measure


def samples(hz, gas_start=1.3):
    points = []
    for i in range(3*hz+1):
        t = i/hz
        brake = max(0, min(100, 500*(t-.1), 200*(1-t)))
        gas = max(0, min(100, 100*(t-gas_start)))
        points.append(dict(t=t, s=400+25*t, brake=brake, gas=gas))
    return points


class PedalTests(unittest.TestCase):
    def test_same_action_different_rates(self):
        for hz in (20, 60):
            p = measure(samples(hz))
            self.assertEqual((p["release_ms"], p["rise_ms"]), (300, 600))
            self.assertEqual((p["release_rate"], p["rise_rate"]), (-200, 100))
            self.assertEqual((p["delay_ms"], p["overlap_ms"]), (450, 0))
            self.assertEqual((p["brake_m"], p["gas_m"]), (403., 435.))
            self.assertEqual((p["taper_m"], p["release_m"]), (415., 423.75))
            self.assertLessEqual(len(p["trace"]), 80)
            self.assertEqual(p["trace"][0], [400, 0, 0])
            self.assertEqual(p["trace"][-1], [475, 100, 0])

    def test_overlap_and_noise(self):
        for hz in (20, 60):
            data = samples(hz, .6)
            data[hz*2]["gas"] = 0
            p = measure(data)
            self.assertEqual((p["delay_ms"], p["overlap_ms"]), (-250, 250))
            self.assertEqual(p["lifts"], 0)

    def test_partial_input(self):
        data = samples(60)
        for p in data:
            p["brake"] *= .65
            p["gas"] *= .6
        p = measure(data)
        for k in ("release_ms", "rise_ms", "release_rate", "rise_rate", "taper_m"):
            self.assertIsNone(p[k])

    def test_partial_touch_before_full_ramp(self):
        data = samples(60, 1.6)
        for p in data:
            if 1.15 < p["t"] < 1.5:
                p["gas"] = 35
        result = measure(data)
        self.assertEqual(result["rise_ms"], 600)
        self.assertLess(result["delay_ms"], 250)

    def test_repeated_lift_and_fast_throttle(self):
        data = samples(60)
        for p in data:
            p["gas"] = 100 if p["t"] >= 1 and not (
                1.4 < p["t"] < 1.7 or 2.3 < p["t"] < 2.6) else 0
        result = measure(data)
        self.assertEqual(result["lifts"], 2)
        self.assertEqual(result["rise_ms"], 10)
        self.assertNotIn("advice", result)

    def test_gap_missing_and_invalid(self):
        for fault in (dict(gap=True), dict(gas=None), dict(brake=101), dict(s=-1),
                      dict(t=.01), dict(gas=float("nan"))):
            data = samples(60)
            data[12].update(fault)
            self.assertIsNone(measure(data))
        for hz in (20,60):
            data = samples(hz)
            del data[10]
            self.assertIsNone(measure(data))
