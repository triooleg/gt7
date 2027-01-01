"""Offline tests for the two independent Apex Radio listeners."""
import asyncio
import json
import xml.etree.ElementTree as ET
from contextlib import closing
import re
from pathlib import Path
import secrets
import sqlite3
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

from licensing import service


class ServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.password = secrets.token_urlsafe(32)
        (self.data / "admin-password").write_text(self.password, encoding="ascii")
        self.public, self.admin = [TestClient(TestServer(app)) for app in service.applications(self.data)]
        for client in (self.public, self.admin):
            await client.start_server()
            self.addAsyncCleanup(client.close)
        self.origin = {"Origin": str(self.admin.make_url("/")).rstrip("/")}
        self.device = secrets.token_hex(32)

    async def login(self):
        response = await self.admin.post("/api/login", json={"username": "admin", "password": self.password},
                                         headers=self.origin)
        self.assertEqual(response.status, 200)
        self.headers = {**self.origin, "Authorization": "Bearer " + (await response.json())["token"]}

    async def create(self, days=7):
        response = await self.admin.post("/api/licenses", json={"days": days, "label": "Пилот"},
                                         headers=self.headers)
        self.assertEqual(response.status, 201)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        return await response.json()

    async def check(self, code, device=None):
        response = await self.public.post("/v1/check", json={"code": code, "device": device or self.device})
        self.assertEqual(response.status, 200)
        return await response.json()

    async def test_public_discovery(self):
        base = 'https://ap-radio.yoleotard.com'
        xml = ET.fromstring(await (await self.public.get('/sitemap.xml')).text())
        urls = {node.text for node in xml.findall('.//{*}loc')}
        self.assertEqual(len(urls), 16)
        self.assertIn('Sitemap: ' + base + '/sitemap.xml', await (await self.public.get('/robots.txt')).text())
        self.assertIn('#pit-stop', await (await self.public.get('/llms.txt')).text())
        for path in service.site_search.PATHS.values():
            if path != '/':
                redirect = await self.public.get(path + '/?lang=uk', allow_redirects=False)
                self.assertEqual(redirect.status, 301)
                self.assertEqual(redirect.headers['Location'], path + '?lang=uk')
            for lang in ('en', 'uk'):
                suffix = path + '?lang=' + lang
                page = await self.public.get(suffix)
                html = await page.text()
                self.assertIn(base + suffix, urls)
                self.assertNotRegex(html, r'<[^>]+\sstyle=')
                for image in re.findall(r'<img\b[^>]*>', html):
                    if 'src="' in image:
                        self.assertRegex(image, r'\bwidth="\d+"')
                        self.assertRegex(image, r'\bheight="\d+"')
                for sources in re.findall(r'srcset="([^"]+)"', html):
                    for candidate in sources.split(','):
                        asset = await self.public.get(candidate.split()[0])
                        self.assertEqual(asset.status, 200)
                        self.assertEqual(asset.content_type, 'image/webp')
                        await asset.read()
                self.assertIn(f'rel="canonical" href="{base}{suffix}"', html)
                self.assertEqual(html.split('</head>', 1)[0].count('hreflang='), 3)
                self.assertEqual(html.count('<meta name="description"'), 1)
                self.assertEqual(len(re.findall(r'<h1\b', html)), 1)
                schema = re.search(r'<script nonce="([^"]+)" type="application/ld\+json">(.*?)</script>', html)
                self.assertIn('nonce-' + schema[1], page.headers['Content-Security-Policy'])
                self.assertEqual(json.loads(schema[2])['@graph'][1]['url'], base + suffix)
                if path == '/':
                    self.assertIn('id="pit-stop"', html)
        self.assertEqual((await self.admin.get('/')).headers['X-Robots-Tag'], 'noindex')

    async def test_hosted_frontend_routes(self):
        for path in ("/healthz", "/v1/stats"):
            self.assertEqual((await self.admin.get("/relay" + path)).status, 200)
        for path in ("/v1/check", "/v1/windows", "/api/visit"):
            response = await self.admin.post("/relay" + path, json={})
            self.assertEqual(response.status, (await self.public.post(path, json={})).status)
        for path in ("/api/analytics", "/api/windows", "/api/licenses"):
            self.assertEqual((await self.admin.get(path)).status, 401)
            self.assertEqual((await self.public.get(path)).status, 404)
        self.assertEqual((await self.admin.post("/api/licenses", json={})).status, 403)

    async def test_coach_progress_note(self):
        for lang, setting in (("uk", "«Прогрес»"), ("en", "“Progress”")):
            html = await (await self.public.get("/?lang=" + lang)).text()
            team = html.split('id="team"', 1)[1].split('id="review"', 1)[0]
            note = team.split('id="coach-progress"', 1)[1].split("</aside>", 1)[0]
            self.assertIn(setting, note)
            self.assertNotIn("{{", note)

    async def test_platforms(self):
        for lang in ("uk", "en"):
            page = await (await self.public.get("/?lang=" + lang)).text()
            for anchor in ("android", "platforms"):
                self.assertIn(f'id="{anchor}"', page)
            self.assertEqual(page.count("/ApexRadio-3.40.1-beta.apk"), 2)
            self.assertIn("APK · 3.40.1 BETA", page)
            lock_setting = "Звук під час блокування екрана" if lang == "uk" else "Audio with screen locked"
            self.assertIn(lock_setting, page)
            for platform in ("android", "windows", "linux"):
                url = f"/media/platform-{platform}.webp"
                self.assertIn(url, page)
                response = await self.public.get(url)
                self.assertEqual(response.status, 200)
                self.assertEqual(response.content_type, "image/webp")
                self.assertEqual((await response.read())[8:12], b"WEBP")
            guide = await (await self.public.get("/discord?lang=" + lang)).text()
            self.assertIn('id="android"', guide)
            self.assertIn(lock_setting, guide)
            self.assertIn("Перевірити через 12 с" if lang == "uk" else "Test in 12 s", guide)
        self.assertEqual((await self.public.get("/media/platform-unknown.webp")).status, 404)

    async def test_english_pages_and_saved_preference(self):
        for client, path, heading in (
                (self.public, "/", "Eyes on track."),
                (self.public, "/discord", "Hear your coach"),
                (self.admin, "/", "License management")):
            page = await client.get(path + "?lang=en")
            self.assertEqual(page.status, 200)
            self.assertEqual(page.headers["Content-Language"], "en")
            self.assertEqual(page.headers["Cache-Control"], "no-store")
            self.assertEqual(page.cookies["apex_lang"].value, "en")
            self.assertTrue(page.cookies["apex_lang"]["httponly"])
            self.assertTrue(page.cookies["apex_lang"]["secure"])
            html = await page.text()
            self.assertIn('<html lang="en">', html)
            self.assertIn(heading, html)
            self.assertIn('href="?lang=uk"', html)
            self.assertNotIn("{{", html)
            self.assertNotIn("__NONCE__", html)
            self.assertNotRegex(re.sub(r'<a id="locale".*?</a>', "", html), r"[\u0400-\u04ff]")
            saved = await client.get(path, headers={"Cookie": "apex_lang=en"})
            self.assertEqual(saved.headers["Content-Language"], "en")
            self.assertNotEqual(saved.headers["Content-Security-Policy"], page.headers["Content-Security-Policy"])
            reset = await client.get(path + "?lang=uk", headers={"Cookie": "apex_lang=en"})
            self.assertEqual(reset.headers["Content-Language"], "uk")
            self.assertEqual(reset.cookies["apex_lang"].value, "uk")
            self.assertNotIn("apex_lang", (await client.get(path + "?lang=unknown")).cookies)
        self.assertEqual((await self.admin.get("/api/licenses", headers={"Cookie": "apex_lang=en"})).status, 401)

    async def test_direct_windows_license(self):
        import os
        import apex_license
        from windows import desktop

        path = "/api/windows/grant"
        self.assertEqual((await self.public.post(path, json={})).status, 404)
        self.assertEqual((await self.admin.post(path, json={}, headers=self.origin)).status, 401)
        await self.login()
        async def assign(ticket, days, status=200):
            reply = await self.admin.post(path, headers=self.headers, json=dict(ticket=ticket,days=days))
            self.assertEqual(reply.status, status)
            if status == 200:
                return (await reply.json())["expires_at"]
        async def server():
            page = await self.admin.get("/api/windows", headers=self.headers)
            return (await page.json())["items"][0]
        profile = secrets.token_hex(16)
        event = dict(id=profile, state="trial", running=False, version="2.9.0", expires_at=int(time.time())+100)
        await self.public.post("/v1/windows", json=event)
        ticket = (await server())["ticket"]
        for bad in [True,0,-1,36501,"7"]:
            await assign(ticket, bad, 400)
        expiry = await assign(ticket, 7)
        await assign(ticket, 7, 409)
        self.assertTrue((await server())["pending"])
        other = secrets.token_hex(16)
        self.assertEqual((await self.public.post("/v1/windows", json=event | {"id":other})).status,204)
        db = service.Licenses(self.data)
        def target():
            return next(item for item in db.windows_page(0)["items"] if item["status"]=="licensed")
        def sync():
            result = desktop.main(["report","trial","0","0"])
            self.assertTrue(result["assigned"])
            return apex_license.Entitlement(self.data).status()
        with patch.dict(os.environ, APEX_LICENSE_HOME=str(self.data)), \
             patch.object(apex_license,"windows_installation",return_value=profile), \
             patch.object(apex_license,"ORIGIN",str(self.public.make_url("/")).rstrip("/")):
            local = await asyncio.to_thread(sync)
            self.assertEqual((local["status"],local["expires_at"]),("active",expiry))
            self.assertFalse(target()["pending"])
            self.assertEqual(db.windows_report()["activated"],1)
            expiry2 = await assign(target()["ticket"],30)
            self.assertEqual(expiry2,expiry+30*service.DAY)
            self.assertEqual((await asyncio.to_thread(sync))["expires_at"],expiry2)
            self.assertIsNone(db.windows_ping(event | dict(state="licensed", expires_at=expiry2)))
            with apex_license.Entitlement(self.data).connection() as conn:
                saved = conn.execute("SELECT code FROM entitlement").fetchone()[0]
            credential = apex_license.seal(saved, True).decode()
            self.assertFalse(db.check(credential,self.device,other)["valid"])
            self.assertEqual(db.check(credential,self.device,profile)["reason"],"bound")
            db.revoke(1)
            self.assertIsNone(db.windows_ping(event))
            self.assertEqual(db.check(credential,self.device,profile)["reason"],"revoked")
            fresh = next(r for r in db.windows_page(0)["items"] if r["status"]=="revoked")
            renewed = await assign(fresh["ticket"],2)
            self.assertEqual((await asyncio.to_thread(sync))["expires_at"],renewed)
            self.assertLess(renewed,expiry2)

    async def test_manual_extension(self):
        await self.login()
        db = service.Licenses(self.data)
        profile = secrets.token_hex(16)
        code = (await self.create())["code"]
        initial = db.check(code,self.device,profile)["expires_at"]
        ticket = db.windows_page(0)["items"][0]["ticket"]
        db.grant(ticket,10)
        self.assertEqual(db.check(code,self.device,profile)["expires_at"],initial+10*service.DAY)
        self.assertFalse(db.windows_page(0)["items"][0]["pending"])

    async def test_windows_inventory(self):
        path = "/api/windows"
        self.assertEqual((await self.public.get(path)).status, 404)
        self.assertEqual((await self.admin.get(path)).status, 401)
        await self.login()
        async def page(index=0):
            response = await self.admin.get(path + f"?page={index}", headers=self.headers)
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            return await response.json()
        self.assertFalse((await page())["items"])
        self.assertEqual((await self.admin.get(path+"?page=-1", headers=self.headers)).status, 400)
        now = int(time.time())
        event = dict(id=secrets.token_hex(16), state="trial", running=False,
                     version="2.7.0", expires_at=now+90000)
        async def report(**extra):
            self.assertEqual((await self.public.post("/v1/windows", json=event | extra)).status, 204)
        await report()
        first = (await page())["items"][0]
        self.assertIsNone(first["installed_at"])
        self.assertIsNone(first["last_online"])
        self.assertNotIn(event["id"], str(first))
        self.assertEqual(first["days"], 2)
        await report(running=True, installed_at=now-3600, version="2.8.0")
        active = (await page())["items"][0]
        self.assertEqual(active["version"], "2.8.0")
        self.assertTrue(active["online"])
        self.assertGreaterEqual(active["last_online"], now)
        with patch("licensing.service.time.time", return_value=now+300):
            self.assertFalse((await page())["items"][0]["online"])
            await report()
        stopped = (await page())["items"][0]
        self.assertEqual(stopped["ref"], first["ref"])
        self.assertFalse(stopped["online"])
        self.assertEqual(stopped["installed_at"], now-3600)
        self.assertEqual(stopped["last_online"], active["last_online"])
        await report(expires_at=now-1)
        self.assertEqual((await page())["items"][0]["days"], 0)
        code = (await self.create(7))["code"]
        await self.public.post("/v1/check", json=dict(code=code, device=self.device, installation_id=event["id"]))
        licensed = (await page())["items"][0]
        self.assertEqual((licensed["status"],licensed["days"]), ("licensed",7))
        self.assertNotIn(code, str(licensed))
        await self.admin.post("/api/licenses/1/revoke", json={}, headers=self.headers)
        await report(state="licensed")
        self.assertEqual((await page())["items"][0]["status"], "revoked")
        for _ in range(20):
            await report(id=secrets.token_hex(16))
        self.assertEqual(len((await page())["items"]),20)
        self.assertEqual((await page(1))["items"][0]["ref"], first["ref"])

    def test_windows_upgrade(self):
        with closing(sqlite3.connect(self.data / "licenses.sqlite3")) as db, db:
            db.execute("ALTER TABLE windows_installs DROP COLUMN installed_at")
            db.execute("ALTER TABLE windows_installs DROP COLUMN last_online")
            db.execute("INSERT INTO windows_installs(profile,first_seen,seen,running) VALUES(?,?,?,1)",
                       (secrets.token_bytes(32), 100, 200))
        for _ in range(2):
            result = service.Licenses(self.data).windows_page(0)["items"][0]
            self.assertEqual(result["last_online"],200)
            self.assertIsNone(result["installed_at"])

    async def test_windows_profiles(self):
        await self.login()
        async def report():
            result = await self.admin.get("/api/analytics", headers=self.headers)
            return (await result.json())["windows"]
        now = int(time.time())
        item = dict(id=secrets.token_hex(16), version="2.7.0", state="trial",
                    running=True, expires_at=now+600)
        async def ping(**changes):
            return (await self.public.post("/v1/windows", json=item | changes)).status
        self.assertEqual(await ping(running=1), 400)
        self.assertEqual(await ping(id=None), 400)
        self.assertEqual(await ping(device="invalid"), 400)
        self.assertEqual(await ping(), 204)
        self.assertEqual(await ping(), 204)
        self.assertEqual(await report(), dict(online=1, installs=1, today=1, trial=1, activated=0, licensed=0))
        with patch("licensing.service.time.time", return_value=now+610):
            self.assertEqual((await report())["online"], 0)
            self.assertEqual((await report())["trial"], 0)
        await ping(state="licensed", running=False)
        self.assertEqual((await report())["online"], 0)
        self.assertEqual((await report())["licensed"], 0)
        result = await self.create()
        data = dict(device=self.device, code=result["code"], installation_id=item["id"])
        for _ in range(2):
            self.assertTrue((await (await self.public.post("/v1/check", json=data)).json())["valid"])
        self.assertEqual((await report())["licensed"], 1)
        self.assertEqual((await report())["activated"], 1)
        self.assertEqual((await report())["installs"], 1)
        await self.admin.post("/api/licenses/1/revoke", json={}, headers=self.headers)
        self.assertEqual((await report())["licensed"], 0)
        self.assertEqual((await report())["activated"], 1)

    async def test_private_traffic(self):
        path = "/api/analytics"
        self.assertEqual((await self.public.get(path)).status, 404)
        self.assertEqual((await self.admin.get(path)).status, 401)
        await self.login()
        async def report():
            response = await self.admin.get(path, headers=self.headers)
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            return await response.json()

        event = dict(id=secrets.token_hex(16), page="/", lang="uk", event="view")
        before = await (await self.public.get("/v1/stats")).json()
        for change in ({}, {"event":"pulse"}, {"event":"download"}, {"event":"telegram"},
                       {"page":"/discord", "lang":"en"}, {"id":secrets.token_hex(16)}):
            self.assertEqual((await self.public.post("/api/visit", json=event | change)).status, 204)
        result = await report()
        self.assertEqual((result["online"], result["home"], result["discord"]), (2, 1, 1))
        self.assertEqual(len(result["days"]), 7)
        day = result["days"][-1]
        self.assertEqual((day["visitors"], day["home"], day["discord"], day["uk"], day["en"]), (2,2,1,2,1))
        self.assertEqual((day["downloads"], day["telegram"]), (1,1))
        self.assertEqual((await self.public.post("/api/visit", json=event | {"event":"leave"})).status, 204)
        self.assertEqual((await report())["online"], 1)
        self.assertNotIn(event["id"], str(result))
        self.assertNotIn(event["id"].encode(), (self.data / "traffic.sqlite3").read_bytes())
        after = await (await self.public.get("/v1/stats")).json()
        self.assertGreaterEqual(after.pop("now"), before.pop("now"))
        self.assertEqual(before, after)
        await self.admin.post("/api/logout", json={}, headers=self.headers)
        self.assertEqual((await self.admin.get(path, headers=self.headers)).status, 401)

    async def test_visit_validation(self):
        path = "/api/visit"
        event = dict(id=secrets.token_hex(16), page="/", lang="uk", event="view")
        for invalid in [{"page":"/?secret"}, {"id":None}, {"event":"bad"}, {"lang":[]}, {"extra":True}]:
            self.assertEqual((await self.public.post(path, json=event | invalid)).status, 400)
        self.assertEqual((await self.public.post(path, data="{}")).status, 415)
        self.assertEqual((await self.public.post(path, json={"id":"a"*3000})).status, 413)
        self.assertEqual((await self.public.post(path, json=event,
                         headers={"Sec-Fetch-Site":"cross-site"})).status, 403)
        self.assertFalse((self.data / "traffic.sqlite3").exists())

    async def test_traffic_expiry(self):
        traffic = service.SiteTraffic(self.data)
        event = dict(id=secrets.token_hex(16), page="/", lang="uk", event="view")
        await traffic.visit(event)
        latest = next(iter(traffic.active.values()))[0]
        traffic.prune(latest+60)
        self.assertFalse(traffic.active)
        await traffic.visit(event | {"event":"pulse"})
        restored = service.SiteTraffic(self.data)
        day = int(time.time() // service.DAY)
        counts = restored.history(day)[-1]
        self.assertEqual((counts["home"],counts["visitors"]), (1,1))
        self.assertFalse(restored.active)
        self.assertEqual(restored.history(day+1)[-1]["home"], 0)
        with closing(sqlite3.connect(restored.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM seen").fetchone()[0], 0)
        self.assertEqual(sum(row["visitors"] for row in restored.history(day+7)), 0)

    async def test_connection_walkthrough(self):
        for language, suffix in (("uk", ""), ("en", "-en")):
            html = await (await self.public.get("/?lang=" + language)).text()
            steps = html.split('id="start"', 1)[1].split('id="phone"', 1)[0]
            self.assertEqual(steps.count("<li>"), 5)
            self.assertIn('href="#start"', html.split('class="hero"', 1)[1])
            for image in ("windows", "pair"):
                url = f"/media/{image}{suffix}.png"
                self.assertIn(f'src="{url}"', steps)
                self.assertIn(f'href="{url}"', steps)
                response = await self.public.get(url)
                self.assertEqual(response.status, 200)
                self.assertTrue((await response.read()).startswith(b"\x89PNG"))

    async def test_english_links_and_samples(self):
        landing = await (await self.public.get("/?lang=en")).text()
        guide = await (await self.public.get("/discord?lang=en")).text()
        self.assertIn('href="/discord?lang=en"', landing)
        self.assertIn('href="/?lang=en#start"', guide)
        self.assertIn("Beta testing through 1 March 2027", landing)
        self.assertIn("'-en.wav'", landing)
        expected = {"README.en.md", "docs/en/Discord.md", "docs/windows/README.en.md", "docs/en/Linux.md"}
        self.assertEqual(set(re.findall(r'github.com/triooleg/gt7/blob/main/([^"]+)', landing + guide)), expected)
        self.assertIn('href="https://ap-radio.yoleotard.com/ApexRadioSetup-3.40.1-beta.exe"', landing)
        for path in ("/releases/latest",):
            self.assertIn('href="https://github.com/triooleg/gt7' + path + '"', landing)
        for name in ("tour-track-en.png", "tour-driver-en.png", "tour-pace-en.png", "tour-review-en.png", "discord-en.png", "pair-en.png"):
            self.assertIn('src="/media/' + name + '"', landing + guide)
            image = await self.public.get("/media/" + name)
            self.assertEqual(image.status, 200)
            self.assertEqual((await image.read())[:8], b"\x89PNG\r\n\x1a\n")
        for role in ("coach", "engineer", "spotter"):
            clip = await self.public.get("/media/" + role + "-en.wav")
            self.assertEqual(clip.status, 200)
            audio = await clip.read()
            self.assertEqual(audio[:4], b"RIFF")
            self.assertGreater(len(audio), 20000)

    async def test_chat_link(self):
        url = self.data / "telegram-chat"
        for value in (None, "https://t.me.example.org/chat", "https://t.me/name?x=1"):
            if value:
                url.write_text(value, encoding="ascii")
            self.assertEqual((await self.public.get("/chat", allow_redirects=False)).status, 503)
        for value in ("https://t.me/ExampleChat", "https://t.me/+" + secrets.token_urlsafe(16)):
            url.write_text(value, encoding="ascii")
            result = await self.public.get("/chat", allow_redirects=False)
            self.assertEqual(result.status, 302)
            self.assertEqual(result.headers["Location"], value)
            self.assertEqual(result.headers["Cache-Control"], "no-store")
        self.assertEqual((await (await self.public.get("/")).text()).count('href="/chat"'), 2)

    async def test_primary_language(self):
        for path in ("/", "/discord"):
            for value, expected in (("ru-RU,en;q=0.8","uk"), ("UK-ua","uk"), ("de,ru;q=0.5","en"),
                                    ("fr;q=0.3,ru;q=0.7","uk"), ("ru;q=0","en"), ("","en")):
                page = await self.public.get(path, headers={"Accept-Language":value})
                self.assertEqual(page.headers["Content-Language"], expected)
                self.assertNotIn("apex_lang", page.cookies)
                self.assertIn("Accept-Language",page.headers["Vary"])
                if expected == "en":
                    self.assertNotIn('href="/discord?lang=en', await page.text())
            page = await self.public.get(path, headers={"Accept-Language":"fr","Cookie":"apex_lang=uk"})
            self.assertEqual(page.headers["Content-Language"], "uk")
        for name in ("android-voice", "pro", "rookie", "coach-line"):
            image = await self.public.get(f"/media/{name}.webp")
            self.assertEqual(image.status, 200)
            self.assertEqual(image.content_type, "image/webp")

    async def test_isolation(self):
        health = await self.public.get("/healthz")
        self.assertEqual(await health.json(), {"ok": True, "service": "apex-radio-licensing"})
        public_page = await self.public.get("/", headers={"Accept-Language":"uk"})
        self.assertEqual(public_page.status, 200)
        self.assertIn("Стеж за трасою", await public_page.text())
        self.assertEqual(public_page.headers["Content-Language"], "uk")
        for page in (public_page, await self.public.get("/?lang=ru", headers={"Accept-Language":"ru"})):
            html = await page.text()
            self.assertEqual(page.headers["Content-Language"], "uk")
            self.assertIn("Новини каналу", html)
            self.assertNotIn("Смотри на трассу", html)
            self.assertIn('href="/discord', html)
            self.assertEqual(html.count('href="https://t.me/ApexRadioGT7"'), 2)
        guide = await self.public.get("/discord", headers={"Accept-Language":"uk"})
        self.assertEqual(guide.status, 200)
        self.assertEqual(guide.headers["Content-Language"], "uk")
        self.assertIn("img-src 'self'", guide.headers["Content-Security-Policy"])
        text = await guide.text()
        self.assertNotIn("__NONCE__", text)
        self.assertIn("Discord", text)
        for name in ("coach.wav", "engineer.wav", "spotter.wav"):
            self.assertEqual((await self.public.get("/media/" + name)).status, 404)
        for name in ("seaside.jpg", "discord-ps5.jpg", "remote.png", "discord.png", "pair.png",
                     "coach-uk.wav", "engineer-uk.wav", "spotter-uk.wav"):
            asset = await self.public.get("/media/" + name)
            self.assertEqual(asset.status, 200)
            self.assertGreater(len(await asset.read()), 1000)
        self.assertEqual((await self.public.get("/media/service.py")).status, 404)
        self.assertNotIn("/api/login", await public_page.text())
        self.assertNotIn("__NONCE__", await public_page.text())
        self.assertIn("img-src 'self'", public_page.headers["Content-Security-Policy"])
        icon = await self.public.get("/icon-192.png")
        self.assertEqual(icon.content_type, "image/png")
        self.assertTrue((await icon.read()).startswith(b"\x89PNG"))
        for path in ("/api/licenses", "/api/login", "/api/credentials", "/api/licenses/1/revoke"):
            self.assertEqual((await self.public.get(path)).status, 404)
            self.assertEqual((await self.public.post(path, json={})).status, 404)
        page = await self.admin.get("/")
        self.assertIn("Змінити логін або пароль", await page.text())
        self.assertEqual(page.headers["Content-Language"], "uk")
        self.assertIn("frame-ancestors 'none'", page.headers["Content-Security-Policy"])
        self.assertNotIn("__NONCE__", await page.text())
        self.assertEqual((await self.admin.get("/api/licenses")).status, 401)
        await self.login()
        self.assertEqual((await self.admin.post("/v1/check", headers=self.headers, json={})).status, 404)
        for headers in ({"Authorization": self.headers["Authorization"]},
                        {**self.headers, "Origin": "https://other.example"}):
            response = await self.admin.post("/api/licenses", json={"days": 1}, headers=headers)
            self.assertEqual(response.status, 403)
        self.assertEqual((await self.admin.post("/api/logout", headers=self.headers)).status, 200)
        self.assertEqual((await self.admin.get("/api/licenses", headers=self.headers)).status, 401)

    async def test_password_and_limits(self):
        # A real minute boundary can fall in the middle of the password checks.
        # Freeze only the service clock, leaving the event loop clock alone.
        with patch.object(service, "time", wraps=time) as clock:
            clock.monotonic.return_value = 125
            for i in range(9):
                response = await self.admin.post("/api/login", json={"username": "admin", "password": "incorrect"},
                                                 headers={**self.origin, "X-Forwarded-For": f"10.0.0.{i}"})
                self.assertEqual(response.status, 401 if i < 8 else 429)
            clock.monotonic.return_value += 60
            await self.login()
        fresh = self.data / "fresh"
        fresh.mkdir()
        (fresh / "admin-password").write_text("too-short", encoding="ascii")
        with self.assertRaises(RuntimeError):
            service.applications(fresh)

    async def test_admin_credential_changes(self):
        await self.login()
        first = self.headers
        await self.login()
        issued = await self.create()
        new = secrets.token_urlsafe(25) + "Є"
        values = dict(username="admin.new", current_password=self.password, new_password=new)
        for changes, expected in ((dict(current_password="wrong"), 403),
                                  (dict(username=" "), 400), (dict(new_password="short"), 400),
                                  (dict(new_password=" " * 24), 400)):
            result = await self.admin.post("/api/credentials", headers=self.headers, json=values | changes)
            self.assertEqual(result.status, expected)
        response = await self.admin.post("/api/credentials", headers=self.headers, json=values)
        self.assertEqual(response.status, 200)
        for session in (first, self.headers):
            self.assertEqual((await self.admin.get("/api/licenses", headers=session)).status, 401)
        self.assertTrue((await self.check(issued["code"]))["valid"])
        with closing(sqlite3.connect(self.data / "licenses.sqlite3")) as db:
            dump = "\n".join(db.iterdump())
            self.assertNotIn(self.password, dump)
            self.assertNotIn(new, dump)
        # Retained legacy file must not reset the account on restart.
        _, app = service.applications(self.data)
        async with TestClient(TestServer(app)) as client:
            origin = {"Origin": str(client.make_url("/")).rstrip("/")}
            for username, password in [("admin", self.password), ("admin", new),
                                       ("admin.new", self.password), (None, new)]:
                result = await client.post("/api/login", headers=origin,
                                           json=dict(username=username, password=password))
                self.assertEqual(result.status, 401)
            result = await client.post("/api/login", headers=origin,
                                       json=dict(username="admin.new", password=new))
            self.assertEqual(result.status, 200)
            headers = {**origin, "Authorization": "Bearer " + (await result.json())["token"]}
            result = await client.post("/api/credentials", headers=headers,
                                       json=dict(username="renamed", current_password=new))
            self.assertEqual(result.status, 200)
            self.assertEqual((await client.get("/api/licenses", headers=headers)).status, 401)
            result = await client.post("/api/login", headers=origin,
                                       json=dict(username="renamed", password=new))
            self.assertEqual(result.status, 200)

    async def test_term_binding_and_revocation(self):
        await self.login()
        result = await self.create()
        code, ref = result["code"], result["id"]
        self.assertRegex(code, r"^AR(-[A-Z2-7]{5}){6}$")
        self.assertEqual((await self.check(code, "bad"))["reason"], "invalid")
        self.assertEqual((await self.check("wrong"))["reason"], "invalid")
        self.assertEqual((await self.check(code.upper() + "X"))["reason"], "invalid")
        future = int(time.time()) + service.DAY * 30
        with patch.object(service.time, "time", return_value=future):
            activated = await self.check(code.lower().replace("-", " "))
        self.assertEqual(activated, {"valid": True, "reason": "ok", "expires_at": future + 7 * service.DAY})
        self.assertEqual((await self.check(code, secrets.token_hex(32)))["reason"], "bound")
        new = service.Licenses(self.data)
        self.assertEqual(new.check(code, self.device), activated)
        rows = await (await self.admin.get("/api/licenses", headers=self.headers)).json()
        self.assertNotIn(code, str(rows))
        self.assertNotIn(self.device, str(rows))
        self.assertEqual(rows["licenses"][0]["status"], "active")
        with patch.object(service.time, "time", return_value=activated["expires_at"] - 1):
            self.assertTrue((await self.check(code))["valid"])
        with patch.object(service.time, "time", return_value=activated["expires_at"]):
            self.assertEqual((await self.check(code))["reason"], "expired")
        response = await self.admin.post(f"/api/licenses/{ref}/revoke", headers=self.headers)
        self.assertEqual(response.status, 200)
        self.assertEqual((await self.check(code))["reason"], "revoked")
        with closing(sqlite3.connect(new.path)) as db:
            dump = "\n".join(db.iterdump())
            for raw in (code, service.normalize(code), self.device, self.password):
                self.assertNotIn(raw, dump)

    async def test_inputs(self):
        await self.login()
        for days in (0, True, -1, 1.5, 36501, "7"):
            response = await self.admin.post("/api/licenses", json={"days": days}, headers=self.headers)
            self.assertEqual(response.status, 400)
        self.assertEqual((await self.public.post("/v1/check", data="{}")).status, 415)
        self.assertEqual((await self.public.post("/v1/check", json={"code": "x"*2500})).status, 413)
        code = (await self.create(36500))["code"]
        self.assertTrue((await self.check(code))["valid"])

    async def test_competing_activations(self):
        await self.login()
        code = (await self.create())["code"]
        store = service.Licenses(self.data)
        answers = await asyncio.gather(*(asyncio.to_thread(store.check, code, secrets.token_hex(32))
                                         for _ in range(5)))
        self.assertEqual(sum(a["valid"] for a in answers), 1)
        self.assertEqual(sum(a["reason"] == "bound" for a in answers), 4)

    async def stats(self):
        response = await self.public.get("/v1/stats")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        data = await response.json()
        self.assertEqual(set(data), {"ok", "now", "started", "devices24", "devices7",
                                     "checks24", "confirmed24", "active", "days"})
        self.assertEqual(len(data["days"]), 7)
        return data

    async def test_rolling_stats_and_privacy(self):
        await self.login()
        a, b = await self.create(10), await self.create(2)
        initial = await self.stats()
        self.assertEqual(initial["active"], 0)
        self.assertEqual(initial["checks24"], 0)
        self.assertTrue(all(row["checks"] == 0 for row in initial["days"]))
        midnight = (int(time.time()) // service.DAY + 1) * service.DAY
        with patch.object(service.time, "time", return_value=midnight - 1):
            for _ in range(3):
                await self.check(a["code"])
        with patch.object(service.time, "time", return_value=midnight):
            self.assertEqual((await self.stats())["devices24"], 1)
            await self.check(a["code"])
            await self.check(b["code"])
            await self.check(a["code"], secrets.token_hex(32))
            await self.check("invalid")
            stats = await self.stats()
            self.assertEqual((stats["checks24"], stats["confirmed24"]), (7, 5))
            self.assertEqual((stats["devices24"], stats["devices7"], stats["active"]), (2, 2, 2))
            today = time.strftime("%Y-%m-%d", time.gmtime(midnight))
            self.assertEqual(stats["days"][-1], {"day": today, "checks": 4, "confirmed": 2, "devices": 2})
            self.assertEqual(stats["days"][-2]["devices"], 1)
            for private in (self.device, a["code"], b["code"], "Пилот", self.password):
                self.assertNotIn(private, str(stats))
            await self.admin.post(f"/api/licenses/{a['id']}/revoke", headers=self.headers)
            self.assertEqual((await self.stats())["active"], 1)
            with closing(sqlite3.connect(self.data / "licenses.sqlite3")) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM check_seconds").fetchone()[0], 2)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM check_seen").fetchone()[0], 3)
        with patch.object(service.time, "time", return_value=midnight + service.DAY):
            stats = await self.stats()
            self.assertEqual((stats["checks24"], stats["devices24"], stats["devices7"]), (0, 0, 2))
        with patch.object(service.time, "time", return_value=midnight + 7 * service.DAY):
            self.assertEqual((await self.check(b["code"]))["reason"], "expired")
            stats = await self.stats()
            self.assertEqual(stats["started"], initial["started"])
            self.assertEqual((stats["active"], stats["devices7"], stats["checks24"]), (0, 0, 1))
            self.assertEqual(stats, service.Licenses(self.data).stats())

    async def test_existing_license_before_stats(self):
        await self.login()
        a = await self.create(30)
        first = await self.check(a["code"])
        # Reproduce a database from a build that predates the statistics tables.
        with closing(sqlite3.connect(self.data / "licenses.sqlite3")) as db:
            db.executescript("DROP TABLE check_days; DROP TABLE check_seconds;"
                             "DROP TABLE check_seen; DROP TABLE stats_since;")
        migrated = service.Licenses(self.data)
        before = migrated.stats()
        self.assertEqual((before["active"], before["checks24"], before["devices7"]), (1, 0, 0))
        self.assertEqual(migrated.check(a["code"], self.device), first)
        self.assertEqual(migrated.stats()["devices7"], 1)


if __name__ == "__main__":
    unittest.main()
