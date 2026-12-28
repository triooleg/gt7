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


def select(release, current):
    if release.get("draft", True) or release.get("prerelease", True):
        return None
    tag = release["tag_name"]
    if not tag.startswith("v") or version(tag[1:]) <= version(current):
        return None
    url = f"https://github.com/{REPO}/releases/download/{tag}/{EXE}"
    for item in release["assets"]:
        if item["name"] == EXE:
            digest = item.get("digest") or ""
            if (item["browser_download_url"] != url or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
                    or not 1024 < item["size"] < 1024**3):
                raise ValueError("Invalid installer metadata")
            return dict(version=tag[1:], url=url, sha=digest[7:], size=item["size"])
    return None


def latest(current):
    with urlopen(Request(LATEST, headers={"User-Agent": "ApexRadio/" + current}),
                 timeout=12, context=ssl.create_default_context()) as response:
        return select(json.loads(response.read(1024*1024)), current)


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
        return name.replace(folder / EXE)
    finally:
        name.unlink(missing_ok=True)
