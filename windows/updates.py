"""Stable GitHub Releases only. The user initiates every upgrade."""
import hashlib
import json
import re
import ssl
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen, Request

REPO = "triooleg/gt7"
LATEST = f"https://api.github.com/repos/{REPO}/releases/latest"
EXE = "ApexRadioSetup.exe"


def version(value):
    if not re.fullmatch(r"(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})", value):
        raise ValueError("Invalid release")
    return tuple(map(int, value.split(".")))


def runtime_id(root):
    """Return the runtime fingerprint only if every reusable file is intact."""
    try:
        manifest = (root / "windows/runtime.sha256").read_bytes()
        if not manifest:
            return None
        root = root.resolve()
        for row in manifest.decode("utf8").splitlines():
            expected, rel = row.split(" ", 1)
            path = root / rel
            if not path.resolve().is_relative_to(root) or path.is_symlink():
                return None
            with path.open("rb") as stream:
                digest = hashlib.sha256()
                while block := stream.read(1024*1024):
                    digest.update(block)
            if digest.hexdigest() != expected:
                return None
        return hashlib.sha256(manifest).hexdigest()
    except (ValueError, OSError, RuntimeError):
        return None


def select(release, current, root=None):
    if release.get("draft", True) or release.get("prerelease", True):
        return None
    tag = release["tag_name"]
    if not tag.startswith("v") or version(tag[1:]) <= version(current):
        return None
    assets = {item["name"]: item for item in release["assets"]}
    if EXE not in assets:
        return None
    choices = [EXE]
    if root and any(name.startswith("ApexRadioUpdate-") for name in assets):
        fingerprint = runtime_id(root)
        if fingerprint:
            choices.insert(0, f"ApexRadioUpdate-{fingerprint}.exe")
    for name in choices:
        if name in assets:
            item = assets[name]
            url = f"https://github.com/{REPO}/releases/download/{tag}/{name}"
            digest = item.get("digest") or ""
            if (item["browser_download_url"] != url or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
                    or not 1024 < item["size"] < 1024**3):
                raise ValueError("Invalid installer metadata")
            return dict(version=tag[1:], url=url, sha=digest[7:], size=item["size"],
                        compact=name != EXE)
    return None


def latest(current, root=None):
    with urlopen(Request(LATEST, headers={"User-Agent": "ApexRadio/" + current}),
                 timeout=12, context=ssl.create_default_context()) as response:
        return select(json.loads(response.read(1024*1024)), current, root)


def download(info, folder):
    folder.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=folder, suffix=".partial", delete=False)
    name = Path(tmp.name)
    try:
        with tmp, urlopen(info["url"], timeout=60) as source:
            if urlsplit(source.geturl()).scheme != "https":
                raise ValueError("HTTPS required")
            digest = hashlib.sha256()
            while block := source.read(1024*1024):
                if tmp.tell() + len(block) > info["size"]:
                    raise ValueError("Oversized download")
                digest.update(block)
                tmp.write(block)
            if tmp.tell() != info["size"] or digest.hexdigest() != info["sha"]:
                raise ValueError("Invalid SHA256")
        return name.replace(folder / ("ApexRadioUpdate.exe" if info.get("compact") else EXE))
    finally:
        name.unlink(missing_ok=True)
