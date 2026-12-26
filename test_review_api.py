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
                        patch.object(server.adaptive, "choose", return_value=profile), \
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

    async def test_planner_access_and_savings(self):
        with TemporaryDirectory() as d, patch.multiple(
            server, source="live", data=Path(d), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            Path(d, "sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
            app = server.make_app()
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
                    self.assertEqual((await c.post(url, json=[], headers=headers)).status, 400)
                    self.assertEqual((await c.post(url, json={"config":{"laps":-1}}, headers=headers)).status, 400)
