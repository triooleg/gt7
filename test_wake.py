import ipaddress
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

import server


class WakeAssets(unittest.IsolatedAsyncioTestCase):
    async def test_protected_assets(self):
        with TemporaryDirectory() as folder, patch.multiple(
            server, source="live", data=Path(folder), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            path = Path(folder)
            (path / "sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
            (path / "wake").mkdir()
            for name in ["vosk.js", "ru.tar.gz", "uk.tar.gz", "en.tar.gz"]:
                (path / "wake" / name).write_bytes(b"fixture")
            app = server.make_app()
            app.cleanup_ctx.clear()
            async with TestClient(TestServer(app)) as client:
                with patch.object(server, "origin", str(client.make_url("/")).rstrip("/")):
                    auth = {"Cookie": "hc=fixture"}
                    for key in ["wake-lib", "wake-ru", "wake-uk", "wake-en"]:
                        url = "/api/v1/audio/"+key
                        self.assertEqual((await client.get(url)).status, 401)
                        for _ in range(2):
                            r = await client.get(url, headers=auth)
                            self.assertEqual(await r.read(), b"fixture")
                            self.assertIn("private", r.headers["Cache-Control"])
                    self.assertEqual((await client.get("/api/v1/audio/wake-other",headers=auth)).status,404)
