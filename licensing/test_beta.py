"""Offline beta campaign tests. Both listeners and the license database are disposable."""
import asyncio
from contextlib import closing
from pathlib import Path
import secrets
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

from licensing import service


class BetaTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        self.password = secrets.token_urlsafe(30)
        (self.data / "admin-password").write_text(self.password, encoding="ascii")
        self.public, self.admin = [TestClient(TestServer(app)) for app in service.applications(self.data)]
        for client in (self.public, self.admin):
            await client.start_server()
            self.addAsyncCleanup(client.close)
        self.now = service.BETA_END - 10 * service.DAY
        clock = patch.object(service, "time", wraps=service.time)
        self.addCleanup(clock.stop)
        self.clock = clock.start()
        self.clock.time.return_value = self.now
        self.profile = dict(device=secrets.token_hex(32), platform="windows", paid=False,
                            trial_end=self.now + 25 * service.DAY)
        self.answers = ["1", "2", "3", "4", "5", "3", "4", "  "+"Потрібен спокійніший голос. "*7+"  "]
        self.db = service.Licenses(self.data)

    async def register(self, **changes):
        reply = await self.public.post("/v1/beta-install", json=dict(self.profile, **changes))
        self.assertEqual(reply.status, 200)
        self.assertEqual(reply.headers["Cache-Control"], "no-store")
        return await reply.json()

    async def submit(self, serial, **changes):
        body = dict(serial=serial, lang="uk", answers=self.answers)
        body.update(changes)
        return await self.public.post("/api/v1/beta", json=body)

    async def test_trial_concurrent_submission_and_collection_after_deadline(self):
        install = await self.register()
        serial = install["serial"]
        self.assertRegex(serial, "^AR(?:-[A-F0-9]{4}){5}$")
        self.assertIsNone(install["code"])
        self.assertEqual(await self.register(trial_end=self.now+30*service.DAY), install)
        results = await asyncio.gather(self.submit(serial), self.submit(" " + serial.lower()))
        self.assertEqual(sorted(r.status for r in results), [200, 409])
        expiry = self.profile["trial_end"] + 365 * service.DAY
        self.assertEqual(await next(r for r in results if r.status == 200).json(), dict(ok=True, expires_at=expiry))
        self.clock.time.return_value = service.BETA_END
        self.assertEqual((await self.submit(serial)).status, 410)
        gift = await self.register()
        self.assertEqual(gift["expires_at"], expiry)
        self.assertEqual(gift, await self.register())
        self.assertTrue(self.db.check(gift["code"], self.profile["device"])["valid"])
        self.assertFalse(self.db.check(gift["code"], secrets.token_hex(32))["valid"])
        self.assertIsNone((await self.register(paid=True, trial_end=0))["code"])
        self.db.revoke(1)
        self.assertIsNone((await self.register())["code"])

    async def test_active_extension_and_private_reviews(self):
        code = self.db.issue(60, "test")["code"]
        before = self.db.check(code, self.profile["device"])["expires_at"]
        serial = (await self.register(platform="android", paid=True, trial_end=0))["serial"]
        note = "🌎" * 2000
        response = await self.submit(serial, answers=self.answers[:7]+[note], lang="en")
        self.assertEqual(response.status, 200)
        self.assertEqual(self.db.check(code, self.profile["device"])["expires_at"], before+365*service.DAY)
        self.assertIsNone((await self.register())["code"])
        self.assertEqual((await self.public.get("/api/beta")).status, 404)
        self.assertEqual((await self.admin.get("/api/beta")).status, 401)
        login = await self.admin.post("/api/login", json=dict(username="admin", password=self.password),
                                      headers={"Origin": str(self.admin.make_url("/")).rstrip("/")})
        headers = {"Authorization": "Bearer " + (await login.json())["token"]}
        page = await self.admin.get("/api/beta?page=0", headers=headers)
        self.assertEqual(await page.json(), dict(total=1, rows=[dict(serial=serial, submitted=self.now, lang="en",
                         answers=self.answers[:7]+[note], expiry=before+365*service.DAY, license_id=1, platform="android")]))
        self.assertEqual((await self.admin.get("/api/beta?page=-1", headers=headers)).status, 400)
        self.assertEqual(await (await self.admin.get("/api/beta?page=1", headers=headers)).json(), dict(total=1, rows=[]))

    async def test_inactive_unregistered_and_invalid(self):
        for changes in (dict(platform="other"), dict(trial_end=True), dict(paid=1), dict(device="unknown"),
                        dict(trial_end=self.now+31*service.DAY)):
            r = await self.public.post("/v1/beta-install", json=dict(self.profile, **changes))
            self.assertEqual(r.status, 400)
        serial = (await self.register(trial_end=self.now))["serial"]
        for changes in (dict(lang="de"), dict(answers=[]), dict(answers=[1]+self.answers[1:]),
                        dict(answers=self.answers[:7]+["  too short  "]), dict(answers=self.answers[:7]+[" "*8+"x"*149]), dict(answers=self.answers[:7]+["x"*2001])):
            self.assertEqual((await self.submit(serial, **changes)).status, 400)
        self.assertEqual((await self.submit("bad")).status, 400)
        self.assertEqual((await self.submit("AR"+"-0000"*5)).status, 404)
        self.assertEqual((await self.submit(serial)).status, 403)
        serial = (await self.register(device=secrets.token_hex(32), paid=True))["serial"]
        self.assertEqual((await self.submit(serial)).status, 403)
        with closing(sqlite3.connect(self.db.path)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM licenses").fetchone()[0], 0)

    async def test_page_and_relay(self):
        for lang in ("uk", "en"):
            response = await self.public.get("/beta?lang="+lang)
            self.assertEqual(response.headers["Content-Language"], lang)
            content = await response.text()
            self.assertIn("/api/v1/beta", content)
            self.assertNotIn("{{beta", content)
            self.assertNotIn("__NONCE__", content)
        response = await self.admin.post("/relay/v1/beta-install", json=self.profile)
        serial = (await response.json())["serial"]
        response = await self.admin.post("/relay/api/v1/beta", json=dict(serial=serial, lang="uk", answers=self.answers))
        self.assertEqual(response.status, 200)
        self.assertEqual(self.db.beta_reviews(0)["rows"][0]["answers"][7], self.answers[7].strip())

    async def test_linux_updated_questionnaire_keeps_identity(self):
        install = await self.register(platform="linux")
        serial = install["serial"]
        answers = ["2", "6", "5", "3", "5", "1", "3", "Unable to connect to my console"*6]
        self.assertEqual((await self.submit("", revision=2, answers=answers)).status, 400)
        self.assertEqual((await self.submit(serial, answers=answers)).status, 400)
        self.assertEqual((await self.submit(serial, revision=2, answers=answers)).status, 200)
        row = self.db.beta_reviews(0)["rows"][0]
        self.assertEqual((row["serial"], row["platform"], row["answers"]), (serial, "linux", answers+["v2"]))
        renewed = await self.register(platform="linux")
        self.assertTrue(self.db.check(renewed["code"], self.profile["device"])["valid"])
