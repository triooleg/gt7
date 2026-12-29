"""Prepare offline voice assets in DATA/wake. No runtime access to the Internet."""
import argparse
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil
import tarfile
import zipfile

MODELS = {
    "en": ("vosk-model-small-en-us-0.15", "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498"),
    "ru": ("vosk-model-small-ru-0.22", "961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4"),
    "uk": ("vosk-model-small-uk-v3-nano", "d6b50be0a2d20f891720f3a83c98290bb2d396fd666142dbf716e8ad302f8233"),
}
ENGINE = "29504515526e974f4cb053cf08811c4de5fb2a74007c0a5a957db50eaa8d5d0c"


def checked(path, expected):
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f"Проверьте версию и целостность {path.name}")
    return path


def prepare(source, data):
    dest = data / "wake"
    dest.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest) as temp:
        out = Path(temp)
        library = checked(source / "node_modules/vosk-browser/dist/vosk.js", ENGINE)
        shutil.copyfile(library, out / "vosk.js")
        for lang, (name, digest) in MODELS.items():
            if lang == "en" and not (source / (name + ".zip")).exists():
                continue  # Existing two-language offline installations.
            archive = checked(source / (name + ".zip"), digest)
            with zipfile.ZipFile(archive) as z, tarfile.open(out / (lang + ".tar.gz"), "w:gz", compresslevel=3) as tar:
                # Explicit parent directories are required by the WASM filesystem.
                for entry in sorted(z.namelist()):
                    if not entry.startswith(name + "/") or ".." in entry:
                        raise ValueError("Некорректное имя")
                    info = tarfile.TarInfo("model/" + entry.split("/", 1)[1])
                    if entry.endswith("/"):
                        info.type, info.mode = tarfile.DIRTYPE, 0o755
                        tar.addfile(info)
                    else:
                        info.size = z.getinfo(entry).file_size
                        with z.open(entry) as stream:
                            tar.addfile(info, stream)
        for asset in out.iterdir():
            asset.replace(dest / asset.name)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("data", type=Path)
    args = cli.parse_args()
    prepare(args.source, args.data)
