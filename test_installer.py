"""Pure preflight checks and isolated installer fault injection. No daemon or LAN."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
if not (ROOT / "deploy/preflight.py").exists():
    raise unittest.SkipTest("Installer checks run from the repository, not production src")
from deploy import preflight


class GuardTests(unittest.TestCase):
    def test_local_only(self):
        for variable in ("DOCKER_HOST", "COMPOSE_FILE", "COMPOSE_PROJECT_NAME", "COMPOSE_ENV_FILES"):
            with patch.dict(os.environ, {variable: "other"}), patch.object(preflight, "output") as call:
                with self.assertRaises(ValueError):
                    preflight.local_project()
                call.assert_not_called()
        for responses in (["ssh://other"], ["unix:///var/run/docker.sock", "v1.29.2"]):
            with patch.dict(os.environ, clear=True), patch.object(preflight, "output", side_effect=responses):
                with self.assertRaises(ValueError):
                    preflight.local_project()

    def test_foreign_project_or_mount(self):
        root = Path.cwd()
        labels = {"com.docker.compose.service": "engineer",
                  "com.docker.compose.project.working_dir": str(root)}
        mounts = [dict(Type="bind", Destination=dest, Source=str(root / src), RW=src == "data")
                  for src, dest in (("src", "/app"), ("model", "/model"), ("data", "/data"))]
        service = dict(Config=dict(Labels=labels), State=dict(Running=True),
                       Mounts=mounts, HostConfig=dict(NetworkMode="host"))
        self.assertEqual(preflight.owner(service, root), "running")
        with self.assertRaises(ValueError):
            preflight.owner(service, root / "other")
        mounts[2]["Source"] = str(root / "other/data")
        with self.assertRaises(ValueError):
            preflight.owner(service, root)

    def test_address(self):
        route = json.dumps([dict(dev="eth0", prefsrc="192.168.1.8")])
        card = json.dumps([dict(addr_info=[dict(local="192.168.1.8", prefixlen=24)])])
        for bad in ("", "x", "127.0.0.1", "8.8.8.8", "::1", "192.168.1.0", "192.168.1.8",
                    "192.168.1.255", "192.168.2.7", "192.168.1.7 ", "192.168.01.7"):
            with self.subTest(bad=bad), patch.object(preflight, "output", side_effect=[route, card]):
                with self.assertRaises(ValueError):
                    preflight.network(bad, "8787")
        with patch.object(preflight, "output", side_effect=[route, card]):
            self.assertEqual(preflight.network("192.168.1.50", "8787"), ("192.168.1.8", "192.168.1.0/24"))
        with patch.object(preflight, "output", return_value='[{"gateway":"192.168.1.1"}]'):
            with self.assertRaises(ValueError):
                preflight.network("192.168.1.50", "8787")

    def test_conflicting_listener(self):
        for proto, port in (("tcp", 8787), ("tcp", 8788), ("udp", 33740)):
            with patch.object(preflight, "output", return_value=f"{proto} UNCONN 0 0 [::]:{port} *:*"):
                with self.assertRaisesRegex(ValueError, str(port)):
                    preflight.check_ports(8787)


class StageTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt", "Windows CMD only")
    def test_launcher_forwards_negative_wsl_failure(self):
        # Exercise the actual batch control flow without entering a real distro.
        with tempfile.TemporaryDirectory(prefix="Тест Apex ") as folder:
            content = (ROOT / "Start-Windows.cmd").read_text(encoding="utf8")
            call = '"%WSLEXE%" -d Ubuntu-24.04 --exec /bin/bash ./deploy/start-wsl.sh'
            self.assertEqual(content.count(call), 1)
            content = content.replace(call, '"%ComSpec%" /d /c exit -1')
            content = content.replace('if not exist "%WSLEXE%" goto missing', 'rem stub WSL')
            (Path(folder) / "Start-Windows.cmd").write_text(content, encoding="utf8")
            result = subprocess.run([os.environ["ComSpec"], "/d", "/c", "Start-Windows.cmd"],
                                    cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
            self.assertEqual(result.returncode, 1)
            self.assertIn(b"Ubuntu-24.04", result.stdout)

    def test_temporary_containers_have_separate_labels(self):
        for name in ("deploy/install.sh", "scripts/run-demo.sh", "scripts/test.sh"):
            text = (ROOT / name).read_text(encoding="utf8")
            self.assertIn("docker run --rm --label com.docker.compose.project=apex-temporary", text)

    def test_interrupted_download_and_build(self):
        shell = Path("C:/Program Files/Git/usr/bin/sh.exe") if os.name == "nt" else Path("/bin/sh")
        if not shell.exists():
            self.skipTest("POSIX shell unavailable")
        with tempfile.TemporaryDirectory(prefix="Тест Apex ") as folder:
            tmp = Path(folder)
            for sub in ("deploy", "scripts", "src", "model", "data", "bin"):
                (tmp / sub).mkdir()
            for name in ("deploy/install.sh", "deploy/backup.py"):
                shutil.copyfile(ROOT / name, tmp / name)
            (tmp / "deploy/preflight.py").write_text("print('192.168.1.8 192.168.1.0/24')\n")
            (tmp / "scripts/copy-src.sh").write_text('echo new > "$1/server.py"\n')
            model = "model/ru_RU-denis-medium.onnx"
            digest = hashlib.sha256(b"valid").hexdigest()
            (tmp / "deploy/checksums").write_bytes(f"{digest}  {model}\r\n".encode())
            scripts = {
                "docker": 'echo "$@" >> actions\ncase "$*" in *build\\ engineer*) [ "$FAIL" != build ];; esac',
                "curl": 'while [ "$1" != -o ]; do shift; done\nprintf interrupted > "$2"\n'
                        '[ "$FAIL" != download ] || exit 1\nprintf valid > "$2"',
            }
            if os.name == "nt":
                scripts["python3"] = 'exec python "$@"'
            for name, script in scripts.items():
                executable = tmp / "bin" / name
                executable.write_bytes(("#!/bin/sh\n" + script + "\n").encode())
                executable.chmod(0o700)
            (tmp / "src/server.py").write_text("old")
            (tmp / ".env").write_text("GT7_FORMAT=B\nHTTP_PORT=9876\n")
            (tmp / model).write_bytes(b"damaged")
            db = sqlite3.connect(tmp / "data/homecat.sqlite")
            db.execute("CREATE TABLE history(id)")
            db.close()
            for failure in ("download", "build", "none"):
                result = subprocess.run([str(shell), "-c",
                    'PATH="$PWD/bin:/usr/bin:$PATH"; export PATH; '
                    'test "$(command -v docker)" = "$PWD/bin/docker" && '
                    'test "$(command -v curl)" = "$PWD/bin/curl" && '
                    'sh deploy/install.sh --ps5 192.168.1.50'],
                    cwd=tmp, capture_output=True, env=dict(os.environ, FAIL=failure, DOCKER_HOST="unix:///invalid"), timeout=30)
                if failure != "none":
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual((tmp / "src/server.py").read_text(), "old")
                    self.assertEqual((tmp / ".env").read_text(), "GT7_FORMAT=B\nHTTP_PORT=9876\n")
                    expected = b"damaged" if failure == "download" else b"valid"
                    self.assertEqual((tmp / model).read_bytes(), expected, result.stderr.decode("utf8", "replace"))
                    continue
                self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("GT7_FORMAT=B", (tmp / ".env").read_text())
            self.assertIn("HTTP_PORT=8787", (tmp / ".env").read_text())
            self.assertIn("--wait", (tmp / "actions").read_text())
            backup = sqlite3.connect(next((tmp / "data").glob("backup-*.sqlite")))
            self.assertEqual(backup.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            backup.close()
