"""Build a private credential-free staging folder with the native Discord relay."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "discord-bot"
STAGE = ROOT / "runtime/native-discord"
NODE = "24.16.0"


def artifact(path, source, digest):
    if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        with urlopen(source, timeout=90) as response:
            path.write_bytes(response.read())
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise RuntimeError("Incorrect SHA-256 for " + path.name)


def build():
    npm = shutil.which("npm.cmd")
    if not npm:
        raise RuntimeError("Build machine requires npm")
    STAGE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=STAGE.parent) as folder:
        target = Path(folder)
        artifact(target / "node.exe", f"https://nodejs.org/dist/v{NODE}/win-x64/node.exe",
                 "b3094d0b49f9ad602262a9921551737bb97637c05dd357a06ae98188d7290aa3")
        artifact(target / "LICENSE-NODE.txt", f"https://raw.githubusercontent.com/nodejs/node/v{NODE}/LICENSE",
                 "4573185d56580da2b890ba34a85a409257640f1c5632eade4300137266194d18")
        for sub, names in (("", ("bot.cjs", "live.cjs", "windows.cjs")), ("runner", ("runner.cjs", "tap.cjs"))):
            (target / sub).mkdir(exist_ok=True)
            for name in (*names, "package.json", "package-lock.json"):
                shutil.copyfile(SOURCE / sub / name, target / sub / name)
            subprocess.run([npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=target / sub, check=True)
        subprocess.run([target / "node.exe", "-e", "require('./windows.cjs'); require('@snazzah/davey')"],
                       cwd=target, check=True)
        if STAGE.exists():
            if STAGE.resolve() != ROOT / "runtime/native-discord" or not (STAGE / "LICENSE-NODE.txt").is_file():
                raise RuntimeError("Unexpected stage directory")
            shutil.rmtree(STAGE)
        target.rename(STAGE)


if __name__ == "__main__":
    build()
