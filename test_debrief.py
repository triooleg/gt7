import unittest
from debrief import BrakeHold, lines


class StopTests(unittest.TestCase):
    def test_hold(self):
        frame = dict(state="running", sid="s", lid="l", car=10, seq=200, speed=0, brake=75)
        for reason in (dict(gas=5), dict(speed=1), dict(pitActive=True), dict(finished=True),
                       dict(state="pause"), dict(brake=0), dict(lid="next")):
            hold = BrakeHold()
            for i in range(100):
                hold.update(frame, i/10)
            self.assertIsNone(hold.token)
            hold.update(dict(frame, **reason), 10.0)
            hold.update(frame, 10.1)
            self.assertIsNone(hold.token)
        for i in range(100):
            hold.update(frame, 16+i/10)
        self.assertIsNone(hold.token)
        hold.update(frame, 26.0)
        self.assertEqual(hold.token, "200")
        hold.update(dict(frame, brake=0, seq=220), 26.1)
        self.assertEqual(hold.token, "200")
        hold.update(dict(frame, speed=1), 26.2)
        self.assertIsNone(hold.token)

    def test_custom_threshold_and_disabled(self):
        frame = dict(state="running", sid="s", lid="l", car=10, seq=201, speed=0, brake=80)
        for seconds in BrakeHold.choices:
            hold = BrakeHold()
            hold.seconds = seconds
            for i in range(10*(seconds or 65)):
                hold.update(frame, i/10)
                self.assertIsNone(hold.token)
            if seconds:
                hold.update(frame, seconds)
                self.assertEqual(hold.token, "201")

    def test_review(self):
        row = dict(kind="corner", n=1, actual={"ms": 30}, ref={"ms": 20}, loss_ms=20,
                   delta={"brake_m": -4})
        report = dict(rows=[row, dict(row, n=2, quality=.4), dict(row, n=3, loss_ms=-100),
                            dict(row, n=4, reason="pit"), dict(row, kind="straight")])
        ru = lines(report, 0, False)
        uk = lines(report, 0, True)
        self.assertEqual(len(ru), 2)
        self.assertIn("4 метра раньше", ru[0])
        self.assertIn("Выиграл", ru[1])
        self.assertIn("Програв", uk[0])
        self.assertIn("Виграв", uk[1])
        self.assertIn("два чистых круга", lines(None, 2, False)[0])
        self.assertIn("одне чисте коло", lines(None, 1, True)[0])
        self.assertIn("сопоставить", lines(None, "projection", False)[0])
