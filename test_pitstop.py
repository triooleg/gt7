import unittest

from pitstop import PitStop


class PitTests(unittest.TestCase):
    def setUp(self):
        self.pit = PitStop()
        self.now = 0
        self.f = dict(car=3405, total=8, lap=5, state="running", speed=117.76,
                      flags=41, fuel=72.071, capacity=100, tyres=[69.6, 73.1, 73.6, 76.2])

    def feed(self, count=1, **kwargs):
        self.f.update(kwargs)
        results = []
        for _ in range(count):
            self.now += 1/60
            event = self.pit.update(self.f, self.now)
            if event:
                results.append(event)
        return results

    def enter(self):
        self.feed(30)
        self.now += 1/60
        self.feed(speed=59.65, flags=9)
        active = self.feed(195, speed=60.04, pos=[0, 0, 0])
        self.assertTrue(active[-1]["active"])
        return active[-1]["id"]

    def test_recorded_pattern(self):
        uid = self.enter()
        self.feed(state="menu", lap=0, speed=0, car=0)
        self.feed(199, speed=60.1, pos=[175, 0, 0], state="running", car=3405, lap=5)
        self.feed(360, flags=1, speed=0)
        self.feed(360, state="unconfirmed", tyres=[58.9, 58.9, 58.8, 58.8])
        active = self.feed(180, lap=6, state="running", flags=9, speed=60.4)
        self.assertTrue(all(e["active"] and e["id"] == uid for e in active))
        exit_events = self.feed(120, speed=79.96, tyres=[60]*4, fuel=72.058)
        self.assertEqual([e for e in exit_events if e["done"]],
                         [dict(id=uid, active=False, done=True, lap=5, added=0,
                               capacity=100, finalLevel=72.071, tyres="likely")])
        self.assertEqual(self.feed(120), [])

    def test_fill_without_limiter_or_tyres(self):
        self.feed()
        self.feed(130, speed=0, tyres=None)
        self.assertFalse(self.feed(fuel=100))
        self.assertFalse(self.feed(fuel=72.071))
        self.feed(60, state="menu", fuel=75)
        self.feed(60, state="unconfirmed", fuel=79.271)
        events = self.feed(60, state="running", speed=25, fuel=79.24)
        self.assertEqual(events[-1]["added"], 7.2)
        self.assertEqual(events[-1]["finalLevel"],79.271)
        self.assertEqual(events[-1]["tyres"], "unknown")
        self.assertTrue(events[-1]["done"])

    def test_no_roadside_stop_grid_or_corner(self):
        self.assertFalse(self.feed(150, speed=0))
        self.assertFalse(self.feed(120, speed=80))
        for speed in range(80, -1, -1):
            self.assertFalse(self.feed(speed=speed))
        self.assertFalse(self.feed(120, tyres=[60, 60, 60, 75]))
        self.assertFalse(self.feed(120, speed=85))
        self.assertFalse(self.feed(20, speed=60))
        self.assertFalse(self.feed(120, speed=50))

    def test_abort(self):
        for change in (dict(state="pause"), dict(lap=1), dict(lap=9),
                       dict(car=42), dict(finished=True), {}):
            with self.subTest(change=change):
                self.setUp()
                self.enter()
                self.feed(120, speed=0)
                if not change:
                    self.now += 5
                self.assertFalse(self.feed(120, speed=90, **change))

    def test_no_fuel(self):
        self.f.update(fuel=0, capacity=0)
        self.enter()
        self.feed(120, speed=0)
        out = self.feed(120, speed=90)
        self.assertIsNone(out[-1]["added"])
        self.assertIsNone(out[-1]["capacity"])
        self.assertIsNone(out[-1]["finalLevel"])


class RaceServiceTests(unittest.TestCase):
    def test_crossing_line_and_brief_loading_frames(self):
        from unittest.mock import patch
        import server
        from demo import sample

        for car, cap, limit, offset in ((3659, 43, 60, -812), (3258, 80, 80, 2150),
                                        (3405, 100, 50, 310), (999999, 150, 70, -2347)):
            with self.subTest(car=car), patch.object(server, "source", "live"):
                race = server.Race()
                log = []
                race.save = race.engine.save = lambda *a: None
                race.emit = log.append
                seq = 0

                def drive(count, speed, lap=3, state="running", extra=0):
                    nonlocal seq
                    for _ in range(count):
                        seq += 1
                        frame = dict(sample(seq), seq=seq, car=car, capacity=cap, fuel=cap/2+extra,
                                     pos=[offset+seq*.2, 20, -offset], state=state, lap=lap,
                                     total=8, speed=speed, gas=0, brake=0)
                        race.receive(frame, 100+seq/60)

                drive(24, 130)
                sid = race.engine.sid
                drive(1, 0, 0, "menu")
                drive(100, limit)
                self.assertTrue(race.pit_stop["active"])
                drive(155, 0)
                drive(60, 0, extra=8)
                drive(1, 0, 0, "menu")
                drive(100, limit, 4, extra=8)
                drive(60, limit+25, 4, extra=8)
                self.assertEqual(race.engine.sid, sid)
                self.assertEqual(race.engine.reason, "pit")
                self.assertTrue(race.pit_stop["done"])
                self.assertEqual(race.pit_stop["added"], 8)
                self.assertEqual(sum(e.get("kind") == "pit_stop" for e in log), 1)
                drive(12, 0, 0, "menu")
                self.assertIsNone(race.engine.sid)

    def test_report_units(self):
        from server import service_text
        stop = dict(added=8, capacity=40, tyres="unknown")
        self.assertIn("8 литров", service_text(stop, True))
        self.assertIn("20 процентов бака", service_text(stop, False))
        self.assertIn("не подтверждена", service_text(stop, False))
        self.assertIn("Без дозаправки", service_text(dict(stop, added=0), False))
        self.assertIn("не удалось", service_text(dict(stop, added=None), False))


if __name__ == "__main__":
    unittest.main()
