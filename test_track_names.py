import unittest

from track_names import identify


class TrackNameTests(unittest.TestCase):
    def test_sugo(self):
        points = [[95+i, 16.8 + i/100, -214 + .12*i] for i in range(0, 101, 20)]
        self.assertEqual(identify(points), "SUGO International Racing Course")
        self.assertIsNone(identify(points[:4]))
        self.assertIsNone(identify([[190-x, y, -428-z] for x, y, z in points]))
        self.assertIsNone(identify([[x, 0, z] for x, y, z in points]))
        self.assertIsNone(identify(points + points[-2::-1]))

    def test_installed_gt_telem_tracks_and_ambiguity(self):
        self.assertEqual(identify([[-152+i, 0, -175] for i in range(0, 101, 20)]),
                         "Tsukuba Circuit")
        # The two Suzuka layouts share this start line and direction.
        self.assertIsNone(identify([[545+i*.63, 0, -152+i*.77] for i in range(0, 101, 20)]))

    def test_invalid_or_insufficient(self):
        for points in (None, [], [[1, 2]]*8, [[0, 0, float("nan")]]*8,
                       [[95, 17, -214]]*6, [[100*i, 0, 0] for i in range(5)],
                       [[20*i, 0, 0] for i in range(5)]):
            self.assertIsNone(identify(points))


if __name__ == "__main__":
    unittest.main()
