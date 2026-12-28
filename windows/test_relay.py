"""Offline Windows transport tests. No Discord account or console required."""
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.request import urlopen

from windows import relay


class Transport(unittest.TestCase):
    def test_validation(self):
        for channel, token in (("abc", "a"*50), ("3"*18, "a\n"*40), ("3"*18, "")):
            with self.assertRaises(ValueError):
                relay.validated(channel, token)

    @unittest.skipUnless(os.name == "nt", "Windows only")
    def test_storage(self):
        raw = json.dumps(relay.validated("3"*18, "b"*64)).encode()
        sealed = relay.protect(raw)
        self.assertNotIn(b"b"*64, sealed)
        self.assertEqual(relay.protect(sealed, decrypt=True), raw)
        with self.assertRaises(OSError):
            relay.protect(sealed[:-5], decrypt=True)

    def test_tls_reuse_and_rebind(self):
        with tempfile.TemporaryDirectory(prefix="Звук Apex ") as folder:
            data = Path(folder)
            cert = data / "tls/server.pem"
            key = data / "discord-relay.key"
            relay.prepare(data, "127.0.0.1")
            initial = cert.read_bytes(), key.read_bytes()
            relay.prepare(data, "127.0.0.1")
            self.assertEqual((cert.read_bytes(), key.read_bytes()), initial)
            relay.prepare(data, "127.0.0.2")
            self.assertNotEqual(cert.read_bytes(), initial[0])
            self.assertEqual(key.read_bytes(), initial[1])
            (cert.parent / "apex-win.sha256").unlink()
            with self.assertRaises(ValueError):
                relay.prepare(data, "127.0.0.2")

    @unittest.skipUnless(os.name == "nt", "Windows only")
    def test_dialog_and_disable(self):
        dialog = relay.DIALOG.replace("if($f.ShowDialog()", """
$f.Opacity=0
$f.ShowInTaskbar=$false
$f.Add_Shown({
  $channel.Text='3'*18
  $token.Text='t'*60
  $ok.PerformClick()
})
if($f.ShowDialog()""")
        with tempfile.TemporaryDirectory() as folder, patch.object(relay, "DIALOG", dialog):
            data = Path(folder)
            self.assertEqual(relay.setup(data), 0)
            stored = relay.protect((data / relay.STORE).read_bytes(), decrypt=True)
            self.assertEqual(json.loads(stored), relay.validated("3"*18, "t"*60))
            state = dict(enabled=True, settings={"engineerVoice":"lada"}, revision=5, delay=200)
            config = data / "discord.json"
            config.write_text(json.dumps(state), encoding="ascii")
            relay.disable(data)
            self.assertFalse((data / relay.STORE).exists())
            self.assertEqual(json.loads(config.read_text("ascii")), dict(state, revision=6, enabled=False))

    @unittest.skipUnless(os.environ.get("APEX_TEST_RELAY") and os.environ.get("MODEL"),
                         "Set APEX_TEST_RELAY to native-discord staging path and MODEL to Piper directory")
    def test_real_tls_probe_without_discord(self):
        bot = Path(os.environ["APEX_TEST_RELAY"]).resolve()
        with tempfile.TemporaryDirectory(prefix="Apex QA ") as folder:
            data = Path(folder)
            ip = "127.0.0.1"
            for port in (33739, 33740):
                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as check:
                    try:
                        check.bind((ip, port))
                    except OSError:
                        self.skipTest("Loopback UDP ports in use")
            from prepare_voices import prepare
            prepare(data / "sugo107376", names=["denis"])
            self.assertGreater((relay.clips(data) / "denis.pcm").stat().st_size, 3840)
            relay.prepare(data, ip)
            with socket.socket() as sock:
                sock.bind((ip, 0))
                port = sock.getsockname()[1]
            origin = f"https://{ip}:{port+1}"
            tls = data / "tls"
            config = dict(origin=origin, cert=(tls / "server.pem").read_text("ascii"),
                          ca=ssl.DER_cert_to_PEM_cert((tls / "Homecat80.crt").read_bytes()),
                          key=(data / "discord-relay.key").read_text("ascii"))
            env = dict(os.environ, DATA=str(data), HTTP_PORT=str(port), HTTP_BIND=ip,
                       SOURCE="live", GT7_PS5_IP=ip, LAN="127.0.0.0/8", CHROMIUM=relay.browser())
            with subprocess.Popen([sys.executable, "-X", "utf8", "-B", "server.py"], env=env,
                                  cwd=relay.ROOT, stdout=subprocess.DEVNULL) as server:
                try:
                    context = ssl.create_default_context(cadata=config["ca"])
                    for _ in range(60):
                        self.assertIsNone(server.poll())
                        try:
                            with urlopen(origin+"/healthz", timeout=2, context=context) as result:
                                self.assertTrue(json.load(result)["ok"])
                            break
                        except OSError:
                            time.sleep(.2)
                    else:
                        self.fail("TLS endpoint unreachable")
                    result = subprocess.run([bot / "node.exe", bot / "windows.cjs", "--probe"],
                        input=json.dumps(config).encode("ascii"), capture_output=True, env=env, timeout=55)
                    self.assertEqual(result.returncode, 0)
                    self.assertIn(b"test PCM frames", result.stdout)
                finally:
                    server.terminate()


if __name__ == "__main__":
    unittest.main()
