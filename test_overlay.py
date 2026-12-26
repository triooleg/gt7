import unittest
import overlay


def lap(direction="X+"):
    return dict(valid=True, car=1, config="one", direction=direction, ms=10000,
                samples=[dict(seq=i, pos=[2*i,0,0], s=2*i, speed=72, t=i/10,
                              gas=50, brake=0) for i in range(101)])


class Compare(unittest.TestCase):
    def test_identical(self):
        points = overlay.compare(lap(), lap())["points"]
        self.assertEqual(len(points), 101)
        self.assertTrue(all(p["delta_ms"] == 0 for p in points))

    def test_reverse(self):
        with self.assertRaises(ValueError):
            overlay.compare(lap(), lap("X-"))

    def test_gap(self):
        a = lap()
        del a["samples"][40:48]
        self.assertIsNone(overlay.compare(a, lap())["points"][44]["delta_ms"])
