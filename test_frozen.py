"""GT7 keeps sending fresh sequence numbers when the simulation is paused."""

import unittest
from unittest.mock import Mock

from demo import sample
from frozen import FrozenGuard
from server import Race


def packet(seq, **changes):
    f = dict(sample(0), seq=seq, speed=212.67, car=3659, lap=12, total=0,
             gas=0, brake=0, rpm=8505, pos=[10, 1, -20])
    f.update(changes)
    return f


class FrozenTests(unittest.TestCase):
    def test_silent_freeze_with_advancing_seq(self):
        guard = FrozenGuard()
        for i in range(1, 40):
            self.assertEqual(guard.hold(packet(i), packet(i-1), i/60, (i-1)/60, .75),
                             i >= 11)

    def test_straight_start_pit_and_missing_data(self):
        for fields in (dict(speed=0), dict(speed=8), dict(car=None), dict(lap=0),
                       dict(lap=13, total=12), dict(finished=True), dict(pitActive=True),
                       dict(pos=None), dict(speed=None), dict(state="menu"), dict(state="pause")):
            guard = FrozenGuard()
            for i in range(1, 40):
                self.assertFalse(guard.hold(packet(i, **fields), packet(i-1, **fields),
                                            i/60, (i-1)/60, .75), fields)
        guard = FrozenGuard()
        for i in range(1, 40):
            self.assertFalse(guard.hold(packet(i, pos=[i, 0, 0]), packet(i-1, pos=[i-1, 0, 0]),
                                        i/60, (i-1)/60, .75))
            self.assertFalse(guard.hold(packet(i), packet(i-1), i/60, (i-1)/60, .75, True))

    def test_transition_and_counter_reset(self):
        old = packet(100, state="pause")
        guard = FrozenGuard()
        self.assertTrue(guard.hold(packet(101), old, 1, 0, .75))
        for frame in (packet(102, car=75), packet(102, lap=13), packet(102, total=15),
                      packet(102, state="unconfirmed"), packet(102, state="menu"),
                      packet(0), packet(100)):
            self.assertFalse(guard.hold(frame, old, 1, 0, .75))
        self.assertTrue(guard.hold(packet(0), packet(2**32-1, state="pause"), 1, .99, .75))

    def test_paused_car_cannot_inherit_active_session(self):
        import server
        race = Race(replay=True)
        race.db = Mock(count=0, lost=0, error="", free=0)
        now = server.clock()
        race.receive(packet(1), now)
        sid = race.engine.sid
        self.assertTrue(race.stint.select(dict(sid=sid, stop=None, front="RH", rear="RS")))
        race.engine.plan = dict(range=8)
        race.receive(packet(2, state="pause", car=75), now+.02)
        snap = race.snapshot()
        self.assertEqual(snap["state"], "pause")
        self.assertNotIn("sid", snap["f"])
        for field in ("plan", "stint", "pitStop", "fuelMetrics", "candidate"):
            self.assertIsNone(snap[field])
        self.assertFalse(race.voice_session(dict(kind="lap_result", lap=11, sid=sid), 0))
        self.assertEqual(race.engine.sid, sid)
        race.receive(packet(3, state="pause"), now+.04)
        self.assertEqual(race.frame["sid"], sid)
        self.assertEqual(race.snapshot()["stint"]["front"], "RH")
        race.receive(packet(4, state="pause", car=75), now+.06)
        race.receive(packet(5, car=75, speed=5), now+.08)
        self.assertNotEqual(race.engine.sid, sid)
        self.assertEqual(race.snapshot()["stint"]["front"], "unknown")
        self.assertIsNone(race.snapshot()["plan"])

    def test_resume_probe_does_not_record_a_false_lap(self):
        race = Race(replay=True)
        saved = []
        race.engine.save = lambda kind, row: saved.append(kind)
        race.receive(packet(1), 100)
        sid = race.engine.sid
        race.receive(packet(2, state="pause"), 100.02)
        race.receive(packet(3), 102)
        generation = race.generation  # The receiver also invalidates across a network gap.
        # One more simulated metre, then two minutes of identical positions.
        for seq in range(4, 7300):
            race.receive(packet(seq, pos=[11, 1, -20]), 102 + (seq-3)/60)
        self.assertEqual(race.frame["state"], "pause")
        self.assertTrue(race.frame["frozen"])
        self.assertEqual(race.generation, generation)
        self.assertEqual(saved.count("frame"), 1)
        self.assertIsNone(race.pit_stop)
        race.receive(packet(7300, pos=[12, 1, -20]), 102+7297/60)
        race.receive(packet(7301, pos=[13, 1, -20]), 102+7298/60)
        self.assertEqual(race.frame["state"], "running")
        self.assertEqual(race.generation, generation+1)
        self.assertEqual(race.engine.sid, sid)
        self.assertLess(race.frame["t"], .1)
        self.assertEqual(saved.count("frame"), 2)


if __name__ == "__main__":
    unittest.main()
