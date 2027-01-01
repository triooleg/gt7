"""Synthetic session, no PS5 socket, models, camera or live database."""
import asyncio
import ipaddress
from pathlib import Path
import secrets
import tempfile
import time
import unittest
from unittest.mock import patch

from aiohttp import CookieJar
from aiohttp.test_utils import TestClient, TestServer
from demo import sample
import server
from storage import Store


class Journey(unittest.IsolatedAsyncioTestCase):
    async def test_pair_record_compare(self):
        with tempfile.TemporaryDirectory() as d, patch.multiple(
                server, source="live", data=Path(d), net=ipaddress.ip_network("127.0.0.0/8")):
            code = secrets.token_hex(4)
            Path(d, "pin").write_text(code)
            app = server.make_app()
            race = app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            race.db = Store(Path(d)/"homecat.sqlite", minimum=0)
            try:
                async with TestClient(TestServer(app), cookie_jar=CookieJar(unsafe=True)) as c:
                    with patch.object(server, "origin", str(c.make_url("/")).rstrip("/")):
                        headers = {"Origin":server.origin}
                        api = "/api/v1/"
                        self.assertEqual((await c.get(api+"analysis")).status, 401)
                        self.assertEqual((await c.post(api+"pair", data=code, headers=headers)).status, 200)
                        status = await (await c.get(api+"status")).json()
                        self.assertEqual(status["format"]["requested"], "Auto")
                        self.assertFalse(status["capture"]["active"])
                        start = time.monotonic()
                        for i in range(5402):
                            f = sample(i)
                            if 2400 <= i < 2800:
                                f.update(tyres=[115,115,87,88])
                            race.receive(f, start+i/60)
                            if i in (1800,3600):
                                race.save("meta",dict(lid=f["lid"], track="Test", config="Test", direction="X+"))
                            if i%60 == 59:
                                while race.db.q.qsize()>140:
                                    await asyncio.sleep(.005)
                                await asyncio.sleep(0)
                        while race.db.count < 5402 and not race.db.error and time.monotonic()-start < 20:
                            await asyncio.sleep(.05)
                        self.assertEqual(race.db.count,5402)
                        data = await (await c.get(api+"analysis")).json()
                        self.assertEqual(data["total"],2)
                        self.assertEqual(data["stats"]["std_ms"],0)
                        a,b = [v["lid"] for v in data["items"]]
                        response = await c.get(api+"overlay",params={"a":a,"b":b})
                        self.assertEqual(response.status,200)
                        points = (await response.json())["points"]
                        self.assertTrue(points and all(p["delta_ms"]==0 for p in points))
            finally:
                race.db.close()
