import base64, subprocess, sys, os, shutil, functools, re
from pathlib import Path
from threading import Lock

TEST = "Связь проверена. Гоночный инженер на связи."


VOICES = {"denis": "Денис", "irina": "Ирина", "dmitri": "Дмитрий"}


UK_PAIRS = {"denis": "denis_uk", "irina": "irina_uk", "dmitri": "dmitri_uk"}
VOICES.update(denis_uk="Денис", irina_uk="Ірина", dmitri_uk="Дмитро",
              mykyta="Микита", lada="Лада", tetiana="Тетяна")
SPEAKERS = {"mykyta": 1, "lada": 0, "tetiana": 2}
UK_NAMES = set(SPEAKERS) | set(UK_PAIRS.values())
_synthesis = Lock()
_active = {}


@functools.lru_cache(maxsize=1)
def _allocator_trim():
    # The production container uses glibc. Other platforms have no dependency
    # on this optional hook. Resolve it only on the first Linux synthesis.
    if sys.platform.startswith("linux"):
        import ctypes
        trim = getattr(ctypes.CDLL(None), "malloc_trim", None)
        if trim is not None:
            trim.argtypes = (ctypes.c_size_t,)
            trim.restype = ctypes.c_int
            return trim
    return None


def _release_buffers():
    trim = _allocator_trim()
    if trim is not None:
        trim(0)


def model(name):
    if name in SPEAKERS:
        return "uk_UA-ukrainian_tts-medium"
    return f"ru_RU-{name.removesuffix('_uk')}-medium"


# Match Ukrainian eSpeak output to the sounds learned by the three ru_RU
# speakers. Native Ukrainian models consume text directly and skip this step.
_UK_IPA = str.maketrans({"h": "ɡ", "ʎ": "ɭʲ", "l": "ɭ", "ɬ": "ʃ", "β": "v",
                         "a": "ɑ", "ɪ": "y", "ɛ": "e", "ː": "", "̪": ""})


def uk_symbols(phonemes):
    ipa = "".join(phonemes).replace("hˈaʎmuj", "haʎmˈuj").replace("hˈaʎmo", "haʎmˈo")
    ipa = ipa.replace("ɣβ", "xβ").replace("d̪βojˈɛ", "tβojˈɛ")
    return list(ipa.translate(_UK_IPA))


def synthesizer(key, ukrainian=False):
    # Hold at most one ONNX session under the N100 memory limit. Changing
    # speakers within the same model does not reload its weights.
    choice = (key, ukrainian)
    if choice not in _active:
        import json
        import onnxruntime as ort
        from piper_tts import PiperConfig, PiperVoice
        if _active:
            _active.clear()
            _release_buffers()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        # Each race update has a different phoneme count. Avoid keeping
        # high-water workspaces and allocation patterns across sentences.
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        path = f"/model/{key}.onnx"
        spec = json.loads(Path(path + ".json").read_text())
        if ukrainian and spec["phoneme_type"] == "espeak":
            spec["espeak"]["voice"] = "uk"
        config = PiperConfig.from_dict(spec)
        session = ort.InferenceSession(path, sess_options=options, providers=["CPUExecutionProvider"])
        if ukrainian and spec["phoneme_type"] == "espeak":
            class UkrainianVoice(PiperVoice):
                def phonemize(self, text):
                    import re
                    from uk_speech import ACUTE, align
                    result = []
                    for phrase in re.split(r"(?<=[.!?])\s+", text.strip()):
                        raw = phrase.replace(ACUTE, "").replace("'", "ʼ")
                        for p in super().phonemize(raw):
                            result.append(uk_symbols(align(phrase, p)))
                    return result

            _active[choice] = UkrainianVoice(session=session, config=config)
        else:
            _active[choice] = PiperVoice(session=session, config=config)
    return _active[choice]


def cue_name(name, key):
    # Keep earlier packs intact for rollback and never reuse their old stress.
    prefix = "uk35" if name in UK_NAMES else ""
    if re.fullmatch(r"in[0-9]+", key):
        prefix += "entry37"
    if re.fullmatch(r"gain|loss|(?:lost|plus|slower|faster)[0-9]+", key):
        prefix += "split391"
    return f"cue-{prefix}{key}.wav"


def installed():
    return [name for name in VOICES if name == "denis" or (
        os.name != "nt" and all(Path(f"/model/{model(name)}.{ext}").is_file()
                                for ext in ("onnx", "onnx.json")))]


class Speech:
    def __init__(self, name="denis"):
        if name not in VOICES:
            raise ValueError("Unknown voice")
        self.name = name
        self.lock = Lock()
        self.proc = None

    def send(self, text=None, play=False):
        with self.lock:
            if not self.proc or self.proc.poll() is not None:
                self.proc = subprocess.Popen(
                    [
                        "powershell.exe",
                        "-NoProfile",
                        "-File",
                        str(Path(__file__).with_name("voice.ps1")),
                    ],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            line = (
                b"stop"
                if text is None
                else (b"!" if play else b"+") + base64.b64encode(text.encode())
            )
            self.proc.stdin.write(line + b"\n")
            self.proc.stdin.flush()
            if text and not play:
                data = base64.b64decode(self.proc.stdout.readline())
                if not data.startswith(b"RIFF"):
                    raise RuntimeError("Windows TTS")
                return data

    @functools.lru_cache(maxsize=48)
    def wav(self, text):
        if os.name == "nt":
            return self.send(text)
        import io, wave, re
        from piper_tts import SynthesisConfig
        from num2words import num2words

        uk = self.name in UK_NAMES
        options = {}
        if uk:
            from uk_speech import prepare
            text = prepare(text, num2words)
            # Keep pedal clips compact. Give complete thoughts a short breath.
            options.update(noise_scale=.56, noise_w_scale=.52)
            if self.name not in SPEAKERS and re.search(r"[.!?]\s", text):
                options["sentence_silence"] = .095
        else:
            text = re.sub(r"\d+", lambda m: num2words(int(m[0]), lang="ru"), text)
        with _synthesis:
            try:
                buf = io.BytesIO()
                with wave.open(buf, "wb") as out:
                    synthesizer(model(self.name), uk).synthesize_wav(
                        text,
                        out,
                        syn_config=SynthesisConfig(
                            speaker_id=SPEAKERS.get(self.name),
                            length_scale=getattr(self, "scale", 0.93), **options
                        ),
                    )
                if "sentence_silence" in options and not hasattr(self, "scale"):
                    from uk_speech import pace_report
                    return pace_report(buf.getvalue())
                return buf.getvalue()
            finally:
                # Still inside the synthesis lock, on the existing executor.
                # Return free pages before a different client loads its model.
                _release_buffers()

    def close(self):
        if self.proc:
            self.proc.terminate()


if __name__ == "__main__":
    import json, wave, io, audioop

    speech = Speech()
    Path("audio").mkdir(exist_ok=True)
    for i, t in enumerate(
        [TEST] + json.loads(Path("phrases.json").read_text(encoding="utf-8-sig"))
    ):
        b = speech.wav(t)
        with wave.open(io.BytesIO(b)) as w:
            print(i, len(b), audioop.rms(w.readframes(w.getnframes()), 2))
        Path(f"audio/{i}.wav").write_bytes(b)
    speech.close()
