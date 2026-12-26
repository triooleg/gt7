import ipaddress
import time
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
from demo import sample
import server


class ReceiverTests(unittest.TestCase):
    def test_source_and_bad_length(self):
        with tempfile.TemporaryDirectory() as d, patch.object(server, "data", Path(d)), patch.object(server, "ps5", "console"):
            r = server.Race()
            r.recorder.start()
            try:
                r.datagram_received(b"xyz", ("foreign", 1))
                r.datagram_received(b"xyz", ("console", 1))
            finally:
                r.recorder.stop()
            self.assertEqual(r.recorder.status()["count"], 1)
            self.assertEqual(r.stats["invalid"], 1)

    def test_generation(self):
        r = server.Race()
        r.pending = r.lap_pending = r.event = True
        r.updates["position"] = True
        r.decoder.generation += 1
        r.sync_format()
        self.assertEqual(r.generation, 1)
        self.assertFalse(r.pending or r.lap_pending or r.event or r.updates)
        r.sync_format()
        self.assertEqual(r.generation, 1)

    def test_latency(self):
        self.assertIsNone(server.percentiles([]))
        self.assertEqual(server.percentiles(range(1,101)), [50,95,99])

    def test_without_data(self):
        r = server.Race(replay=True)
        self.assertIsNone(r.recorder)
        self.assertFalse(r.voices)
        r.receive(sample(0), 1000)
        self.assertEqual(r.stats["received"], 1)



class DiagnosticRoutes(unittest.IsolatedAsyncioTestCase):
    async def test_record_and_replay(self):
        with tempfile.TemporaryDirectory() as d, patch.multiple(
            server, source="live", data=Path(d), net=ipaddress.ip_network("127.0.0.0/8"),
        ):
            (Path(d) / "sessions.json").write_text(json.dumps({"fixture": time.time() + 60}))
            app = server.make_app()
            race = app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            url = "/api/v1/captures"
            auth = {"Cookie": "hc=fixture"}
            async with TestClient(TestServer(app)) as c:
                u = str(c.make_url("/")).rstrip("/")
                with patch.object(server, "origin", u):
                    self.assertEqual((await c.get(url)).status, 401)
                    self.assertEqual((await c.post(url, headers=auth)).status, 403)

                    async def send(action, **kw):
                        return await c.post(url, headers={**auth, "Origin": u}, json=dict(action=action, **kw))

                    self.assertEqual((await send("format", mode="C")).status, 200)
                    self.assertEqual(race.decoder.status()["status"], "unsupported")
                    self.assertEqual((await send("start")).status, 200)
                    self.assertTrue(race.recorder.active)
                    self.assertEqual((await send("format", mode="B")).status, 409)
                    race.recorder.record(b"bad", time.monotonic(), result="invalid")
                    result = await (await send("stop")).json()
                    key = result["files"][0]["id"]
                    before = race.stats.copy()
                    async with c.ws_connect("/api/v1/replay/"+key+"/live", headers=auth, origin=u) as ws:
                        first = await ws.receive_json(timeout=2)
                        self.assertTrue(first["paused"] and first["muted"])
                        self.assertEqual(first["source"], "replay")
                        await ws.send_json({"action":"step"})
                        self.assertEqual((await ws.receive_json(timeout=2))["stats"]["invalid"], 1)
                        self.assertEqual(race.stats, before)
                    self.assertEqual((await send("delete", id="../other")).status, 400)
                    self.assertEqual((await send("delete", id=key)).status, 200)
                    self.assertFalse(race.recorder.list())
