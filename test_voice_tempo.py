import array
import io
import math
import sys
import tempfile
import unittest
import wave
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import patch

from speech import Speech, TEMPO, UK_NAMES, VOICES, cue_name, tempo_wav


def tone(seconds=1, frequency=205, rate=22050):
    pcm = array.array("h", (int(13000 * math.sin(2 * math.pi * frequency * i / rate))
                            for i in range(round(seconds * rate))))
    if sys.byteorder != "little":
        pcm.byteswap()
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", ""))
        out.writeframes(pcm.tobytes())
    return buffer.getvalue()


def duration(data):
    with wave.open(io.BytesIO(data)) as src:
        return src.getnframes() / src.getframerate()


class TempoTests(unittest.TestCase):
    def test_unmodified_voices(self):
        self.assertEqual(set(TEMPO), UK_NAMES - {"lada"})
        original = tone()
        for name in VOICES.keys() - TEMPO.keys():
            self.assertIs(tempo_wav(name, original, .7), original)
        self.assertEqual(tempo_wav("mykyta", b"invalid"), b"invalid")
        self.assertEqual(tempo_wav("mykyta", original[:-500]), original[:-500])

    @unittest.skipUnless(find_spec("numpy"), "Piper server DSP")
    def test_dynamic_pitch_duration_edges(self):
        import numpy as np
        original = tone()
        for voice, ratio in TEMPO.items():
            with self.subTest(voice=voice), patch.object(Speech, "wav", return_value=original):
                audio = Speech(voice).spoken("test")
                self.assertAlmostEqual(duration(audio), ratio, places=4)
                with wave.open(io.BytesIO(audio)) as w:
                    self.assertEqual(w.getframerate(), 22050)
                    pcm = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2")
                pitch = np.argmax(abs(np.fft.rfft(pcm))) / duration(audio)
                self.assertLess(abs(pitch - 205), 2)
                self.assertLessEqual(np.max(np.abs(pcm)), 13000)
                self.assertGreater(np.std(pcm), 8000)
                self.assertEqual(audio[-100:], original[-100:])

    @unittest.skipUnless(find_spec("numpy"), "Piper server DSP")
    def test_paced_cache_uses_reference_without_overwriting(self):
        with tempfile.TemporaryDirectory() as folder:
            voice = Speech("mykyta")
            path = Path(folder) / voice.name / cue_name(voice.name, "brake")
            target = Path(folder) / "lada" / cue_name("lada", "brake")
            path.parent.mkdir()
            target.parent.mkdir()
            raw = tone(.692)
            path.write_bytes(raw)
            self.assertAlmostEqual(duration(voice.cue(path, "brake")), .692 * .753, places=3)
            target.write_bytes(tone(.482, 246, 16000))
            first = voice.cue(path, "brake")
            self.assertAlmostEqual(duration(first), .482, places=4)
            self.assertIs(first, voice.cue(path, "brake"))
            target.write_bytes(tone(.550))
            self.assertAlmostEqual(duration(voice.cue(path, "brake")), .550, places=4)
            self.assertEqual(path.read_bytes(), raw)
            self.assertEqual(target.read_bytes(), tone(.550))
            self.assertAlmostEqual(duration(tempo_wav("denis_uk", tone(.31), .43)), .31 * 1.15, places=3)
