"""Standalone Android host integration suite. Run in its own interpreter."""
import asyncio
import base64
import json
import sqlite3
import struct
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

    def selectFormat(self, mode):
        self.mode = mode

    def capture(self, key):
        self.recording = key

    def decodeCapture(self, payload):
        return self.recorded[base64.b64decode(payload)]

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

    async def test_only_finish_frame_without_driving_flag(self):
        await self.pair()
        start = time.monotonic_ns() - 13_000_000_000
        for i in range(121):
            lap = i // 60 + 1
            # 10 Hz, two six-second laps, then a single post-race packet.
            self.assertTrue(host.feed(frame(
                1 + i * 6, lap=lap, total=2, flags=1 if lap <= 2 else 0,
                pos=[i * 3, 0, 0], last=(0, 6010, 5990)[lap-1]),
                start + i * 100_000_000))
            if i % 10 == 0:
                await asyncio.sleep(.01)
        self.assertTrue(host.feed(frame(727, flags=4, lap=0, total=0), start + 12_100_000_000))
        await self.status()
        await self.shutdown()
        with sqlite3.connect(self.data / "homecat.sqlite") as db:
            self.assertEqual(db.execute("SELECT lap,ms FROM laps ORDER BY lap").fetchall(),
                             [(1, 6010), (2, 5990)])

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

    async def test_extended_frames_in_panel_and_history(self):
        await self.pair()
        path = self.api + "captures"
        for requested in ("A", "Auto"):
            r = await self.c.post(path, json={"action":"format", "mode":requested})
            self.assertEqual(r.status, 200)
            self.assertEqual(self.bridge.mode, requested)
        tail = bytearray(72)
        struct.pack_into("<4sI3f4s", tail, 48, b"TCGT", 21345, .04, .05, 2.7, b"GR3")
        encoded = base64.b64encode(tail).decode()
        for yaw in (None,11,-11,float("nan")):
            self.assertNotIn("yaw",host._frame(frame(1,_tail=encoded,_yaw=yaw))["c"])
        async with self.c.ws_connect(self.api+"live") as ws:
            await ws.receive_json()
            for i in range(1, 13):
                self.assertTrue(host.feed(frame(i, _tail=encoded,_yaw=-.125)))
            snap = await ws.receive_json()
            self.assertEqual(snap["format"]["actual"], "C")
            self.assertNotIn("_tail", snap["f"])
            self.assertEqual(snap["f"]["c"]["surface"], "TCGT")
            self.assertEqual(snap["f"]["c"]["lapMs"], 21345)
            self.assertEqual(snap["f"]["c"]["category"], "GR3")
            self.assertEqual(snap["f"]["c"]["yaw"], -.125)
            self.assertEqual((await self.c.post(path, json={"action":"format", "mode":"A"})).status,409)
            host.feed(frame(13))
            await asyncio.sleep(.1)
            snap = await self.status()
            self.assertEqual(snap["format"]["actual"], "A")
            self.assertNotIn("c", snap["f"])
        await self.shutdown()
        from sample_codec import samples
        with sqlite3.connect(self.data / "homecat.sqlite") as db:
            saved = [json.loads(row[0]) for row in samples(db, "SELECT data FROM samples ORDER BY id", ())]
            self.assertTrue(any(f.get("c", {}).get("surface") == "TCGT" for f in saved))
            self.assertFalse(any("_tail" in f for f in saved))
        await self.start()

    async def test_capture_private_bounded_and_replayable(self):
        from capture import events
        path = self.api + "captures"
        self.assertEqual((await self.c.post(path, json={"action":"start"})).status,401)
        await self.pair()
        self.assertFalse((await self.status())["capture"]["active"])
        result = await (await self.c.post(path, json={"action":"start"})).json()
        key = self.bridge.recording
        self.assertEqual(key, result["capture"]["id"])
        self.assertEqual(result["capture"]["limit"],64 << 20)
        rec = host._active.race.recorder
        packet = bytes([77]) * 368
        legacy = bytes([78]) * 296
        c = frame(8, _tail=base64.b64encode(bytes(72)).decode("ascii"))
        self.bridge.recorded = {packet:c, legacy:frame(9)}
        for raw, seq in [(packet,8), (legacy,9)]:
            self.assertTrue(host.feed(self.bridge.recorded[raw], recording=key,
                                      datagram=base64.b64encode(raw).decode("ascii")))
        await self.status()
        self.assertEqual((await self.c.post(path, json={"action":"stop"})).status,200)
        self.assertEqual(self.bridge.recording,"")
        with rec.open(key) as stream:
            data = list(events(stream))
        self.assertEqual([event[1:] for event in data],
                         [(packet,8,"ok","C"),(legacy,9,"ok","A")])
        self.assertIn("c",host._Decoder("C").decode(packet, 1))
        self.assertEqual(host._Decoder().decode(frame(9).encode(), 1)["seq"],9)
        self.assertEqual((await self.c.post(path, json={"action":"delete","id":key})).status,200)
        self.assertEqual(rec.list(),[])
        rec.limit = 640
        await self.c.post(path, json={"action":"start"})
        self.assertTrue(host.feed(frame(10), recording=key, datagram=base64.b64encode(legacy)))
        for i in (11,12):
            self.assertTrue(host.feed(frame(i), recording=self.bridge.recording,
                                      datagram=base64.b64encode(legacy).decode("ascii")))
        for i in range(50):
            if not self.bridge.recording:
                break
            await asyncio.sleep(.02)
        self.assertEqual(self.bridge.recording,"")
        self.assertEqual(rec.count,1)
        self.assertTrue(rec.error)
        self.assertEqual((await self.status())["f"]["seq"],12)

    async def test_legacy_json_recording(self):
        from replay import Replay
        from capture import Recorder
        await self.pair()
        rec = Recorder(self.data/"legacy",minimum=0)
        key = rec.start("A")["id"]
        for i in (1,2,3):
            j = frame(i).encode()
            # A legacy JSON record can have one of the new binary lengths.
            rec.record(j.ljust(368, b" "), 10+i/60, i)
        rec.stop()
        player = Replay(rec,key)
        try:
            while player.pending:
                player._advance()
            self.assertEqual(player.race.frame["seq"],3)
            self.assertNotIn("c", player.race.frame)
            self.assertEqual((await self.status())["state"],"waiting")
        finally:
            player.close()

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
