"""Android voice adapter. Run this file with the desktop Python to build offline clips."""
from pathlib import Path
import functools
import io
import sys
import wave

LANGUAGES = {name: lang for lang, names in (
    ("ru", ("denis", "irina", "dmitri")),
    ("uk", ("lada", "tetiana", "mykyta", "denis_uk", "irina_uk", "dmitri_uk")),
    ("en", ("alex", "jordan", "sam"))) for name in names}


def _pack():
    from adaptive import common_lines, WEATHER
    from radio import LINES
    return common_lines() | WEATHER | {
        name: LINES[name] for name in (
            "spotcheck", "tiplong", "tipshort", "tipsoft", "tipgradual", "fuelcritical", "box",
            "tipapex", "tipexitfocus", "tipgassmooth"
        )
    }


def build(output, existing=None):
    """Optional pre-rendered desktop cache must contain the same stock phrases."""
    import adaptive
    import speech
    output.mkdir(exist_ok=True, parents=True)
    for name, language in LANGUAGES.items():
        voice = speech.Speech(name)
        try:
            for key, text in (_pack() | {"test": speech.TEST}).items():
                path = output / f"{name}_pilot{key}.wav"
                prior = output / f"{language}_pilot{key}.wav"
                if name in ("denis","lada","alex") and prior.is_file():
                    path.write_bytes(prior.read_bytes())
                    continue
                if existing:
                    folder = existing if name == "denis" else existing / name
                    candidate = folder / speech.cue_name(name, key)
                    if candidate.is_file():
                        path.write_bytes(candidate.read_bytes())
                        continue
                voice.scale = .78 if language != "uk" else (
                    .80 if key in ("brake", "gas", "short", "soft", "release", "full", "quick", "lift") else .87)
                adaptive.render(voice, text, path)
        finally:
            voice.wav.cache_clear()
            voice.close()
        print(language, len(_pack()), "stock clips", flush=True)


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[5]
    sys.path.insert(0, str(root))
    build(root / "runtime/android/prompts", Path(sys.argv[1]) if len(sys.argv) == 2 else None)

def _read_wav(path):
    """Normalize little-endian PCM output for personal.trim and Web Audio."""
    import array
    with wave.open(str(path), "rb") as src:
        rate, channels, width = src.getframerate(), src.getnchannels(), src.getsampwidth()
        if not 8000 <= rate <= 96000 or channels not in (1, 2) or width not in (1, 2):
            raise ValueError("Unsupported Android voice")
        samples = src.readframes(src.getnframes())
    pcm = (array.array("h", samples) if width == 2 else
           array.array("h", ((b - 128) << 8 for b in samples)))
    if channels == 2:
        pcm = array.array("h", ((a + b) // 2 for a, b in zip(pcm[::2], pcm[1::2])))
    if not pcm or max(map(abs, pcm)) <= 180:
        raise ValueError("Empty Android voice")
    result = io.BytesIO()
    with wave.open(result, "wb") as out:
        out.setparams((1, 2, rate, len(pcm), "NONE", "not compressed"))
        out.writeframes(pcm.tobytes())
    return result.getvalue()


def install(root, data, bridge):
    """Install before importing server. Keep repeated starts independent of previous bridges."""
    import speech
    import english
    import ukrainian
    from aiohttp import web

    assets = Path(root) / "prompts"
    destination = Path(data) / "sugo107376"
    lines = _pack()
    keys = {text: "pilot" + key for key, text in lines.items()}
    keys[speech.TEST] = "pilottest"
    for name, language in LANGUAGES.items():
        folder = destination if name == "denis" else destination / name
        folder.mkdir(exist_ok=True, parents=True)
        for key in lines:
            source = assets / f"{name}_pilot{key}.wav"
            target = folder / speech.cue_name(name, key)
            if source.is_file() and (not target.is_file() or source.stat().st_size != target.stat().st_size):
                temp = target.with_suffix(".part")
                temp.write_bytes(source.read_bytes())
                temp.replace(target)

    class MobileVoice:
        def __init__(self, name="denis"):
            self.name = name
            self.language = LANGUAGES[name]

        @functools.lru_cache(maxsize=32)
        def wav(self, original):
            key = keys.get(original)
            if key:
                path = assets / f"{self.name}_{key}.wav"
                if path.is_file():
                    return path.read_bytes()
            text = original
            if self.language == "uk":
                text = ukrainian.translate(text)
            elif self.language == "en":
                text = english.translate(text)
            filename = bridge.speak(self.language, text)
            if not filename:
                # Never fill a missing corner or lap result with an unrelated phrase.
                raise web.HTTPServiceUnavailable(reason="Offline voice unavailable")
            path = Path(str(filename))
            try:
                return _read_wav(path)
            except (OSError, EOFError, ValueError, wave.Error):
                raise web.HTTPServiceUnavailable(reason="Invalid offline voice") from None
            finally:
                path.unlink(missing_ok=True)

        def spoken(self, text):
            return self.wav(text)

        def close(self):
            self.wav.cache_clear()

    speech.Speech = MobileVoice
    speech.installed = lambda: list(LANGUAGES)
    # A restarted service may reuse the same Python interpreter.
    if "server" in sys.modules:
        server = sys.modules["server"]
        server.Speech = MobileVoice
        server.installed = speech.installed
        server.UK_PAIRS = speech.UK_PAIRS
