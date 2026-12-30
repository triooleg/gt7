"""Loopback API contract without downloading optional speech engines."""
import asyncio
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from windows.ai_http import attach


class LocalSpeechTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.pack = AsyncMock()
        self.pack.profile.return_value = {"available": True, "engines": [
            dict(id="whisper-cpp", ready=True, supported=True, active=True)]}
        self.pack.transcribe.return_value = "fuel"
        self.pack.prepare.return_value = True
        self.busy = False
        app = web.Application(client_max_size=4096)
        attach(app, self.pack, lambda: self.busy, asyncio.Lock())
        self.client = TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.start = "/api/v1/ai/install?engine=whisper-cpp"
        self.audio = "/api/v1/ai/transcribe?engine=whisper-cpp&lang=en"

    async def test_warm_and_question(self):
        res = await self.client.post(self.start, json={})
        self.assertTrue((await res.json())["ready"])
        self.pack.install.assert_not_called()
        self.busy = True
        self.assertEqual((await self.client.post(self.start, json={})).status, 409)
        data = bytes(192000)
        self.assertEqual(await (await self.client.post(self.audio, data=data)).json(), {"text":"fuel"})
        self.pack.transcribe.assert_awaited_once_with("whisper-cpp", "en", data)

    async def test_reject_malformed_relay_and_inactive(self):
        for size in (2, 9599, 9601, 192002):
            self.assertEqual((await self.client.post(self.audio, data=bytes(size))).status, 400)
        self.pack.profile.return_value["engines"][0]["active"] = False
        self.assertEqual((await self.client.post(self.audio, data=bytes(9600))).status, 409)
        res = await self.client.get("/api/v1/ai/profile", cookies={"hc_relay":"test"})
        self.assertEqual(res.status, 403)
        self.pack.transcribe.assert_not_called()

    async def test_cancel_on_race_start(self):
        started = asyncio.Event()
        async def warm(engine):
            started.set()
            await asyncio.sleep(10)
        self.pack.prepare.side_effect = warm
        req = asyncio.ensure_future(self.client.post(self.start, json={}))
        await asyncio.wait_for(started.wait(), 2)
        self.busy = True
        self.assertEqual((await asyncio.wait_for(req, 2)).status, 409)
