import ipaddress
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
import server
from storage import Store


class UsageHTTP(unittest.IsolatedAsyncioTestCase):
    async def test_access_and_confirmation(self):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(
            server, source="live", data=Path(tmp), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            (Path(tmp) / "sessions.json").write_text(json.dumps({"fixture": time.time() + 60}))
            app = server.make_app()
            race = app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            race.db = Store(Path(tmp) / "test.sqlite", minimum=0)
            try:
                async with TestClient(TestServer(app)) as client:
                    url = str(client.make_url("/")).rstrip("/")
                    headers = {"Origin": url, "Cookie": "hc=fixture"}
                    path = "/api/v1/data-usage"
                    with patch.object(server, "origin", url):
                        self.assertEqual((await client.get(path)).status, 401)
                        for asset in ("/data-usage.css", "/data-usage.js"):
                            self.assertEqual((await client.get(asset)).status, 200)
                        res = await client.get(path, headers=headers)
                        self.assertEqual(res.status, 200)
                        self.assertEqual(res.headers["Cache-Control"], "no-store")
                        self.assertGreater((await res.json())["dbBytes"], 0)
                        msg = dict(category="voice", confirm=True)
                        async def post(body, h=headers):
                            return (await client.post(path, headers=h, json=body)).status
                        self.assertEqual(await post(msg, {"Origin": url}), 401)
                        self.assertEqual(await post(msg, dict(headers, Origin="https://invalid")), 403)
                        for bad in (None, "true", 1, False):
                            self.assertEqual(await post(dict(msg, confirm=bad)), 400)
                        self.assertEqual(await post(dict(msg, category="all")), 400)
                        race.voice_log.append({})
                        for state in ("running", "pause", "stale"):
                            with patch.object(race, "state", return_value=state):
                                self.assertEqual(await post(msg), 409)
                        self.assertTrue(race.voice_log)
                        self.assertEqual(await post(msg), 200)
                        self.assertFalse(race.voice_log)
                        # Full reset is deliberately separate from the per-category confirmation.
                        race.db.save("session", ("before", 1, "{}"))
                        race.db.save("lap", ("lap", "before", 1))
                        race.db.save("frame", {"lid": "lap", "seq": 17})
                        race.voice_log.append({"phase": "start"})
                        race.audio.update(test=b"voice", old=b"report")
                        reset = dict(category="all", confirm=True, phrase="УДАЛИТЬ ВСЁ")
                        for bad in ("", "delete", True, "УДАЛИТЬ"):
                            self.assertEqual(await post(dict(reset, phrase=bad)), 400)
                        self.assertEqual(await post(dict(reset, confirm=False)), 400)
                        self.assertEqual(await post(reset, {"Origin": url}), 401)
                        self.assertEqual(await post(reset, dict(headers, Origin="https://invalid")), 403)
                        with patch.object(race, "state", return_value="running"):
                            self.assertEqual(await post(reset), 409)
                        self.assertTrue(race.voice_log)
                        with patch.object(race.engine, "sid", "before"):
                            self.assertEqual(await post(reset), 409)
                        race.db.barrier()
                        self.assertEqual(len(race.db.rows("SELECT id FROM samples")), 1)
                        res = await client.post(path, headers=headers, json=reset)
                        self.assertEqual(res.status, 200)
                        result = await res.json()
                        self.assertTrue(result["reset"])
                        self.assertEqual(result["sessions"], 0)
                        self.assertFalse(race.voice_log)
                        self.assertEqual(race.audio, {"test": b"voice"})
                        self.assertEqual(race.db.rows("SELECT id FROM samples"), [])
                        self.assertEqual(await post(dict(reset, phrase="ВИДАЛИТИ ВСЕ")), 200)
                        race.db.save("session", ("after", 1, "{}"))
                        race.db.barrier()
                        self.assertEqual(race.db.rows("SELECT id FROM sessions"), [{"id": "after"}])
            finally:
                race.db.close()
