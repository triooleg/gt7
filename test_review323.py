import json
import os
import unittest
from unittest.mock import patch

from driver_review import session_program
from test_driver_review import sample


@patch.dict(os.environ, GT7_EXT="1")
class Review323(unittest.TestCase):
    def test_sources_and_single_goal(self):
        laps = [sample(n, (200, 350, 180, 160)) for n in (6, 4, 3)]
        for row in laps:
            doc = json.loads(row["data"])
            turn = doc["rows"][1]
            turn["actual"].update(gas_m=100, exit_kmh=111)
            turn["ref"].update(gas_m=90, exit_kmh=119)
            row["data"] = json.dumps(doc)
        result = session_program([dict(sample(7), reason="pit"), *laps])["local_review"]
        self.assertEqual(result["median_absolute_deviation_ms"], 200)
        self.assertEqual([z["zone"] for z in result["zones"]], [2, 1, 3])
        self.assertEqual([e["lap"] for e in result["zones"][0]["evidence"]], [6, 4, 3])
        self.assertEqual(result["exercise"], dict(zone=2, lap=6, action="gas_earlier",
                                                 next_clean_passes=3, max_median_loss_ms=262))
        laps[2] = sample(3, (200, 350, 180, 160))
        self.assertEqual(session_program(laps)["local_review"]["exercise"]["action"], "compare_zone")

    def test_no_reference_or_mixed_conditions(self):
        for rows in ([], [sample(4, reference=None)], [sample(4), sample(3, surface="wet"), sample(2)]):
            result = session_program(rows)["local_review"]
            self.assertEqual(result["zones"], [])
            self.assertIsNone(result["exercise"])
        with patch.dict(os.environ, GT7_EXT="0"):
            self.assertNotIn("local_review", session_program([sample(2)]))
