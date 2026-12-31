"""Standalone Android host integration suite. Run in its own interpreter."""
import asyncio
import json
from pathlib import Path
import secrets
import socket
import sys
import tempfile
import time
import unittest
import wave

from aiohttp import ClientSession, CookieJar, WSServerHandshakeError, web
from aiohttp.test_utils import TestServer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "android/app/src/main/python"))
import mobile_engine as host


class Bridge:
    def __init__(self, data):
        self.data = data
        self.pin = ""
        self.config = {}
        self.stops = 0

    def ready(self, pin):
        self.pin = pin

    def relay(self):
        return json.dumps(self.config)

    def stopRelay(self):
        self.stops += 1

    def license(self, code):
        return json.dumps(dict(allowed=True, expires_at=int(time.time())+3600,
                               status="trial", failures=0, success=not code, message=""))

    def speak(self, language, text):
        path = self.data / (secrets.token_hex(8) + ".wav")
        with wave.open(str(path), "wb") as output:
            output.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
            output.writeframes(b"\x80\x04" * 2400)
        return str(path)


def frame(seq, **fields):
    return json.dumps(dict(flags=1, seq=seq, lap=2, total=5, car=123, rpm=5000, gear="3",
                           gas=55, brake=0, speed=120, fuel=30, capacity=50, last=90000,
                           best=89000, pos=[seq, 1, 5], tyres=[60, 61, 62, 63],
                           gridPosition=4,totalCars=12) | fields)


class MobileTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        self.url = f"http://127.0.0.1:{self.port}"
        self.api = self.url + "/api/v1/"
        self.c = ClientSession(cookie_jar=CookieJar(unsafe=True),headers={"Origin":self.url})
        self.addAsyncCleanup(self.c.close)
        self.addAsyncCleanup(self.shutdown)
        await self.start()

    async def start(self):
        self.bridge = Bridge(self.data)
        self.worker = asyncio.create_task(asyncio.to_thread(
            host.start, str(ROOT), str(self.data), self.port, self.bridge))
        for _ in range(500):
            if self.worker.done():
                await self.worker
            if self.bridge.pin:
                return
            await asyncio.sleep(.02)
        self.fail("startup timeout")

    async def shutdown(self):
        host.stop()
        await asyncio.wait_for(self.worker, 6)
        self.assertFalse(host.feed(frame(10)))

    async def pair(self):
        r = await self.c.post(self.api+"pair",data=self.bridge.pin)
        self.assertEqual(r.status,200)
        self.assertEqual((await self.c.post(self.api+"pair",data=self.bridge.pin)).status,403)

    async def status(self):
        return await (await self.c.get(self.api+"status")).json()

    async def test_delayed_delivery_keeps_history_but_not_freshness(self):
        await self.pair()
        start = time.monotonic_ns() - 700_000_000
        self.assertTrue(host.feed(frame(1), start))
        self.assertTrue(host.feed(frame(2), start + 581_000_000))
        async def read():
            race = host._active.race
            return race.last, race.snapshot()
        async def barrier():
            return await asyncio.wrap_future(asyncio.run_coroutine_threadsafe(
                read(), host._active.loop))
        stamp, snap = await barrier()
        self.assertGreater(snap["age"], 600)
        self.assertAlmostEqual(stamp, start/1e9 + 1/59.94, places=5)
        for seq in range(3, 37):
            self.assertTrue(host.feed(frame(seq), start + 581_000_000 + seq*130_000))
        stamp, snap = await barrier()
        self.assertEqual(snap["stats"]["received"], 36)
        self.assertEqual(snap["stats"].get("missing", 0), 0)
        self.assertAlmostEqual(stamp, start/1e9 + 35/59.94, places=5)
        self.assertTrue(host.feed(frame(100), start + 650_000_000))
        _, snap = await barrier()
        self.assertEqual(snap["stats"]["missing"], 63)

    async def test_dashboard(self):
        self.assertEqual((await self.c.get(self.url)).status,200)
        self.assertEqual((await self.c.get(self.api+"status")).status,401)
        await self.pair()
        missing = await self.c.get(self.api+"status",headers={"Origin":"https://example.org"})
        self.assertEqual(missing.status,403)
        self.assertTrue((await self.status())["androidLocal"])
        for path in ("guide","sessions","license","audio/test","audio/test?voice=alex",
                     "data-usage","discord","captures","analysis"):
            r = await self.c.get(self.api+path)
            self.assertEqual(r.status,200,path)
            await r.read()
        async with self.c.ws_connect(self.api+"live") as ws:
            self.assertEqual((await ws.receive_json())["state"],"waiting")
            for i in (1,2,2,1,4):
                self.assertTrue(host.feed(frame(i, total=6, nativeFinish=True)))
            host.feed(frame(5,speed=-10))
            msg=await ws.receive_json()
            self.assertEqual(msg["state"],"running")
            self.assertEqual(msg["f"]["seq"],4)
            self.assertIs(msg["f"]["nativeFinish"], True)
            self.assertEqual(msg["f"]["total"] - msg["f"]["lap"] + 1, 5)
            self.assertEqual(msg["f"]["wheelKmh"],[None]*4)
            self.assertEqual(msg["f"]["gridPosition"],4)
            for k in ("invalid","duplicates","late","missing"):
                self.assertEqual(msg["stats"][k],1)
            host.feed(frame(5,flags=3))
            await asyncio.sleep(.1)
            self.assertEqual((await self.status())["state"],"pause")
        await self.shutdown()
        await self.start()
        await self.pair()
        self.assertEqual((await self.status())["state"],"waiting")
        self.assertTrue((self.data / "homecat.sqlite").exists())

    async def test_audio(self):
        from race_audio import SILENCE
        await self.pair()
        self.assertEqual((await self.c.post(self.api+"recording")).status,403)
        enabled = await self.c.post(self.api+"discord",json={"recordAudio":True})
        self.assertEqual(enabled.status,200)
        host.feed(frame(1))
        await asyncio.sleep(.1)
        info=(await self.status())["recording"]
        sid=info["sid"]
        url=self.api+"recording?sid="+sid+"&offset=0"
        headers={"Content-Type":"audio/mpeg"}
        self.assertEqual((await self.c.post(url,data=SILENCE,headers=headers)).status,204)
        self.assertEqual((self.data / "race-audio" / (sid+".mp3")).stat().st_size,len(SILENCE))
        self.assertEqual((await self.c.post(url,data=b"x",headers=headers)).status,400)
        await self.c.post(self.api+"discord",json={"recordAudio":False})
        self.assertEqual((await self.c.post(url,data=SILENCE,headers=headers)).status,403)

    async def test_relay(self):
        path=self.api+"mobile-relay"
        with self.assertRaises(WSServerHandshakeError) as rejected:
            await self.c.ws_connect(path)
        self.assertEqual(rejected.exception.status,401)
        await self.pair()
        async with self.c.ws_connect(path) as ws:
            self.assertEqual((await ws.receive_json())["status"],"connecting")
            self.assertEqual((await ws.receive_json())["reason"],"configuration")
        pcm = bytes(1920)
        got = asyncio.Event()
        token=secrets.token_urlsafe(36)

        async def node(request):
            sock=web.WebSocketResponse()
            await sock.prepare(request)
            if (await sock.receive_json()).get("secret")!=token:
                return sock
            await sock.send_json(dict(status="off",lagMs=None))
            self.assertEqual(await sock.receive_json(),{"enabled":True})
            await sock.send_json(dict(status="live",lagMs=59,stats=dict(received=9,sent=8,dropped=1,gaps=0,flush=2,maxInterval=23,other=42),extra="not forwarded"))
            if await sock.receive_bytes()==pcm:
                got.set()
            await sock.receive()
            return sock

        server = web.Application()
        server.router.add_get("/",node)
        async with TestServer(server) as upstream:
            self.bridge.config = dict(port=upstream.port,secret=token)
            async with self.c.ws_connect(path) as ws:
                self.assertEqual((await ws.receive_json())["status"],"connecting")
                self.assertEqual(await ws.receive_json(),dict(status="live",lagMs=59,stats=[9,8,1,0,2,23]))
                with self.assertRaises(WSServerHandshakeError) as duplicate:
                    await self.c.ws_connect(path)
                self.assertEqual(duplicate.exception.status,409)
                await ws.send_bytes(pcm)
                await asyncio.wait_for(got.wait(),1)
                await ws.send_bytes(b"wrong")
                await ws.receive()
                self.assertTrue(ws.closed)
        self.assertEqual(self.bridge.stops,2)


if __name__ == "__main__":
    unittest.main()
