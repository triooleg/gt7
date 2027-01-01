"""Private LAN certificate export. Fixtures never use the working server or its keys."""

import ipaddress
from importlib.util import find_spec
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from aiohttp import CookieJar
from aiohttp.test_utils import TestClient, TestServer
import server


issuer = Path(__file__).resolve().parent / "deploy" / "local_tls.py"
url = "/api/v1/installation/ca.crt"
header = "X-Apex-CA-Available"


class InstallationCA(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = self.root / "data"
        self.data.mkdir()
        self.tls = self.data / "tls"
        self.ca = self.tls / "Homecat80.crt"
        scope = patch.multiple(server, source="live", data=self.data, bind="127.0.0.1",
                               net=ipaddress.ip_network("127.0.0.0/8"))
        scope.start()
        self.addCleanup(scope.stop)

    def issue(self, root):
        if not issuer.is_file() or not find_spec("cryptography"):
            self.skipTest("LAN certificate generator requires cryptography")
        (root / ".env").write_text("HTTP_BIND=127.0.0.1", encoding="ascii")
        subprocess.run([sys.executable, "-B", str(issuer)], cwd=root, check=True,
                       stdout=subprocess.DEVNULL, timeout=15)

    def test_missing_and_invalid(self):
        self.assertIsNone(server._installation_ca())
        self.tls.mkdir()
        for name in ("server.pem", "server.key", "Homecat80.crt"):
            (self.tls / name).write_bytes(b"invalid")
        self.assertIsNone(server._installation_ca())

    def test_only_matching_unlinked_der(self):
        self.issue(self.root)
        original = self.ca.read_bytes()
        self.assertEqual(server._installation_ca(), original)
        with patch.object(server, "bind", "127.0.0.2"):
            self.assertIsNone(server._installation_ca())
        other = self.root / "other"
        (other / "data").mkdir(parents=True)
        self.issue(other)
        for invalid in (original + b"extra", original * 2,
                        (other / "data/tls/Homecat80.crt").read_bytes(),
                        (self.tls / "server.pem").read_bytes(), (self.tls / "server.key").read_bytes()):
            self.ca.write_bytes(invalid)
            self.assertIsNone(server._installation_ca())
        self.ca.write_bytes(original)
        copy = self.tls / "copy"
        os.link(self.ca, copy)
        self.assertIsNone(server._installation_ca())
        copy.unlink()
        if os.name != "nt":
            self.ca.rename(copy)
            self.ca.symlink_to(copy)
            self.assertIsNone(server._installation_ca())

    async def test_paired_export_and_revocation(self):
        self.issue(self.root)
        app = server.make_app()
        race = app.cleanup_ctx[0].__self__
        app.cleanup_ctx.clear()
        async with TestClient(TestServer(app), cookie_jar=CookieJar(unsafe=True)) as c:
            with patch.object(server, "origin", str(c.make_url("/")).rstrip("/")):
                self.assertEqual((await c.head("/manifest.webmanifest")).headers.get(header), "1")
                self.assertEqual((await c.get(url)).status, 401)
                (self.data / "pin").write_text("123456")
                headers = {"Origin": server.origin}
                self.assertEqual((await c.post("/api/v1/pair", data="123456", headers=headers)).status, 200)
                r = await c.get(url)
                self.assertEqual(r.status, 200)
                self.assertEqual(r.content_type, "application/x-x509-ca-cert")
                self.assertIn("no-store", r.headers["Cache-Control"])
                self.assertEqual(await r.read(), self.ca.read_bytes())
                self.assertEqual((await c.get(url, headers={"Sec-Fetch-Site": "cross-site"})).status, 403)
                for bad in (url + "?file=server.key", "/api/v1/installation/server.key", "/tls/"):
                    self.assertEqual((await c.get(bad)).status, 404)
                with patch.object(server, "source", "demo"):
                    self.assertEqual((await c.get(url)).status, 404)
                (self.tls / "server.key").unlink()
                self.assertEqual((await c.get(url)).status, 404)
                self.assertNotIn(header, (await c.head("/manifest.webmanifest")).headers)
                await race.unpair()
                self.assertEqual((await c.get(url)).status, 401)
