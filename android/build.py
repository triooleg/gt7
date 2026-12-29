"""Windows Android release build. See android/README.md for SDK and model setup."""
from pathlib import Path
import hashlib
import os
import secrets
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
sdk = root / "runtime/android"
os.chdir(root)
os.environ.update(ANDROID_HOME=str(sdk), ANDROID_SDK_ROOT=str(sdk), JAVA_HOME=str(sdk/"jdk"),
                  GRADLE_USER_HOME=str(sdk/"gradle-cache"), ANDROID_USER_HOME=str(sdk/"user"))
os.environ["PATH"] = str(sdk/"jdk/bin")+os.pathsep+os.environ["PATH"]

def run(*args):
    subprocess.run(args, check=True)

home = Path.home()/".apex-radio-signing"
home.mkdir(exist_ok=True)
key = home/"android.p12"
password = home/"android.pass"
if key.exists() != password.exists():
    raise SystemExit("Restore the matching signing key and password files first")
if not key.exists():
    with password.open("x", encoding="ascii") as f:
        f.write(secrets.token_urlsafe(32))
    run("keytool","-genkeypair","-keystore",key,"-storepass:file",password,"-keyalg","RSA","-keysize","3072",
        "-validity","10000","-alias","apex","-dname","CN=Apex Radio Android")
pkg = sdk/"nodepkg"
pkg.mkdir(exist_ok=True)
for name in ("package.json","package-lock.json"):
    shutil.copyfile(root/"discord-bot"/name,pkg/name)
run("npm.cmd","ci","--prefix",pkg,"--omit=optional","--ignore-scripts","--no-audit","--no-fund")
run("npm.cmd","install","--prefix",sdk/"tools","--ignore-scripts","--no-audit","--no-fund","esbuild@0.25.12")
run(sys.executable,"-B","android/stage.py")
run(sdk/"gradle-8.11.1/bin/gradle.bat","-p","android","--max-workers","3",":app:assembleRelease")
apk = root/"android/app/build/outputs/apk/release/app-release.apk"
run("java","-jar",sdk/"build-tools/35.0.0/lib/apksigner.jar","verify","--verbose",apk)
out = sdk/"ApexRadio.apk"
shutil.copyfile(apk,out)
print(out, hashlib.sha256(out.read_bytes()).hexdigest())
