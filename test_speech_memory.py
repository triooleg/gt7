import sys
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

import speech


class SpeechMemory(TestCase):
    def setUp(self):
        speech.Speech.wav.cache_clear()
        self.addCleanup(speech.Speech.wav.cache_clear)

    def test_single_session_and_release_on_model_change(self):
        sessions = []
        released = []

        def session(path, sess_options, providers):
            self.assertFalse(speech._active)
            self.assertFalse(sess_options.enable_cpu_mem_arena)
            self.assertFalse(sess_options.enable_mem_pattern)
            self.assertEqual(providers, ["CPUExecutionProvider"])
            sessions.append(path)
            return path

        modules = {
            "onnxruntime": SimpleNamespace(SessionOptions=SimpleNamespace, InferenceSession=session),
            "piper_tts": SimpleNamespace(
                PiperConfig=SimpleNamespace(from_dict=lambda spec: spec), PiperVoice=SimpleNamespace),
        }
        with patch.dict(sys.modules, modules), patch.object(speech, "_active", {}), \
                patch.object(speech.Path, "read_text", return_value='{"phoneme_type":"text"}'), \
                patch.object(speech, "_release_buffers", side_effect=lambda: released.append(len(speech._active))):
            lada = speech.synthesizer(speech.model("lada"), True)
            self.assertIs(lada, speech.synthesizer(speech.model("mykyta"), True))
            self.assertEqual(released, [])
            denis = speech.synthesizer(speech.model("denis"))
            self.assertEqual(released, [0])
            self.assertIsNot(lada, denis)
            self.assertEqual(len(sessions), 2)
            self.assertEqual(len(speech._active), 1)

    def test_release_success_cache_and_exception(self):
        voice = Mock()

        def synthesize(text, out, syn_config):
            self.assertTrue(speech._synthesis.locked())
            self.assertEqual(syn_config.speaker_id, 0)
            self.assertEqual(syn_config.length_scale, .93)
            out.setparams((1, 2, 22050, 0, "NONE", ""))
            out.writeframes(bytes(128))

        voice.synthesize_wav.side_effect = synthesize
        modules = {
            "num2words": SimpleNamespace(num2words=lambda n, lang: str(n)),
            "piper_tts": SimpleNamespace(SynthesisConfig=SimpleNamespace),
        }
        with patch.dict(sys.modules, modules), patch.object(speech, "os", SimpleNamespace(name="posix")), \
                patch.object(speech, "synthesizer", return_value=voice), \
                patch.object(speech, "_release_buffers") as release:
            engine = speech.Speech("lada")
            raw = engine.wav("Тормози")
            self.assertTrue(raw.startswith(b"RIFF"))
            self.assertIs(raw, engine.wav("Тормози"))
            self.assertEqual(voice.synthesize_wav.call_count, 1)
            release.assert_called_once_with()
            def fail(text, out, syn_config):
                synthesize(text, out, syn_config)
                raise RuntimeError("test")

            voice.synthesize_wav.side_effect = fail
            with self.assertRaises(RuntimeError):
                engine.wav("Плавно газ")
            self.assertEqual(release.call_count, 2)
            self.assertFalse(speech._synthesis.locked())

    def test_allocator_without_glibc(self):
        with patch.object(speech, "_allocator_trim", return_value=None):
            speech._release_buffers()
        trim = Mock()
        with patch.object(speech, "_allocator_trim", return_value=trim):
            speech._release_buffers()
            trim.assert_called_once_with(0)
