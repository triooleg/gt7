"""Build the Windows x64 installer using the .NET Framework compiler and staged runtimes."""

import hashlib
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
WIN = ROOT / "windows"
NATIVE = ROOT / "runtime/native"
PYTHON = NATIVE / "py"
DISCORD = ROOT / "runtime/native-discord"
CSC = Path(os.environ.get("WINDIR", "C:/Windows")) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
PTH = "python312.zip\n.\n../.\n../windows\nLib/site-packages\nimport site\n"
EXE = "ApexRadioSetup.exe"
APP_FILES = ("ApexRadio.exe", "Uninstall.exe", "app.ico", "available.ico")
REFERENCES = ("System.Windows.Forms", "System.Drawing", "System.Web.Extensions", "System.IO.Compression")


def compile_exe(out, source, *extra):
    subprocess.run([CSC, "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
                    "/out:" + str(out), *("/r:" + asm + ".dll" for asm in REFERENCES),
                    *extra, source], cwd=ROOT, check=True)


# Compile multi-resolution Windows icon resources from the same shipped PWA logo.
ICON_SOURCE = r"""
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

class Icons {
    static void Write(Image logo, string path, bool update) {
        int[] sizes = { 16, 20, 24, 32, 40, 48, 64, 128, 256 };
        using (BinaryWriter writer = new BinaryWriter(File.Create(path))) {
            writer.Write((ushort)0);
            writer.Write((ushort)1);
            writer.Write((ushort)sizes.Length);
            int offset = 6 + sizes.Length * 16;
            foreach (int n in sizes) {
                using (var frame = new Bitmap(n, n, PixelFormat.Format32bppArgb))
                using (var data = new MemoryStream()) {
                    using (Graphics g = Graphics.FromImage(frame)) {
                        g.SmoothingMode = SmoothingMode.AntiAlias;
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.DrawImage(logo, 0, 0, n, n);
                        if (update) {
                            g.FillEllipse(Brushes.Black, n*.53f, 0, n*.47f, n*.47f);
                            g.FillEllipse(Brushes.Red, n*.58f, n*.05f, n*.37f, n*.37f);
                        }
                    }
                    frame.Save(data, ImageFormat.Png);
                    writer.Write((byte)(n % 256));
                    writer.Write((byte)(n % 256));
                    writer.Write((ushort)0);
                    writer.Write((ushort)1);
                    writer.Write((ushort)32);
                    writer.Write((int)data.Length);
                    writer.Write(offset);
                    long next = writer.BaseStream.Position;
                    writer.BaseStream.Position = offset;
                    writer.Write(data.ToArray());
                    offset += (int)data.Length;
                    writer.BaseStream.Position = next;
                }
            }
        }
    }
    static void Main(string[] args) {
        using (Image logo = Image.FromFile(args[0])) {
            Write(logo, args[1], false);
            Write(logo, args[2], true);
        }
    }
}
"""


def binaries(work, version):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Expected X.Y.Z in VERSION")
    info = work / "Version.cs"
    info.write_text(f'''using System.Reflection;
[assembly: AssemblyVersion("{version}.0")]
[assembly: AssemblyFileVersion("{version}.0")]
[assembly: AssemblyInformationalVersion("{version}")]
[assembly: AssemblyProduct("Apex Radio")]
''', encoding="utf-8")
    src = work / "Icons.cs"
    src.write_text(ICON_SOURCE, encoding="utf-8")
    compile_exe(work / "Icons.exe", src)
    compile_args = (info, WIN / "UiLanguage.cs", "/win32icon:" + str(work / "app.ico"))
    subprocess.run([work / "Icons.exe", ROOT / "web/icon-512.png", work / "app.ico",
                    work / "available.ico"], check=True)
    compile_exe(work / "ApexRadio.exe", WIN / "Apex.cs", *compile_args)
    compile_exe(work / "Uninstall.exe", WIN / "Setup.cs", *compile_args)
    return compile_args


def staged_files(base):
    for file in sorted(base.rglob("*")):
        if file.is_symlink() or file.resolve() != file.absolute():
            raise ValueError("Links are not supported in staged runtimes")
        if not file.is_file():
            continue
        rel = file.relative_to(base)
        parts = rel.parts
        if "__pycache__" in parts or file.suffix.lower() in {".pyc", ".pyo", ".pth", "._pth", ".onnx"}:
            continue
        if base == PYTHON:
            if parts[:2] == ("Lib", "site-packages") and len(parts) >= 3:
                package = parts[2]
                if package in {"pip", "setuptools", "_distutils_hack", "distutils", "wheel", "bin"} or \
                        re.fullmatch(r"(pip|setuptools|wheel)-.*\.dist-info", package):
                    continue
        elif base == DISCORD:
            if file.name.endswith((".map", ".d.ts")) or file.name == ".package-lock.json":
                continue
            if "node_modules" not in parts and rel.as_posix() not in {
                "package.json", "package-lock.json", "node.exe", "LICENSE-NODE.txt",
                "bot.cjs", "live.cjs", "windows.cjs", "runner/package.json", "runner/package-lock.json",
                "runner/runner.cjs", "runner/tap.cjs",
            }:
                raise ValueError("Unexpected Discord runtime file")
        if (file.name.startswith(".env") or file.name in {"direct_url.json", ".npmrc", "pin"}
                or file.suffix.lower() in {".dpapi", ".pem", ".key", ".sqlite", ".db", ".mp3", ".log"}):
            raise ValueError("Unexpected local data in staged runtime")
        yield file, rel.as_posix()


def project_files():
    names = subprocess.check_output(["git", "ls-files", "-z", "--", "*.py", "web"], cwd=ROOT)
    for name in names.decode("utf-8").split("\0"):
        if name.startswith("web/") or ("/" not in name and name.endswith(".py") and not name.startswith("test")):
            yield name
    yield from ("VERSION", "LICENSE", "cars.json", "CARS_NOTICE.md", "deploy/checksums", "deploy/local_tls.py")
    for name in ("desktop.py", "discovery.py", "host.py", "listen.py", "relay.py", "updates.py", "voices.py"):
        yield "windows/" + name
    yield "windows/ai_http.py"
    for module in sorted((WIN / "ai").glob("*.py")):
        yield "windows/ai/" + module.name


def package(work, payload):
    reuse = {}
    with zipfile.ZipFile(payload, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=5) as archive:
        for name in APP_FILES:
            archive.write(work / name, name)
        for name in project_files():
            path = ROOT / name
            if path.resolve() != path:
                raise ValueError("Unexpected link in project files")
            archive.write(path, name)
        for folder, dest in ((PYTHON, "py/"), (DISCORD, "discord-bot/")):
            for source, rel in staged_files(folder):
                # Staged dependencies can outlive a change to our relay code.
                if folder == DISCORD and rel in {"bot.cjs", "live.cjs", "windows.cjs",
                                                 "runner/runner.cjs", "runner/tap.cjs"}:
                    source = ROOT / "discord-bot" / rel
                archive.write(source, dest + rel)
                if folder == PYTHON or rel == "node.exe" or rel.startswith("node_modules/") or rel.startswith("runner/node_modules/"):
                    reuse[dest + rel] = hashlib.sha256(source.read_bytes()).hexdigest()
        manifest = "".join(f"{digest} {name}\n" for name, digest in sorted(reuse.items())).encode()
        archive.writestr("windows/runtime.sha256", manifest)
        archive.writestr("py/python312._pth", PTH)
        names = archive.namelist()
        if len(set(n.casefold() for n in names)) != len(names):
            raise ValueError("Case-insensitive filename collision")
        for name in ("py/python.exe", "py/pythonw.exe", "py/python312.zip", "py/python312.dll", "server.py",
                     "discord-bot/node.exe", "discord-bot/windows.cjs", "discord-bot/runner/runner.cjs"):
            archive.getinfo(name)
        print("Packaged", len(names), "files, longest relative path", max(map(len, names)))
    with zipfile.ZipFile(payload) as archive:
        if archive.testzip() is not None:
            raise ValueError("ZIP integrity check failed")
        # Include everything except verified, reusable runtime dependencies.
        with zipfile.ZipFile(work / "update.zip", "w", zipfile.ZIP_DEFLATED) as small:
            for name in archive.namelist():
                if name not in reuse:
                    small.writestr(name, archive.read(name))
    return "ApexRadioUpdate-" + hashlib.sha256(manifest).hexdigest() + ".exe"


def main():
    if not CSC.is_file() or not PYTHON.is_dir() or not (DISCORD / "runner/node_modules").is_dir():
        raise RuntimeError("Requires .NET Framework, runtime/native/py and windows/build_relay.py staging")
    version = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    with tempfile.TemporaryDirectory(dir=NATIVE) as folder:
        work = Path(folder)
        payload = work / "payload.zip"
        compile_args = binaries(work, version)
        compact = package(work, payload)
        compile_exe(work / compact, WIN / "Setup.cs", *compile_args, "/define:COMPACT",
                    "/resource:" + str(work / "update.zip") + ",payload.zip")
        compile_exe(work / EXE, WIN / "Setup.cs", *compile_args, "/resource:" + str(payload) + ",payload.zip")
        (work / compact).replace(NATIVE / compact)
        (NATIVE / "update-name.txt").write_text(compact, "ascii")
        print(compact, (NATIVE / compact).stat().st_size)
        (work / EXE).replace(NATIVE / EXE)
    digest = hashlib.sha256()
    with (NATIVE / EXE).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    (NATIVE / (EXE + ".sha256")).write_text(digest.hexdigest() + "  " + EXE + "\n", encoding="ascii")
    print(EXE, version, digest.hexdigest())


if __name__ == "__main__":
    main()
