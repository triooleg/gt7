"""Run with python -B linux-control/test_control.py. Never uses real Docker."""
import http.client
import ipaddress
import json
import secrets
import sqlite3
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import Mock

import control


class EngineTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root/"data").mkdir()
        (self.root/"src").mkdir()
        (self.root/"src"/"VERSION").write_text("1.2.3")
        self.engine = control.Engineer(self.root)
        self.running = False
        self.project = "homecat80"
        self.commands = []
        self.engine.docker = self.docker

    def docker(self, *args):
        self.commands.append(args)
        if args[0] == "compose":
            self.assertEqual(args[:5], ("compose", "-p", "homecat80", "-f", "compose.yaml"))
            self.assertEqual(args[-1], "engineer")
            if args[5] == "ps":
                return "a" * 64
            self.assertIn(args[5], ("start", "stop"))
            self.running = args[5] == "start"
            return ""
        if args[0] == "inspect":
            state = "running" if self.running else "exited"
            return f"homecat80:voice {self.project} engineer {state} 2025-01-01T18:22:44.129834932Z healthy"
        self.assertEqual(args[0], "stats")
        return "11.25%|15.5MiB / 900MiB"

    def test_lifecycle(self):
        self.assertEqual(self.engine.snapshot()["state"], "stopped")
        code, data = self.engine.change("start")
        self.assertEqual(code, 200)
        self.assertEqual(data["state"], "running")
        self.assertEqual(data["version"], "1.2.3")
        self.assertEqual(data["cpuPercent"], 11.25)
        self.assertEqual(data["memoryBytes"], 15.5*1024**2)
        self.assertEqual(data["memoryLimitBytes"], 900*1024**2)
        self.assertIsNotNone(data["uptimeSeconds"])
        self.assertFalse(data["busy"])
        self.engine.change("start")
        self.assertEqual(sum("start" in cmd for cmd in self.commands), 1)
        self.assertFalse(self.engine.change("stop")[1]["running"])
        self.assertTrue(any("stop" in cmd for cmd in self.commands))
        self.assertFalse((self.root/"data"/"homecat.sqlite").exists())

    def test_wrong_project_or_busy(self):
        self.project = "neighbor"
        self.assertEqual(self.engine.snapshot()["state"], "unavailable")
        self.assertEqual(self.engine.change("start")[0], 503)
        with self.engine.lock:
            self.assertEqual(self.engine.change("stop")[0], 409)
        self.assertFalse(any("start" in cmd or "stop" in cmd for cmd in self.commands))

    def test_live_wal_and_backups(self):
        folder = self.root/"data"
        (folder/"backup-example.sqlite").write_bytes(b"abc")
        conn = sqlite3.connect(folder/"homecat.sqlite")
        self.addCleanup(conn.close)
        conn.executescript("""
          PRAGMA journal_mode=WAL;
          CREATE TABLE sessions(started,ended);
          CREATE TABLE laps(ms);
          INSERT INTO sessions VALUES('2025-01-01 00:00:00',NULL);
          INSERT INTO laps VALUES(NULL),(100000),(0),(90000);
        """)
        data = control.database(folder)
        self.assertEqual(data["sessions"], 1)
        self.assertEqual(data["laps"], 2)
        self.assertTrue(data["activeRun"])
        self.assertEqual(data["lastActivity"], 1735689600)
        self.assertGreater(data["databaseBytes"], 0)
        self.assertEqual(data["backupBytes"], 3)
        self.assertFalse(self.engine.snapshot()["activeRun"])


class PanelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.net = ipaddress.ip_network("127.0.0.0/8")
        cls.server = control.LocalServer(("127.0.0.1", 0), cls.net, None, None)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        self.pw = secrets.token_urlsafe(24)
        self.server.access = control.Access(self.pw.encode())
        self.server.engine = Mock()
        self.server.engine.snapshot.return_value = dict(ok=True, running=False)
        self.server.engine.change.return_value = (200, dict(ok=True))
        self.cookie = ""

    def request(self, path, body=None, headers=None, method=None):
        client = http.client.HTTPConnection(self.server.host, timeout=3)
        self.addCleanup(client.close)
        fields = {"X-Apex-Request":"1", "Content-Type":"application/json",
                  "Cookie":self.cookie, "Origin":"http://"+self.server.host}
        fields.update(headers or {})
        client.request(method or ("GET" if body is None else "POST"), path,
                       body if isinstance(body, bytes) or body is None else json.dumps(body), fields)
        reply = client.getresponse()
        raw = reply.read()
        self.assertNotIn(self.pw.encode(), raw)
        cookie = reply.getheader("Set-Cookie")
        if cookie:
            self.assertIn("HttpOnly", cookie)
            self.assertIn("SameSite=Strict", cookie)
            self.cookie = cookie.split(";")[0]
        return reply.status

    def login(self):
        self.assertEqual(self.request("/api/login", {"password":self.pw}), 200)

    def test_session_and_actions(self):
        self.assertEqual(self.request("/api/status"), 401)
        self.assertEqual(self.request("/api/stop", {}), 401)
        self.login()
        old = self.cookie
        self.assertEqual(self.request("/api/status"), 200)
        self.assertEqual(self.request("/api/start", {}), 200)
        self.server.engine.change.assert_called_once_with("start")
        self.assertEqual(self.request("/api/stop", {}), 200)
        self.server.engine.change.assert_called_with("stop")
        self.assertEqual(self.request("/api/logout", {}), 200)
        self.cookie = old
        self.assertEqual(self.request("/api/status"), 401)

    def test_scope_and_csrf(self):
        self.login()
        for path in ("/", "/index.html", "/style.css", "/app.js"):
            self.assertEqual(self.request(path), 200)
        for path in ("/../control.py", "/.control-password", "/api/start", "/api/stop"):
            self.assertEqual(self.request(path), 404)
        for field in ("Host", "Origin", "X-Apex-Request"):
            self.assertEqual(self.request("/api/stop", {}, {field:"foreign"}), 403)
        self.assertEqual(self.request("/api/stop", {"service":"other"}), 400)
        self.assertEqual(self.request("/api/stop", b"["*2049), 400)
        self.assertEqual(self.request("/api/stop", b"{}",
                                      {"Content-Type":"text/plain"}), 400)
        self.server.engine.change.assert_not_called()
        self.assertFalse(self.server.verify_request(Mock(), ("203.0.113.9", 80)))

    def test_throttle(self):
        for _ in range(5):
            self.assertEqual(self.request("/api/login", {"password":"wrong"}), 401)
        self.assertEqual(self.request("/api/login", {"password":self.pw}), 429)

    def test_expiry_and_ip(self):
        self.login()
        key = self.cookie.split("=",1)[1]
        access = self.server.access
        self.assertFalse(access.valid(key, "127.0.0.2"))
        access.sessions[key] = ("127.0.0.1", time.monotonic()-1)
        self.assertEqual(self.request("/api/status"), 401)


if __name__ == "__main__":
    unittest.main()
