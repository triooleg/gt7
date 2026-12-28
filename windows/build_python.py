"""Create the redistributable Python tree for build.py on an x64 Windows builder."""
from hashlib import sha256
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "runtime/native"
PYTHON = "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip"
SHA = "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3"


def main():
    BASE.mkdir(exist_ok=True, parents=True)
    target = BASE / "py"
    if target.exists():
        raise SystemExit("Choose a clean checkout or move runtime/native/py before rebuilding.")
    with tempfile.TemporaryDirectory(dir=BASE) as temp:
        folder = Path(temp)
        archive = folder / "python.zip"
        with urlopen(PYTHON, timeout=120) as source, archive.open("wb") as out:
            shutil.copyfileobj(source, out)
        if sha256(archive.read_bytes()).hexdigest() != SHA:
            raise ValueError("Wrong embedded python digest")
        stage = folder / "py"
        with ZipFile(archive) as package:
            package.extractall(stage)
        (stage / "python312._pth").write_text(
            "python312.zip\n.\n../.\n../windows\nLib/site-packages\nimport site\n", "ascii")
        libs = str(stage / "Lib/site-packages")
        subprocess.run([sys.executable, "-m", "pip", "install", "--target", libs,
                        "pip==26.3.1", "setuptools==84.2.1", "wheel==0.48.0"], check=True)
        subprocess.run([stage / "python.exe", "-m", "pip", "install", "--no-build-isolation",
                        "--only-binary=:all:", "--no-binary=docopt", "--target", libs,
                        "-r", ROOT / "windows/requirements.lock"], check=True)
        stage.rename(target)


if __name__ == "__main__":
    main()
