import unittest, tempfile, math, sqlite3, time
import collections, ipaddress, json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from aiohttp.test_utils import TestClient, TestServer
from adapter import Decoder
from demo import sample
from engineer import Engineer, features, advice, fuel_plan, spoken_time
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


class LapResultTests(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.writes = []
        self.e = Engineer(self.events.append, lambda k, v: self.writes.append((k, v)))

    @property
    def results(self):
        return [e for e in self.events if e.get("kind") == "lap_result"]

    def frames(self, start, stop, last, **fields):
        for i in range(start, stop, 6):
            self.e.feed(dict(sample(i), last=last, **fields), 100 + i / 60)

    def test_time_and_extrema_are_session_local(self):
        self.assertEqual(spoken_time(107376), "минута 47, 376")
        self.assertEqual(spoken_time(61005), "минута 1, ноль ноль 5")
        for index, last in enumerate([0, 20000, 30000, 29800, 30200, 30100]):
            self.frames(1800 * index, 1800 * (index + 1), last)
        self.assertEqual([e["lap"] for e in self.results], [1, 2, 3, 4, 5])
        self.assertEqual([e["best_ms"] for e in self.results], [None, 30000, 29800, 29800, 29800])
        self.assertEqual([e["result"] for e in self.results], [None, None, "best", "worst", None])
        self.assertIn("Это твой лучший круг", self.results[2]["text"])
        self.assertIn("Это твой худший круг", self.results[3]["text"])
        self.assertIn("Лучший — 29, 800", self.results[4]["text"])
        self.assertTrue(all(e["priority"] < 4 for e in self.results))
        old_sid = self.e.sid
        self.e.feed(sample(0), 300)
        self.assertIsNone(self.e.best_ms)
        self.assertIsNone(self.e.worst_ms)
        self.assertNotEqual(old_sid, self.e.sid)

    def test_race_start_and_finish_summary(self):
        self.frames(0, 1800, 0, total=3)
        self.frames(1800, 3600, 34000, total=3, best=34000)
        self.frames(3600, 5400, 29000, total=3, best=29000)
        self.frames(5400, 5430, 30000, total=3, best=29000)
        self.assertEqual(self.results[1]["result"], "best")
        self.assertIn("Худший — 34, ноль ноль 0", self.results[-1]["text"])
        self.assertEqual(self.results[-1]["worst_ms"], 34000)

    def test_fuel_without_litres_and_refuel(self):
        self.frames(0, 1800, 0, total=4)
        self.frames(1800, 3150, 30000, total=4)
        self.assertEqual(self.e.plan["remaining"], 3)
        self.assertEqual(self.e.plan["rate"], 3)
        messages = [e for e in self.events if e.get("kind") == "fuel" and e["lap"] == 2]
        self.assertEqual(len(messages), 1)
        self.assertIn("до финиша хватит", messages[0]["text"])
        self.assertNotIn("литр", messages[0]["text"])
        self.frames(3150, 3168, 30000, total=4, fuel=60)
        self.assertIsNone(self.e.plan)

    def test_fuel_deficit_and_static_gauge(self):
        for i in range(0, 3200, 6):
            self.e.feed(dict(sample(i), fuel=7-i/600, capacity=50, total=4), 100+i/60)
        warning = [e for e in self.events if e.get("kind") == "fuel"][-1]
        self.assertIn("В боксы", warning["text"])
        self.assertEqual(warning["priority"], 3)
        self.assertEqual(self.e.plan["add_pct"], 11)
        self.e.finish("restart")
        self.frames(0, 1800, 0, fuel=100, capacity=100)
        self.frames(1800, 3600, 30000, fuel=100, capacity=100)
        self.assertIsNone(self.e.plan)
        static = [e for e in self.events if "не изменился" in e.get("text", "")]
        self.assertEqual(len(static), 1)

    def test_grid_and_straight(self):
        for i in range(0, 2700, 6):
            f = dict(sample(i), lap=1, gridPosition=7, totalCars=16, gas=95,
                     pos=[i*.8, 0, 0], speed=172, brake=0, last=0)
            self.e.feed(f, 100+i/60)
        self.assertEqual([e["text"] for e in self.events if e.get("kind")=="grid"],
                         ["Стартовая позиция 7 из 16."])
        reports = [e for e in self.events if e.get("kind")=="straight"]
        self.assertEqual(len(reports), 1)
        self.assertIn("Остаток", reports[0]["text"])
        self.e.now += 36
        self.e.straight_report(dict(f, delta=500))
        self.assertNotIn("percent", self.events[-1])
        self.assertIn("Проигрываем", self.events[-1]["text"])
        self.assertTrue(f["straight"])
        self.assertFalse(self.e.straight(dict(f,gas=35)))
        self.assertFalse(self.e.straight(dict(f,brake=5)))

    def test_no_grid_or_stats_in_solo_bends(self):
        for i in range(0, 2700, 6):
            self.e.feed(dict(sample(i), gridPosition=1, totalCars=1, gas=95, brake=0), 100+i/60)
        self.assertFalse(any(e.get("kind") in ("grid","straight") for e in self.events))

    def test_change_of_position_in_race(self):
        for i in range(300):
            self.e.feed(dict(sample(i), gridPosition=4 if i < 100 else 3,
                             totalCars=12), 100+i/60)
        calls = [e for e in self.events if e.get("kind") == "position"]
        self.assertEqual([e["position"] for e in calls], [3])

    def test_full_opening_lap_compared_with_second(self):
        self.frames(0, 1800, 0)
        self.frames(1800, 3600, 30100)
        self.frames(3600, 3630, 29950)
        self.assertEqual([r["best_ms"] for r in self.results], [30100, 29950])
        self.assertEqual(self.results[-1]["result"], "best")

    def test_equal_then_delayed_time_only_once(self):
        self.frames(0, 1800, 0)
        self.frames(1800, 5400, 30000)
        self.assertEqual([e["result"] for e in self.results], [None, None])
        self.frames(5400, 5460, 30000)
        self.assertEqual(len(self.results), 2)
        self.frames(5460, 5700, 29876)
        self.assertEqual(len(self.results), 3)
        self.assertEqual(self.results[-1]["result"], "best")
        self.assertEqual(self.e.times[-1], 29.876)
        self.assertEqual([v[0] for k, v in self.writes if k == "confirm"], [29876])

    def test_pause_skip_missing_and_stale_do_not_set_records(self):
        self.frames(0, 1800, None)
        self.frames(1800, 3600, 31000)
        self.frames(3600, 3612, 30000)
        self.frames(3612, 3630, 30000, state="pause")
        self.frames(3630, 5400, 30000)
        self.frames(5400, 7200, 28000)
        self.assertFalse(self.results[-1]["comparable"])
        self.assertEqual(self.e.best_ms, 30000)
        self.frames(7200, 9000, None)
        self.frames(10800, 10860, 29000)
        self.assertEqual([e["lap"] for e in self.results], [1, 2, 3])

    def test_finish_immediate_and_late(self):
        for late in (True, False):
            with self.subTest(late=late):
                self.events.clear()
                self.frames(0, 1800, 0, total=2)
                self.frames(1800, 3600, 31000, total=2)
                self.frames(3600, 3630, 31000 if late else 30000, total=2)
                self.frames(3630, 3900, 30000, total=0)
                self.assertEqual(len(self.results), 2)
                self.assertTrue(self.results[-1]["finished"])
                self.assertEqual(self.results[-1]["last_ms"], 30000)
                self.assertEqual(self.results[-1]["sid"], self.results[0]["sid"])
                self.assertEqual(sum("Финиш" in e["text"] for e in self.events), 1)
                self.assertIsNone(self.e.sid)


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

    def test_rows_releases_connection_even_on_query_error(self):
        store = SimpleNamespace(path=":memory:")
        for sql in ("SELECT 1 AS n", "SELECT * FROM missing"):
            with self.subTest(sql=sql):
                db = sqlite3.connect(store.path)
                try:
                    with patch("storage.sqlite3.connect", return_value=db):
                        if "missing" in sql:
                            with self.assertRaises(sqlite3.OperationalError):
                                Store.rows(store, sql)
                        else:
                            self.assertEqual(Store.rows(store, sql), [{"n": 1}])
                    with self.assertRaises(sqlite3.ProgrammingError):
                        db.execute("SELECT 1")
                finally:
                    db.close()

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


class VoiceLogTests(unittest.IsolatedAsyncioTestCase):
    def test_validation_and_rate(self):
        msg = dict(type="voice-log", id="lap-1", phase="queued")
        for bad in (
            dict(id="a" * 97), dict(id=None), dict(id="a b"), dict(phase=[]),
            dict(seq=2**32), dict(age_ms=True), dict(target_ms=-2), dict(wait_ms=float("nan")),
            dict(kind="unknown"), dict(key="private"), dict(reason={"a": 1}),
            dict(text="private"), dict(voice="irina"), dict(type="other"),
        ):
            self.assertIsNone(server.parse_voice_log(json.dumps({**msg, **bad})))
        for raw in ("{", "null", "[]", json.dumps(msg) + " " * 1025):
            self.assertIsNone(server.parse_voice_log(raw))
        race = server.Race()
        recent = collections.deque()
        race.save = lambda *a: None
        with patch.object(server, "clock", return_value=0):
            for _ in range(21):
                race.record_voice_log(json.dumps(msg), "denis", recent)
        self.assertEqual(len(race.voice_log), 20)
        self.assertEqual(race.stats["voice-log-limited"], 1)
        with patch.object(server, "clock", return_value=1):
            race.record_voice_log(json.dumps(msg), "denis", recent)
        self.assertEqual(len(race.voice_log), 21)

    async def test_authenticated_ws_without_frames_and_restore(self):
        with tempfile.TemporaryDirectory() as d, patch.multiple(
            server, source="live", data=Path(d), net=ipaddress.ip_network("127.0.0.0/8"),
        ):
            (Path(d) / "sessions.json").write_text(json.dumps({"fixture": time.time() + 60}))
            app = server.make_app()
            race = app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()  # Test HTTP and WS without a UDP receiver or a Piper process.
            race.db = Store(Path(d) / "voice.sqlite", minimum=0)
            race.voices["irina"] = server.Speech("irina")
            path = "/api/v1/voice-log"
            auth = {"Cookie": "hc=fixture"}
            try:
                race.emit(dict(id="lap1", sid="finished", kind="lap_result"))
                async with TestClient(TestServer(app)) as c:
                    u = str(c.make_url("/")).rstrip("/")
                    with patch.object(server, "origin", u):
                        self.assertEqual((await c.get(path)).status, 401)
                        res = await c.get(path, headers={**auth, "Origin": "http://other"})
                        self.assertEqual(res.status, 403)
                        async with c.ws_connect("/api/v1/live", origin=u, headers=auth) as ws:
                            await ws.send_str("voice:irina")
                            await ws.send_str("played")
                            await ws.send_str("{invalid")
                            await ws.send_json(dict(type="voice-log", id="irina-lap1", phase="end", kind="lap"))
                            for phase in ("start", "cancel"):
                                await ws.send_json(dict(
                                    type="voice-log", id="never-store-this-id", phase=phase,
                                    kind="coach", key="brake", reason="busy", age_ms=12.3,
                                    seq=0, zone=1, lead_ms=None,
                                ))
                            await ws.send_str("ping:1")
                            for _ in range(12):
                                if (await ws.receive_json(timeout=2))["type"] == "pong":
                                    break
                            else:
                                self.fail("no pong after voice log")
                        resp = await c.get(path, headers=auth)
                        self.assertEqual(resp.headers["Cache-Control"], "no-store")
                        rows = await resp.json()
                        self.assertEqual([r["phase"] for r in rows], ["cancel", "start", "end"])
                        self.assertTrue(all(r["voice"] == "irina" and r["at_ms"] > 0 for r in rows))
                        self.assertEqual(rows[0]["cue_id"], rows[1]["cue_id"])
                        self.assertNotEqual(rows[0]["id"], rows[1]["id"])
                        self.assertNotIn("never-store-this-id", json.dumps(rows))
                        self.assertIsNone(rows[0]["sid"])
                        self.assertEqual(rows[0]["age_ms"], 12)
                        self.assertNotIn("lead_ms", rows[0])
                        self.assertEqual(rows[2]["source_id"], "lap1")
                        self.assertEqual(rows[2]["sid"], "finished")
                        self.assertEqual(race.stats["played"], 1)
                        self.assertEqual(race.stats["voice-log-invalid"], 1)
                for i in range(81):
                    race.record_voice_log(json.dumps(dict(
                        type="voice-log", id="test", phase="ready", seq=i,
                    )), "denis", collections.deque())
            finally:
                race.db.close()
            self.assertEqual(race.db.lost, 0)
            restarted = server.Race()
            restarted.db = race.db
            restarted.restore_voice_log()
            self.assertEqual(len(restarted.voice_log), 80)
            self.assertEqual(restarted.voice_log, race.voice_log)
            self.assertEqual(restarted.voice_log[0]["seq"], 80)


class VoiceTests(unittest.IsolatedAsyncioTestCase):
    async def test_grid_clip_ready_before_start_and_bound_to_rank(self):
        r = server.Race()
        q = server.asyncio.Queue()
        q.roles = {"spotter": None}
        r.clients["driver"] = q
        calls = []
        r.voices = {"denis_uk": SimpleNamespace(wav=lambda line: calls.append(line) or line.encode())}
        r.state = lambda: "running"
        f = dict(state="running", lap=0, gridPosition=7, totalCars=12)
        r.prepare_grid(f, 0)
        r.prepare_grid(f, 2)
        self.assertFalse(r.grid_audio)
        q.roles["spotter"] = "denis_uk"
        for rank in (7, 6):
            r.prepare_grid(f, 3)
            r.prepare_grid(f, 4)
            await r.grid_audio["denis_uk"][1]
            self.assertTrue(q.empty())
            e = dict(id="grid", kind="grid", position=rank, text="", ttl=9)
            await r.render_voice(e, r.generation, server.clock(), "denis_uk")
            self.assertTrue(q.get_nowait()[0]["audio"])
            self.assertEqual(r.audio["denis_uk-grid"], f"Старт. Место {rank}.".encode())
        self.assertEqual(calls, ["Старт. Место 7.", "Старт. Место 7.", "Старт. Место 6."])

    async def test_lap_survives_simultaneous_pit_call(self):
        r = server.Race()
        r.clients["driver"] = object()
        r.save = lambda *args: None
        calls = []

        async def render(event, *_):
            calls.append(event["kind"])

        r.render = render
        r.emit(dict(kind="lap_result", priority=2, ttl=25))
        r.emit(dict(kind="pit", priority=3, ttl=5))
        await r.voice_task
        self.assertEqual(calls, ["pit", "lap_result"])

    async def test_reports_do_not_overwrite_each_other(self):
        r = server.Race()
        r.save = lambda *args: None
        r.clients["test"] = object()
        output = []

        async def render(event, *_):
            output.append(event["kind"])

        r.render = render
        for kind in ("fuel", "lap_result", "position", "status"):
            r.emit(dict(kind=kind, priority=2, ttl=15))
        await r.voice_task
        self.assertEqual(output, ["lap_result", "position", "fuel", "status"])

    async def test_final_result_crosses_menu_only_until_next_race(self):
        race = server.Race()
        race.state = lambda: "menu"
        race.finish_sid = "old"
        race.generation = 2
        event = dict(kind="lap_result", finished=True, sid="old")
        self.assertTrue(race.voice_session(event, 1))
        self.assertFalse(race.voice_session(dict(event, finished=False), 1))
        self.assertFalse(race.voice_session(dict(event, sid="other"), 1))
        race.engine.sid = "new"
        self.assertFalse(race.voice_session(event, 2))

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
