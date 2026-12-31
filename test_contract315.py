import json
import math
import unittest
from telemetry_contract import PacketClock, capabilities, normalize, present


class ContractTests(unittest.TestCase):
    def test_optional(self):
        self.assertIsNone(normalize({"v": 2, "deliveryDelay": 2}))
        self.assertIsNone(normalize({"v": 1, "unknown": 0}))
        self.assertEqual(capabilities()["channels"]["deliveryDelay"]["unit"], "ms")
        for bad in (math.inf, math.nan, -1, True):
            clean = normalize({"v": 1, "deliveryDelay": bad})
            self.assertIsNone(clean["deliveryDelay"]["value"])
            json.dumps(clean, allow_nan=False)
        clean = normalize({"v": 1, "deliveryDelay": 0})
        self.assertEqual(present(clean, 181)["deliveryDelay"]["quality"], "stale")
        self.assertEqual(present(clean, 180)["deliveryDelay"]["value"], 0)

    def test_wrap_and_reset(self):
        clock = PacketClock()
        prev = dict(state="running", seq=0xffffffff, car=1, lap=1)
        nxt = dict(prev, seq=0)
        self.assertAlmostEqual(clock.advance(prev, 1, nxt, 1.6), 1+1/59.94)
        self.assertEqual(clock.advance(prev, 1, nxt, 1.71), 1.71)
        for update in (dict(car=2), dict(state="pause"), dict(seq=0xffffffff), dict(seq=60)):
            self.assertEqual(clock.advance(prev, 1, dict(nxt, **update), 1.6), 1.6)
