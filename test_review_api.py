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
