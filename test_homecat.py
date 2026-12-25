import unittest, tempfile, math, sqlite3, time
from pathlib import Path
from types import SimpleNamespace
from adapter import Decoder
from demo import sample
from engineer import Engineer, features, advice, fuel_plan
from strategy import target_speed, line_tip, crossing, pit_window, tyre_tip
from storage import Store
import server


class WheelTests(unittest.TestCase):
    def setUp(self):
        self.packet = SimpleNamespace(
            current_gear=3, flags=1, packet_id=12, current_lap=2, total_laps=4,
            speed_mps=30, engine_rpm=3200, throttle=128, brake=0,
            fuel_level=45, fuel_capacity=60, car_code=3659,
            position_x=1, position_y=2, position_z=3, race_start_pos=3, total_cars=10,
            last_lap_time_ms=102000, best_lap_time_ms=101000,
            is_paused=False, is_loading=False, cars_on_track=True,
            tire_fl_temp=69.99, tire_fr_temp=70, tire_rl_temp=95, tire_rr_temp=95.01,
            wheel_fl_rps=-100, wheel_fr_rps=90, wheel_rl_rps=-80, wheel_rr_rps=0,
            tire_fl_radius=.3, tire_fr_radius=.31, tire_rl_radius=.32, tire_rr_radius=.33,
        )
        self.decoder = Decoder()
        self.decoder._handle_data = lambda _: setattr(self.decoder, "telemetry", self.packet)

    def test_wheel_order_units_and_temperature_precision(self):
        f = self.decoder.decode(bytes(296))
        self.assertEqual(f["wheelKmh"], [108, 100.44, 92.16, 0])
        self.assertEqual(f["speed"], 108)
        self.assertEqual(f["tyres"], [69.99, 70, 95, 95.01])

    def test_unavailable_channels_are_independent(self):
        self.packet.tire_fl_radius = 0
        self.packet.tire_fr_radius = -1
        self.packet.wheel_rl_rps = math.nan
        self.packet.tire_fr_temp = math.inf
        del self.packet.tire_rr_temp
        f = self.decoder.decode(bytes(296))
        self.assertEqual(f["wheelKmh"], [None, None, None, 0])
        self.assertEqual(f["tyres"], [69.99, None, 95, None])
        self.assertEqual(f["state"], "running")
        del self.packet.tire_rr_radius
        self.assertEqual(self.decoder.decode(bytes(296))["wheelKmh"], [None] * 4)

    def test_start_position_is_not_live_race_context(self):
        f = self.decoder.decode(bytes(296))
        self.assertEqual(f["pos"], [1, 2, 3])
        self.assertIsNone(f.get("raceContext"))
        self.assertIsNone(f.get("tyreWearPct"))
        self.assertIsNone(f.get("position"))
        self.assertIsNone(f.get("fieldSize"))


class Tests(unittest.TestCase):
    def test_fuel(self):
        self.assertEqual(fuel_plan(18, 3, 7), dict(range=5.67, add=4, target=22))
        self.assertIsNone(fuel_plan(18, 0, 7))
        p = pit_window(
            8,
            21,
            3,
            50,
            1,
            {"scenarios": {str(k): 600 + 5 * (k - 1) for k in range(1, 7)}},
        )
        self.assertEqual((p["in_laps"], p["add"], p["target"]), (1, 4, 22))

    def test_tyre(self):
        self.assertIn("20", tyre_tip([20, 50, 70, 80], []))
        self.assertIn("Темп", tyre_tip(None, [90] * 3 + [91] * 3))
        self.assertIsNone(tyre_tip(None, [90] * 3))

    def test_projection(self):
        def pos(s, t):
            return dict(pos=[s, 0, 0], s=s, t=t)

        a, b = pos(0, 29), pos(2, 31)
        self.assertEqual(crossing((a, b, pos(1, 30.32)), 1)[2], 320)
        self.assertEqual(crossing((a, b, pos(1, 30.47)), 1)[2] - 320, 150)
        self.assertEqual(
            crossing((pos(0, 29.32), pos(2, 31.32), pos(1, 30)), 1)[2], -320
        )

    def test_tips(self):
        base = dict(brake=30, gas=90, minimum=90, exit=135, duration=12, lift=False)
        for key, word in [
            ({"brake": 40, "minimum": 85}, "раньше"),
            ({"brake": 10}, "позже"),
            ({"gas": 110}, "газ"),
            ({"lift": True}, "плавнее"),
        ]:
            bad = dict(base, exit=125, duration=12.4, **key)
            self.assertIsNone(advice(base, [bad] * 2))
            self.assertIn(word, advice(base, [bad] * 3))
        self.assertEqual(target_speed([117, 120, 118]), 118)
        self.assertIsNone(target_speed([117, 120, 138]))
        self.assertIn("левее", line_tip([2] * 3, True))
        self.assertIn("правее", line_tip([-2] * 3, True))
        self.assertIsNone(line_tip([-2] * 3, False))

    def test_gas(self):
        points = [
            dict(
                s=i,
                t=i / 20,
                speed=i + 60,
                brake=0,
                gas=100 if i == 1 or i >= 20 else 30 if i >= 7 else 0,
            )
            for i in range(30)
        ]
        z = features(points)
        self.assertEqual((z["gas"], z["full"]), (7, 20))

    def test_laps(self):
        events = []
        writes = []
        e = Engineer(
            events.append, lambda k, v: writes.append((k, v)), {"confirmed": True}
        )
        for i in range(7300):
            e.feed(sample(i), 100 + i / 60)
        self.assertTrue(e.zones)
        self.assertTrue(events)
        self.assertEqual(len(e.times), 3)
        self.assertEqual([r[0] for k, r in writes if k == "close"][1:], [30000] * 3)
        self.assertEqual([r[2] for k, r in writes if k == "close"][0], "partial")
        self.assertLess(abs(e.prev["delta"]), 5)
        e.feed(sample(7301), 300)
        self.assertEqual(e.reason, "gap")

    def test_pause_and_delayed_time(self):
        writes = []
        e = Engineer(lambda msg: None, lambda k, v: writes.append((k, v)))
        e.feed(sample(0), 100)
        e.feed(dict(sample(1), state="pause"), 105)
        e.feed(sample(2), 120)
        e.feed(dict(sample(1800), last=0), 145)
        e.feed(dict(sample(1801), last=30111), 145.1)
        self.assertEqual([v[1] for k, v in writes if k == "close"], [30000])
        self.assertEqual([v[0] for k, v in writes if k == "confirm"], [30111])
        e.feed(dict(sample(1802), last=30111), 145.2)
        e.feed(dict(sample(3500), last=30111), 270.9)
        e.feed(dict(sample(3600), last=111567), 271)
        self.assertEqual([v[0] for k, v in writes if k == "close"][-1], 111567)

    def test_finish(self):
        events = []
        writes = []
        e = Engineer(events.append, lambda k, v: writes.append((k, v)))
        for i in range(4 * 1800 + 8):
            e.feed(dict(sample(i), total=4 if i <= 7200 else 0), i / 60 + 100)
        self.assertEqual(sum(k == "lap" for k, v in writes), 4)
        self.assertEqual(sum(k == "finished" for k, v in writes), 1)
        self.assertEqual(sum("Финиш" in v["text"] for v in events), 1)
        self.assertIsNone(e.sid)
        self.assertEqual([v[0] for k, v in writes if k == "close"][-1], 30000)

    def test_sequence(self):
        r = server.Race()
        r.engine.save = lambda *a: None
        r.engine.emit = lambda *a: None
        n = time.monotonic()
        for index, seq in enumerate([2**32 - 1, 0, 1, 1, 0, 3]):
            r.receive(dict(sample(index), seq=seq), n - 5 + index / 60)
        self.assertEqual(r.stats["received"], 4)
        self.assertEqual(r.stats["missing"], 1)
        self.assertEqual(r.state(), "offline")
        r.receive(sample(0), n)
        self.assertEqual(r.stats["reset"], 1)
        self.assertEqual(r.state(), "running")

    def test_disk(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "test.sqlite"
            s = Store(p)
            s.save("session", ("s", 1, ""))
            s.save("lap", ("a", "s", 1))
            s.save("close", (30000, 30000, "candidate", "a"))
            s.save("lap", ("b", "s", 2))
            s.close()
            s = Store(p, minimum=999999)
            self.assertEqual(
                [x["reason"] for x in s.rows("SELECT reason FROM laps ORDER BY rowid")],
                ["candidate", "interrupted"],
            )
            s.save("frame", {"lid": "b", "seq": 2})
            s.close()
            self.assertTrue(s.error)
            self.assertEqual(s.lost, 1)


if False:
    unittest.main()


class VoiceTests(unittest.IsolatedAsyncioTestCase):
    async def test_voice_routing(self):
        import asyncio
        r = server.Race()
        r.state = lambda: "running"
        for name in ("denis", "irina", "dmitri"):
            q = asyncio.Queue(1)
            q.voice = name
            r.clients[name] = q
            r.voices[name] = server.Speech(name)
            r.voices[name].wav = lambda text, v=name: v.encode()
        await r.render({"id": "race", "text": "test", "ttl": 5}, 0, time.monotonic())
        for name, q in r.clients.items():
            event = q.get_nowait()[0]
            self.assertEqual(event["voice"], name)
            self.assertEqual(r.audio[event["id"]], name.encode())
            self.assertTrue(q.empty())

    async def test_check_survives_cache_rotation(self):
        r = server.Race()
        r.audio["test"] = b"test"
        r.speech.wav = lambda text: b"voice"
        r.state = lambda: "running"
        for i in range(20):
            await r.render(
                {"id": str(i), "text": "test", "ttl": 5}, 0, time.monotonic()
            )
        self.assertEqual(r.audio.get("test"), b"test")
        self.assertIn("19", r.audio)
        self.assertLessEqual(len(r.audio), 12)


if __name__ == "__main__":
    unittest.main()
