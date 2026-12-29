import base64, subprocess, sys, os, shutil, functools, re, io, wave
from pathlib import Path
from threading import Lock

TEST = "Связь проверена. Гоночный инженер на связи."


VOICES = {"denis": "Денис", "irina": "Ирина", "dmitri": "Дмитрий"}


UK_PAIRS = {"denis": "denis_uk", "irina": "irina_uk", "dmitri": "dmitri_uk"}
VOICES.update(denis_uk="Денис", irina_uk="Ірина", dmitri_uk="Дмитро",
              mykyta="Микита", lada="Лада", tetiana="Тетяна")
SPEAKERS = {"mykyta": 1, "lada": 0, "tetiana": 2}
UK_NAMES = set(SPEAKERS) | set(UK_PAIRS.values())
EN_SPEAKERS = {"alex": 0, "sam": 1, "jordan": 2}
VOICES.update({name: name.title() for name in EN_SPEAKERS})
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
    if name in EN_SPEAKERS:
        return "en_US-libritts_r-medium"
    if name in SPEAKERS:
        return "uk_UA-ukrainian_tts-medium"
    return f"ru_RU-{name.removesuffix('_uk')}-medium"


def model_dir():
    return Path(os.environ.get("MODEL") or "/model")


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
        path = str(model_dir() / f"{key}.onnx")
        spec = json.loads(Path(path + ".json").read_text(encoding="utf-8"))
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


# Median duration ratio (Lada / speaker), measured on 35 matched GT7 cues.
# Dynamic messages and new corners may have no matching reference recording.
TEMPO = {"denis_uk": 1.022, "irina_uk": .953, "dmitri_uk": 1.109,
         "mykyta": .753, "tetiana": .890}


def _stretch(pcm, rate, size):
    """Waveform-similarity overlap-add. Keep the PCM clock and both ends."""
    import numpy as np  # Installed with Piper on the voice server.
    source = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
    hop = round(rate * .020)
    overlap = round(rate * .012)
    seek = round(rate * .006)
    output = np.empty(size, dtype=np.float32)
    output[:hop + overlap] = source[:hop + overlap]
    ramp = np.linspace(0, 1, overlap, dtype=np.float32)
    # For each 20-ms grain find the best continuation near the desired time.
    # Normalised correlation avoids favouring louder syllables.
    for dest in range(hop, size - overlap, hop):
        # Consume a sub-5 ms remainder in this grain so the last consonant
        # always has at least 5 ms of unblended original audio.
        final = size - dest <= hop + overlap + rate // 200
        width = size - dest if final else hop + overlap
        expected = round(dest * len(source) / size)
        first = max(0, min(expected - seek, len(source) - width))
        last = min(len(source) - width, expected + seek)
        tail = output[dest:dest + overlap]
        if final:
            start = len(source) - width
        else:
            block = source[first:last + overlap]
            power = np.cumsum(block * block, dtype=np.float64)
            energy = power[overlap - 1:].copy()
            energy[1:] -= power[:-overlap]
            scores = np.correlate(block, tail, mode="valid") / np.sqrt(energy + 1)
            start = first + int(scores.argmax())
        grain = source[start:start + width]
        tail += ramp * (grain[:overlap] - tail)
        output[dest + overlap:dest + width] = grain[overlap:]
        if final:
            break
    return output.astype("<i2").tobytes()


def tempo_wav(name, raw, reference=None):
    """Adjust delivery only. Pack files and the synthesizer cache stay original."""
    if name not in TEMPO:
        return raw
    try:
        with wave.open(io.BytesIO(raw)) as src:
            n, rate = src.getnframes(), src.getframerate()
            if (src.getnchannels() != 1 or src.getsampwidth() != 2
                    or rate < 8000 or not .15 * rate <= n <= 20 * rate):
                return raw
            pcm = src.readframes(n)
            if len(pcm) != n * 2:
                return raw
    except (wave.Error, EOFError):
        return raw
    ratio = reference * rate / n if reference else TEMPO[name]
    # Avoid excessive lengthening of a short call, particularly "Газ".
    size = round(n * max(.62, min(1.15, ratio)))
    if abs(size - n) < rate * .005:
        return raw
    try:
        samples = _stretch(pcm, rate, size)
    except ImportError:
        # The Windows development environment may not have Piper or NumPy.
        return raw
    buf = io.BytesIO()
    with wave.open(buf, "wb") as dst:
        dst.setparams((1, 2, rate, 0, "NONE", ""))
        dst.writeframes(samples)
    return buf.getvalue()


def _stamp(path):
    try:
        stat = path.stat()
        return stat.st_mtime_ns, stat.st_size
    except FileNotFoundError:
        return None


@functools.lru_cache(maxsize=96)
def _paced_cue(name, path, original_stamp, target, target_stamp):
    seconds = None
    if target_stamp:
        try:
            with wave.open(str(target), "rb") as ref:
                seconds = ref.getnframes() / ref.getframerate()
        except (OSError, EOFError, wave.Error):
            pass
    return tempo_wav(name, path.read_bytes(), seconds)


def installed():
    root = model_dir()
    return [name for name in VOICES if name == "denis" or (
        (os.name != "nt" or os.environ.get("MODEL")) and
        all((root / f"{model(name)}.{ext}").is_file() for ext in ("onnx", "onnx.json")))]


class Speech:
    def __init__(self, name="denis"):
        if name not in VOICES:
            raise ValueError("Unknown voice")
        self.name = name
        self.lock = Lock()
        self.proc = None

    def cue(self, path, key):
        if self.name not in TEMPO:
            return path.read_bytes()
        target = path.parent.parent / "lada" / cue_name("lada", key)
        return _paced_cue(self.name, path, _stamp(path), target, _stamp(target))

    def spoken(self, text):
        return tempo_wav(self.name, self.wav(text))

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
        if os.name == "nt" and not os.environ.get("MODEL"):
            return self.send(text)
        import io, wave, re
        from piper_tts import SynthesisConfig
        from num2words import num2words

        uk = self.name in UK_NAMES
        options = {}
        if self.name in EN_SPEAKERS:
            from english import translate
            text = translate(text)
            options.update(noise_scale=.5, noise_w_scale=.45)
        elif uk:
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
                            speaker_id=SPEAKERS.get(self.name, EN_SPEAKERS.get(self.name)),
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
