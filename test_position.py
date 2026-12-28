import unittest
from types import SimpleNamespace

from adapter import Decoder
from demo import sample
from engineer import Engineer
from race_position import PositionTracker, grid_pair


class GridTests(unittest.TestCase):
    def test_grid_and_change_carry_current_rank_without_traffic_claims(self):
        events = []
        engineer = Engineer(events.append, lambda *_: None)
        for i in range(240):
            frame = dict(sample(i), gridPosition=5 if i < 120 else 4, totalCars=12)
            engineer.feed(frame, 10 + i/60)
            self.assertFalse(frame.get("trafficConfirmed"))
        calls = [e for e in events if e.get("kind") in ("grid", "position")]
        self.assertEqual([(e["kind"], e["position"], e["delta"], e["totalCars"])
                          for e in calls], [("grid", 5, 0, 12), ("position", 4, 1, 12)])
        self.assertEqual(calls[-1]["ttl"], 30)

    def test_practice_has_no_grid_even_if_two_cars_reported(self):
        events = []
        engineer = Engineer(events.append, lambda *_: None)
        for i in range(240):
            engineer.feed(dict(sample(i), total=0, gridPosition=1, totalCars=2), 10+i/60)
        self.assertFalse(any(e.get("kind") in ("grid", "position") for e in events))

    def test_rolling_start_ignores_pre_grid_reshuffle(self):
        events = []
        engineer = Engineer(events.append, lambda *_: None)
        for i in range(240):
            frame = dict(sample(i), total=14, lap=int(i >= 120), totalCars=16,
                         gridPosition=12 if i < 60 else 6 if i < 120 else 10)
            engineer.feed(frame, 10+i/60)
        calls = [e for e in events if e.get("kind") in ("grid", "position")]
        self.assertEqual([(e["kind"], e["lap"], e["position"], e["totalCars"])
                          for e in calls], [("grid", 1, 10, 16)])

    def test_short_calls_keep_milliseconds_and_result(self):
        from server import moving_lap_call, spoken_time
        from ukrainian import translate
        event = dict(kind="lap_result", last_ms=60005)
        for result, label in [(None, ""), ("best", "Лучший — "), ("worst", "Худший — ")]:
            self.assertEqual(moving_lap_call(dict(event, result=result)), label+spoken_time(60005)+".")
        self.assertIsNone(moving_lap_call(dict(event, finished=True)))
        self.assertEqual(translate("Место 7."), "Місце 7.")
        self.assertEqual(translate("Старт. Место 10."), "Старт. Місце 10.")

    def test_rank_line(self):
        from race_position import rank_line
        from ukrainian import translate
        self.assertEqual(rank_line(1, 1), "Выиграл позицию. Место 1.")
        self.assertEqual(translate(rank_line(2, -1)), "Втратив позицію. Місце 2.")
        self.assertEqual(translate(rank_line(8, 3)), "Виграв 3 позиції. Місце 8.")
        self.assertEqual(rank_line(8, 0), "Место 8.")

    def test_zone_advice_is_a_coach_tip(self):
        events = []
        engineer = Engineer(events.append, lambda *_: None, {"calibrated": True})
        engineer.lap = 2
        engineer.frame = dict(speed=90, brake=0)
        engineer.zones = [dict(mark=200, tip="Плавнее")]
        engineer.warned, engineer.done = set(), set()
        engineer.coach(engineer.frame, 0)
        self.assertEqual([(e["kind"], e["lap"], e["ttl"]) for e in events],
                         [("coach_tip", 2, 1.8)])

    def test_validation(self):
        self.assertEqual(grid_pair(1, 1), (1, 1))
        self.assertEqual(grid_pair(16, 16), (16, 16))
        for pair in ((None, 8), (4, None), (0, 8), (1, 0), (-1, -1), (9, 8),
                     (1, 32767), (True, 3), (1, "3"), (3.2, 5)):
            with self.subTest(pair=pair):
                self.assertEqual(grid_pair(*pair), (None, None))

    def test_decode_does_not_publish_live_position(self):
        packet = SimpleNamespace(
            current_gear=3, flags=1, packet_id=1, current_lap=1, total_laps=3,
            speed_mps=25, engine_rpm=4450, throttle=100, brake=0, fuel_level=4,
            fuel_capacity=50, position_x=1, position_y=2, position_z=3, car_code=10,
            race_start_pos=6, total_cars=8, last_lap_time_ms=0, best_lap_time_ms=0,
            is_paused=False, cars_on_track=True, is_loading=False,
        )
        decoder = Decoder()
        decoder._handle_data = lambda _: setattr(decoder, "telemetry", packet)
        f = decoder.decode(bytes(296))
        self.assertEqual((f["gridPosition"], f["totalCars"]), (6, 8))
        self.assertEqual(f["pos"], [1, 2, 3])
        self.assertNotIn("position", f)
        self.assertNotIn("raceContext", f)
        del packet.total_cars
        f = decoder.decode(bytes(296))
        self.assertEqual((f["gridPosition"], f["totalCars"]), (None, None))


class PositionTests(unittest.TestCase):
    def setUp(self):
        self.tracker = PositionTracker()
        self.frame = dict(sid="a", lap=1, total=4, car=123, totalCars=16,
                          state="running", speed=105)
        self.seq = 0
        self.now = 10

    def test_last_lap(self):
        self.feed(2, lap=4)
        self.assertEqual("Выиграл позицию. Место 1.", self.feed(1, lap=4)[0]["text"])
        self.assertEqual(self.feed(2, lap=4), [])

    def feed(self, position, count=65, **overrides):
        events = []
        for _ in range(count):
            self.seq = (self.seq + 1) % 2**32
            self.now += 1 / 60
            frame = dict(self.frame, gridPosition=position, seq=self.seq, **overrides)
            result = self.tracker.update(frame, self.now)
            if result:
                events.append(result)
        return events

    def test_stable_changes_once_and_across_laps(self):
        self.assertEqual(self.feed(5, 600), [])
        self.assertEqual(self.feed(4, 30), [])
        self.assertEqual(self.feed(4, 180), [
            dict(text="Выиграл позицию. Место 4.", position=4, delta=1)
        ])
        self.feed(4, 180)
        self.assertEqual(self.feed(3, lap=2)[0]["delta"], 1)
        self.feed(3, 300, lap=2)
        self.assertEqual(self.feed(4, lap=2), [
            dict(text="Потерял позицию. Место 4.", position=4, delta=-1)
        ])

    def test_repeated_changes_describe_only_the_ranks(self):
        self.feed(5)
        self.assertEqual(len(self.feed(4)), 1)
        self.assertEqual(self.feed(5, 310), [])
        self.assertEqual(self.feed(4), [
            dict(text="Позиции меняются. Место 4.", position=4, delta=0, contested=True)
        ])
        self.assertEqual(self.feed(5, 1000), [dict(text="Потерял позицию. Место 5.", position=5, delta=-1)])
        self.assertNotIn("contested", self.feed(4)[0])

    def test_fluctuations_and_unconfirmed_jumps_are_silent(self):
        self.feed(8)
        for _ in range(12):
            self.assertEqual(self.feed(7, 12), [])
            self.assertEqual(self.feed(8, 3), [])
        self.assertEqual(self.feed(3), [])
        self.assertEqual(self.feed(8), [])

    def test_skip_two_places_near_the_timing_line(self):
        self.feed(11)
        self.assertEqual(self.feed(10, 43), [])
        self.assertEqual(self.feed(8, 62), [])
        self.assertEqual(self.feed(8, 450, lap=2),
                         [dict(text="Место 8.", position=8, delta=0)])

    def test_rank_and_field_change_a_frame_apart(self):
        self.feed(8, totalCars=13)
        self.assertEqual(self.feed(7, 1, totalCars=13), [])
        self.assertEqual(self.feed(7, 70, totalCars=12), [])
        self.assertEqual(self.feed(7, 300, totalCars=12),
                         [dict(text="Место 7.", position=7, delta=0)])
        self.assertEqual(self.feed(7, 600, totalCars=11), [])

    def test_latest_rank_after_rapid_exchange(self):
        self.feed(5)
        self.assertEqual(len(self.feed(6)), 1)
        self.assertEqual(self.feed(7), [])
        self.assertEqual(self.feed(8), [])
        self.assertEqual(self.feed(9, 500), [dict(text="Потерял 3 позиции. Место 9.", position=9, delta=-3)])

    def test_pending_rank_never_crosses_sessions(self):
        self.feed(5)
        self.feed(6)
        self.assertEqual(self.feed(7), [])
        self.assertEqual(self.feed(7, 600, sid="b"), [])

    def test_neutral_rank_after_pit(self):
        self.feed(11)
        self.assertEqual(self.feed(12, speed=0), [])
        self.assertEqual(self.feed(12, pitActive=True, speed=0), [])
        self.assertEqual(self.feed(12, pitExit=True), [])
        self.assertEqual(self.feed(12, 65), [])
        self.assertEqual(self.feed(12, 500), [dict(text="Место 12.", position=12, delta=0)])

    def test_discontinuities_do_not_compare_across_a_gap(self):
        for interruption in (
            dict(state="pause"), dict(state="menu"), dict(sid="b"), dict(car=456),
            dict(totalCars=9), dict(total=0), dict(lap=0), dict(lap=5),
            dict(finished=True), dict(speed=0), dict(speed=float("nan")),
            dict(pitActive=True), dict(pitExit=True), dict(gear="R"),
        ):
            with self.subTest(interruption=interruption):
                self.feed(6)
                self.assertEqual(self.feed(5, 1, **interruption), [])
                self.assertEqual(self.feed(5), [])
        for pos in (None, -1, 0, 17):
            self.feed(6)
            self.assertEqual(self.feed(pos, 1), [])
            self.assertEqual(self.feed(5), [])
        self.now += 1
        self.assertEqual(self.feed(4), [])
        self.seq += 1
        self.assertEqual(self.feed(3), [])
        self.seq -= 1
        self.assertEqual(self.feed(2), [])

    def test_clock_and_sequence_wrap(self):
        self.seq = 2**32 - 85
        self.feed(5)
        self.assertEqual(self.feed(4)[0]["delta"], 1)
        self.now -= 10
        self.assertEqual(self.feed(3), [])


if __name__ == "__main__":
    unittest.main()
