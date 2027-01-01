"""Pit display only. Simulated frames, no UDP, persistent data or audio."""

import unittest
from unittest.mock import patch

import server
from demo import sample
from pitstop import PitDisplay


class PitDisplayTests(unittest.TestCase):
    def test_confirmed_pace_only(self):
        p = PitDisplay()
        for lap, ms in enumerate([68000, 81000, 81000, 82000, 83000, 82000, 83000], 1):
            p.result(dict(sid="a", lap=lap, comparable=True, last_ms=ms))
        self.assertEqual((p.pace, p.loss), (82000, 2000))
        for lap, valid in ((7, True), (8, False)):
            p.result(dict(sid="a", lap=lap, comparable=valid, last_ms=90000))
        self.assertEqual((p.pace, p.loss), (82000, 2000))
        p.result(dict(sid="a", lap=9, comparable=True, last_ms=90000))
        self.assertIsNone(p.loss)
        p.result(dict(sid="b", lap=2, comparable=True, last_ms=77000))
        self.assertIsNone(p.pace)

    @patch.object(server, "source", "live")
    def test_service_readout_without_mutating_plan_or_voice(self):
        race = server.Race()
        race.save = race.engine.save = lambda *a: None
        race.engine.profile = {}
        seq = 0

        def drive(count, speed, fuel=12):
            nonlocal seq
            for _ in range(count):
                seq += 1
                frame = dict(sample(seq), seq=seq, car=3659, capacity=50, fuel=fuel,
                             pos=[100+seq*.2, 20, -50], state="running", lap=8,
                             total=12, speed=speed, gas=0, brake=0)
                race.receive(frame, 100+seq/60)

        drive(30, 135)
        race.engine.burn.extend([4, 5, 6])
        for lap in range(2, 8):
            race.emit(dict(kind="lap_result", sid=race.engine.sid, lap=lap,
                           comparable=True, last_ms=81000+lap*100))
        drive(90, 60)
        stop = race.pit_stop
        self.assertTrue(stop["active"])
        self.assertIsNone(stop["stopMs"])
        self.assertEqual((stop["paceMs"], stop["paceLossMs"]), (81450, 300))
        drive(120, 0)
        drive(60, 0, fuel=22)
        stop = race.pit_stop
        self.assertAlmostEqual(stop["elapsedMs"], 4483, delta=1)
        self.assertAlmostEqual(stop["stopMs"], 2983, delta=1)
        self.assertEqual((stop["entryLevel"], stop["level"], stop["added"]), (12, 22, 10))
        self.assertEqual(stop["rangeLaps"], 4.3)
        self.assertIsNone(race.engine.plan)
        drive(60, 60, fuel=22)
        self.assertEqual(race.pit_stop["stopMs"], stop["stopMs"])
        drive(60, 90, fuel=22)
        self.assertTrue(race.pit_stop["done"])
        self.assertNotIn("paceMs", race.pit_stop)
