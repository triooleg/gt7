"""FIX-02. Synthetic 3D polylines, no private telemetry required."""
import math
import unittest

from adaptive import matches


class DirectionTests(unittest.TestCase):
    def setUp(self):
        self.path = [[2*i, 0, 0] for i in range(150)]

    def test_straight_and_reverse(self):
        path = self.path
        self.assertFalse(matches({"path": path}, path[70:52:-1]))
        self.assertTrue(matches({"path": path}, path[52:70]))

    def test_turnaround_and_recovery(self):
        path = self.path
        self.assertFalse(matches({"path": path}, path[:24] + path[22:19:-1]))
        self.assertTrue(matches({"path": path}, path[20:45]))

    def test_short_gap(self):
        path = self.path
        self.assertTrue(matches({"path": path}, path[:10] + path[12:25]))

    def test_no_motion_or_sideways_drift(self):
        for trace in ([[40, 0, 0]]*30, [[40+i%2*.1, 0, 0] for i in range(30)],
                      self.path[:20] + [[38, 0, z] for z in range(8)]):
            self.assertFalse(matches({"path": self.path}, trace))

    def test_finish(self):
        path = [[50*math.cos(i*.04), 0, 50*math.sin(i*.04)] for i in range(157)]
        trace = path[-10:] + path[:10]
        self.assertTrue(matches({"path": path}, trace))
        self.assertFalse(matches({"path": path}, trace[::-1]))

    def test_hairpin(self):
        bend = [[40+6*math.sin(i*.25), 0, 6-6*math.cos(i*.25)] for i in range(1,13)]
        path = self.path[:21] + bend + [[40-2*i, 0, 12] for i in range(21)]
        self.assertTrue(matches({"path": path}, path[8:-8]))
        self.assertFalse(matches({"path": path}, path[-8:8:-1]))

    def test_bridge_and_ambiguous_crossing(self):
        for height in (0, 6):
            path = self.path + [[40, height, 2*i] for i in range(-40,41)]
            self.assertEqual(matches({"path": path}, path[10:31]), bool(height))
