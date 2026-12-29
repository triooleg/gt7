"""Install bundled, signed resources into private Android storage."""
import os
import sys
import hashlib
import shutil
from pathlib import Path
import zipfile

def extract(path, dest):
    src = Path(path)
    target = Path(dest)
    marker = target / ".release"
    sha = hashlib.sha256()
    with src.open('rb') as stream:
        for part in iter(lambda:stream.read(262144),b''):
            sha.update(part)
    if not marker.exists() or marker.read_text() != sha.hexdigest():
        work = target.with_suffix(".install")
        if work.exists():
            shutil.rmtree(work)
        with zipfile.ZipFile(src) as z:
            z.extractall(work)
        (work/".release").write_text(sha.hexdigest())
        if target.exists():
            shutil.rmtree(target)
        work.rename(target)
    src.unlink()
    return target

def start(path, root, data, bridge):
    extract(path,root)
    if root not in sys.path:
        sys.path.insert(0,root)
    import mobile_engine
    mobile_engine.start(root,data,18789,bridge)
