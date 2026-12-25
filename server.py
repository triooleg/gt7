import asyncio, collections, contextlib, csv, io, ipaddress, json, logging, os, secrets, socket, time
from pathlib import Path
from aiohttp import web, WSMsgType
from adapter import Decoder
from engineer import Engineer
from storage import Store
from speech import Speech, TEST, VOICES, installed

clock = time.monotonic
root = Path(__file__).parent
env = os.environ
data = Path(env.get("DATA", "runtime"))
bind = env.get("HTTP_BIND", "127.0.0.1")
port = int(env.get("HTTP_PORT", "8787"))
net = ipaddress.ip_network(env.get("LAN", "127.0.0.0/8"))
ps5 = env.get("GT7_PS5_IP")
origin = f"http://{bind}:{port}"
source = env.get("SOURCE", "live")
stale = float(env.get("STALE_MS", "750")) / 1000


class Race(asyncio.DatagramProtocol):
    def __init__(self):
        self.decoder = Decoder()
        self.clients = {}
        self.speech = Speech()
        self.voices = {"denis": self.speech}
        folder = data / "sugo107376"
        guide = folder / "guide.json"
        keys = json.loads(guide.read_text())["lines"] if guide.exists() else {}
        for name in installed():
            if name != "denis" and all((folder / name / f"cue-{k}.wav").is_file() for k in keys):
                self.voices[name] = Speech(name)
        self.frame = None
        self.last = 0
        self.stats = collections.Counter()
        self.arrivals = collections.deque(maxlen=200)
        self.audio = {}
        self.voice_task = None
        self.pending = None
        self.lap_pending = None
        self.generation = 0
        self.event = None
        self.profile = (
            json.loads((data / "profile.json").read_text())
            if (data / "profile.json").exists()
            else {}
        )
        self.engine = Engineer(self.emit, self.save, self.profile)
        self.last_frame_at = 0
        self.enqueued = collections.deque(maxlen=2000)
        self.processing = collections.deque(maxlen=2000)

    def save(self, k, v):
        if source == "live":
            self.db.save(k, v)

    def emit(self, e):
        self.event = e
        self.save("event", e)
        if not self.clients:
            return
        if e.get("kind") == "lap_result":
            self.lap_pending = (e, self.generation, clock())
        else:
            if self.pending and self.pending[0]["priority"] > e["priority"]:
                return
            if self.pending:
                self.stats["superseded"] += 1
            self.pending = (e, self.generation, clock())
        if self.voice_task is None or self.voice_task.done():
            self.voice_task = asyncio.create_task(self.voice_loop())

    async def voice_loop(self):
        while self.pending or self.lap_pending:
            if self.pending and (not self.lap_pending or self.pending[0]["priority"] >= 3):
                e, generation, stamp = self.pending
                self.pending = None
            else:
                e, generation, stamp = self.lap_pending
                self.lap_pending = None
            if self.generation == generation and clock() - stamp < e["ttl"]:
                await self.render(e, generation, stamp)

    async def render(self, e, generation, since):
        selected = {q.voice for q in self.clients.values()} or {"denis"}
        await asyncio.gather(*(self.render_voice(e, generation, since, name) for name in selected))

    async def render_voice(self, e, generation, since, name):
        key = e["id"] if name == "denis" else name + "-" + e["id"]
        try:
            audio = await asyncio.wait_for(
                asyncio.to_thread(self.voices[name].wav, e["text"]),
                12 if e.get("kind") == "lap_result" else 4,
            )
        except Exception:
            logging.exception("TTS")
            audio = None
        age = clock() - since
        self.stats["tts_ms"] = round(age * 1000)
        if (
            generation != self.generation
            or age >= e["ttl"]
            or self.state() != "running"
        ):
            return
        if audio:
            self.audio[key] = audio
            if len(self.audio) > 12:
                self.audio.pop(next(k for k in self.audio if k != "test"))
        msg = dict(e, id=key, voice=name, type="event", schema=1, audio=bool(audio), ttl=e["ttl"] - age)
        for q in list(self.clients.values()):
            if q.voice != name:
                continue
            if q.full():
                q.get_nowait()
            q.put_nowait((msg, generation, since + e["ttl"]))

    def state(self):
        age = clock() - self.last
        if not self.frame:
            return "waiting"
        if age > 3:
            return "offline"
        if age > stale:
            return "stale"
        return self.frame["state"]

    def datagram_received(self, packet, addr):
        if addr[0] != ps5:
            self.stats["foreign"] += 1
            return
        now = clock()
        try:
            f = self.decoder.decode(packet)
        except Exception:
            self.stats["invalid"] += 1
            return
        self.receive(f, now)

    def receive(self, f, now):
        if self.frame:
            diff = (f["seq"] - self.frame["seq"]) % 2**32
            if not diff:
                self.stats["duplicates"] += 1
                return
            if diff >= 2**31:
                if now - self.last < stale:
                    self.stats["late"] += 1
                    return
                self.stats["reset"] += 1
                self.engine.finish("reset")
            elif diff > 1:
                self.stats["missing"] += diff - 1
            if now - self.last > stale or f["state"] != self.frame["state"]:
                self.generation += 1
                self.event = None
                if now - self.last > stale:
                    self.stats["gaps"] += 1
        self.frame = f
        self.last = now
        self.arrivals.append(now)
        self.stats["received"] += 1
        self.engine.feed(f, now)
        if (
            f.get("sid")
            and f["state"] == "running"
            and self.clients
            and now - self.last_frame_at > 10
        ):
            self.last_frame_at = now
            if (
                self.engine.announced
                and now - self.engine.last_voice > 10
                and f["speed"] > 25
                and f["brake"] < 5
                and not self.engine.reference
            ):
                self.engine.say(
                    f"Круг {f['lap']}. Скорость {round(f['speed'])}. Передача {f['gear']}"
                )
        self.processing.append(round((clock() - now) * 1000, 3))

    def snapshot(self):
        state = self.state()
        return dict(
            type="frame",
            schema=1,
            source=source,
            state=state,
            age=round((clock() - self.last) * 1000) if self.frame else None,
            hz=sum(t >= clock() - 1 for t in self.arrivals),
            f=self.frame if state in ("running", "pause", "stale") else None,
            generation=self.generation,
            recorded=self.db.count,
            err=self.db.error,
            lost=self.db.lost,
            stats=self.stats,
            clients=len(self.clients),
            free=round(self.db.free / 2**30, 1),
            plan=self.engine.plan,
            litres=self.engine.profile.get("litres") is True,
            reference=bool(self.engine.reference),
            zones=len(self.engine.zones),
            candidate=self.engine.candidate[0] if self.engine.candidate else None,
        )

    async def run(self, app):
        if source == "live":
            if not ps5 or not ipaddress.ip_address(ps5).is_private:
                raise ValueError("GT7_PS5_IP")
            self.udp, _ = await asyncio.get_running_loop().create_datagram_endpoint(
                lambda: self, local_addr=(bind, 33740)
            )
        self.db = Store(
            data / "homecat.sqlite", minimum=float(env.get("MIN_FREE_GIB", "2"))
        )
        self.task = asyncio.create_task(self.tick())
        if source == "demo":
            from demo import simulate

            self.demo = asyncio.create_task(simulate(self))
        try:
            self.audio["test"] = await asyncio.to_thread(self.speech.wav, TEST)
        except Exception:
            logging.exception("Voice unavailable")
        yield
        self.task.cancel()
        if source == "demo":
            self.demo.cancel()
        if source == "live":
            self.udp.close()
        self.engine.finish("interrupted")
        self.db.close()
        for voice in self.voices.values():
            voice.close()

    async def tick(self):
        last = -100
        while True:
            now = clock()
            if source == "live" and now - last > 5:
                self.udp.sendto(b"A", (ps5, 33739))
                last = now
            if (
                self.engine.sid
                and now - self.engine.last_active > 120
                and self.state() != "pause"
            ):
                self.engine.finish("idle")
            await asyncio.sleep(0.5)

    async def ws(self, r):
        ws = web.WebSocketResponse(heartbeat=12, max_msg_size=2048)
        await ws.prepare(r)
        q = self.clients[ws] = asyncio.Queue(2)

        q.voice = r.query.get("voice", "denis")
        if q.voice not in self.voices:
            q.voice = "denis"

        async def sender():
            while not ws.closed:
                snapshot = self.snapshot()
                if self.last and self.last != getattr(ws, "last_timestamp", 0):
                    ws.last_timestamp = self.last
                    self.enqueued.append(round((clock() - self.last) * 1000, 3))
                await asyncio.wait_for(ws.send_json(snapshot), 1)
                if not q.empty():
                    event, generation, expires = q.get_nowait()
                    if (
                        event["voice"] == q.voice and expires > clock()
                        and generation == self.generation
                        and self.state() == "running"
                    ):
                        await ws.send_json(dict(event, ttl=expires - clock()))
                await asyncio.sleep(0.05)

        last_report = 0
        task = asyncio.create_task(sender())
        task.add_done_callback(lambda _: asyncio.create_task(ws.close()))
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                if msg.data.startswith("voice:") and msg.data[6:] in self.voices:
                    q.voice = msg.data[6:]
                    continue
                if msg.data.startswith("ping:") and len(msg.data)<40:
                    await ws.send_json(dict(type="pong",stamp=msg.data[5:],now=clock()))
                    continue
                if msg.data.startswith("cue:") and clock()-last_report>.08:
                    last_report = clock()
                    parts = msg.data.split(":")
                    if len(parts)!=9 or not parts[1].isascii() or not parts[1].isalnum() or len(parts[1])>12:
                        continue
                    if not all(x.isascii() and x.isdigit() and len(x)<=10 for x in parts[2:]):
                        continue
                    if self.engine.sid and self.state()=="running":
                        lap,zone,seq,target,lead,age,wait = map(int,parts[2:])
                        self.stats["coach-scheduled"] += 1
                        self.save("event", dict(id=secrets.token_hex(16),sid=self.engine.sid,
                            type="coach-scheduled",voice=q.voice,key=parts[1],lap=lap,zone=zone,seq=seq,
                            reference_ms=target,lead_ms=lead,frame_age_ms=age,wait_ms=wait,mono=clock()))
                    continue
                if msg.type == WSMsgType.TEXT and msg.data in (
                    "coach-played",
                    "coach-cancelled",
                    "voice-on",
                    "voice-off",
                    "played",
                    "failed",
                ):
                    self.stats[msg.data] += 1
        finally:
            task.cancel()
            self.clients.pop(ws, None)
        return ws

    async def history(self, r):
        key = r.match_info.get("id")
        path = r.path
        rows = self.db.rows
        if key:
            table = "laps" if path.endswith("/samples") else "sessions"
            if not await asyncio.to_thread(
                rows, "SELECT 1 FROM " + table + " WHERE id=?", (key,)
            ):
                raise web.HTTPNotFound()
        if path.endswith("/sessions"):
            conditions = ["rowid < ?"]
            try:
                params = [int(r.query.get("cursor", 2**62))]
            except ValueError:
                raise web.HTTPUnprocessableEntity()
            for k, col in [
                ("car", "car"),
                ("track", "profile"),
                ("date", "date(started)"),
            ]:
                if k in r.query:
                    conditions.append(col + "=?")
                    params.append(r.query[k])
            result = await asyncio.to_thread(
                rows,
                "SELECT rowid AS cursor,* FROM sessions WHERE "
                + " AND ".join(conditions)
                + " ORDER BY rowid DESC LIMIT 100",
                params,
            )
        elif path.endswith("/laps"):
            result = await asyncio.to_thread(
                rows, "SELECT * FROM laps WHERE sid=? ORDER BY rowid", (key,)
            )
        elif path.endswith("/samples"):
            result = await asyncio.to_thread(
                rows,
                "SELECT data FROM samples WHERE lid=? ORDER BY id LIMIT 40000",
                (key,),
            )
            result = [json.loads(x["data"]) for x in result]
        else:
            return await self.export(r, key)
        return web.json_response(result)

    async def export(self, r, key):
        if r.query.get("format", "json") not in ("csv", "json"):
            raise web.HTTPUnprocessableEntity()
        is_csv = r.query.get("format") == "csv"
        out = web.StreamResponse(
            headers={
                "Content-Type": (
                    "text/csv; charset=utf-8" if is_csv else "application/json"
                )
            }
        )
        await out.prepare(r)
        fields = "seq lap t speed rpm gear gas brake fuel pos tyres delta wheelKmh".split()
        await out.write(
            (
                "seq,lap,time_s,speed_kmh,rpm,gear,gas_pct,brake_pct,fuel,pos_m,tyres_c,delta_ms,wheels_kmh\r\n"
                if is_csv
                else '{"schema":1,"samples":['
            ).encode()
        )
        start = 0
        while True:
            batch = await asyncio.to_thread(
                self.db.rows,
                "SELECT s.id,s.data FROM samples s JOIN laps l ON s.lid=l.id WHERE l.sid=? AND s.id>? ORDER BY s.id LIMIT 500",
                (key, start),
            )
            if not batch:
                break
            if is_csv:
                buf = io.StringIO()
                csv.DictWriter(buf, fieldnames=fields, extrasaction="ignore").writerows(
                    json.loads(x["data"]) for x in batch
                )
                chunk = buf.getvalue()
            else:
                chunk = ("," if start else "") + ",".join(x["data"] for x in batch)
            await out.write(chunk.encode())
            start = batch[-1]["id"]
        if not is_csv:
            await out.write(b"]}")
        return out


def make_app():
    race = Race()
    attempts = collections.deque()
    sessions = data / "sessions.json"
    tokens = json.loads(sessions.read_text()) if sessions.exists() else {}

    @web.middleware
    async def auth(r, handler):
        trusted = f"https://{bind}:{port+1}" if r.secure else origin
        if ipaddress.ip_address(r.remote) not in net:
            raise web.HTTPForbidden(text="403 LAN")
        if r.host != trusted.split("//", 1)[1]:
            raise web.HTTPForbidden(text="403 HOST")
        # Only the explicitly routed public shell. Fetch metadata can change
        # across Android reloads, worker fetches and standalone launches.
        if r.method in ("GET", "HEAD") and r.match_info.handler is static:
            if r.headers.get("Sec-Fetch-Dest") in ("iframe", "frame", "object", "embed"):
                raise web.HTTPForbidden(text="403 FRAME")
            return await handler(r)
        if (
            r.headers.get("Origin", trusted) != trusted
            or r.headers.get("Sec-Fetch-Site") == "cross-site"
        ):
            raise web.HTTPForbidden(text="403 ORIGIN")
        if (r.method != "GET" or r.path.endswith("/live")) and r.headers.get(
            "Origin"
        ) != trusted:
            raise web.HTTPForbidden(text="403 REQUEST")
        if (
            r.path.startswith("/api/")
            and not r.path.endswith("/pair")
            and tokens.get(r.cookies.get("__Host-hc" if r.secure else "hc"), 0) < time.time()
        ):
            raise web.HTTPUnauthorized()
        return await handler(r)

    async def shutdown(app):
        for ws in list(race.clients):
            await ws.close(code=1001)

    async def pair(r):
        now = time.time()
        while attempts and now - attempts[0] > 60:
            attempts.popleft()
        if len(attempts) >= 6:
            raise web.HTTPTooManyRequests()
        attempts.append(now)
        pin = data / "pin"
        entered = (await r.text()).strip()
        if (
            not pin.exists()
            or now - pin.stat().st_mtime > 900
            or not secrets.compare_digest(entered.encode(), pin.read_bytes().strip())
        ):
            raise web.HTTPForbidden()
        pin.unlink()
        token = secrets.token_urlsafe(32)
        tokens[token] = now + 2592000
        sessions.write_text(json.dumps(tokens))
        res = web.json_response({"ok": True})
        res.set_cookie("__Host-hc" if r.secure else "hc", token, secure=r.secure, max_age=2592000, httponly=True, samesite="Strict")
        return res

    async def compare(r):
        a, b = r.query.get("lap"), r.query.get("ref")
        if not a or not b or a == b:
            raise web.HTTPUnprocessableEntity()

        def calculate():
            meta = race.db.rows("SELECT sid,reason FROM laps WHERE id IN (?,?)", (a, b))
            if len(meta) != 2:
                raise web.HTTPNotFound()
            if meta[0]["sid"] != meta[1]["sid"] or any(
                row["reason"] != "candidate" for row in meta
            ):
                raise web.HTTPConflict()

            def points(key):
                result = []
                for row in race.db.rows(
                    "SELECT data FROM samples WHERE lid=? ORDER BY id LIMIT 40000",
                    (key,),
                ):
                    pt = json.loads(row["data"])
                    if not result or pt["s"] - result[-1]["s"] >= 2:
                        result.append(pt)
                return result

            e = Engineer(None, None)
            e.reference = points(b)
            e.partial = False
            e.points = []
            e.idx = 0
            deltas = []
            start = None
            for point in points(a):
                s = e.match(point)
                e.points.append(point)
                if s is None:
                    start = None
                    continue
                if start is None or s - start[0] >= 100:
                    deltas.append(
                        dict(
                            m=round(s),
                            delta=point["delta"],
                            loss=point["delta"] - start[1] if start else None,
                        )
                    )
                    start = (s, point["delta"])
            return deltas

        return web.json_response(await asyncio.to_thread(calculate))

    async def reference(r):
        req = await r.json()
        e = race.engine
        if not e.candidate or req.get("id") != e.candidate[0]:
            raise web.HTTPConflict()
        if e.frame["state"] != "running":
            raise web.HTTPConflict()
        e.choose_reference(e.candidate[1])
        e.profile = dict(
            e.profile, litres=req.get("litres") is True, line=req.get("line") is True
        )
        race.generation += 1
        return web.json_response({"ok": True})

    async def status(r):
        snap = race.snapshot()
        timings = sorted(race.processing)
        sent = sorted(race.enqueued)
        return web.json_response(
            dict(
                snap,
                enqueue_p95_ms=sent[int(0.95 * len(sent))] if sent else None,
                event=race.event,
                p95_ms=timings[int(0.95 * len(timings))] if timings else None,
                voice="test" in race.audio,
                voices={k: VOICES[k] for k in race.voices},
                profile=race.profile,
            )
        )

    async def audio(r):
        key = r.match_info["key"]
        name = r.query.get("voice", "denis")
        if name not in race.voices:
            raise web.HTTPNotFound()
        if key == "test" and name != "denis":
            b = await asyncio.to_thread(race.voices[name].wav, TEST)
            return web.Response(body=b, content_type="audio/wav", headers={"Cache-Control":"no-store"})
        if key.startswith("cue-") and key[4:].isascii() and key[4:].isalnum():
            folder = data / "sugo107376"
            if name != "denis":
                folder = folder / name
            path = folder / (key + ".wav")
            if not path.is_file():
                raise web.HTTPNotFound()
            return web.FileResponse(
                path, headers={"Cache-Control": "no-store", "Content-Type": "audio/wav"}
            )
        b = race.audio.get(key)
        if not b:
            raise web.HTTPNotFound()
        return web.Response(
            body=b, content_type="audio/wav", headers={"Cache-Control": "no-store"}
        )

    async def guide(r):
        path = data / "sugo107376" / "guide.json"
        if source != "live" or not path.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(path, headers={"Cache-Control": "no-store"})

    async def static(r):
        name = r.match_info.get("file", "index.html")
        headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        if name == "manifest.webmanifest":
            headers["Content-Type"] = "application/manifest+json"
        if name == "index.html":
            headers["Content-Security-Policy"] = "frame-ancestors 'none'"
            headers["X-Frame-Options"] = "DENY"
        return web.FileResponse(root / "web" / name, headers=headers)

    async def health(r):
        return web.json_response({"ok": True})

    app = web.Application(middlewares=[auth], client_max_size=4096)
    app.cleanup_ctx.append(race.run)
    app.on_shutdown.append(shutdown)
    app.add_routes(
        [
            web.get("/", static),
            web.get(r"/{file:(?:app|coach|install|sw|race)\.js|style\.css|manifest\.webmanifest|icon-(?:180|192|512)\.png}", static),
            web.get("/api/v1/compare", compare),
            web.post("/api/v1/reference", reference),
            web.get("/api/v1/guide", guide),
            web.get("/healthz", health),
            web.post("/api/v1/pair", pair),
            web.get("/api/v1/status", status),
            web.get("/api/v1/live", race.ws),
            web.get("/api/v1/audio/{key}", audio),
            web.get("/api/v1/sessions", race.history),
            web.get("/api/v1/sessions/{id}/laps", race.history),
            web.get("/api/v1/laps/{id}/samples", race.history),
            web.get("/api/v1/sessions/{id}/export", race.history),
        ]
    )
    return app


async def serve():
    import ssl

    runner = web.AppRunner(make_app(), access_log=None, handle_signals=True)
    await runner.setup()
    try:
        await web.TCPSite(runner, bind, port).start()
        tls = data / "tls"
        if (tls / "server.pem").exists():
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(tls / "server.pem", tls / "server.key")
            await web.TCPSite(runner, bind, port + 1, ssl_context=context).start()
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    import sys

    os.umask(0o077)
    data.mkdir(exist_ok=True)
    if "--pair" in sys.argv:
        code = f"{secrets.randbelow(1000000):06}"
        (data / "pin").write_text(code)
        print(code)
    else:
        if source not in ("live", "demo"):
            raise ValueError("SOURCE")
        with contextlib.suppress(web.GracefulExit, KeyboardInterrupt):
            asyncio.run(serve())
