import unittest
from collections import deque

from pace_trend import pace_loss


class PaceTrendTests(unittest.TestCase):
    def test_progressive_loss(self):
        self.assertEqual(pace_loss([90, 90.2, 90.4, 90.6]), .6)
        self.assertEqual(pace_loss(deque([80, 90, 90.2, 90.4, 90.6, 90.8])), .8)
        self.assertIsNotNone(pace_loss([90, 90.2, 90.18, 90.4, 90.6]))

    def test_inconclusive(self):
        for times in ([], [90, 90.2, 90.4], [90, 90.1, 90.2, 90.3],
                      [90, 90, 90, 90.8], [90, 91, 91, 91, 91],
                      [90, 90.2, 93, 90.4, 90.6], [90, 90.2, 90.4, 93],
                      [90, 90.2, 90.4, 90.6, 90.1], [93, 92, 91, 90],
                      [300, 300.2, 300.4, 300.6], [90, 93, 96, 99]):
            with self.subTest(times=times):
                self.assertIsNone(pace_loss(times))

    def test_invalid_samples_are_not_bridged(self):
        for bad in (0, None, True, '90', float('nan'), float('inf')):
            self.assertIsNone(pace_loss([90, 90.2, bad, 90.6, 90.8]))
