"""Private voice-output control. Only the TLS relay can publish its health."""
import asyncio
import json
from pathlib import Path
import re
import secrets
import tempfile
import time

from aiohttp import web


_SWITCH = ("on", "off")
_ROLES = {"coachVoice", "spotterVoice", "engineerRole", "spotterRole"}
_LEVELS = {r+"Level" for r in ("coach", "spotter", "engineer")}
_RADIOS = {r+"Radio" for r in ("coach", "spotter", "engineer")}
_LIVE_SETTINGS = _ROLES | {"syncDelay", "coach", "engineerVoice"}
_OPTIONS = {
    "coach": ("0", "1"),
    "engineerRole": _SWITCH, "spotterRole": _SWITCH,
    "coachProgress": _SWITCH, "autoReaction": _SWITCH, "ghostVoice": _SWITCH, "syncDelay": _SWITCH,
    "hc80.radioEffect": _SWITCH, "hc80.radioBeep": _SWITCH,
    "important": ("true", "false"), "hc80.heatVoice.v1": ("true", "false"),
    "hc80.corners.v1": _SWITCH,
    "hc80.corners.v1.input": ("unknown", "stick", "gyro", "wheel"),
    "hc80.cockpit.v1.active": ("training",),
}
_GET = re.compile(r"/api/v1/(?:discord|status|live|guide|training|corners|audio/[\w-]+|sessions/[\w-]+/identity)")
_POST = ("/api/v1/recording", "/api/v1/discord", "/api/v1/strategy", "/api/v1/drive-profile")


def valid_setting(key, value, voices):
    if not isinstance(value, str) or len(value) > 512:
        return False
    if key in _LEVELS:
        return bool(re.fullmatch(r"100|[1-9]?[0-9]", value))
    if key in _RADIOS:
        return value in _SWITCH
    if key == "engineerVoice":
        return value in voices
    if key in ("coachVoice", "spotterVoice"):
        return value == "inherit" or value in voices
    if key in _OPTIONS:
        return value in _OPTIONS[key]
    if key in ("volume", "rate"):
        return bool(re.fullmatch(r"[01]|[01]?\.\d{1,6}", value)
                    and (0 <= float(value) <= 1 if key == "volume" else .8 <= float(value) <= 1.4))
    if key in ("trimBrake", "trimGas"):
        return bool(re.fullmatch("-?[0-9]{1,3}", value) and -200 <= int(value) <= 350)
    if re.fullmatch(r"hc80\.tyre\.v1(?:\.(?:front|rear)\.[a-zA-Z0-9_-]{1,16})?", key):
        b = json.loads(value)
        return (isinstance(b, list) and len(b) == 2 and all(type(v) in (int, float) for v in b)
                and 0 <= b[0] < b[1] <= 200)
    if key == "hc80.cockpit.v1.training":
        p = json.loads(value)
        return (isinstance(p, dict) and set(p) == {"frequency", "detail", "volume", "serviceVoice", "important"}
                and type(p["frequency"]) is int and p["frequency"] in (0, 35, 60, 120)
                and p["detail"] in ("minimal", "normal", "detail")
                and type(p["volume"]) in (int, float) and 0 <= p["volume"] <= 1
                and type(p["serviceVoice"]) is bool and type(p["important"]) is bool)
    return False


def save(path, record):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as f:
        tmp = Path(f.name)
    try:
        tmp.write_text(json.dumps(record), encoding="ascii")
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


class DiscordControl:
    def __init__(self, data, voices, moving=None):
        self.moving = moving
        self.path = data / "discord.json"
        self.record_path = data / "race-recording.json"
        try:
            self.record_audio = json.loads(self.record_path.read_text("ascii")) is True
        except (OSError, ValueError):
            self.record_audio = False
        self.voices = voices
        self.lock = asyncio.Lock()
        self.test_id = 0
        self.last = -float("inf")
        self.status, self.voice = "off", ""
        self.actual_delay = None
        self.cue = None
        self.config = dict(enabled=False, delay=180, settings={}, revision=0)
        try:
            key = (data / "discord-relay.key").read_bytes().strip()
        except OSError:
            key = b""
        self.key = key if re.fullmatch(b"[a-f0-9]{64}", key) else None
        try:
            cfg = json.loads(self.path.read_text(encoding="ascii"))
            if (isinstance(cfg, dict) and set(cfg) == set(self.config)
                    and type(cfg["revision"]) is int and cfg["revision"] >= 0
                    and type(cfg["enabled"]) is bool and self.valid(cfg)):
                self.config = cfg
        except (OSError, ValueError, RecursionError):
            pass

    def valid(self, cfg):
        return (type(cfg["delay"]) is int and 0 <= cfg["delay"] <= 450
                and isinstance(cfg["settings"], dict)
                and all(valid_setting(k, v, self.voices) for k, v in cfg["settings"].items()))

    def authorize(self, request):
        if (not self.key or not request.secure or
                not secrets.compare_digest(request.cookies["hc_relay"].encode(), self.key)):
            raise web.HTTPUnauthorized()
        if not (request.method == "GET" and _GET.fullmatch(request.path)
                or request.method == "POST" and request.path in _POST):
            raise web.HTTPForbidden()
        request["relay"] = True

    def snapshot(self):
        online = time.monotonic() - self.last < 5
        status = self.status if online else "error"
        return dict(self.config, recordAudio=self.record_audio, testId=self.test_id, online=online,
                    status=status if self.config["enabled"] else "off",
                    voice=self.voice if online else "",
                    actualDelay=self.actual_delay if self.config["enabled"] and status=="live" else None)

    def mark_cue(self, f, key, lap, zone, seq, wait_ms=0):
        if (self.config["settings"].get("coach") == "0"
                or not 0 <= wait_ms <= 500 or not f or not f.get("sid") or not f.get("lid") or f.get("finished")
                or f.get("lap") != lap or not 1 <= zone <= 999
                or key not in ("lift", "brake", "soft", "release", "short", "gas", "quick", "full")
                or (f["seq"] - seq) % 2**32 > 24 or self.snapshot()["status"] != "live"):
            return
        start = time.monotonic() + wait_ms / 1000
        self.cue = (f["sid"], f["lid"], start,
                    dict(key=key, zone=zone, lap=lap, id=f"{lap}:{zone}:{seq}:{key}", priority=4, wait=0))

        return self.cue

    def cancel_cue(self, scheduled):
        if scheduled is self.cue:
            self.cue = None

    def current_cue(self, f):
        if self.cue:
            sid, lid, start, cue = self.cue
            now = time.monotonic()
            limit = {"full": 10, "lift": 10, "gas": 60, "quick": 60}.get(cue["key"])
            if (f and not f.get("finished") and (limit is None or (f.get("brake") or 0) < limit) and f.get("sid") == sid and f.get("lid") == lid
                    and f.get("lap") == cue["lap"] and now < start + .9
                    and self.snapshot()["status"] == "live"):
                return cue if now >= start else None
            self.cue = None

    async def update(self, msg, relay):
        if not isinstance(msg, dict):
            raise web.HTTPBadRequest()
        if relay:
            if set(msg) not in ({"status", "voice"}, {"status", "voice", "actualDelay"}):
                raise web.HTTPForbidden()
            if (msg["status"] not in ("off", "waiting", "connecting", "live", "error")
                    or "actualDelay" in msg and (type(msg["actualDelay"]) is not int
                                                 or not 0 <= msg["actualDelay"] <= 450)
                    or not isinstance(msg["voice"], str)
                    or msg["voice"] and msg["voice"] not in self.voices):
                raise web.HTTPBadRequest()
            self.status, self.voice = msg["status"], msg["voice"]
            self.actual_delay = msg.get("actualDelay")
            if self.status != "live":
                self.cue = None
            self.last = time.monotonic()
            return
        if "status" in msg or "voice" in msg or "actualDelay" in msg:
            raise web.HTTPForbidden()
        async with self.lock:
            if set(msg) == {"recordAudio"} and type(msg["recordAudio"]) is bool:
                # Recording is downstream of the mix. Never restart the relay or change its revision.
                await asyncio.to_thread(save, self.record_path, msg["recordAudio"])
                self.record_audio = msg["recordAudio"]
                return
            if set(msg) == {"test"} and msg["test"] is True:
                if not self.config["enabled"] or not self.snapshot()["online"]:
                    raise web.HTTPConflict()
                self.test_id += 1
                return
            if msg and msg.keys() <= _LIVE_SETTINGS | {"delay"}:
                if not self.config["enabled"]:
                    raise web.HTTPConflict()
                cfg = dict(self.config, delay=msg.get("delay", self.config["delay"]))
                cfg["settings"] = {**cfg["settings"], **{k: v for k, v in msg.items() if k != "delay"}}
                if not self.valid(cfg):
                    raise web.HTTPBadRequest()
            elif set(msg) == {"enabled"} and msg["enabled"] is False:
                cfg = dict(self.config, enabled=False)
            elif (set(msg) == {"enabled", "delay", "settings"}
                  and msg["enabled"] is True and self.valid(msg)):
                # Older phones submit the full form without the new role fields.
                saved = {k: v for k, v in self.config["settings"].items() if k in _ROLES | _LEVELS | _RADIOS}
                cfg = dict(msg, settings={**saved, **msg["settings"]}, revision=self.config["revision"])
            else:
                raise web.HTTPBadRequest()
            if cfg != self.config:
                # Keep cues live during hot edits and while new voices await a pause.
                keep_live = (cfg["enabled"] and self.config["enabled"] and
                             {k: v for k, v in cfg["settings"].items() if k not in _LIVE_SETTINGS} ==
                             {k: v for k, v in self.config["settings"].items() if k not in _LIVE_SETTINGS})
                if cfg["enabled"] and self.config["enabled"] and not keep_live and self.moving and self.moving():
                    raise web.HTTPConflict()
                if cfg["settings"].get("coach") == "0":
                    self.cue = None
                cfg["revision"] += 1
                await asyncio.to_thread(save, self.path, cfg)
                self.config = cfg
                if not keep_live:
                    self.cue = self.actual_delay = None
                    self.status = "connecting" if cfg["enabled"] else "off"

    async def control(self, request):
        if request.method == "POST":
            if request.content_type != "application/json":
                raise web.HTTPBadRequest()
            try:
                await self.update(await request.json(), request.get("relay", False))
            except (ValueError, RecursionError):
                raise web.HTTPBadRequest()
        return web.json_response(self.snapshot(), headers={"Cache-Control": "no-store"})
