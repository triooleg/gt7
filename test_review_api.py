import ipaddress
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
import server


class ReportPin(unittest.IsolatedAsyncioTestCase):
    async def test_training_cache_requires_current_session_and_car(self):
        with TemporaryDirectory() as d, patch.multiple(
            server, source="live", data=Path(d), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            Path(d, "sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
            app = server.make_app()
            engine = app.cleanup_ctx[0].__self__.engine
            app.cleanup_ctx.clear()
            engine.sid, engine.lid = "first", "lap"
            engine.points = [dict(car=1, pos=[0,0,0])]*300
            auth = {"Cookie":"hc=fixture"}
            async with TestClient(TestServer(app)) as c:
                async def request(query="&lid=lap"):
                    res = await c.get("/api/v1/training?mode=stable"+query, headers=auth)
                    self.assertEqual(res.status, 200)
                    return await res.json()

                a = dict(car=1, version="learned1", reference="a", trackId="ring",
                         times=[[2, 91234]], zones=[dict(n=1, side="Правый", v=100, marks=[])])
                b = dict(a, car=2, reference="b")
                with patch.object(server, "origin", str(c.make_url("/")).rstrip("/")), \
                        patch.object(server.adaptive, "choose", side_effect=[a,b,a]) as choose:
                    self.assertTrue((await request(""))["waiting"])
                    view = "&lid=lap&view=1"
                    self.assertTrue((await request(view))["waiting"])
                    choose.assert_not_called()
                    one = await request()
                    current = await request(view)
                    self.assertEqual((current["ms"], current["reference"], current["trackName"]),
                                     (91234, "a", "ring"))
                    self.assertEqual(current["zones"], [dict(n=1, side="Правый", v=100)])
                    self.assertNotIn("guide", current)
                    speed = await c.get("/api/v1/training?mode=speed"+view, headers=auth)
                    self.assertTrue((await speed.json())["waiting"])
                    self.assertEqual(len(choose.call_args.args[3]), 60)
                    self.assertEqual(len(choose.call_args.kwargs["start_trace"]), 240)
                    self.assertEqual((one["sid"], one["car"], one["trackId"]), ("first", 1, "ring"))
                    self.assertEqual((await request())["guide"], a)
                    engine.points = [dict(car=2, pos=[0,0,0])]*60
                    self.assertTrue((await request(view))["waiting"])
                    self.assertEqual((await request())["guide"], b)
                    self.assertEqual((await request(view))["reference"], "b")
                    engine.sid = "second"
                    self.assertTrue((await request(view))["waiting"])
                    self.assertTrue((await request())["waiting"])  # wrong car returned by chooser
                    self.assertEqual(choose.call_count, 3)
                def delayed(*args, **kwargs):
                    engine.sid = "next"
                    return b
                with patch.object(server, "origin", str(c.make_url("/")).rstrip("/")), \
                        patch.object(server.adaptive, "choose", side_effect=delayed):
                    self.assertTrue((await request())["waiting"])

    async def test_locked_control_and_access(self):
        with TemporaryDirectory() as d, patch.multiple(
            server, source="live", data=Path(d), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            Path(d, "sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
            app = server.make_app()
            race = app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            engine = race.engine
            engine.sid, engine.lid = "sid", "one"
            engine.points = [dict(car=1, pos=[0,0,0])]*60
            profile = dict(car=1, version="learned1", reference="ref", zones=[])
            auth = {"Cookie":"hc=fixture"}
            async with TestClient(TestServer(app)) as c:
                with patch.object(server, "origin", str(c.make_url("/")).rstrip("/")), \
                        patch.object(server.adaptive, "choose", return_value=profile) as choose, \
                        patch.object(server.corners, "review", return_value=dict(rows=[], lid="one")) as review:
                    url = "/api/v1/corners?mode=stable&lid=one"
                    for name in ("analysis", "analysis.csv", "analysis/one.json", "overlay"):
                        self.assertEqual((await c.get("/api/v1/"+name)).status, 401)
                    self.assertEqual((await c.get(url)).status, 401)
                    for control in ("gyro","wheel"):
                        res = await c.get("/api/v1/training?lid=one&mode=stable&surface=wet&input="+control, headers=auth)
                        self.assertEqual(res.status, 200)
                    self.assertEqual((await c.get(url, headers=auth)).status, 404)
                    engine.lid = "two"
                    for _ in range(2):
                        report = await (await c.get(url, headers=auth)).json()
                        self.assertEqual((report["input"], report["surface"]), ("gyro","wet"))
                    review.assert_called_once()
                    for engine.lid in ("two","three","four"):
                        engine.points = engine.points[:1]
                        r = await c.get("/api/v1/training?mode=stable&lid="+engine.lid, headers=auth)
                        self.assertEqual((await r.json())["guide"]["reference"], "ref")
                    choose.assert_called_once()
                    engine.sid, engine.lid = "new", "five"
                    engine.points *= 60
                    await c.get("/api/v1/training?mode=stable&lid=five", headers=auth)
                    self.assertEqual(choose.call_count, 2)

    def test_corner_voice(self):
        row = dict(type="voice-log", id="one", phase="end", kind="corner", zone=8,
                   parts=7, turn_ms=5211, delta_ms=-103, tip="long")
        self.assertEqual(server.parse_voice_log(json.dumps(row))[1]["delta_ms"], -103)
        for bad in [dict(tip="other"), dict(turn_ms=-1), dict(parts=8)]:
            self.assertIsNone(server.parse_voice_log(json.dumps(row | bad)))

    async def test_planner_access_and_savings(self):
        with TemporaryDirectory() as d, patch.multiple(
            server, source="live", data=Path(d), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            Path(d, "sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
            app = server.make_app()
            engine = app.cleanup_ctx[0].__self__.engine
            engine.sid = "race"
            app.cleanup_ctx.clear()
            payload = dict(config=dict(laps=5, fuel=24.5, capacity=41, reserve=1, rate=5, pace=100), live={})
            async with TestClient(TestServer(app)) as c:
                url = "/api/v1/strategy"
                origin = str(c.make_url("/")).rstrip("/")
                with patch.object(server, "origin", origin):
                    self.assertEqual((await c.post(url, json=payload, headers={"Origin":origin})).status, 401)
                    headers = {"Origin":origin, "Cookie":"hc=fixture"}
                    res = await c.post(url, json=payload, headers=headers)
                    self.assertEqual(res.status, 200)
                    plan = await res.json()
                    self.assertAlmostEqual(plan["target"], 4.7)
                    self.assertAlmostEqual(plan["save"], .3)
                    for revision in [3,1,2]:
                        body = dict(payload,live=dict(sid="race",revision=revision,source_seq=17))
                        report = await (await c.post(url,json=body,headers=headers)).json()
                        self.assertEqual(report["revision"],revision)
                    body["live"]["sid"]="foreign"
                    self.assertEqual((await c.post(url,json=body,headers=headers)).status,403)
                    self.assertEqual((await c.post(url, json=[], headers=headers)).status, 400)
                    self.assertEqual((await c.post(url, json={"config":{"laps":-1}}, headers=headers)).status, 400)
