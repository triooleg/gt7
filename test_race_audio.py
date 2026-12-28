import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from race_audio import RaceAudio, SILENCE, recordings


class AudioTests(unittest.IsolatedAsyncioTestCase):
    def test_relay_returns_to_same_race_after_long_gap(self):
        with tempfile.TemporaryDirectory() as d:
            store = RaceAudio(Path(d))
            sid = "a"*32
            store.observe(sid, 0)
            first = store.observe(sid, 120)
            resumed = store.observe(sid, 154)
            self.assertEqual(resumed["offset"], int(154/.024)*len(SILENCE))
            self.assertGreater(resumed["offset"], first["offset"])
            self.assertEqual(store.observe("b"*32, 190)["offset"], 0)
            self.assertNotIn(sid, store.times)

    async def test_upload_reconnect_tail_download_delete(self):
        with tempfile.TemporaryDirectory() as d:
            store = RaceAudio(Path(d))
            sid = "a"*32
            now = time.monotonic()
            self.assertIsNone(store.observe(sid, now-10, False))
            self.assertFalse(store.active(sid))
            self.assertEqual(store.observe(sid, now)["offset"], 0)
            self.assertEqual(store.observe(None, now+12)["sid"], sid)
            self.assertIsNone(store.observe(None, now+23))

            @web.middleware
            async def auth(request, handler):
                request["relay"] = request.headers.get("Test-Relay") == "yes"
                return await handler(request)

            app = web.Application(middlewares=[auth], client_max_size=4096)
            app.router.add_post("/upload", store.upload)
            app.router.add_get("/audio/{id}", store.file)
            app.router.add_delete("/audio/{id}", store.file)
            async with TestClient(TestServer(app)) as client:
                url = "/upload?sid="+sid+"&offset=0"
                file = "/audio/"+sid
                headers = {"Content-Type": "audio/mpeg", "Test-Relay": "yes"}
                part = SILENCE*49
                self.assertEqual((await client.post(url, data=part)).status, 403)
                self.assertEqual((await client.post(url, headers=headers, data=b"bad")).status, 400)
                for _ in range(2):
                    self.assertEqual((await client.post(url, headers=headers, data=part)).status, 204)
                self.assertEqual((await client.delete(file)).status, 409)
                self.assertEqual((await client.get(file)).status, 409)
                offset = len(part)+len(SILENCE)
                res = await client.post(url[:-1]+str(offset), headers=headers, data=part)
                self.assertEqual(res.status, 204)
                store.observe(None, now+31)
                self.assertEqual((await client.post(url, headers=headers, data=part)).status, 400)
                rows = [{"id": sid}]
                store.sizes(rows)
                self.assertEqual(rows[0]["audioBytes"], offset+len(part))
                download = await client.get(file)
                self.assertEqual(download.content_type, "audio/mpeg")
                self.assertEqual(await download.read(), part+SILENCE+part)
                self.assertEqual((await client.delete(file)).status, 200)
                self.assertEqual((await client.get(file)).status, 404)
                self.assertFalse(list(recordings(d)))

    async def test_safe_paths_and_reserve(self):
        with tempfile.TemporaryDirectory() as d:
            store = RaceAudio(d)
            with self.assertRaises(web.HTTPNotFound):
                store.path("../other")
            with patch("race_audio.shutil.disk_usage") as disk:
                disk.return_value.free = 1
                with self.assertRaises(web.HTTPInsufficientStorage):
                    store.append("a"*32, 0, SILENCE)
