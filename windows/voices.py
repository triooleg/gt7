"""First-run Piper setup. Voice weights stay outside the installer."""
import argparse
import hashlib
import http.client
import os
from pathlib import Path
import sys
import tempfile
import time
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://huggingface.co/rhasspy/piper-voices"
PACKS = {
    "en_US-libritts_r-medium": ("en/en_US/libritts_r/medium", "LibriTTS-R, CC BY 4.0, openslr.org/141"),
    "ru_RU-denis-medium": ("ru/ru_RU/denis/medium", "CC0"),
    "ru_RU-irina-medium": ("ru/ru_RU/irina/medium", "Unknown"),
    "ru_RU-dmitri-medium": ("ru/ru_RU/dmitri/medium", "CC0"),
    "uk_UA-ukrainian_tts-medium": ("uk/uk_UA/ukrainian_tts/medium", "CC0"),
}


def manifest(path):
    files = {}
    for line in path.read_text(encoding="ascii").splitlines():
        if not line.strip():
            continue
        digest, name = line.split()
        if len(digest) != 64 or not all(c in "0123456789abcdef" for c in digest) or name in files:
            raise ValueError("Invalid model checksum")
        files[name] = digest
    expected = {f"model/{key}.{ext}" for key in PACKS for ext in ("onnx", "onnx.json")}
    if set(files) != expected:
        raise ValueError("Incomplete model list")
    return {name[6:]: digest for name, digest in files.items()}


def fetch(path, url, digest):
    if path.is_file():
        checksum = hashlib.sha256()
        with path.open("rb") as current:
            for chunk in iter(lambda: current.read(1024 * 1024), b""):
                checksum.update(chunk)
        if checksum.hexdigest() == digest:
            return
    checksum = hashlib.sha256()
    temp = tempfile.NamedTemporaryFile(dir=path.parent, suffix=".part", delete=False)
    partial = Path(temp.name)
    try:
        with temp, urlopen(url, timeout=45) as incoming:
            limit = 128 * 1024 * 1024 if path.suffix == ".onnx" else 4 * 1024 * 1024
            while chunk := incoming.read(1024 * 1024):
                limit -= len(chunk)
                if limit < 0:
                    raise ValueError("Invalid model size")
                temp.write(chunk)
                checksum.update(chunk)
        if checksum.hexdigest() != digest:
            raise OSError("Model checksum mismatch")
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)


def download(folder):
    files = manifest(ROOT / "deploy" / "checksums")
    folder.mkdir(parents=True, exist_ok=True)
    notices = ["Piper voice sources. Dataset licenses as reported by the upstream model cards."]
    for key, (source, license_name) in PACKS.items():
        notices.append(f"{key} ({license_name}) {ORIGIN}/blob/main/{source}/MODEL_CARD")
    (folder / "SOURCES.txt").write_text("\n".join(notices) + "\n", encoding="utf-8")
    for i, (name, digest) in enumerate(files.items(), 1):
        source = PACKS[name.split(".", 1)[0]][0]
        print(f"{i}/{len(files)} {name}", flush=True)
        for retry in range(3):
            try:
                fetch(folder / name, f"{ORIGIN}/resolve/main/{source}/{name}", digest)
                break
            except (OSError, http.client.HTTPException):
                if retry == 2:
                    raise RuntimeError(f"Cannot download or verify {name}") from None
                time.sleep(2 ** retry)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download-only", action="store_true")
    options = parser.parse_args()
    if not os.environ.get("MODEL") or not (options.download_only or os.environ.get("DATA")):
        parser.error("Set MODEL and DATA to writable user directories")
    download(Path(os.environ["MODEL"]))
    if not options.download_only:
        sys.path.insert(0, str(ROOT))
        from prepare_voices import prepare
        prepare(Path(os.environ["DATA"]) / "sugo107376")


if __name__ == "__main__":
    main()
