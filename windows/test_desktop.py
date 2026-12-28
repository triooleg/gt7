import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from windows import desktop, updates


class DesktopTests(unittest.TestCase):
    def test_console_selection(self):
        old = dict(id="first", ip="192.168.1.10")
        moved = dict(old, ip="192.168.1.11")
        other = dict(old, id="second")
        self.assertIsNone(desktop.choose([], old))
        self.assertIsNone(desktop.choose([other], old))
        self.assertIsNone(desktop.choose([other, moved], {}))
        self.assertEqual(desktop.choose([other, moved], old), moved)
        self.assertEqual(desktop.choose([moved], {}), moved)
        self.assertEqual(desktop.choose([other], dict(ip=old["ip"])), other)

    def setUp(self):
        self.blob = b"MZ" + bytes(5000)
        self.asset = dict(name=updates.EXE, size=len(self.blob),
                          digest="sha256:" + hashlib.sha256(self.blob).hexdigest(),
                          browser_download_url="https://github.com/triooleg/gt7/releases/download/v2.10.0/ApexRadioSetup.exe")
        self.release = dict(tag_name="v2.10.0", assets=[self.asset], draft=False, prerelease=False)

    def test_version(self):
        self.assertEqual(updates.select(self.release, "2.9.9")["version"], "2.10.0")
        for previous in ("2.10.0", "3.0.0"):
            self.assertIsNone(updates.select(self.release, previous))
        for field in ("draft", "prerelease"):
            self.assertIsNone(updates.select(dict(self.release, **{field: True}), "2.0.0"))

    def test_untrusted_asset(self):
        for change in ({"digest": None}, {"browser_download_url": "https://example.org/x"}, {"size": -1}):
            with self.assertRaises(ValueError):
                updates.select(dict(self.release, assets=[dict(self.asset, **change)]), "2.0.0")

    def test_corrupt_update_never_replaces_verified_file(self):
        info = updates.select(self.release, "2.0.0")
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            for i, body in enumerate((self.blob, self.blob[1:], self.blob + b"!", bytes(len(self.blob)))):
                stream = io.BytesIO(body)
                stream.geturl = lambda: info["url"]
                with patch.object(updates, "urlopen", return_value=stream):
                    if not i:
                        updates.download(info, folder)
                    else:
                        with self.assertRaises(ValueError):
                            updates.download(info, folder)
                self.assertEqual((folder / updates.EXE).read_bytes(), self.blob)
                self.assertEqual(len(list(folder.iterdir())), 1)
