import sqlite3
from http.client import HTTPException
import apex_license
import adaptive, optimal, car_names, track_names
import asyncio, collections, contextlib, csv, io, ipaddress, json, logging, os, secrets, time
from hashlib import blake2s
from pathlib import Path
import re
import ssl, stat, sys
from aiohttp import web, WSMsgType
from adapter import Decoder
from capture import Recorder
from race_position import grid_pair, rank_line
from debrief import BrakeHold
from exercises import Exercises, phrase as exercise_phrase
from race_audio import RaceAudio
import diagnostics
import telemetry_contract as contract
from vehicle_dynamics import Dynamics
from discord_control import DiscordControl
import data_usage
import voice_assets
from frozen import FrozenGuard
from grip import Grip
import corners, corner_advice, planner
from driver_review import session_program
import history, overlay
from radio import LINES
from answers import phrase as answer_phrase
from speech import UK_NAMES, cue_name
from pitstop import PitStop, PitDisplay
from stint import Stint
from engineer import Engineer, plural, spoken_time
from storage import Store
from speech import Speech, TEST, VOICES, EN_SPEAKERS, UK_PAIRS, UK_NAMES, installed

root = Path(__file__).parent
env = os.environ
data = Path(env.get("DATA", "runtime"))
bind = env.get("HTTP_BIND", "127.0.0.1")
port = int(env.get("HTTP_PORT", "8787"))
net = ipaddress.ip_network(env.get("LAN", "127.0.0.0/8"))
ps5 = env.get("GT7_PS5_IP")
origin = f"http://{bind}:{port}"
desktop_ai = os.name == "nt" and env.get("APEX_DESKTOP_AI") == "1"
source = env.get("SOURCE", "live")
# Python 3.12 on Windows uses a coarse tick for monotonic(), often tying GT7 frames.
clock = time.perf_counter if os.name == "nt" and source == "live" else time.monotonic
stale = float(env.get("STALE_MS", "750")) / 1000

VOICE_PHASES = frozenset("queued start end skip cancel error resume ready off".split())
VOICE_FIELDS = {
    "plan_id": frozenset("ABC"),
    "tip": frozenset(corner_advice.LINES) | frozenset("long short soft gradual".split()),
    "kind": frozenset("coach lap engineer test system position fuel weather pit_stop pit_entry tyre_life heat corner strategy question".split()),
    "reason": frozenset((
        "stale late busy off hidden history important duplicate quiet expired superseded "
        "pause disconnect device suspended blocked network decode missing timeout car "
        "finish profile loading brake lift slip gas speed short sync locked lost reverse start rate change "
        "muted test disabled session error complete retry"
    ).split()),
    "key": frozenset(
        "test brake soft release short quick gas full gain loss same lift tiplong".split()
    ) | {f"in{i}" for i in range(1, 33)} | set(adaptive.WEATHER)
      | {f"{p}{i}" for p in ("win", "lost") for i in range(1, 10)},
}
VOICE_LIMITS = dict(revision=2**53-1, parts=7, turn_ms=300000, delta_ms=300000,
    lap=65535, zone=255, seq=2**32 - 1, age_ms=3600000, wait_ms=60000, lead_ms=60000,
    queue_ms=3600000, api_ms=3600000, offset_ms=3600000, target_ms=86400000, elapsed_ms=86400000,
)


def parse_voice_log(raw):
    """Decode the fixed diagnostic schema. No browser-supplied free text."""
    if len(raw.encode("utf-8")) > 1024:
        return None
    try:
        msg = json.loads(raw)
    except (ValueError, RecursionError):
        return None
    if not isinstance(msg, dict) or msg.get("type") != "voice-log":
        return None
    if not isinstance(msg.get("id"), str) or not re.fullmatch(r"[A-Za-z0-9:_.-]{1,96}", msg["id"]):
        return None
    if not isinstance(msg.get("phase"), str) or msg["phase"] not in VOICE_PHASES:
        return None
    if msg.keys() - {"type", "id", "phase"} - VOICE_FIELDS.keys() - VOICE_LIMITS.keys():
        return None
    values = {"phase": msg["phase"]}
    for key, choices in VOICE_FIELDS.items():
        value = msg.get(key)
        if value is None or value == "":
            continue
        if not isinstance(value, str) or value not in choices:
            return None
        values[key] = value
    for key, limit in VOICE_LIMITS.items():
        value = msg.get(key)
        if value is None:
            continue
        if type(value) not in (int, float) or not (-limit if key == "delta_ms" else 0) <= value <= limit:
            return None
        values[key] = round(value)
    return msg["id"], values


def service_text(stop, litres):
    parts = ["Пит-стоп завершён."]
    added, capacity = stop.get("added"), stop.get("capacity")
    if added is None or not capacity or capacity <= 0:
        parts.append("Заправку определить не удалось.")
    elif not added:
        parts.append("Без дозаправки.")
    else:
        value = added if litres else added * 100 / capacity
        tenths = round(value * 10)
        whole, fraction = divmod(tenths, 10)
        if fraction or not tenths:
            amount = (f"{whole} и {fraction} десятых" if tenths else "меньше одной десятой")
            unit = "литра" if litres else "процента бака"
        else:
            amount = str(whole)
            unit = (plural(whole, "литр", "литра", "литров") if litres else
                    plural(whole, "процент", "процента", "процентов") + " бака")
        parts.append(f"Добавили {amount} {unit}.")
    if stop.get("tyres") == "likely":
        parts.append("Похоже, сменили все четыре шины.")
    else:
        parts.append("Смена шин не подтверждена.")
    return " ".join(parts)


def percentiles(series):
    values = sorted(series)
    if not values:
        return None
    return [values[(p * len(values) - 1) // 100] for p in (50, 95, 99)]


def event_role(kind):
    if kind in ("grid", "position"):
        return "spotter"
    if kind in ("coach_tip", "coach", "corner"):
        return "coach"
    return "engineer"


def client_voice(q, event):
    roles = getattr(q, "roles", None)
    return q.voice if roles is None else roles[event_role(event.get("kind"))]


def set_roles(q, raw, voices):
    if len(raw) > 256:
        return
    try:
        data = json.loads(raw)
    except ValueError:
        return
    if (isinstance(data, dict) and set(data) == {"coach", "engineer", "spotter"}
            and all(v is None or isinstance(v, str) and v in voices for v in data.values())):
        q.roles = data


def moving_lap_call(event):
    """Keep official milliseconds and rank in one short, indivisible call."""
    ms = event.get("last_ms")
    if (event.get("kind") != "lap_result" or event.get("finished")
            or type(ms) is not int or ms <= 0):
        return None
    label = {"best": "Лучший — ", "worst": "Худший — "}.get(event.get("result"), "")
    return label + spoken_time(ms) + "."


def spoken(voice, text):
    return voice.spoken(text) if hasattr(type(voice), "spoken") else voice.wav(text)


_frame_json = json.JSONEncoder(separators=(",", ":")).encode


def _lap_json(rows, key):
    # Keep malformed legacy rows from injecting additional array elements.
    # Validate one frame at a time without retaining a lap of decoded objects.
    batch = rows("SELECT id,lid,data FROM samples WHERE lid=? ORDER BY id LIMIT 40000", (key,))
    for row in batch:
        value = json.loads(row["data"])
        if not isinstance(row["data"], str):
            row["data"] = _frame_json(value)
    return "[" + ",".join(row["data"] for row in batch) + "]"


def _export_batch(rows, key, start, fields):
    # Seek each lap's next indexed ID, then scan at most 500 rowids.
    # A session can have gaps or interleaved laps after an import.
    batch = rows(
        """WITH first(id) AS (
               SELECT min((SELECT min(id) FROM samples WHERE lid=l.id AND id>?))
               FROM laps l WHERE l.sid=?)
           SELECT id,lid,data FROM samples NOT INDEXED
           WHERE id BETWEEN (SELECT id FROM first) AND (SELECT id+499 FROM first)
             AND lid IN (SELECT id FROM laps WHERE sid=?)
           ORDER BY id""",
        (start, key, key),
    )
    if not batch:
        return None
    if fields:
        buf = io.StringIO()
        writer = csv.writer(buf)
        for row in batch:
            frame = json.loads(row["data"])
            writer.writerow([frame.get(field, "") for field in fields])
        chunk = buf.getvalue()
    else:
        chunk = ("," if start else "") + ",".join(row["data"] for row in batch)
    return batch[-1]["id"], chunk.encode()


class Race(asyncio.DatagramProtocol):
    def __init__(self, replay=False):
        self.resetting = False
        self.replay = replay
        self.decoder = Decoder(env.get("GT7_FORMAT", "Auto") if not replay else "A")
        self.extensions = env.get("GT7_EXT") == "1"
        self.dynamics = Dynamics()
        self.shift_analysis = contract.ShiftAnalysis() if self.extensions else None
        self.format_generation = self.decoder.generation
        self.request_due = True
        self.recorder = Recorder(data / "captures") if not replay and source == "live" else None
        self.voice_wait = collections.deque(maxlen=2000)
        self.timing_at = -1.
        self.timings = {}
        self.clients = {}
        self.discord = None
        self.hold = BrakeHold(data)
        self.exercises = Exercises(data)
        self.recordings = RaceAudio(data)
        self.voices = {}
        if not replay:
            self.speech = Speech()
            self.voices = {"denis": self.speech}
            folder = data / "sugo107376"
            guide = folder / "guide.json"
            keys = json.loads(guide.read_text())["lines"] if guide.exists() else {}
            for name in installed():
                if name != "denis" and all(
                    (folder / name / cue_name(name, k)).is_file() or
                    (folder / name / f"cue-{k}.wav").is_file() or
                    (name in UK_NAMES and (folder / name / f"cue-uk35{k}.wav").is_file()) for k in keys
                ):
                    self.voices[name] = Speech(name)
        self.frozen = FrozenGuard()
        self.frame = None
        self.last = 0
        self.stats = collections.Counter()
        self.arrivals = collections.deque(maxlen=200)
        self.audio = {}
        self.voice_task = None
        self.grid_candidate = None
        self.grid_audio = {}
        self.pending = None
        self.recent_result = None
        self.lap_pending = None
        self.finish_sid = None
        self.updates = {}
        self.generation = 0
        self.event = None
        self.voice_log = collections.deque(maxlen=80)
        self.voice_origins = collections.OrderedDict()
        self.log_key = secrets.token_bytes(16)
        self.log_budget = collections.deque()
        self.profile = (
            json.loads((data / "profile.json").read_text())
            if not replay and (data / "profile.json").exists()
            else {}
        )
        self.stint = Stint()
        self.grip = Grip()
        self.wheel_report = None
        self.detector = PitStop()
        self.pit_display = PitDisplay()
        self.pit_stop = None
        self.engine = Engineer(self.emit, self.save, self.profile)
        self.enqueued = collections.deque(maxlen=2000)
        self.processing = collections.deque(maxlen=2000)

    def save(self, k, v):
        if source == "live" and not self.replay:
            self.db.save(k, v)
            if k == "confirm":
                self.exercises.confirm(self.db, v[1])
            if k == "close" and v[2] in ("candidate", "partial"):
                if v[2] == "candidate":
                    self.exercises.finish(self, v[3], v[0])
                # One pass over every tenth position, once per full lap.
                layout = overlay.identity(self.engine.points)
                if layout:
                    self.db.save("meta", dict(lid=v[3], **layout))

    def emit(self, e):
        if self.frame:
            e.setdefault("seq", self.frame["seq"])
        self.event = e
        if e.get("kind") == "lap_result" and e.get("finished"):
            self.finish_sid = e.get("sid")
        if e.get("id"):
            self.voice_origins[e["id"]] = e.get("sid")
            if len(self.voice_origins) > 128:
                self.voice_origins.popitem(last=False)
        if e.get("kind") == "lap_result":
            self.pit_display.result(e)
            self.recent_result = None if e.get("finished") else (e, clock(), None)
        self.save("event", e)
        if not self.clients:
            return
        if e.get("kind") in ("grid", "position", "fuel", "pit_stop", "pit_entry", "tyre_life"):
            self.updates[e["kind"]] = (e, self.generation, clock())
        elif e.get("kind") == "lap_result":
            self.lap_pending = (e, self.generation, clock())
        else:
            if self.pending and self.pending[0]["priority"] > e["priority"]:
                return
            if self.pending:
                self.stats["superseded"] += 1
            self.pending = (e, self.generation, clock())
        if self.voice_task is None or self.voice_task.done():
            self.voice_task = asyncio.create_task(self.voice_loop())

    def current_plan(self, event):
        if event and event.get("kind") == "tyre_life" and "tyreRevision" in event:
            return (event["sid"] == self.engine.sid and event["lap"] == self.engine.lap
                    and event["tyreRevision"] == self.stint.revision)
        if not event or event.get("kind") != "fuel" or "planVersion" not in event:
            return True
        return (event["sid"] == self.engine.sid and event["lap"] == self.engine.lap
                and event["planVersion"] == (self.engine.plan or {}).get("version"))

    def discard_old_plan(self):
        item = self.updates.get("fuel")
        if item and not self.current_plan(item[0]):
            del self.updates["fuel"]
        if not self.current_plan(self.event):
            self.event = None

    async def voice_loop(self):
        while self.pending or self.lap_pending or self.updates:
            if self.pending and self.pending[0]["priority"] >= 3:
                e, generation, stamp = self.pending
                self.pending = None
            elif self.lap_pending:
                e, generation, stamp = self.lap_pending
                self.lap_pending = None
            elif self.updates:
                key = next(k for k in ("grid", "pit_stop", "pit_entry", "position", "fuel", "tyre_life") if k in self.updates)
                e, generation, stamp = self.updates.pop(key)
            else:
                e, generation, stamp = self.pending
                self.pending = None
            if self.current_plan(e) and (self.generation == generation or self.voice_session(e, generation)) and clock() - stamp < e["ttl"]:
                await self.render(e, generation, stamp)

    async def render(self, e, generation, since):
        self.voice_wait.append(round((clock() - since) * 1000, 3))
        selected = {client_voice(q, e) for q in self.clients.values()} or {"denis"}
        if None in selected and event_role(e.get("kind")) == "spotter":
            # Keep the dashboard position available even with speech muted.
            for q in self.clients.values():
                if client_voice(q, e) is None and not q.full():
                    visual = dict(e, type="event", schema=1, voice=None, audio=False, visualOnly=True)
                    q.put_nowait((visual, generation, since + e["ttl"]))
        selected.discard(None)
        await asyncio.gather(*(self.render_voice(e, generation, since, name) for name in selected))

    def voice_session(self, event, generation):
        if self.foreign_pause():
            return False
        if event.get("kind") == "lap_result" and event.get("finished"):
            return bool(self.finish_sid and event.get("sid") == self.finish_sid
                        and not self.engine.sid and self.state() in ("running", "menu", "pause", "unconfirmed"))
        if event.get("kind") == "lap_result":
            return bool(self.engine.sid and event.get("sid") == self.engine.sid
                        and self.state() in ("running", "pause")
                        and self.frame.get("lap") == event.get("lap", -1) + 1)
        return generation == self.generation and self.state() == "running"

    def prepare_grid(self, f, now):
        rank, cars = grid_pair(f.get("gridPosition"), f.get("totalCars"))
        if f.get("state") != "running" or f.get("lap") != 0 or not cars or cars <= 2:
            self.grid_candidate = None
            return
        pair = (rank, cars)
        if not self.grid_candidate or self.grid_candidate[0] != pair:
            self.grid_candidate = pair, now
            return
        if now - self.grid_candidate[1] < 1 or not self.clients:
            return
        # Only prepare speech. The live grid tracker must still confirm the rank.
        names = {client_voice(q, {"kind": "grid"}) for q in self.clients.values()}
        for name in names:
            if name not in self.voices:
                continue
            prev = self.grid_audio.get(name)
            if prev and (prev[0] == rank or not prev[1].done()):
                continue
            self.grid_audio[name] = rank, asyncio.create_task(self.grid_clip(name, rank))

    async def grid_clip(self, name, rank):
        try:
            return await asyncio.to_thread(spoken, self.voices[name], f"Старт. Место {rank}.")
        except Exception:
            logging.exception("Grid TTS")
            return None

    async def render_voice(self, e, generation, since, name):
        key = e["id"] if name == "denis" else name + "-" + e["id"]
        brief = moving_lap_call(e) if e.get("kind") == "lap_result" and self.state() == "running" else None
        rank = e.get("position") if e.get("kind") in ("grid", "position") else None
        line = brief or e["text"]
        if rank:
            line = f"Старт. Место {rank}." if e["kind"] == "grid" else rank_line(rank, e.get("delta", 0))
        try:
            cached = self.grid_audio.pop(name, None) if e.get("kind") == "grid" else None
            audio = None
            if cached and cached[0] == rank:
                audio = await asyncio.wait_for(asyncio.shield(cached[1]), 6)
            if not audio:
                audio = await asyncio.wait_for(
                    asyncio.to_thread(spoken, self.voices[name], line),
                    12 if e.get("kind") in ("lap_result", "fuel", "position", "pit_stop", "tyre_life")
                    else 6 if e.get("kind") == "grid" else 4,
                )
        except Exception:
            logging.exception("TTS")
            audio = None
        age = clock() - since
        self.stats["tts_ms"] = round(age * 1000)
        if (
            not self.voice_session(e, generation)
            or not self.current_plan(e)
            or age >= e["ttl"]
        ):
            return
        if audio:
            self.audio[key] = audio
            if len(self.audio) > 12:
                self.audio.pop(next(k for k in self.audio if k != "test"))
        msg = dict(e, id=key, voice=name, type="event", schema=1, audio=bool(audio),
                   ttl=e["ttl"] - age, queuedMono=since)
        if rank:
            msg["rankOnly"] = True
            if e["kind"] == "position":
                msg["text"] = line
        if brief:
            msg["lapTimeOnly"] = True
        for q in list(self.clients.values()):
            if client_voice(q, e) != name:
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

    def sync_format(self):
        if self.format_generation == self.decoder.generation:
            return
        self.format_generation = self.decoder.generation
        self.generation += 1
        self.pending = self.lap_pending = self.event = None
        self.updates.clear()
        self.request_due = True
        self.stats["format_resets"] += 1

    license_state = None

    def licensed(self):
        state = self.license_state
        return state is None or (state["allowed"] and time.time() < state["expires_at"])

    def datagram_received(self, packet, addr):
        if not self.licensed():
            return
        if addr[0] != ps5:
            self.stats["foreign"] += 1
            return
        now = clock()
        try:
            f = self.decoder.decode(packet, now=now)
        except Exception as exc:
            self.stats["invalid"] += 1
            self.sync_format()
            if self.recorder:
                reason = str(exc) if str(exc) in ("size", "range", "packet") else "invalid"
                self.recorder.record(packet, now, result=reason, actual=self.decoder.heartbeat_type)
            return
        self.sync_format()
        if self.recorder:
            self.recorder.record(packet, now, f["seq"], actual=self.decoder.heartbeat_type)
        self.receive(f, now)

    def foreign_pause(self):
        """A pause may already show a new car before its first race frame."""
        prev = getattr(self.engine, "prev", None)
        return bool(self.engine.sid and prev and self.frame and self.frame.get("state") == "pause"
                    and self.frame.get("car") != prev.get("car"))

    def receive(self, f, now):
        if not self.licensed():
            return
        # The pit animation briefly interleaves isolated out-of-race packets.
        # Hold the last good frame only within the existing freshness budget.
        if (self.engine.sid and self.frame and self.frame["state"] == "running"
                and (f["state"] in ("menu", "unconfirmed") or f["lap"] < 1)
                and now - self.last < .12 and not self.engine.finish_transition(f, now)):
            self.stats["transient"] += 1
            return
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
            if self.frozen.hold(f, self.frame, now, self.last, stale,
                                bool(self.pit_stop and self.pit_stop.get("active"))):
                f["state"] = "pause"
                f["frozen"] = True
                self.stats["frozen"] += 1
            if now - self.last > stale or f["state"] != self.frame["state"]:
                self.generation += 1
                self.event = None
                if now - self.last > stale:
                    self.stats["gaps"] += 1
        raw_ext = f.pop("ext", None)
        if self.extensions and raw_ext:
            clean = contract.normalize(raw_ext)
            if clean:
                f["ext"] = clean
        self.frame = f
        self.last = now
        self.arrivals.append(now)
        self.stats["received"] += 1
        if self.foreign_pause():
            # Do not mutate the old session or bind it to an unconfirmed car.
            # The first running frame will either resume it or start a new one.
            return
        stop = self.detector.update(f, now) if source == "live" or self.replay else None
        if stop and (stop.get("active") or stop.get("done")):
            f["pitActive"] = True
        self.engine.feed(f, now)
        if self.shift_analysis is not None:
            self.shift_analysis.update(f, now)
            self.dynamics.update(f, now, self.engine.zones)
        if source == "live" and not self.replay:
            if f.get("lap") == 0 or self.grid_candidate:
                self.prepare_grid(f, now)
            self.hold.update(f, now)
        if self.engine.sid and f["state"] == "pause" and f["lap"] == self.engine.lap:
            f["sid"] = self.engine.sid
        if self.recent_result and self.recent_result[2] is not None and self.engine.sid:
            self.bind_result(f, now)
        if self.engine.sid:
            self.finish_sid = None
        sid = self.engine.sid
        if not sid or (self.pit_stop and self.pit_stop["sid"] != sid):
            self.pit_stop = None
        if stop and sid and (stop["active"] or stop["done"]):
            if stop["active"] and (not self.pit_stop or self.pit_stop["id"] != stop["id"]):
                self.emit(dict(kind="pit_entry", id="entry-"+stop["id"], sid=sid,
                               priority=2, text="Пит-стоп.", ttl=8, lap=f["lap"]))
            self.pit_stop = dict(stop, sid=sid, exitLap=f["lap"])
            if stop["active"]:
                self.pit_stop.update(self.pit_display.active(self.detector, self.engine, f, now))
            if stop["done"]:
                self.engine.prepare_fuel(f)
                report = service_text(stop, self.engine.profile.get("litres") is True)
                self.emit(dict(kind="pit_stop", id="pit-"+stop["id"], sid=sid,
                               priority=2, text=report, ttl=180, lap=f["lap"], service=self.pit_stop,
                               litres=self.engine.profile.get("litres") is True))
        elif self.pit_stop and self.pit_stop.get("active") and f["state"] == "running":
            self.pit_stop = None
        if sid and f.get("sid") == sid and f["state"] == "running":
            if self.engine.reference and not self.engine.partial and not self.engine.reason:
                f["projectionOK"] = "match" in f
            notice = self.stint.update(f, self.pit_stop)
            if hasattr(self, "db") and f.get("lid") and getattr(self, "meta_lid", None) != f["lid"]:
                self.meta_lid = f["lid"]
                self.save("meta", dict(lid=f["lid"], source=source,
                                       kind="Гонка" if f.get("total", 0)>0 else "Без лимита кругов",
                                       front=self.stint.front, rear=self.stint.rear, stint=self.stint.set_id,
                                       weather=self.stint.surface))
            stint = self.stint.snapshot()
            self.engine.tyre_update(f, stint["condition"])
            self.wheel_report = self.grip.update(f, self.pit_stop, stint)
            if notice:
                self.emit(dict(id=secrets.token_hex(16), kind="tyre_life", sid=sid, text=notice,
                               lap=f["lap"], tyreRevision=self.stint.revision, priority=2, ttl=50))
        self.discard_old_plan()
        if not self.replay:
            self.processing.append(round((clock() - now) * 1000, 3))

    def fuel_metrics(self, state):
        f, p = self.frame or {}, self.engine.plan or {}
        litres = self.engine.profile.get("litres") is True
        capacity, level = f.get("capacity"), f.get("fuel")
        if not capacity or level is None or not 0 <= level <= capacity:
            level = None
        elif not litres:
            level = 100 * level / capacity

        def metric(value, unit, source_name, stamp):
            age = max(0, round((clock()-stamp)*1000)) if stamp is not None else None
            status = "missing" if value is None else "available" if state == "running" else "stale"
            return dict(value=value, unit=unit, source=source_name, age_ms=age, state=status)

        unit = "l" if litres else "%"
        return dict(sid=f.get("sid"), lap=f.get("lap"), seq=f.get("seq"),
                    economy=self.engine.economy, constant=self.engine.constant_fuel,
                    level=metric(level, unit, source, self.last if f else None),
                    range=metric(p.get("range"), "lap", "estimate", self.last if p else None),
                    balance=metric(p.get("balance" if litres else "balance_pct"),
                                   unit, "estimate", p.get("stamp")))

    def visible_frame(self, state, now):
        if state not in ("running", "pause", "stale") or not self.frame:
            return None
        if "ext" in self.frame:
            age = (now - self.last)*1000
            result = dict(self.frame, ext=contract.present(self.frame["ext"], age))
            if age > 180:
                result.pop("dynamics", None)
            return result
        return self.frame

    def snapshot(self):
        state = self.state()
        same_car = not self.foreign_pause()
        now = clock()
        cutoff = now - 1
        if now - self.timing_at >= 1:
            self.timing_at = now
            self.timings = dict(process=percentiles(self.processing), send=percentiles(self.enqueued),
                                voice=percentiles(self.voice_wait))
        return dict(
            type="frame",
            schema=1,
            source=source,
            state=state,
            age=round((now - self.last) * 1000) if self.frame else None,
            hz=sum(t >= cutoff for t in self.arrivals),
            f=self.visible_frame(state, now),
            generation=self.generation,
            format=self.decoder.status(),
            capture=self.recorder.status() if self.recorder else None,
            latency=self.timings,
            recorded=self.db.count,
            err=self.db.error,
            lost=self.db.lost,
            stats=self.stats,
            clients=len(self.clients),
            free=round(self.db.free / 2**30, 1),
            invalidReason=(getattr(self.engine, 'reason', None) or None) if same_car else None,
            holdSeconds=self.hold.seconds,
            debrief=self.hold.token if same_car and state == "running" else None,
            exercise=self.exercises.current(self.engine) if same_car and source == "live" else None,
            plan=self.engine.plan if same_car else None,
            fuelMetrics=self.fuel_metrics(state) if same_car else None,
            pitStop=self.pit_stop if same_car else None,
            grip=(dict(self.wheel_report, age_ms=max(0, round((clock()-self.last)*1000)))
                  if self.engine.sid and self.wheel_report and state == "running" else None),
            stint=self.stint.snapshot() if same_car and self.engine.sid else None,
            litres=same_car and self.engine.profile.get("litres") is True,
            reference=same_car and bool(self.engine.reference),
            zones=len(self.engine.zones) if same_car else 0,
            candidate=self.engine.candidate[0] if same_car and self.engine.candidate else None,
        )

    async def run(self, app):
        if source == "live" or env.get("APEX_LICENSE_HOME"):
            self.license_state = {"allowed": False}
        if source == "live":
            if not ps5 or not ipaddress.ip_address(ps5).is_private:
                raise ValueError("GT7_PS5_IP")
            self.udp, _ = await asyncio.get_running_loop().create_datagram_endpoint(
                lambda: self, local_addr=(bind, 33740)
            )
        self.db = Store(
            data / "homecat.sqlite", minimum=float(env.get("MIN_FREE_GIB", "2"))
        )
        if source == "live":
            await asyncio.to_thread(self.restore_voice_log)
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
            await asyncio.to_thread(self.recorder.stop)
        self.engine.finish("interrupted")
        if self.exercises.tasks:
            await asyncio.gather(*self.exercises.tasks)
        self.db.close()
        for voice in self.voices.values():
            voice.close()

    async def tick(self):
        last = -100
        while True:
            now = clock()
            if not self.licensed():
                await asyncio.sleep(.5)
                continue
            if source == "live":
                self.decoder.tick(now, racing=self.state() in ("running", "pause"))
                self.sync_format()
                if self.request_due or now - last >= 1.5:
                    self.udp.sendto(self.decoder.heartbeat, (ps5, 33739))
                    self.request_due = False
                    last = now
            if (
                self.engine.sid
                and now - self.engine.last_active > 120
                and self.state() != "pause"
            ):
                self.engine.finish("idle")
            await asyncio.sleep(0.5)

    def bind_result(self, f, now):
        # First live session after a crash. Never carry speech into a different race.
        e, stamp, car = self.recent_result
        self.recent_result = None
        if (0 <= now - stamp <= 20 and car == f["car"] and f["lap"] == e["lap"] + 1
                and f.get("last") == e["last_ms"] and 0 < (f["seq"] - e["seq"]) % 2**32 <= 1200):
            restored = dict(e, sid=self.engine.sid)
            self.recent_result = (restored, stamp, None)
            self.voice_origins[e["id"]] = self.engine.sid
            self.resend_result()

    def resend_result(self):
        if not self.clients or not self.recent_result:
            return
        e, stamp, car = self.recent_result
        if car is None and clock() - stamp < e.get("ttl", 0) and self.voice_session(e, self.generation):
            self.lap_pending = (e, self.generation, stamp)
            if self.voice_task is None or self.voice_task.done():
                self.voice_task = asyncio.create_task(self.voice_loop())

    def restore_voice_log(self):
        candidates = self.db.rows("""
            SELECT e.data,s.car,strftime('%s','now')-strftime('%s',e.created) AS age
            FROM events e JOIN sessions s ON s.id=e.sid
            WHERE e.sid=(SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1)
              AND e.created >= datetime('now','-20 seconds')
            ORDER BY e.rowid DESC LIMIT 64""")
        for row in candidates:
            e = json.loads(row["data"])
            if e.get("kind") == "lap_result":
                if not e.get("finished") and e.get("last_ms") and "seq" in e:
                    self.recent_result = (e, clock() - row["age"], row["car"])
                break
        rows = self.db.rows(
            "SELECT data FROM events WHERE id GLOB 'voice-*' ORDER BY rowid DESC LIMIT 80"
        )
        self.voice_log.extend(json.loads(row["data"]) for row in rows)

    def record_voice_log(self, raw, voice, recent, roles=None):
        if self.resetting:
            return
        now = clock()
        while recent and recent[0] <= now - 1:
            recent.popleft()
        while self.log_budget and self.log_budget[0] <= now - 60:
            self.log_budget.popleft()
        if len(recent) >= 20 or len(self.log_budget) >= 600:
            self.stats["voice-log-limited"] += 1
            return
        recent.append(now)
        parsed = parse_voice_log(raw)
        if not parsed:
            self.stats["voice-log-invalid"] += 1
            return
        client_id, fields = parsed
        if roles:
            voice = roles[event_role(fields.get("kind"))] or voice
        sid = self.engine.sid
        # Only publish a source id if this process actually emitted it.
        origin_id = client_id.removeprefix(voice + "-")
        if origin_id in self.voice_origins:
            fields["source_id"] = origin_id
            sid = self.voice_origins[origin_id]
        event = dict(
            type="voice-log", id="voice-" + secrets.token_hex(16), sid=sid, voice=voice,
            cue_id=blake2s(client_id.encode(), key=self.log_key, digest_size=12).hexdigest(),
            at_ms=time.time_ns() // 1000000, mono=now, **fields,
        )
        self.log_budget.append(now)
        self.stats["voice-log"] += 1
        self.voice_log.appendleft(event)
        self.save("event", event)

    async def ws(self, r):
        generation = getattr(self, "pair_generation", 0)
        ws = web.WebSocketResponse(heartbeat=12, max_msg_size=2048)
        await ws.prepare(r)
        relay = r.get("relay", False)
        if not relay and generation != getattr(self, "pair_generation", 0):
            await ws.close(code=1008)
            return ws
        scheduled = None
        q = self.clients[ws] = asyncio.Queue(5)
        q.is_relay = relay

        q.voice = r.query.get("voice", "denis")
        if q.voice not in self.voices:
            q.voice = "denis"

        self.resend_result()

        async def sender():
            advertised = None
            while not ws.closed:
                snapshot = self.snapshot()
                signature = (self.generation, snapshot["state"])
                if self.extensions and signature != advertised:
                    snapshot["capabilities"] = dict(contract.capabilities(), localQuestions=env.get("GT7_LOCAL_QUESTIONS") == "1")
                    advertised = signature
                if relay and source == "live" and not self.resetting:
                    recording = self.recordings.observe(self.engine.sid, time.monotonic(),
                                                        self.discord.record_audio and self.discord.config["enabled"])
                    snapshot["recording"] = recording
                    if getattr(q, "intent", None):
                        sid = (snapshot.get("f") or {}).get("sid") if snapshot["state"] == "running" else None
                        code = voice_assets.take_intent(q, self.clients.values(), sid, clock())
                        if code and self.discord.config["enabled"]:
                            snapshot["radioIntent"] = code
                if self.discord and not relay and snapshot["state"] == "running":
                    cue = self.discord.current_cue(snapshot["f"])
                    if cue:
                        snapshot["relayCue"] = cue
                snapshot["sentMono"] = clock()
                if self.last and self.last != getattr(ws, "last_timestamp", 0):
                    ws.last_timestamp = self.last
                    self.enqueued.append(round((clock() - self.last) * 1000, 3))
                await asyncio.wait_for(ws.send_json(snapshot, dumps=_frame_json), 1)
                if not q.empty():
                    event, generation, expires = q.get_nowait()
                    if (
                        self.current_plan(event) and event["voice"] == client_voice(q, event) and expires > clock()
                        and self.voice_session(event, generation)
                    ):
                        await ws.send_json(dict(event, ttl=expires - clock()))
                await asyncio.sleep(0.05)

        last_report = 0
        recent = collections.deque()
        task = asyncio.create_task(sender())
        task.add_done_callback(lambda _: asyncio.create_task(ws.close()))
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                if msg.data.lstrip().startswith("{"):
                    self.record_voice_log(msg.data, q.voice, recent, getattr(q, "roles", None))
                    continue
                if msg.data.startswith("intent:"):
                    sid, _, code = msg.data[7:].partition(":")
                    if (not relay and source == "live" and not self.resetting and self.discord
                            and self.discord.config["enabled"] and self.state() == "running"
                            and self.frame.get("sid") == sid and not self.frame.get("finished")):
                        voice_assets.queue_intent(self.clients.values(), q, code, sid, clock())
                    continue
                if msg.data.startswith("roles:"):
                    set_roles(q, msg.data[6:], self.voices)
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
                        if relay and self.discord:
                            scheduled = self.discord.mark_cue(self.frame, parts[1], lap, zone, seq, wait)
                        self.stats["coach-scheduled"] += 1
                        self.save("event", dict(id=secrets.token_hex(16),sid=self.engine.sid,
                            type="coach-scheduled",voice=client_voice(q, {"kind": "coach"}) or q.voice,key=parts[1],lap=lap,zone=zone,seq=seq,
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
                    if relay and self.discord and msg.data == "coach-cancelled":
                        self.discord.cancel_cue(scheduled)
                    self.stats[msg.data] += 1
        finally:
            task.cancel()
            self.clients.pop(ws, None)
        return ws

    def identify(self, row):
        row["carName"] = car_names.identify(row["car"])
        points = self.db.rows(
            "WITH chosen AS (SELECT id FROM laps WHERE sid=? "
            "ORDER BY (reason='candidate') DESC,rowid DESC LIMIT 1) "
            "SELECT id,lid,data FROM samples WHERE lid=(SELECT id FROM chosen) "
            "AND (id-(SELECT min(id) FROM samples WHERE lid=(SELECT id FROM chosen)))%10=0 "
            "ORDER BY id LIMIT 5500", (row["id"],))
        row["trackName"] = track_names.identify([json.loads(p["data"])["pos"] for p in points])
        return row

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
                ("id", "id"),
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
            await asyncio.to_thread(self.recordings.sizes, result)
            for row in result:
                row["audioActive"] = self.recordings.active(row["id"]) and (bool(row.get("ended")) or self.discord.record_audio)
                row["carName"] = car_names.identify(row["car"])
        elif path.endswith("/identity"):
            row = (await asyncio.to_thread(rows, "SELECT id,car FROM sessions WHERE id=?", (key,)))[0]
            result = await asyncio.to_thread(self.identify, row)
        elif path.endswith("/laps"):
            result = await asyncio.to_thread(
                rows, "SELECT l.*,CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.training_plan') END AS training_plan, "
                      "CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.chains') END AS chains FROM laps l "
                      "LEFT JOIN lap_reviews r ON r.lid=l.id WHERE l.sid=? ORDER BY l.rowid", (key,)
            )
            if result:
                def summarize():
                    # Bound the telemetry load, retaining official times for the full session.
                    recent = [lap for lap in reversed(result) if lap["reason"] == "candidate"][:50]
                    reports = {}
                    if recent:
                        ids = [lap["id"] for lap in recent]
                        reports = {r["lid"]: r for r in rows(
                            "SELECT r.lid,r.data,s.car AS session_car FROM lap_reviews r "
                            "JOIN laps l ON l.id=r.lid JOIN sessions s ON s.id=l.sid "
                            "WHERE r.lid IN (" +
                            ",".join("?" for _ in ids) + ")", ids)}
                    return session_program(dict(lap, **reports.get(lap["id"], {})) for lap in reversed(result))
                result[0]["driver_review"] = await asyncio.to_thread(summarize)
            stops = await asyncio.to_thread(
                rows, "SELECT data FROM events WHERE sid=? AND id GLOB 'pit-*' ORDER BY rowid", (key,))
            for lap in result:
                for field in ("training_plan", "chains"):
                    value = lap.pop(field, None)
                    if value:
                        lap[field] = json.loads(value)
            by_lap = {lap["lap"]: lap for lap in result}
            for item in stops:
                event = json.loads(item["data"])
                service = event.get("service")
                if service and service.get("lap") in by_lap:
                    by_lap[service["lap"]].setdefault("stops", []).append(
                        dict(pitStop=service, litres=event.get("litres", False)))
        elif path.endswith("/samples"):
            body = await asyncio.to_thread(_lap_json, rows, key)
            return web.Response(text=body, content_type="application/json")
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
            part = await asyncio.to_thread(_export_batch, self.db.rows, key, start, fields if is_csv else None)
            if not part:
                break
            start, chunk = part
            try:
                await out.write(chunk)
            except ConnectionResetError:
                # Android WebView hands a download to the native file saver,
                # which opens its own request and closes the first stream.
                return out
        if not is_csv:
            await out.write(b"]}")
        return out


def _installation_ca():
    """Only export an exact public DER root for this machine's LAN certificate."""
    if (source != "live" or sys.platform not in ("linux", "win32")
            or hasattr(sys, "getandroidapilevel") or "ANDROID_ROOT" in os.environ):
        return None
    folder = data / "tls"
    ca, cert, key = (folder / name for name in ("Homecat80.crt", "server.pem", "server.key"))
    try:
        address = ipaddress.IPv4Address(bind)
        if not address.is_private or address.is_unspecified:
            return None
        for path in (folder, ca, cert, key):
            info = path.lstat()
            if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                return None
            if path == folder:
                if not stat.S_ISDIR(info.st_mode):
                    return None
            elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not 0 < info.st_size <= 8192:
                return None
        der = ca.read_bytes()
        client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        client.load_verify_locations(cadata=der)
        if client.get_ca_certs(binary_form=True) != [der]:
            return None  # Reject a leaf, a bundle, trailing bytes or any non-certificate.
        # Verify the chain, expiry, key and bound IP in memory. Never contact a
        # network host or return a file path which might later point elsewhere.
        endpoint = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        endpoint.load_cert_chain(cert, key, password=b"")
        upstream, downstream = ssl.MemoryBIO(), ssl.MemoryBIO()
        phone = client.wrap_bio(downstream, upstream, server_hostname=str(address))
        local = endpoint.wrap_bio(upstream, downstream, server_side=True)
        for _ in range(5):
            try:
                phone.do_handshake()
                return der
            except ssl.SSLWantReadError:
                with contextlib.suppress(ssl.SSLWantReadError):
                    local.do_handshake()
    except (OSError, ValueError):
        pass
    return None


def make_app(race=None, *, linux_serial=False):
    # Embedded Android, fixture runs and desktop helpers never use this client.
    linux_serial = linux_serial and source == "live" and apex_license.linux_installation()
    if race is None:
        race = Race()
    discord = race.discord = DiscordControl(
        data, race.voices, moving=lambda: race.state() == "running" and not (race.frame or {}).get("finished")
    )
    attempts = collections.deque()
    sessions = data / "sessions.json"
    tokens = json.loads(sessions.read_text()) if sessions.exists() else {}

    def save_tokens(values):
        tmp = sessions.with_suffix(".tmp")
        tmp.write_text(json.dumps(values))
        tmp.replace(sessions)

    def paired():
        now = time.time()
        return sum(expires > now for expires in tokens.values())

    async def unpair():
        # Local desktop action only. Never expose this through a web route.
        (data / "pin").unlink(missing_ok=True)
        save_tokens({})
        tokens.clear()
        attempts.clear()
        race.pair_generation = getattr(race, "pair_generation", 0) + 1
        await asyncio.gather(*(ws.close(code=1008) for ws, queue in list(race.clients.items())
                               if not getattr(queue, "is_relay", False)), return_exceptions=True)

    race.paired = paired
    race.unpair = unpair

    @web.middleware
    async def auth(r, handler):
        trusted = f"https://{bind}:{port+1}" if r.secure else origin
        if desktop_ai and r.remote == "127.0.0.1" and not r.secure:
            trusted = f"http://127.0.0.1:{port}"
        elif ipaddress.ip_address(r.remote) not in net:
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
        if "hc_relay" in r.cookies:
            discord.authorize(r)
        elif (
            r.path.startswith("/api/")
            and not r.path.endswith("/pair")
            and tokens.get(r.cookies.get("__Host-hc" if r.secure else "hc"), 0) < time.time()
        ):
            raise web.HTTPUnauthorized()
        if (not race.licensed() and r.path.startswith("/api/") and
                r.path not in ("/api/v1/status", "/api/v1/license", "/api/v1/license/serial", "/api/v1/pair") and
                not (r.method == "GET" and r.path.startswith("/api/v1/sessions"))):
            raise web.HTTPForbidden(text="License required")
        if race.resetting and r.path.startswith("/api/") and r.path != "/api/v1/status":
            raise web.HTTPConflict()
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
        valid = {key: exp for key, exp in tokens.items() if exp > now}
        valid[token] = now + 2592000
        save_tokens(valid)
        tokens.clear()
        tokens.update(valid)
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
                    "SELECT id,lid,data FROM samples WHERE lid=? ORDER BY id LIMIT 40000",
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
        race.manual_reference_sid = e.sid
        e.profile = dict(
            e.profile, litres=req.get("litres") is True, line=req.get("line") is True
        )
        race.generation += 1
        return web.json_response({"ok": True})

    license_lock = asyncio.Lock()
    entitlement = None
    serial_lock = asyncio.Lock()
    serial_value = None
    serial_checked = None

    async def refresh_license(code=None):
        async with license_lock:
            value = await asyncio.to_thread(entitlement.status, code)
            if linux_serial:
                value["serial_available"] = True
            if code is not None and not value["success"]:
                return value
            previous = race.license_state
            race.license_state = value
            if previous and previous["allowed"] and not value["allowed"]:
                for ws in list(race.clients):
                    await ws.close(code=4003, message=b"License required")
                if race.engine.sid:
                    race.engine.finish("interrupted")
                if source == "live":
                    await asyncio.to_thread(race.recorder.stop)
                race.frame = None
            return value

    async def license_watch():
        while True:
            state = race.license_state
            wait = min(30, max(.2, state["expires_at"] - time.time())) if state["allowed"] else 30
            await asyncio.sleep(wait)
            try:
                await refresh_license()
            except (OSError, sqlite3.Error):
                logging.error("License storage unavailable")

    async def sync_serial(background):
        nonlocal serial_value, serial_checked
        async with serial_lock:
            # Deduplicate paired remotes and limit retries if the host is offline.
            if serial_checked is not None and clock() - serial_checked < 30:
                return serial_value
            serial_checked = clock()
            try:
                result = await asyncio.to_thread(entitlement.beta_install, platform="linux", background=background)
                if background and not result:
                    # Expired paid installs skip background registration. Allow manual lookup.
                    serial_checked = None
                if result.get("serial"):
                    serial_value = result["serial"]
                if result.get("assigned"):
                    await refresh_license()
            except (OSError, ValueError, AttributeError, sqlite3.Error, HTTPException):
                # An optional campaign lookup must not consume a license verification attempt.
                logging.warning("Server serial temporarily unavailable")
            return serial_value

    async def serial_watch():
        while time.time() < apex_license.BETA_POLL_END:
            if race.license_state["status"] in ("trial", "expired"):
                await sync_serial(True)
            await asyncio.sleep(apex_license.INTERVAL)

    async def license_serial(r):
        if not linux_serial or not entitlement:
            raise web.HTTPNotFound()
        if r.get("relay"):
            raise web.HTTPForbidden()
        serial = await sync_serial(False)
        if not serial:
            raise web.HTTPServiceUnavailable()
        return web.json_response({"serial": serial}, headers={"Cache-Control": "no-store"})

    async def license_context(app):
        nonlocal entitlement
        if source == "live" or env.get("APEX_LICENSE_HOME"):
            entitlement = apex_license.Entitlement(env.get("APEX_LICENSE_HOME") or data)
            await refresh_license()
            tasks = [asyncio.create_task(license_watch())]
            if linux_serial:
                tasks.append(asyncio.create_task(serial_watch()))
            try:
                yield
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        else:
            yield

    license_attempts = collections.deque()

    async def license_api(r):
        if not entitlement:
            raise web.HTTPNotFound()
        if r.method == "GET":
            value = race.license_state
        else:
            if r.content_type != "application/json":
                raise web.HTTPBadRequest()
            try:
                msg = await r.json()
            except ValueError:
                raise web.HTTPBadRequest()
            if (not isinstance(msg, dict) or not isinstance(msg.get("code"), str)
                    or len(msg["code"]) > 128):
                raise web.HTTPBadRequest()
            now = clock()
            while license_attempts and now - license_attempts[0] > 60:
                license_attempts.popleft()
            if len(license_attempts) >= 6:
                raise web.HTTPTooManyRequests()
            license_attempts.append(now)
            value = await refresh_license(msg["code"])
        return web.json_response(value, headers={"Cache-Control": "no-store"})

    async def status(r):
        snap = race.snapshot()
        if race.license_state:
            snap["license"] = race.license_state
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
                enVoices=[k for k in race.voices if k in EN_SPEAKERS],
                ukVoices=[k for k in race.voices if k in UK_NAMES],
                ukrainian={k: v for k, v in UK_PAIRS.items() if v in race.voices},
                profile=race.profile,
            )
        )

    async def voice_log(r):
        return web.json_response(list(race.voice_log), headers={"Cache-Control": "no-store"})

    db_path = data / "homecat.sqlite"
    allowed = adaptive.WEATHER | adaptive.common_lines() | LINES
    guide_path = data / "sugo107376" / "guide.json"
    if source == "live" and guide_path.is_file():
        allowed.update(adaptive.read_guide(guide_path)["lines"])
    render_lock, profile_lock = asyncio.Lock(), asyncio.Lock()
    profiles, analyses, last_profile = {}, {}, {}

    # Freeze one comparison per mode at first contact, even if the timing
    # database or the best lap changes before the next crossing.
    pins, reports, histories = {}, {}, {}
    review_lock = asyncio.Lock()

    def pin(r, profile, stable, analysis=None):
        lid = getattr(race.engine, "lid", None)
        if not lid:
            return
        control = r.query.get("input", "unknown")
        surface = r.query.get("surface", "unknown")
        if control not in ("stick", "wheel", "gyro", "unknown"):
            control = "unknown"
        if surface not in ("dry", "damp", "wet", "heavy"):
            surface = "unknown"
        tyres = race.stint.front, race.stint.rear
        if (lid, stable) not in pins and hasattr(race, "db"):
            race.save("meta", dict(lid=lid, reference=profile["reference"], version=profile["version"],
                                  input=control, weather=surface, front=tyres[0], rear=tyres[1],
                                  settings=dict(mode="stable" if stable else "speed",
                                                reaction=r.query.get("reaction") == "1")))
        pins.setdefault((lid, stable), (profile, analysis, race.engine.sid, control, surface, tyres))
        if hasattr(race, "exercises"):
            race.exercises.bind(race.engine.sid, lid, profile, "stable" if stable else "speed",
                                control, surface, tyres)
        while len(pins) > 8:
            old = next(iter(pins))
            pins.pop(old)
            reports.pop(old, None)

    async def hold_time(r):
        if source != "live" or race.replay or r.content_type != "application/json":
            raise web.HTTPBadRequest()
        try:
            body = await r.json()
            if not isinstance(body, dict):
                raise web.HTTPBadRequest()
            await race.hold.configure(body.get("seconds"))
        except ValueError:
            raise web.HTTPBadRequest()
        return web.json_response({"seconds": race.hold.seconds}, headers={"Cache-Control": "no-store"})

    async def exercise(r):
        if source != "live" or race.replay:
            raise web.HTTPConflict()
        if r.method == "GET":
            sid, action = r.query.get("sid"), "get"
        else:
            if r.content_type != "application/json":
                raise web.HTTPBadRequest()
            try:
                body = await r.json()
            except ValueError:
                raise web.HTTPBadRequest()
            if not isinstance(body, dict):
                raise web.HTTPBadRequest()
            sid, action = body.get("sid"), body.get("action")
        if not isinstance(sid, str) or not re.fullmatch("[a-f0-9]{32}", sid):
            raise web.HTTPBadRequest()
        result = await race.exercises.change(race.db, sid, action)
        return web.json_response(result, headers={"Cache-Control": "no-store"})

    async def review(r):
        key = r.query.get("lid"), r.query.get("mode") == "stable"
        async with review_lock:
            if key not in pins or (race.engine.sid and key[0] == getattr(race.engine, "lid", None)):
                raise web.HTTPNotFound()
            if key not in reports:
                profile, task, sid, control, surface, tyres = pins[key]
                if not key[1] and (not task or not task.done() or task.cancelled() or task.exception()):
                    return web.json_response({"waiting": True})
                ideal = task.result() if task else None
                result = await asyncio.to_thread(corners.review, db_path, key[0], profile, ideal)
                result.update(sid=sid, input=control, surface=surface, tyres=tyres, mode="stable" if key[1] else "speed")
                if key not in pins:
                    raise web.HTTPNotFound()
                result.update(car=profile["car"], trackId=profile.get("trackId") or profile["reference"])
                group = (sid, key[1], profile["reference"], result.get("config"), control, surface, tyres)
                history = histories.setdefault(group, [])
                history.append(result)
                del history[:-6]
                if len(histories) > 6:
                    histories.pop(next(iter(histories)))
                await asyncio.to_thread(corner_advice.advise_with_memory, db_path, history.copy())
                if key not in pins:
                    raise web.HTTPNotFound()
                if hasattr(race, 'db'):
                    race.save('review', result)
                reports[key] = result
            return web.json_response(reports[key], headers={"Cache-Control": "no-store"})

    async def training(r):
        path = data / "sugo107376" / "guide.json"
        if source != "live":
            raise web.HTTPNotFound()
        engine = race.engine
        stable = r.query.get("mode") == "stable"
        all_points = getattr(engine, "points", [])
        points = all_points[:60]
        sid = getattr(engine, "sid", None)
        lid = getattr(engine, "lid", None)
        if race.foreign_pause() or not sid or not lid or lid != r.query.get("lid") or not points:
            return web.json_response({"waiting": True})
        car = points[0].get("car")

        def current_lap():
            return (not race.foreign_pause() and race.engine is engine and engine.sid == sid and engine.lid == lid
                    and engine.points is all_points and bool(all_points) and all_points[-1].get("car") == car)

        if type(car) is not int or car <= 0 or any(p.get("car") != car for p in points):
            return web.json_response({"waiting": True})
        if r.query.get("view") == "1":
            # A remote control must not choose a different reference, start
            # analysis, or pin the pilot's training plan while reading it.
            headers = {"Cache-Control": "no-store"}
            profile = profiles.get((lid, sid, car, stable))
            if not current_lap() or not profile or profile["car"] != car:
                return web.json_response({"waiting": True}, headers=headers)
            ref = profile["reference"]
            track = profile.get("trackId") or ref
            task = analyses.get((car, track, ref, lid))
            ideal = None
            if not stable and task and task.done() and not task.cancelled() and not task.exception():
                ideal = task.result()
            name = track if track != ref else None
            if profile["version"] == "sugo107376":
                name = "SUGO International Racing Course"
            return web.json_response(dict(
                sid=sid, lid=lid, car=car, trackId=track, reference=ref, ms=profile["times"][0][1],
                carName=car_names.identify(car), trackName=name, ideal=ideal,
                pending=not stable and (task is None or not task.done()),
                zones=[{k: z[k] for k in ("n", "side", "v")} for z in profile["zones"]]),
                headers=headers)
        async with profile_lock:
            if not current_lap():
                return web.json_response({"waiting": True})
            profile = profiles.get((lid, sid, car, stable))
            if profile is None:
                # Freeze each lap independently. A new personal best can
                # replace a learned guide only on the following lap.
                profile = last_profile.get((sid, car, stable))
                if (profile and profile["version"] == "learned1" and engine.candidate
                        and getattr(race, "manual_reference_sid", None) != sid
                        and engine.candidate[0] != profile["reference"]):
                    candidate = engine.candidate[0]
                    if engine.confirm and engine.confirm.lid == candidate:
                        return web.json_response({"waiting": True})
                    try:
                        # The timing-line packet is sent before SQLite's
                        # current batch commits. Never block telemetry on it.
                        await asyncio.to_thread(race.db.barrier, .5)
                        faster = await asyncio.to_thread(adaptive.faster_lap, db_path, profile,
                                                         sid, candidate, r.query.get("surface"))
                        if getattr(race, "manual_reference_sid", None) != sid:
                            profile = faster
                    except (RuntimeError, sqlite3.Error, ValueError):
                        # Keep the known guide if the recording is unavailable.
                        pass
                if profile is None:
                    if len(points) < 18:
                        return web.json_response({"waiting": True})
                    base = await asyncio.to_thread(
                        lambda: adaptive.read_guide(path) if path.is_file() else adaptive.starter())
                    if not current_lap():
                        return web.json_response({"waiting": True})
                    # A longer prefix can disambiguate catalogued layouts on
                    # retries. Keep the cost of path projection bounded.
                    start = [p["pos"] for p in all_points[:240]]
                    profile = await asyncio.to_thread(
                        adaptive.choose, db_path, base, car, start[:60], False, stable, start_trace=start)
                    if not profile and len(all_points) >= 36 and current_lap():
                        trace = [p["pos"] for p in all_points[-36:]]
                        profile = await asyncio.to_thread(
                            adaptive.choose, db_path, base, car, trace, True, stable, start_trace=start)
                if not current_lap() or (profile and profile["car"] != car):
                    return web.json_response({"waiting": True})
                if profile:
                    for cache, prefix in ((profiles, (lid, sid, car)), (last_profile, (sid, car))):
                        for key in list(cache):
                            if key[:-1] != prefix:
                                del cache[key]
                        cache[(*prefix, stable)] = profile
        if not profile:
            return web.json_response({"learning": True, "lid": lid, "sid": sid, "car": car})
        learned = profile["version"] == "learned1"
        pair = dict(sid=sid, car=car, trackId=profile.get("trackId") or profile["reference"])
        shifts = () if stable else adaptive.SHIFTS
        variants = adaptive.turn_lines(profile, (0,) + shifts if learned else shifts)
        allowed.update(variants)
        if stable:
            if lid and r.query.get('lid') == lid:
                pin(r, profile, True)
            return web.json_response(dict(**pair, lid=lid, guide=profile if learned else None,
                                          variants=variants, pending=False, ideal=None),
                                     headers={"Cache-Control": "no-store"})
        key = car, pair["trackId"], profile["reference"], lid
        if key not in analyses and not any(not task.done() for task in analyses.values()):
            analyses.clear()
            analyses[key] = asyncio.create_task(asyncio.to_thread(optimal.build, db_path, profile))
            analyses[key].add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
        task = analyses.get(key)
        if task and lid and r.query.get('lid') == lid:
            pin(r, profile, False, task)
        pending = not task or not task.done()
        ideal = None if pending or task.exception() else task.result()
        return web.json_response(dict(**pair, lid=lid, guide=profile if learned else None,
                                      variants=variants, pending=pending, ideal=ideal),
                                 headers={"Cache-Control": "no-store"})

    dashboard_lock = asyncio.Lock()

    async def dashboard(r):
        import lap_dashboard
        sid = r.match_info.get("id")
        track = r.query.get("trackId", "").strip()
        before = r.query.get("before", "")
        if (not 1 <= len(sid or track) <= 180
                or before and (not re.fullmatch("[1-9][0-9]{0,8}",before))):
            raise web.HTTPBadRequest()
        if dashboard_lock.locked():
            raise web.HTTPTooManyRequests(headers={"Retry-After":"1"})
        snapshots = [p[0] for p in pins.values() if p[2] == sid]

        def read_dashboard():
            value = (lap_dashboard.session(db_path,sid,snapshots,int(before) if before else None)
                     if sid else lap_dashboard.track_map(db_path,track))
            return None if value is None else json.dumps(value,allow_nan=False,separators=(",",":"))

        async with dashboard_lock:
            try:
                body = await asyncio.to_thread(read_dashboard)
            except (sqlite3.Error,ValueError):
                raise web.HTTPServiceUnavailable(headers={"Retry-After":"1"})
        if body is None:
            raise web.HTTPNotFound()
        return web.Response(text=body,content_type="application/json",headers={"Cache-Control":"no-store"})

    pilot_lock = asyncio.Lock()

    async def pilot_review(r):
        # Do not compete with pedal processing or read trajectories on every
        # visit to the history list. Trigger only on explicit request.
        if pilot_lock.locked() or (race.state() == "running" and not (race.frame or {}).get("finished")):
            raise web.HTTPConflict()
        import pilot_history
        async with pilot_lock:
            if "id" not in r.match_info:
                result = await asyncio.to_thread(pilot_history.garage, db_path)
            elif "review" in r.query:
                import lap_dashboard
                lid = r.query["review"]
                if not re.fullmatch("[a-zA-Z0-9_-]{1,128}", lid):
                    raise web.HTTPBadRequest()
                if race.engine.sid:
                    raise web.HTTPConflict()
                result = await asyncio.to_thread(lap_dashboard.review_or_trace, db_path, r.match_info["id"], lid)
            elif "a" in r.query or "b" in r.query:
                a,b = r.query.get("a"),r.query.get("b")
                if not a or not b or a==b or max(len(a),len(b))>128:
                    raise web.HTTPBadRequest()
                result = await asyncio.to_thread(pilot_history.duel, db_path, r.match_info["id"], a,b)
            else:
                result = await asyncio.to_thread(pilot_history.report, db_path, r.match_info["id"])
        return web.json_response(result, headers={"Cache-Control": "no-store"})

    async def analysis(r):
        query = dict(r.query)
        headers = {"Cache-Control": "no-store"}

        def calculate():
            if r.path.endswith(".csv"):
                headers["Content-Disposition"] = "attachment; filename=homecat.csv"
                return web.Response(text="\ufeff"+history.export_csv(db_path, query),
                                    content_type="text/csv", headers=headers)
            if r.path.endswith(".json"):
                headers["Content-Disposition"] = "attachment; filename=lap.json"
                result = history.detail(db_path, r.match_info["lid"])
            elif r.path.endswith("/overlay"):
                if not query.get("a") or not query.get("b"):
                    raise web.HTTPBadRequest()
                result = overlay.compare(*(history.detail(db_path, query[key]) for key in ("a", "b")))
            else:
                result = history.page(db_path, query)
            return web.json_response(result, headers=headers)

        try:
            return await asyncio.to_thread(calculate)
        except KeyError:
            raise web.HTTPNotFound()
        except (ValueError, IndexError, ArithmeticError, TypeError):
            if r.path.endswith("/overlay"):
                raise web.HTTPConflict()
            raise web.HTTPBadRequest()

    drive_lock = asyncio.Lock()

    async def drive_profile(r):
        import driveprofiles
        if not r.content_length or r.content_length > 4096:
            raise web.HTTPBadRequest()
        try:
            payload = await r.json()
            if r.get("relay") and (not isinstance(payload, dict) or payload.get("action") != "read"):
                raise web.HTTPForbidden()
            if (source != "live" or not isinstance(payload, dict) or not race.engine.sid
                    or payload.get("sid") != race.engine.sid):
                raise web.HTTPForbidden()
            if drive_lock.locked():
                raise web.HTTPTooManyRequests()
            async with drive_lock:
                result = await asyncio.to_thread(driveprofiles.calculate, db_path, payload)
            if race.engine.sid != payload["sid"]:
                raise web.HTTPForbidden()
            return web.json_response(result, headers={"Cache-Control":"no-store"})
        except (ValueError, KeyError, TypeError, IndexError, ArithmeticError, RecursionError):
            raise web.HTTPBadRequest()

    plan_lock = asyncio.Lock()

    async def strategy(r):
        try:
            if not r.content_length or r.content_length > 16384:
                raise ValueError("Проверьте размер настроек")
            payload = await r.json()
            if not isinstance(payload, dict) or not isinstance(payload.get("config"), dict):
                raise ValueError("Нужны параметры стратегии")
            live = payload.get("live", {})
            if not isinstance(live, dict):
                raise ValueError("live")
            sid = live.get("sid")
            if sid is not None and (source != "live" or sid != race.engine.sid):
                raise web.HTTPForbidden()
            # Briefly queue rapid plan changes and independent tabs. Keep the
            # solver serial and bound waiting instead of dropping the newest.
            try:
                await asyncio.wait_for(plan_lock.acquire(), timeout=.75)
            except asyncio.TimeoutError:
                raise web.HTTPTooManyRequests()
            try:
                result = await asyncio.to_thread(planner.calculate, payload)
                if sid is not None and sid != race.engine.sid:
                    raise web.HTTPForbidden()
                return web.json_response(result, headers={"Cache-Control": "no-store"},
                                         dumps=lambda obj: json.dumps(obj, allow_nan=False))
            finally:
                plan_lock.release()
        except (ValueError, TypeError, KeyError, IndexError, ArithmeticError, RecursionError) as exc:
            message = str(exc) if type(exc) is ValueError else "Проверьте параметры расчёта"
            return web.json_response({"error": message[:180]}, status=400)

    async def tyres(r):
        try:
            req = await r.json()
        except (ValueError, TypeError):
            raise web.HTTPBadRequest()
        if (source != "live" or not isinstance(req, dict) or race.engine.sid != req.get("sid")
                or race.foreign_pause() or not race.stint.select(req)):
            raise web.HTTPConflict()
        return web.json_response(race.stint.snapshot())

    answer_lock = asyncio.Lock()

    install_lock = asyncio.Lock()

    def voice_busy():
        frame = race.frame or {}
        return race.resetting or (not frame.get("finished") and frame.get("state") in ("running","pause")
                                  and (bool(race.engine.sid) or clock() - race.last <= 3))

    async def voice_profile(r):
        lang = r.query.get("lang", "")
        if lang not in voice_assets.MODELS:
            raise web.HTTPBadRequest()
        status = await asyncio.to_thread(voice_assets.profile, data, lang,
                                         lambda: install_lock.locked() or voice_busy())
        return web.json_response(status, headers={"Cache-Control":"no-store"})

    async def prepare_voice(lang):
        # Retain exclusive ownership of the partial archive even if the client disconnects.
        if install_lock.locked():
            raise web.HTTPConflict()
        async with install_lock:
            status = await asyncio.to_thread(voice_assets.profile, data, lang, voice_busy)
            if not status['allowed'] or voice_busy():
                raise web.HTTPConflict(text=json.dumps(status), content_type='application/json')
            if not status['installed']:
                await asyncio.to_thread(voice_assets.install, data, lang, voice_busy)

    async def wake_assets(r):
        lang = r.query.get("lang", "")
        if lang not in voice_assets.MODELS:
            raise web.HTTPBadRequest()
        if r.method == "POST" and not voice_assets.ready(data, lang):
            try:
                await asyncio.shield(prepare_voice(lang))
            except web.HTTPException:
                raise
            except InterruptedError:
                raise web.HTTPConflict() from None
            except Exception:
                raise web.HTTPServiceUnavailable() from None
        return web.json_response({"ready":voice_assets.ready(data, lang)}, headers={"Cache-Control":"no-store"})

    async def audio(r):
        key = r.match_info["key"]
        name = r.query.get("voice", "denis")
        if key in ("wake-lib", "wake-ru", "wake-uk", "wake-en"):
            asset = {"wake-lib": "vosk.js", "wake-ru": "ru.tar.gz", "wake-uk": "uk.tar.gz", "wake-en": "en.tar.gz"}[key]
            path = data / "wake" / asset
            if not path.is_file():
                raise web.HTTPNotFound()
            return web.FileResponse(path, headers={
                "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff",
                "Content-Type": "application/javascript" if key == "wake-lib" else "application/octet-stream"})
        if name not in race.voices:
            raise web.HTTPNotFound()
        if key == "finish-review":
            import pilot_history
            from finish_review import phrase
            sid = r.query.get("sid")

            def valid_finish():
                return (source=="live" and not race.replay and sid and sid==race.finish_sid
                        and not race.engine.sid and race.state() in ("running","menu","pause","unconfirmed")
                        and not race.foreign_pause()
                        and (race.state()!="running" or (race.frame or {}).get("finished")))

            if not valid_finish():
                raise web.HTTPConflict()
            if pilot_lock.locked() or answer_lock.locked():
                raise web.HTTPTooManyRequests()
            async with pilot_lock:
                report = await asyncio.to_thread(pilot_history.report, db_path, sid, summary=True)
            language = "uk" if name in UK_NAMES else "en" if name in EN_SPEAKERS else "ru"
            text = phrase(report,language) if report else None
            if not valid_finish() or not text:
                raise web.HTTPConflict()
            if answer_lock.locked():
                raise web.HTTPTooManyRequests()
            async with answer_lock:
                wav = await asyncio.to_thread(spoken, race.voices[name], text)
            if not valid_finish():
                raise web.HTTPConflict()
            return web.Response(body=wav, content_type="audio/wav", headers={"Cache-Control":"no-store"})
        if key == "debrief":
            token = r.query.get("stop")
            def valid():
                return (source == "live" and not race.replay and token and token == race.hold.token
                        and race.state() == "running" and clock()-race.last <= .25)
            if not valid():
                raise web.HTTPConflict()
            items = await race.hold.read(race, token, name in UK_NAMES)
            if items and name in EN_SPEAKERS:
                from english import translate
                items = [translate(item) for item in items]
            if not valid() or not items:
                raise web.HTTPConflict()
            headers = {"Cache-Control": "no-store"}
            if "part" not in r.query:
                return web.json_response(items, headers=headers)
            part = r.query["part"]
            if not re.fullmatch("[0-9]{1,3}", part) or int(part) >= len(items):
                raise web.HTTPBadRequest()
            if answer_lock.locked():
                raise web.HTTPTooManyRequests()
            async with answer_lock:
                wav = await asyncio.to_thread(spoken, race.voices[name], items[int(part)])
            if not valid():
                raise web.HTTPConflict()
            return web.Response(body=wav, content_type="audio/wav", headers=headers)
        if key == "exercise":
            plan = race.exercises.current(race.engine)
            if (not plan or plan["waiting"] or plan["status"] == "paused"
                    or str(plan["revision"]) != r.query.get("revision")):
                raise web.HTTPConflict()
            if answer_lock.locked():
                raise web.HTTPTooManyRequests()
            async with answer_lock:
                wav = await asyncio.to_thread(spoken, race.voices[name], exercise_phrase(plan, name in UK_NAMES))
            return web.Response(body=wav, content_type="audio/wav", headers={"Cache-Control": "no-store"})
        if key == "answer":
            sid = r.query.get("sid")
            if source != "live" or not sid or sid != race.engine.sid:
                raise web.HTTPForbidden()
            try:
                text = answer_phrase(r.query["code"], r.query.get("n"), name in UK_NAMES, r.query.get("add"),
                                     en=name in EN_SPEAKERS, reach=r.query.get("reach"))
                if r.query["code"] in ("fuelL", "fuelP") and "reach" in r.query:
                    text += " " + answer_phrase("range", r.query["reach"], name in UK_NAMES, en=name in EN_SPEAKERS)
            except (ValueError, KeyError, TypeError):
                raise web.HTTPBadRequest()
            if answer_lock.locked():
                raise web.HTTPTooManyRequests()
            async with answer_lock:
                wav = await asyncio.to_thread(spoken, race.voices[name], text)
            if race.engine.sid != sid:
                raise web.HTTPConflict()
            return web.Response(body=wav, content_type="audio/wav", headers={"Cache-Control":"no-store"})
        if key == "test" and name != "denis":
            b = await asyncio.to_thread(spoken, race.voices[name], TEST)
            return web.Response(body=b, content_type="audio/wav", headers={"Cache-Control":"no-store"})
        if key.startswith("cue-") and key[4:].isascii() and key[4:].isalnum():
            folder = data / "sugo107376"
            if name != "denis":
                folder = folder / name
            path = folder / cue_name(name, key[4:])
            if not path.is_file() and key[4:] in allowed:
                async with render_lock:
                    await asyncio.to_thread(adaptive.render, race.voices[name], allowed[key[4:]], path)
            if not path.is_file():
                raise web.HTTPNotFound()
            if name in UK_NAMES and name != "lada" and hasattr(type(race.voices[name]), "cue"):
                wav = await asyncio.to_thread(race.voices[name].cue, path, key[4:])
                return web.Response(body=wav, content_type="audio/wav", headers={"Cache-Control": "no-store"})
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
        if source != "live":
            raise web.HTTPNotFound()
        if not path.is_file():
            return web.json_response(adaptive.starter(), headers={"Cache-Control": "no-store"})
        return web.json_response(adaptive.read_guide(path), headers={"Cache-Control": "no-store"})

    async def installation_ca(r):
        if race.replay or r.get("relay") or r.query_string:
            raise web.HTTPNotFound()
        der = await asyncio.to_thread(_installation_ca)
        if der is None:
            raise web.HTTPNotFound()
        return web.Response(body=der, content_type="application/x-x509-ca-cert", headers={
            "Content-Disposition": 'attachment; filename="Homecat80.crt"',
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        })

    async def static(r):
        name = r.match_info.get("file", "index.html")
        headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        if name == "manifest.webmanifest":
            headers["Content-Type"] = "application/manifest+json"
            if source == "live" and (data / "tls/server.pem").is_file():
                headers["X-Apex-Https-Port"] = str(port + 1)
                if r.method == "HEAD" and not race.replay and await asyncio.to_thread(_installation_ca):
                    headers["X-Apex-CA-Available"] = "1"
        if name == "index.html":
            headers["Content-Security-Policy"] = "frame-ancestors 'none'"
            headers["X-Frame-Options"] = "DENY"
        return web.FileResponse(root / "web" / name, headers=headers)

    async def health(r):
        return web.json_response({"ok": True})

    app = web.Application(middlewares=[auth], client_max_size=4096)
    app.cleanup_ctx.append(race.run)
    app.cleanup_ctx.append(license_context)
    app.on_shutdown.append(shutdown)
    if desktop_ai:
        from windows.ai import SpeechPack
        from windows.ai_http import attach
        attach(app, SpeechPack(data), voice_busy, install_lock)
    async def reset_history(busy):
        # Do not race the writer, an active session or a review of the old database.
        if (race.resetting or race.hold.settings.locked() or race.exercises.lock.locked() or race.exercises.tasks or race.engine.sid or race.voice_task and not race.voice_task.done()
                or drive_lock.locked() or review_lock.locked() or profile_lock.locked()
                or any(not task.done() for task in analyses.values())):
            raise web.HTTPConflict()
        generation = race.generation

        def interrupted():
            return busy() or bool(race.engine.sid) or generation != race.generation

        race.resetting = True
        try:
            await asyncio.to_thread(race.db.barrier)
            async with race.recordings.lock:
                race.recordings.times.clear()
                result = await asyncio.to_thread(data_usage.reset_all, race.db.path,
                                                 race.recorder, busy=interrupted)
            race.hold = BrakeHold(data)
            race.exercises = Exercises(data)
            for cache in (profiles, analyses, last_profile, pins, reports, histories):
                cache.clear()
            race.voice_log.clear()
            race.voice_origins.clear()
            race.recent_result = race.finish_sid = None
            if not race.engine.sid:
                race.profile = {}
                race.engine = Engineer(race.emit, race.save, race.profile)
                race.stint, race.grip = Stint(), Grip()
                race.detector, race.frozen = PitStop(), FrozenGuard()
                race.pit_display = PitDisplay()
                race.pit_stop = race.wheel_report = None
                race.event = race.pending = race.lap_pending = None
                race.updates.clear()
                race.generation += 1
                race.db.count = 0
                for key in list(race.audio):
                    if key != "test":
                        del race.audio[key]
                Speech.wav.cache_clear()
            return result
        finally:
            race.resetting = False

    stop_replay, extra = diagnostics.routes(race, reset_history)
    app.on_shutdown.append(stop_replay)
    app.add_routes(extra)
    app.add_routes(
        [
            web.get("/", static),
            web.get(r"/{file:(?:app|apex6|plan|race-recorder|recordings|mp3-worker|lame|pcm-worklet|presets|panel|remote|discord|radio|data-usage|questions|voice-commands|call-pattern|voice-setup|answers|wake|wake-input|road|approach|locale|uk|en|vision|analysis|cockpit|strategy-view|driver-profile|pilot|pace-radio|race-director|race-tools|finish-distance|strategy-live|corner-view|heat|coach|install|sw|race|race-model|race-context|dashboard|weather|pit|telemetry)\.js|(?:style|plan|recordings|remote|bootstrap|data-usage|discord)\.css|LAME-NOTICE\.txt|manifest\.webmanifest|icon-(?:180|192|512)\.png}", static),
            web.get("/api/v1/voice-profile", voice_profile),
            web.get("/api/v1/installation/ca.crt", installation_ca, allow_head=False),
            web.get("/api/v1/wake/status", wake_assets),
            web.post("/api/v1/wake/install", wake_assets),
            web.get("/api/v1/discord", discord.control),
            web.post("/api/v1/discord", discord.control),
            web.get("/api/v1/compare", compare),
            web.post("/api/v1/reference", reference),
            web.post("/api/v1/tyres", tyres),
            web.get("/api/v1/guide", guide),
            web.get("/api/v1/analysis", analysis),
            web.get("/api/v1/analysis.csv", analysis),
            web.get("/api/v1/analysis/{lid}.json", analysis),
            web.get("/api/v1/overlay", analysis),
            web.post("/api/v1/drive-profile", drive_profile),
            web.post("/api/v1/strategy", strategy),
            web.get("/api/v1/corners", review),
            web.get("/api/v1/training", training),
            web.get("/healthz", health),
            web.post("/api/v1/pair", pair),
            web.get("/api/v1/status", status),
            web.get("/api/v1/license", license_api),
            web.post("/api/v1/license", license_api),
            web.post("/api/v1/license/serial", license_serial),
            web.get("/api/v1/voice-log", voice_log),
            web.get("/api/v1/live", race.ws),
            web.get("/api/v1/audio/{key}", audio),
            web.post("/api/v1/hold-time", hold_time),
            web.get("/api/v1/exercise", exercise),
            web.post("/api/v1/exercise", exercise),
            web.post("/api/v1/recording", race.recordings.upload),
            web.get("/api/v1/sessions/{id}/audio", race.recordings.file),
            web.delete("/api/v1/sessions/{id}/audio", race.recordings.file),
            web.get("/api/v1/sessions", race.history),
            web.get("/api/v1/sessions/{id}/dashboard", dashboard),
            web.get("/api/v1/track-map", dashboard),
            web.get("/api/v1/sessions/{id}/pilot", pilot_review),
            web.get("/api/v1/garage", pilot_review),
            web.get("/api/v1/sessions/{id}/laps", race.history),
            web.get("/api/v1/sessions/{id}/identity", race.history),
            web.get("/api/v1/laps/{id}/samples", race.history),
            web.get("/api/v1/sessions/{id}/export", race.history),
        ]
    )
    return app


async def serve():
    import ssl

    runner = web.AppRunner(make_app(linux_serial=True), access_log=None, handle_signals=True)
    await runner.setup()
    try:
        await web.TCPSite(runner, bind, port).start()
        if desktop_ai and bind != "127.0.0.1":
            await web.TCPSite(runner, "127.0.0.1", port).start()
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
