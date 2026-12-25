import base64, subprocess, sys, os, shutil, functools
from pathlib import Path
from threading import Lock

TEST = "Связь проверена. Гоночный инженер на связи."


VOICES = {"denis": "Денис", "irina": "Ирина", "dmitri": "Дмитрий"}


def installed():
    return [name for name in VOICES if name == "denis" or (
        os.name != "nt" and all(Path(f"/model/ru_RU-{name}-medium.{ext}").is_file()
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
        from piper_tts import PiperVoice, SynthesisConfig
        from num2words import num2words

        with self.lock:
            if not hasattr(self, "voice"):
                self.voice = PiperVoice.load(f"/model/ru_RU-{self.name}-medium.onnx")
            text = re.sub(r"\d+", lambda m: num2words(int(m[0]), lang="ru"), text)
            buf = io.BytesIO()
            with wave.open(buf, "wb") as out:
                self.voice.synthesize_wav(
                    text,
                    out,
                    syn_config=SynthesisConfig(
                        length_scale=getattr(self, "scale", 0.93)
                    ),
                )
            return buf.getvalue()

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
