"""No internet, microphone or real package installation required."""
import asyncio
import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch
from zipfile import ZipFile

from windows.ai import SpeechPack, suitable
from windows.ai.catalog import BUNDLES
from windows.ai.worker import setup, unpack, verify


class Package(unittest.TestCase):
    def test_availability(self):
        self.assertFalse(suitable("faster-whisper", None))
        self.assertFalse(suitable("whisper-cpp", (2, 8192, 4096, 4096)))
        self.assertFalse(suitable("whisper-cpp", (4, 4096, 4096, 4096)))
        self.assertTrue(suitable("whisper-cpp", (4, 8192, 1600, 4096)))
        self.assertFalse(suitable("faster-whisper", (4, 8192, 1600, 4096)))
        self.assertTrue(suitable("faster-whisper", (4, 8192, 3000, 4096)))
        self.assertFalse(suitable("faster-whisper", (4, 8192, 3000, 300)))
        self.assertTrue(suitable("faster-whisper", (4, 8192, 3000, 300), ready=True))

    def test_bundles(self):
        for engine, (files, digest) in BUNDLES.items():
            self.assertRegex(digest, "^[0-9a-f]{64}$")
            models = []
            for url, length, sha in files:
                self.assertRegex(url, r"^https://(files\.pythonhosted\.org/packages|huggingface\.co)/")
                self.assertRegex(sha, "^[0-9a-f]{64}$")
                self.assertGreater(length, 0)
                if url.endswith(".bin"):
                    models.append(url.split("/")[-1])
            self.assertEqual(models, ["ggml-tiny.bin" if engine == "whisper-cpp" else "model.bin"])

    def test_bundle_reverification(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)
            (path / "model").write_bytes(b"a")
            expected = hashlib.sha256(("model " + hashlib.sha256(b"a").hexdigest() + "\n").encode()).hexdigest()
            self.assertTrue(verify(path, expected))
            (path / "extra.py").touch()
            self.assertFalse(verify(path, expected))
            with patch("windows.ai.worker.download") as download, self.assertRaises(ValueError):
                setup("whisper-cpp", path, False)
            download.assert_not_called()

    def test_wheel_paths(self):
        with tempfile.TemporaryDirectory() as root:
            file = Path(root) / "test.whl"
            with ZipFile(file, "w") as pack:
                pack.writestr("../bad.dll", b"x")
            with self.assertRaises(ValueError):
                unpack(file, Path(root) / "stage")


class SpeechTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_implicit_install_no_spawn(self):
        with tempfile.TemporaryDirectory() as root, patch("windows.ai.resources", return_value=(8, 8192, 4000, 8000)), \
                patch("asyncio.create_subprocess_exec") as launch:
            pack = SpeechPack(root)
            self.assertFalse(await pack.install("unknown"))
            self.assertFalse(await pack.prepare("whisper-cpp"))
            pack._path("whisper-cpp").mkdir(parents=True)
            self.assertEqual(await pack.transcribe("whisper-cpp", "en", bytes(16000)), "")
            for lang, size in (("de", 10000), ("en", 2), ("uk", 9999), ("en", 192002)):
                self.assertEqual(await pack.transcribe("whisper-cpp", lang, bytes(size)), "")
            await pack.close()
            self.assertFalse(await pack.install("whisper-cpp"))
            launch.assert_not_called()

    async def test_cancel_and_busy(self):
        wait = asyncio.Event()
        pack = SpeechPack(".")
        with patch.object(pack, "_start", side_effect=lambda *a, **k: None) as start:
            async def stall(*a, **k):
                wait.set()
                await asyncio.Future()
            start.side_effect = stall
            task = asyncio.create_task(pack.install("whisper-cpp"))
            await wait.wait()
            self.assertFalse(await pack.install("faster-whisper"))
            self.assertEqual(await pack.transcribe("faster-whisper", "uk", bytes(16000)), "")
            await pack.cancel_install()
            self.assertFalse(pack.busy)
            self.assertTrue(task.cancelled())
            self.assertEqual(start.await_count, 1)

    async def test_low_headroom_suppresses_inference(self):
        with tempfile.TemporaryDirectory() as root, patch("windows.ai.resources", return_value=(8, 8192, 256, 2000)):
            pack = SpeechPack(root)
            pack.active = "whisper-cpp"
            pack._path(pack.active).mkdir(parents=True)
            pack.worker = AsyncMock(returncode=None)
            self.assertEqual(await pack.transcribe(pack.active, "uk", bytes(16000)), "")
            pack.worker.stdin.write.assert_not_called()


if __name__ == "__main__":
    unittest.main()
