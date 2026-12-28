import ipaddress
import json
from pathlib import Path
import secrets
import tempfile
import time
import unittest
from unittest.mock import patch

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer, make_mocked_request

import server
from discord_control import DiscordControl

PATH = "/api/v1/discord"
LIVE = dict(status="live", voice="denis")
SETTINGS = {"coach": "1", "engineerVoice": "denis", "rate": "1.05", "volume": "1",
            "trimBrake": "-50", "trimGas": "100", "autoReaction": "on", "coachProgress": "off",
            "hc80.radioBeep": "on", "hc80.heatVoice.v1": "false", "important": "true",
            "hc80.tyre.v1.front.RS": "[70,90]", "hc80.corners.v1.input": "unknown",
            "hc80.cockpit.v1.active": "training",
            "hc80.cockpit.v1.training": json.dumps(dict(volume=.7, frequency=35, serviceVoice=True,
                                                         important=False, detail="normal"))}
ENABLE = dict(enabled=True, delay=180, settings=SETTINGS)


class DiscordTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.secret = secrets.token_hex(32)
        (self.folder / "discord-relay.key").write_text(self.secret)
        self.control = DiscordControl(self.folder, {"denis"})

    async def test_recording_is_opt_in_persistent_and_does_not_restart_relay(self):
        c = self.control
        self.assertFalse(c.snapshot()["recordAudio"])
        await c.update(ENABLE, False)
        await c.update(LIVE, True)
        rev = c.config["revision"]
        for enabled in [True, False]:
            await c.update(dict(recordAudio=enabled), False)
            self.assertIs(DiscordControl(self.folder, {"denis"}).record_audio, enabled)
            self.assertEqual(c.snapshot()["status"], "live")
            self.assertEqual(c.config["revision"], rev)
        with self.assertRaises(web.HTTPForbidden):
            await c.update(dict(recordAudio=True), True)
        with self.assertRaises(web.HTTPBadRequest):
            await c.update(dict(recordAudio="true"), False)

    async def test_role_mix(self):
        moving = False
        c = DiscordControl(self.folder, {"denis"}, moving=lambda: moving)
        await c.update(ENABLE, False)
        mix = dict(coachLevel="0", spotterRadio="off", engineerLevel="100", coachRadio="on",
                   spotterLevel="77", engineerRadio="off")
        settings = dict(SETTINGS, **mix)
        await c.update(dict(ENABLE, settings=settings), False)
        await c.update(ENABLE, False)
        self.assertEqual(c.config["settings"], settings)
        moving = True
        for change in (dict(spotterLevel="101"), dict(coachLevel="-1"), dict(engineerRadio="1")):
            with self.assertRaises(web.HTTPBadRequest):
                await c.update(dict(ENABLE, settings=dict(settings, **change)), False)
        with self.assertRaises(web.HTTPConflict):
            await c.update(dict(ENABLE, settings=dict(settings, coachLevel="51")), False)
        self.assertEqual(c.config["settings"], settings)
        await c.update({"coach":"0"}, False)
        await c.update({"enabled":False}, False)

    async def test_heartbeat_and_reload(self):
        c = self.control
        self.assertFalse(c.snapshot()["enabled"])
        await c.update(ENABLE, False)
        self.assertFalse(c.snapshot()["online"])
        with self.assertRaises(web.HTTPConflict):
            await c.update({"test": True}, False)
        await c.update(LIVE, True)
        self.assertTrue(c.snapshot()["online"])
        await c.update({"test": True}, False)
        self.assertEqual(c.snapshot()["testId"], 1)
        await c.update(ENABLE, False)
        self.assertEqual(c.snapshot()["revision"], 1)
        other = DiscordControl(self.folder, {"denis"})
        self.assertEqual(other.config, c.config)
        self.assertFalse(other.snapshot()["online"])
        self.assertEqual(other.snapshot()["testId"], 0)
        c.last -= 6
        self.assertEqual(c.snapshot()["status"], "error")
        await c.update({"enabled": False}, False)
        self.assertEqual(c.snapshot()["revision"], 2)
        self.assertEqual(c.snapshot()["status"], "off")
        self.assertEqual(c.snapshot()["settings"], SETTINGS)
        c.path.write_text("{")
        self.assertFalse(DiscordControl(self.folder, {"denis"}).snapshot()["enabled"])

    async def test_voice_only(self):
        c = DiscordControl(self.folder, {"denis", "denis_uk"})
        change = {"engineerVoice": "denis_uk"}
        with self.assertRaises(web.HTTPConflict):
            await c.update(change, False)
        await c.update(ENABLE, False)
        with self.assertRaises(web.HTTPForbidden):
            await c.update(change, True)
        with self.assertRaises(web.HTTPBadRequest):
            await c.update({"engineerVoice": "bad"}, False)
        await c.update(change, False)
        await c.update(change, False)
        self.assertEqual(c.config, dict(ENABLE, settings={**SETTINGS, **change}, revision=2))
        self.assertEqual(DiscordControl(self.folder, c.voices).config, c.config)

    async def test_role_switches_and_legacy_forms(self):
        c = DiscordControl(self.folder, {"denis", "denis_uk"})
        roles = dict(engineerRole="off", spotterRole="on", spotterVoice="denis_uk", coachVoice="inherit")
        with self.assertRaises(web.HTTPConflict):
            await c.update(roles, False)
        await c.update(ENABLE, False)
        await c.update(roles, False)
        await c.update(dict(LIVE, actualDelay=175), True)
        frame = dict(lap=2, sid="race", lid="lap", seq=22)
        c.mark_cue(frame, "brake", 2, 1, 22)
        await c.update(dict(engineerRole="on", spotterRole="off", delay=180), False)
        self.assertEqual(c.snapshot()["actualDelay"], 175)
        self.assertEqual(c.current_cue(frame)["key"], "brake")
        await c.update({"coach": "0"}, False)
        c.mark_cue(frame, "gas", 2, 1, 22)
        self.assertIsNone(c.current_cue(frame))
        self.assertEqual(c.snapshot()["status"], "live")
        await c.update(ENABLE, False)
        self.assertEqual(c.config["settings"], dict(SETTINGS, **dict(roles, engineerRole="on", spotterRole="off")))
        self.assertEqual(DiscordControl(self.folder, c.voices).config, c.config)
        for edit in ({"spotterRole": "1"}, {"coachVoice": "bad"}, {"spotterVoice": ""},
                     {"engineerVoice": "inherit"}, {"coachRole": "on"}, {"engineerRole": True}):
            with self.assertRaises(web.HTTPBadRequest):
                await c.update(edit, False)

    async def test_timing_only_keeps_player_and_pending_voice(self):
        c = DiscordControl(self.folder, {"denis", "lada"})
        with self.assertRaises(web.HTTPConflict):
            await c.update({"delay": 0}, False)
        await c.update(ENABLE, False)
        await c.update({"engineerVoice": "lada"}, False)
        await c.update(dict(LIVE, actualDelay=207), True)
        frame = dict(lap=2, sid="race", lid="lap", seq=22)
        c.mark_cue(frame, "brake", 2, 1, 22)
        await c.update({"delay": 210}, False)
        self.assertEqual(c.snapshot()["actualDelay"], 207)
        self.assertEqual(c.snapshot()["status"], "live")
        await c.update({"syncDelay": "off"}, False)
        self.assertEqual(c.config["settings"], dict(SETTINGS, engineerVoice="lada", syncDelay="off"))
        self.assertEqual(c.snapshot()["voice"], "denis")
        self.assertEqual(c.current_cue(frame)["key"], "brake")
        await c.update(dict(LIVE, actualDelay=210), True)
        self.assertEqual(c.snapshot()["actualDelay"], 210)
        await c.update({"delay": 450, "syncDelay": "on"}, False)
        await c.update({"delay": 0}, False)
        self.assertEqual(c.config["settings"]["syncDelay"], "on")
        self.assertEqual(c.config["delay"], 0)
        self.assertEqual(c.config, DiscordControl(self.folder, c.voices).config)
        await c.update(dict(status="waiting", voice=""), True)
        self.assertIsNone(c.snapshot()["actualDelay"])

    async def test_timing_schema_and_relay_scope(self):
        c = self.control
        await c.update(ENABLE, False)
        for x in (None, -1, 451, False, "123", 0.1):
            with self.assertRaises(web.HTTPBadRequest):
                await c.update({"delay": x}, False)
            with self.assertRaises(web.HTTPBadRequest):
                await c.update(dict(LIVE, actualDelay=x), True)
        for changes in ({"syncDelay": "custom"}, {"delay": 200, "syncDelay": True},
                        {"delay": 100, "voiceX": "1"}):
            with self.assertRaises(web.HTTPBadRequest):
                await c.update(changes, False)
        with self.assertRaises(web.HTTPForbidden):
            await c.update({"actualDelay": 300}, False)
        with self.assertRaises(web.HTTPForbidden):
            await c.update({"delay": 300}, True)
        self.assertEqual(c.config, dict(ENABLE, revision=1))

    async def test_reject_bad_settings(self):
        c = self.control
        for x in (None, True, -1, 451, 2.5, "10"):
            with self.assertRaises(web.HTTPBadRequest):
                await c.update(dict(ENABLE, delay=x), False)
        for k, v in [("coach", 1), ("engineerVoice", "../path"), ("__proto__", "1"),
                     ("hc80.tyre.v1", "[80,40]"), ("hc80.cockpit.v1.training", '{"html":true}'),
                     ("volume", "NaN"), ("rate", "100"), ("trimGas", "-300")]:
            with self.assertRaises(web.HTTPBadRequest):
                await c.update(dict(ENABLE, settings={k: v}), False)
        self.assertFalse(c.path.exists())
        for payload in (ENABLE, {"test": True}, {"enabled": False}):
            with self.assertRaises(web.HTTPForbidden):
                await c.update(payload, True)
        with self.assertRaises(web.HTTPForbidden):
            await c.update(LIVE, False)
        with self.assertRaises(web.HTTPBadRequest):
            await c.update(dict(LIVE, status="active"), True)

    async def test_scheduled_visual_cancellation(self):
        c = self.control
        f = dict(lap=2, sid="race", lid="lap", seq=22)
        await c.update(ENABLE, False)
        await c.update(LIVE, True)
        now = time.monotonic()
        with patch("discord_control.time.monotonic", return_value=now) as clock:
            gas = c.mark_cue(f, "gas", 2, 1, 22, 60)
            self.assertIsNone(c.current_cue(f))
            clock.return_value = now + .061
            self.assertEqual(c.current_cue(f)["key"], "gas")
            c.cancel_cue(gas)
            self.assertIsNone(c.current_cue(f))
            for key in ("gas", "quick", "full", "lift"):
                c.mark_cue(f, key, 2, 1, 22)
                self.assertIsNone(c.current_cue(dict(f, brake=85)))
                self.assertIsNone(c.current_cue(f))
            c.mark_cue(f, "brake", 2, 1, 22)
            c.cancel_cue(gas)
            self.assertEqual(c.current_cue(f)["key"], "brake")

    async def test_visual_cue_scope(self):
        c = self.control
        f = dict(lap=2, sid="race", lid="lap", seq=22)
        await c.update(ENABLE, False)
        await c.update(LIVE, True)
        for key, lap, seq in (("notice", 2, 22), ("gas", 1, 22), ("full", 2, 23)):
            c.mark_cue(f, key, lap, 1, seq)
            self.assertIsNone(c.current_cue(f))
        for changes in [dict(sid="new"), dict(lid="next"), dict(lap=3), dict(finished=True)]:
            c.mark_cue(f, "gas", 2, 1, 20)
            self.assertEqual(c.current_cue(f)["key"], "gas")
            self.assertIsNone(c.current_cue(dict(f, **changes)))
        c.mark_cue(f, "brake", 2, 1, 22)
        with patch("discord_control.time.monotonic", return_value=time.monotonic()+1):
            self.assertIsNone(c.current_cue(f))
        c.mark_cue(f, "full", 2, 3, 22)
        await c.update({"enabled": False}, False)
        self.assertIsNone(c.current_cue(f))

    async def test_tls_relay(self):
        def request(path=PATH, method="GET", token=self.secret, secure=True):
            req = make_mocked_request(method, path, headers={"Cookie": "hc_relay="+token})
            return req.clone(scheme="https" if secure else "http")
        for path in (PATH, "/api/v1/audio/cue-brake", "/api/v1/live", "/api/v1/training",
                     "/api/v1/status", "/api/v1/sessions/abc/identity"):
            r = request(path)
            self.control.authorize(r)
            self.assertTrue(r["relay"])
        for r in (request(token="x"), request(secure=False)):
            with self.assertRaises(web.HTTPUnauthorized):
                self.control.authorize(r)
        for path in ("pair", "reference", "data-usage", "captures", "tyres", "sessions"):
            with self.assertRaises(web.HTTPForbidden):
                self.control.authorize(request("/api/v1/"+path, "POST"))

    async def test_phone_http(self):
        (self.folder / "sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
        with patch.multiple(server, data=self.folder, net=ipaddress.ip_network("127.0.0.0/8")):
            app = server.make_app()
            app.cleanup_ctx.clear()
            async with TestClient(TestServer(app)) as client:
                origin = str(client.make_url("/")).rstrip("/")
                phone = {"Cookie": "hc=fixture", "Origin": origin}
                with patch.object(server, "origin", origin):
                    self.assertEqual((await client.get(PATH)).status, 401)
                    relay = {"Cookie": "hc_relay="+self.secret, "Origin": origin}
                    self.assertEqual((await client.get(PATH, headers=relay)).status, 401)
                    self.assertEqual((await client.get("/discord.js")).status, 200)
                    for headers in (dict(phone, Origin="https://x"), {"Cookie": "hc=fixture"},
                                    dict(phone, **{"Sec-Fetch-Site": "cross-site"})):
                        self.assertEqual((await client.post(PATH, headers=headers, json=ENABLE)).status, 403)
                    self.assertEqual((await client.post(PATH, headers=phone, json=LIVE)).status, 403)
                    self.assertEqual((await client.post(PATH, headers=phone, json=ENABLE)).status, 200)
                    res = await client.get(PATH, headers=phone)
                    self.assertEqual(res.headers["Cache-Control"], "no-store")
                    body = await res.json()
                    self.assertEqual(body["settings"], SETTINGS)
                    self.assertNotIn(self.secret, str(body))

    async def test_relay_websocket_to_phone(self):
        # Exercise both WS clients on loopback with only the TLS scheme mocked.
        (self.folder / "sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
        with patch.multiple(server, data=self.folder, net=ipaddress.ip_network("127.0.0.0/8")):
            app = server.make_app()
            race = app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            @web.middleware
            async def tls(request, handler):
                return await handler(request.clone(scheme="https"))
            app.middlewares.insert(0, tls)
            race.engine.sid = "race"
            race.frame = dict(sid="race", lid="lap", lap=2, seq=22)
            race.snapshot = lambda: dict(f=race.frame, state="running")
            race.state = lambda: "running"
            race.save = lambda *_: None
            async with TestClient(TestServer(app)) as client:
                port = client.make_url("/").port
                origin = f"https://127.0.0.1:{port}"
                phone = {"Cookie": "__Host-hc=fixture", "Origin": origin}
                relay = {"Cookie": "hc_relay="+self.secret, "Origin": origin}
                with patch.multiple(server, bind="127.0.0.1", port=port-1):
                    self.assertEqual((await client.post(PATH, headers=phone, json=ENABLE)).status, 200)
                    self.assertEqual((await client.post(PATH, headers=relay, json=LIVE)).status, 200)
                    denied = await client.post("/api/v1/drive-profile", headers=relay, json=dict(action="delete"))
                    self.assertEqual(denied.status, 403)
                    async with client.ws_connect("/api/v1/live", headers=relay) as sender:
                        async with client.ws_connect("/api/v1/live", headers=phone) as receiver:
                            await sender.send_str("cue:brake:2:1:22:10000:600:40:5")
                            for _ in range(8):
                                message = await receiver.receive_json(timeout=2)
                                if "relayCue" in message:
                                    break
                            self.assertEqual(message["relayCue"]["key"], "brake")
                            self.assertNotIn("relayCue", await sender.receive_json(timeout=2))
