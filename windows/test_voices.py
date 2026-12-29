"""Run from the repository root with python -m unittest windows.test_voices."""
import hashlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import wave

import speech
from windows import voices


class VoiceFiles(unittest.TestCase):
    def test_manifest_matches_synthesizer(self):
        files = voices.manifest(voices.ROOT / "deploy" / "checksums")
        self.assertEqual(set(voices.PACKS), {speech.model(name) for name in speech.VOICES})
        self.assertEqual(len(files), 10)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "checksums"
            path.write_text("0" * 64 + "  model/../../foo\n", encoding="ascii")
            with self.assertRaises(ValueError):
                voices.manifest(path)

    def test_download_repair_offline_and_unicode_path(self):
        expected = hashlib.sha256(b"complete").hexdigest()
        with tempfile.TemporaryDirectory(prefix="Тест Apex ") as folder:
            path = Path(folder) / "model.onnx"
            path.write_bytes(b"previous")
            with patch.object(voices, "urlopen", return_value=io.BytesIO(b"interrupted")):
                with self.assertRaises(OSError):
                    voices.fetch(path, "mock", expected)
            self.assertEqual(path.read_bytes(), b"previous")
            self.assertEqual(list(path.parent.iterdir()), [path])
            with patch.object(voices, "urlopen", return_value=io.BytesIO(b"complete")):
                voices.fetch(path, "mock", expected)
            self.assertEqual(path.read_bytes(), b"complete")
            with patch.object(voices, "urlopen") as call:
                voices.fetch(path, "mock", expected)
                call.assert_not_called()

    def test_detect_complete_pairs_only(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, MODEL=folder):
            root = Path(folder)
            path = root / (speech.model("lada") + ".onnx")
            path.touch()
            self.assertNotIn("lada", speech.installed())
            path.with_suffix(".onnx.json").touch()
            self.assertIn("lada", speech.installed())
            self.assertNotIn("irina_uk", speech.installed())

    @unittest.skipUnless(os.environ.get("MODEL"), "Needs verified local models and Piper")
    def test_real_synthesis(self):
        self.assertEqual(speech.installed(), list(speech.VOICES))
        for name in speech.VOICES:
            with self.subTest(voice=name):
                voice = speech.Speech(name)
                text = "Правий, 90." if name in speech.UK_NAMES else "Правый, 90."
                with wave.open(io.BytesIO(voice.spoken(text))) as sound:
                    self.assertEqual(sound.getnchannels(), 1)
                    self.assertEqual(sound.getsampwidth(), 2)
                    self.assertGreater(sound.getnframes(), sound.getframerate() / 4)
                    self.assertTrue(any(sound.readframes(sound.getnframes())))
                voice.close()
