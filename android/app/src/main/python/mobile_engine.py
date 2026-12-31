"""Android host for the production HTTP application, driven by the Java receiver.

This module lives in the app's private Python interpreter. No secondary UDP
socket, desktop license DB, or network-facing HTTP listener is created.
"""
import asyncio
import contextlib
import csv
import ipaddress
import json
import math
import os
from pathlib import Path
import secrets
import sys
import threading
import time
from types import ModuleType, SimpleNamespace


_guard = threading.Lock()
_active = None


def _finite(x):
    return type(x) in (int, float) and math.isfinite(x)


def _frame(raw):
    """Normalize Android's decoded frame to the exact Race.receive units."""
    from race_position import grid_pair
    f = json.loads(raw)
    if not isinstance(f, dict):
        raise ValueError("frame")
    if not all(type(f.get(k)) is int for k in ("flags", "seq", "car", "lap", "total", "last", "best")):
        raise ValueError("frame")
    for key, upper in (("rpm", 100000), ("speed", 1500), ("gas", 100), ("brake", 100),
                       ("fuel", 10000), ("capacity", 10000)):
        if not _finite(f.get(key)) or not 0 <= f[key] <= upper:
            raise ValueError(key)
    if (not isinstance(f.get("pos"), list) or len(f["pos"]) != 3 or not all(map(_finite, f["pos"]))
            or not isinstance(f.get("gear"), str) or len(f["gear"]) > 2 or f["speed"] >= 1500):
        raise ValueError("position")
    f["seq"] &= 0xffffffff
    for key in ("tyres", "wheelKmh"):
        values = f.get(key)
        f[key] = ([v if _finite(v) else None for v in values]
                  if isinstance(values, list) and len(values) == 4 else [None] * 4)
    f["gridPosition"], f["totalCars"] = grid_pair(f.get("gridPosition"), f.get("totalCars"))
    for key in ("last", "best", "total"):
        f[key] = max(0, f[key])
    flags = f["flags"]
    f["state"] = ("pause" if flags & 2 else
                  "running" if flags & 1 and not flags & 4 and f["lap"] >= 0 else
                  "unconfirmed" if f["lap"] > 0 and not flags & 4 else "menu")
    return f


class _Decoder:
    """Java receives A. Private diagnostic segments contain decoded JSON, not datagrams."""
    heartbeat_type = "A"
    generation = 0

    def __init__(self, mode="A"):
        self.requested = mode
        self.last = None
        self.streak = 0

    def decode(self, packet, now):
        frame = _frame(packet)
        if self.last is not None and now - self.last > .75:
            self.streak = 0
        self.last = now
        self.streak = min(self.streak + 1, 10)
        return frame

    def status(self):
        state = ("waiting" if self.last is None else
                 "lost" if time.monotonic() - self.last > .75 else "ready")
        if self.requested not in ("A", "Auto"):
            state = "unsupported"
        return dict(requested=self.requested, selected="A", actual="A" if self.last else None,
                    status=state, reason=state if state in ("lost", "unsupported") else None,
                    streak=self.streak)


def _install_relay(app, bridge, race, origin):
    """Only the paired WebView sends PCM. Credentials stay in native code and the local hop."""
    from aiohttp import ClientSession, ClientConnectionError, TraceConfig, WSMsgType, web
    busy = asyncio.Lock()
    sockets = set()

    async def connect(client):
        cfg = json.loads(str(await asyncio.to_thread(bridge.relay)))
        if not cfg:
            return None
        port, secret = cfg["port"], cfg["secret"]
        if (type(port) is not int or not 1024 <= port <= 65535 or not isinstance(secret, str)
                or not 32 <= len(secret) <= 512):
            raise ValueError("configuration")
        deadline = time.monotonic() + 10
        while True:
            try:
                # The local Node service starts asynchronously. Do not transmit an
                # authentication frame after a redirect, even on loopback.
                ws = await asyncio.wait_for(client.ws_connect(
                    f"ws://127.0.0.1:{port}/", max_msg_size=2048), 1)
                await ws.send_json({"secret": secret})
                await ws.send_json({"enabled": True})
                return ws
            except (ClientConnectionError, asyncio.TimeoutError):
                if time.monotonic() >= deadline:
                    raise
                await asyncio.sleep(.15)

    async def proxy(request):
        if request.headers.get("Origin") != origin:
            raise web.HTTPForbidden()
        if busy.locked():
            raise web.HTTPConflict()
        async with busy:
            # aiohttp rejects packets whose length *equals* its read limit.
            ws = web.WebSocketResponse(max_msg_size=1921, heartbeat=10, compress=False)
            await ws.prepare(request)
            sockets.add(ws)
            live = False
            try:
                await ws.send_json(dict(status="connecting", lagMs=None))
                async def reject_redirect(*args):
                    raise ValueError("redirect")
                trace = TraceConfig()
                trace.on_request_redirect.append(reject_redirect)
                async with ClientSession(trace_configs=[trace]) as client:
                    node = await asyncio.wait_for(connect(client), 28)
                    if not node:
                        await ws.send_json(dict(status="error", lagMs=None, reason="configuration"))
                        return ws

                    async def statuses():
                        nonlocal live
                        while not ws.closed:
                            msg = await node.receive(timeout=5)
                            if msg.type != WSMsgType.TEXT:
                                break
                            data = msg.json()
                            status = data["status"]
                            if status not in ("live", "error", "waiting", "connecting", "off"):
                                raise ValueError("status")
                            live = status == "live"
                            lag = data.get("lagMs")
                            # 'off' is the auth acknowledgement before enabled=true.
                            if status != "off":
                                result = dict(status=status, lagMs=lag if live and
                                              _finite(lag) and 0 <= lag <= 1000 else None)
                                stats = data.get("stats")
                                keys = ("received", "sent", "dropped", "gaps", "flush", "maxInterval")
                                if isinstance(stats, dict) and all(
                                        type(stats.get(k)) is int and 0 <= stats[k] < 10**12 for k in keys):
                                    result["stats"] = [stats[k] for k in keys]
                                await ws.send_json(result)

                    async def audio():
                        async for msg in ws:
                            if not race.licensed():
                                break
                            if msg.type == WSMsgType.BINARY and len(msg.data) == 1920:
                                if live:
                                    # A single slow local write must not tear down the voice session.
                                    await asyncio.wait_for(node.send_bytes(msg.data), .2)
                            elif msg.type == WSMsgType.TEXT and msg.json() == {"flush": True}:
                                await node.send_json({"flush": True})
                            else:
                                await ws.close(code=1003)
                                break

                    tasks = [asyncio.create_task(fn()) for fn in (statuses, audio)]
                    try:
                        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                        for task in done:
                            task.result()
                    finally:
                        for task in tasks:
                            task.cancel()
                        await asyncio.gather(*tasks, return_exceptions=True)
                        await node.close()
            except Exception:
                # Never send Java or upstream exception messages to the browser.
                if not ws.closed:
                    with contextlib.suppress(Exception):
                        await ws.send_json(dict(status="error", lagMs=None))
            finally:
                sockets.discard(ws)
                with contextlib.suppress(Exception):
                    await asyncio.to_thread(bridge.stopRelay)
                await ws.close()
            return ws

    async def shutdown(app):
        for ws in list(sockets):
            await ws.close(code=1001)

    app.router.add_get("/api/v1/mobile-relay", proxy, allow_head=False)
    app.on_shutdown.append(shutdown)


def _application(root, data, port, bridge):
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    os.environ.update(DATA=str(data), HTTP_BIND="127.0.0.1", HTTP_PORT=str(port),
                      LAN="127.0.0.0/8", SOURCE="live", GT7_FORMAT="A")
    # The native receiver owns the protocol parser. Install only its local
    # replay adapter before importing capture, replay, diagnostics and server.
    adapter = ModuleType("adapter")
    adapter.Decoder = _Decoder
    adapter.ADAPTER_VERSION = "apex/android-a-json/1"
    sys.modules["adapter"] = adapter
    names = root / "gt_telem/data/track_names.csv"
    if names.is_file():
        import gt_telem
        with names.open(encoding="utf-8-sig") as stream:
            gt_telem.TRACK_NAMES = {int(row["id"]): row["name"] for row in csv.DictReader(stream)}
    import mobile_voice
    mobile_voice.install(root, data, bridge)
    import server
    from aiohttp import web

    # A stopped and restarted service reuses Chaquopy's interpreter.
    server.root = root
    server.data = data
    server.bind = "127.0.0.1"
    server.net = ipaddress.ip_network("127.0.0.0/8")
    server.port = port
    server.origin = f"http://127.0.0.1:{port}"
    server.source = "live"

    class AndroidLicense:
        def status(self, code=None):
            return json.loads(str(bridge.license(code or "")))

    server.apex_license = SimpleNamespace(Entitlement=lambda _: AndroidLicense())

    class LocalRace(server.Race):
        async def run(self, app):
            self.license_state = {"allowed": False}
            self.db = server.Store(data / "homecat.sqlite", minimum=.5, budget=2)
            try:
                await asyncio.to_thread(self.restore_voice_log)
                self.recorder.minimum = 512 << 20
                self.recorder.budget = 512 << 20
                with contextlib.suppress(web.HTTPServiceUnavailable, OSError):
                    self.audio["test"] = await asyncio.to_thread(self.speech.wav, server.TEST)
                self.task = asyncio.create_task(self.idle())
                try:
                    yield
                finally:
                    self.task.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await self.task
                    await asyncio.to_thread(self.recorder.stop)
                    self.engine.finish("interrupted")
                    if self.exercises.tasks:
                        await asyncio.gather(*self.exercises.tasks, return_exceptions=True)
            finally:
                await asyncio.to_thread(self.db.close)
                for voice in self.voices.values():
                    voice.close()

        async def idle(self):
            while True:
                await asyncio.sleep(.5)
                if (self.engine.sid and server.clock() - self.engine.last_active > 120
                        and self.state() != "pause"):
                    self.engine.finish("idle")

        def snapshot(self):
            snap = super().snapshot()
            snap["androidLocal"] = True
            if not self.resetting and self.discord:
                snap["recording"] = self.recordings.observe(
                    self.engine.sid, time.monotonic(), self.discord.record_audio)
            return snap

    race = LocalRace()
    app = server.make_app(race)

    @web.middleware
    async def local_audio(request, handler):
        # Runs *after* production Host, origin, session and license checks.
        # Grant only the MP3 uploader the right to append to an observed run.
        if request.method == "POST" and request.path == "/api/v1/recording":
            if not race.discord.record_audio:
                raise web.HTTPForbidden()
            request["relay"] = True
        return await handler(request)

    app.middlewares.append(local_audio)
    _install_relay(app, bridge, race, server.origin)
    return app, race


def packet_time(previous, last, frame, received):
    """Bound short Android delivery bursts by GT7 A cadence. Never invent samples."""
    if (not previous or previous["state"] != "running" or frame["state"] != "running"
            or previous["car"] != frame["car"] or frame["lap"] < previous["lap"]
            or not 0 < received - last <= 1.2):
        return received
    steps = (frame["seq"] - previous["seq"]) & 0xffffffff
    if not 1 <= steps <= 30:
        return received
    return min(received, last + steps / 59.94)


class PacketClock:
    burst_since = None

    def advance(self, previous, last, frame, now):
        stamp = packet_time(previous, last, frame, now)
        if now - stamp <= .04:
            self.burst_since = None
        elif self.burst_since is None:
            self.burst_since = now
        elif now - self.burst_since > .1:
            # No catch-up burst: the source itself may have stalled.
            stamp = now
            self.burst_since = None
        return stamp


class _Host:
    def __init__(self, data):
        self.data = data
        self.loop = asyncio.get_running_loop()
        self.exit = asyncio.Event()
        self.race = None
        self.pending = threading.BoundedSemaphore(240)
        self.packet_clock = PacketClock()

    def receive(self, raw, now, dropped=0):
        try:
            race = self.race
            if not race or not race.licensed() or race.resetting:
                return
            race.stats["androidBridgeDropped"] = dropped
            lag = max(0, round((time.monotonic() - now) * 1000))
            race.stats["androidBridgeMaxMs"] = max(lag, race.stats["androidBridgeMaxMs"])
            try:
                frame = race.decoder.decode(raw, now)
            except (TypeError, ValueError, OverflowError, RecursionError):
                race.stats["invalid"] += 1
                return
            if race.recorder.active:
                race.recorder.record(raw.encode("utf-8"), now, frame["seq"])
            # Snapshot age uses the same monotonic epoch. Queued samples can
            # complete a lap without becoming fresh pedal commands on replay.
            stamp = self.packet_clock.advance(race.frame, race.last, frame, now)
            if now - stamp > .18:
                race.stats["androidBurstFrames"] += 1
            race.receive(frame, stamp)
        finally:
            self.pending.release()


def feed(json_str, received_ns=None, dropped=0):
    """Called on the Java receive thread. Never block UDP waiting for SQLite or HTTP."""
    host = _active
    if (not host or host.race is None or not isinstance(json_str, str) or len(json_str) > 4096
            or not host.pending.acquire(blocking=False)):
        return False
    try:
        now = time.monotonic()
        if received_ns is not None:
            now = min(now, received_ns / 1e9)
        host.loop.call_soon_threadsafe(host.receive, json_str, now, dropped)
        return True
    except RuntimeError:
        host.pending.release()
        return False


def pair():
    """One-time pairing credential, delivered only via native IPC to the local WebView."""
    with _guard:
        if not _active or _active.race is None:
            return ""
        pin = secrets.token_urlsafe(24)
        path = _active.data / "pin"
        tmp = path.with_suffix(".new")
        tmp.write_text(pin, encoding="ascii")
        tmp.replace(path)
        return pin


def stop():
    host = _active
    if host:
        with contextlib.suppress(RuntimeError):
            host.loop.call_soon_threadsafe(host.exit.set)


async def _serve(root, data, port, bridge):
    global _active
    if str(root) not in sys.path: sys.path.insert(0,str(root))
    from aiohttp import web
    host = _Host(data)
    with _guard:
        if _active:
            raise RuntimeError("Already serving")
        _active = host
    try:
        data.mkdir(parents=True, exist_ok=True)
        app, race = _application(root, data, port, bridge)
        runner = web.AppRunner(app, access_log=None, shutdown_timeout=2)
        try:
            await runner.setup()
            if not host.exit.is_set():
                await web.TCPSite(runner, "127.0.0.1", port).start()
                host.race = race
                bridge.ready(pair())
                await host.exit.wait()
        finally:
            host.race = None
            await runner.cleanup()
    finally:
        with _guard:
            _active = None


def start(root, data, port, bridge):
    """Called on a dedicated thread owned by RaceService."""
    asyncio.run(_serve(Path(str(root)), Path(str(data)), int(port), bridge))
