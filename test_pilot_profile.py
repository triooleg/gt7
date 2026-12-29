import unittest
from pilot_profile import profile


def lap(ms=90000, **data):
    return dict(dict(ms=ms, smooth_pct=90, rebrakes=0, relifts=0,
                     exit_kmh=120, coast_ms=1000, slip_ms=None), **data)


class Scores(unittest.TestCase):
    def test_rating_coverage_and_consistency(self):
        laps = [lap(corner_ms=25000), lap(90500, corner_ms=26000),
                lap(91000, corner_ms=27000)]
        r = profile(laps)
        self.assertEqual(r['skills']['corners'], 50)
        self.assertEqual(r['rating'], round((86+100+100+50)/4))
        self.assertIsNone(profile(laps[:2])['rating'])
        self.assertIsNone(profile([dict(x, smooth_pct=None) for x in laps])['rating'])
        self.assertIsNone(profile([dict(x, exit_kmh=None) for x in laps])['rating'])
        self.assertIsNone(profile([dict(x, corner_ms=None) for x in laps])['rating'])
        self.assertEqual(profile([lap(), lap(92000), lap(92000), lap(92000)])['skills']['consistency'],100)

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
