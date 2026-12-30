"""Low-priority, offline worker. Its only network action is an explicit package install."""
import hashlib
import os
from pathlib import Path
import shutil
import sys
from urllib.request import urlopen
from zipfile import ZipFile

from .catalog import BUNDLES

VOCABULARY = {
    "en": "Race engineer, brake, driving line, throttle, corner, pit stop, fuel, laps, tyres, pace, summary.",
    "uk": "Інженер, гальмо, газ, поворот, піт-стоп, пальне, коло, шини, темп падає, повне зведення, позиція, швидкість.",
    "ru": "Инженер, тормоз, газ, поворот, пит-стоп, топливо, круг, шины, падает, темп, сводка, позиция, скорость.",
}


def download(url, size, expected, path):
    digest = hashlib.sha256()
    with urlopen(url, timeout=40) as source, path.open("xb") as dest:
        if not source.url.startswith("https://"):
            raise ValueError("Insecure redirect")
        while chunk := source.read(256 * 1024):
            size -= len(chunk)
            if size < 0:
                raise ValueError("Oversized file")
            digest.update(chunk)
            dest.write(chunk)
    if size or digest.hexdigest() != expected:
        raise ValueError("Package mismatch")


def unpack(path, folder):
    with ZipFile(path) as package:
        for item in package.infolist():
            if item.is_dir():
                continue
            target = folder / item.filename.split(".data/platlib/")[-1]
            if not target.resolve().is_relative_to(folder.resolve()):
                raise ValueError("Unexpected package path")
            target.parent.mkdir(parents=True, exist_ok=True)
            with package.open(item) as source, target.open("xb") as dest:
                shutil.copyfileobj(source, dest)
    path.unlink()


def verify(folder, expected):
    digest = hashlib.sha256()
    for name in sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()):
        sha = hashlib.sha256()
        with (folder / name).open("rb") as stream:
            while chunk := stream.read(256 * 1024):
                sha.update(chunk)
        digest.update(f"{name} {sha.hexdigest()}\n".encode())
    return digest.hexdigest() == expected


def setup(engine, folder, install):
    files, expected = BUNDLES[engine]
    if folder.is_dir() and verify(folder, expected):
        return
    if not install:
        raise ValueError("Missing or damaged package")
    stage = folder.with_suffix(".partial")
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    for url, size, sha in files:
        path = stage / url.rsplit("/", 1)[1]
        download(url, size, sha, path)
        if path.suffix == ".whl":
            unpack(path, stage)
    if not verify(stage, expected):
        raise ValueError("Invalid unpacked package")
    if folder.exists():
        shutil.rmtree(folder)
    stage.rename(folder)


def decoder(engine, folder):
    os.environ.update(OMP_NUM_THREADS="2", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1",
                      HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false")
    sys.path.insert(0, str(folder))
    if engine == "faster-whisper":
        import numpy as np
        from faster_whisper import WhisperModel
        model = WhisperModel(str(folder), device="cpu", compute_type="int8", cpu_threads=2,
                             num_workers=1, local_files_only=True)

        def decode(samples, lang):
            # Add context around a push-to-talk clip without waiting for more microphone input.
            segments, _ = model.transcribe(np.pad(samples, (2400, 4000)), language=lang, beam_size=1,
                                           temperature=0, initial_prompt=VOCABULARY[lang],
                                           max_new_tokens=40, condition_on_previous_text=False,
                                           without_timestamps=True)
            return " ".join(s.text for s in segments if s.no_speech_prob < 0.65 and s.avg_logprob > -1.2)
    else:
        from pywhispercpp.model import Model
        # At 50 encoder frames/s the entire six-second clip fits in this context.
        model = Model(str(folder / "ggml-tiny.bin"), audio_ctx=350, n_threads=2, print_progress=False,
                      print_timestamps=False, no_context=True, single_segment=True, no_timestamps=True,
                      context_params={"use_gpu": False}, temperature_inc=0.0, max_tokens=40)

        def decode(samples, lang):
            segments = model.transcribe(samples, language=lang, initial_prompt=VOCABULARY[lang],
                                        extract_probability=True)
            return " ".join(s.text for s in segments if s.probability >= 0.32)
    return decode


def main():
    engine, root, mode = sys.argv[1:]
    folder = Path(root)
    setup(engine, folder, mode == "install")
    decode = decoder(engine, folder)
    import numpy as np
    decode(np.zeros(16000, dtype=np.float32), "en")
    output = sys.stdout.buffer
    output.write(b"ready\n")
    output.flush()
    while header := sys.stdin.buffer.read(6):
        size = int.from_bytes(header[2:], "little")
        if not 9600 <= size <= 192000 or size % 2:
            break
        pcm = sys.stdin.buffer.read(size)
        if len(pcm) != size:
            break
        samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
        text = ""
        # Reject stationary noise and silence before asking a generative decoder.
        blocks = samples[:size // 640 * 320].reshape(-1, 320)
        floor, peak = np.percentile(np.std(blocks, axis=1), (15, 95))
        if peak > max(0.003, floor * 1.5):
            text = decode(samples, header[:2].decode("ascii"))
        output.write((" ".join(text.split())[:180] + "\n").encode())
        output.flush()
        del pcm, samples, blocks, text


if __name__ == "__main__":
    main()
