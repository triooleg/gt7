import unittest
from pilot_profile import profile


def lap(ms=90000, **data):
    return dict(dict(ms=ms, smooth_pct=90, rebrakes=0, relifts=0,
                     exit_kmh=120, coast_ms=1000, slip_ms=None), **data)


class Scores(unittest.TestCase):
    def test_missing_skills(self):
        self.assertIsNone(profile([lap(), lap()])['focus'])
        result = profile([lap(), lap(90500), lap(93000)])
        self.assertIsNone(result['skills']['traction'])
        self.assertEqual(result['median_ms'], 90500)
        self.assertEqual(result['focus'], 'consistency')

    def test_repeated_braking(self):
        result = profile([lap(), lap(90500, rebrakes=3), lap(90600, smooth_pct=20)])
        self.assertEqual(result['focus'], 'braking')
        self.assertEqual(result['metrics']['coast_ms'], 1000)
