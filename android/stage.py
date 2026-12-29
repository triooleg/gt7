"""Assemble only reviewed assets. Keep SDK, dependency cache and signing material outside Git."""
import base64
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import urllib.request
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sdk = Path(os.environ.get("ANDROID_HOME",root/"runtime/android"))
stage = sdk/"bundle"
lib = root/"runtime/native/py/Lib/site-packages"
node = sdk/"nodepkg"
assets = stage/"assets"
assets.mkdir(parents=True,exist_ok=True)
res = stage/"res/drawable-nodpi"
res.mkdir(parents=True,exist_ok=True)
shutil.copyfile(root/"web/icon-192.png",res/"apex.png")
prompts = sdk/"prompts"
raw = stage/"res/raw"
raw.mkdir(parents=True,exist_ok=True)
for lang in ("uk","ru","en"):
    for cue in ("brake","gas","full","learn","test"):
        f = prompts/f"{lang}_{cue}.wav"
        shutil.copyfile(f,raw/f.name)

def checked(name,url,algorithm,expected):
    file = sdk/name
    if not file.exists():
        urllib.request.urlretrieve(url,file)
    if hashlib.new(algorithm,file.read_bytes()).digest()!=expected:
        raise ValueError("Unexpected artifact: "+name)
    return file

archive = checked("node.zip","https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v18.20.4/nodejs-mobile-v18.20.4-android.zip",
                  "sha256",bytes.fromhex("bd7321eaa1a7602fbe0bb87302df2d79d87835cf4363fbdd17c350dbb485c2af"))
shutil.copyfile(checked("node-LICENSE.txt","https://raw.githubusercontent.com/nodejs-mobile/nodejs-mobile/v18.20.4/LICENSE",
                         "sha256",bytes.fromhex("66233b87054d6bca9b0c2f23b027bb2caf1ebd961a6f981616d098dade33af34")),assets/"node-LICENSE.txt")
checked("bc.jar","https://repo.maven.apache.org/maven2/org/bouncycastle/bcprov-jdk18on/1.80/bcprov-jdk18on-1.80.jar",
        "sha256",bytes.fromhex("e8ad209f8c58d291a37ca9750e9e9fac60596956c983e49dd8282381dd8b3249"))
(assets/"bc-LICENSE.txt").write_bytes(subprocess.check_output(["java","-cp",sdk/"bc.jar","org.bouncycastle.LICENSE"]))
packages = json.loads((root/"discord-bot/package-lock.json").read_text())["packages"]
with zipfile.ZipFile(archive) as z:
    for abi,cpu in (("arm64-v8a","arm64"),("armeabi-v7a","arm-eabi"),("x86_64",None)):
        dest = stage/"jni"/abi
        dest.mkdir(parents=True,exist_ok=True)
        (dest/"libnode.so").write_bytes(z.read("bin/"+abi+"/libnode.so"))
        hashes={"arm64-v8a":"811547210b01eefb0fb850fd35bd27b53a00a76b9466b8c03e049b7e8175004b",
                "armeabi-v7a":"7082afa716eb1960852d432a73c90f40b017fbd83de7c427760a29f60b6169cc",
                "x86_64":"dd56e48a66d08e352a1aacb6e3e9ff50788ae1b140b30bbd33d8bbb6854390c4"}
        url="https://chaquo.com/pypi-13.1/chaquopy-libcxx/chaquopy_libcxx-180000-0-py3-none-android_24_"+abi.replace("-","_")+".whl"
        with zipfile.ZipFile(checked(abi+".whl",url,"sha256",bytes.fromhex(hashes[abi]))) as runtime:
            (dest/"libc++_shared.so").write_bytes(runtime.read("chaquopy/lib/libc++_shared.so"))
            (assets/"libcxx-LICENSE.txt").write_bytes(runtime.read("chaquopy_libcxx-180000.dist-info/LICENSE.TXT"))
        compiler=sdk/"android-ndk-r27c/toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe"
        triple="aarch64-linux-android26" if cpu=="arm64" else "armv7a-linux-androideabi26" if cpu else "x86_64-linux-android26"
        subprocess.run([compiler,"--target="+triple,"-O2","-fPIE","-pie","-Wl,-z,max-page-size=16384",
                    "-Wl,-z,relro,-z,now","-s",root/"android/discord/launcher.c","-ldl","-o",dest/"libapexnode.so"],check=True)
        if cpu:
            info=packages["node_modules/@snazzah/davey-android-"+cpu]
            f=checked(cpu+".tgz",info["resolved"],"sha512",base64.b64decode(info["integrity"].split("-")[1]))
            with tarfile.open(f) as tar:
                entry=next(m for m in tar if m.name.endswith(".node"))
                (dest/"libdavey.so").write_bytes(tar.extractfile(entry).read())
compat=(root/'android/discord/compat.js').read_text(encoding='utf8')
converted=sdk/"converted"
changed=[str(p) for p in (root/"web").glob("*.js") if any(
    op in p.read_text(encoding="utf8") for op in ("??=","||=","&&="))]
subprocess.run([sdk/"tools/node_modules/@esbuild/win32-x64/esbuild.exe",*changed,
                "--target=chrome83","--outdir="+str(converted),"--log-level=error"],check=True)
with zipfile.ZipFile(assets/"engine.zip","w",zipfile.ZIP_DEFLATED,compresslevel=2) as z:
    for name in subprocess.check_output(["git","ls-files","-z","--","*.py","web"],cwd=root).decode().split("\0"):
        if "/" not in name and name.endswith(".py") and not name.startswith("test"):
            z.write(root/name,name)
        elif name=="web/index.html":
            index=(root/name).read_text(encoding='utf8')
            tap=(root/'discord-bot/runner/tap.cjs').read_text(encoding='utf8')
            panel=(root/'android/discord/mobile-panel.js').read_text(encoding='utf8')
            index=index.replace('<script src="/road.js','<script>window.apexAndroid=true;window.mobileTapSource='+json.dumps(tap)+'</script><script src="/road.js')
            index=index.replace('<meta charset="utf-8">','<meta charset="utf-8"><script>'+compat+'</script>')
            z.writestr(name,index.replace('</html>','<script>'+panel+'</script></html>'))
        elif name=="web/mp3-worker.js":
            z.writestr(name,compat+"\n"+(root/name).read_text(encoding="utf8"))
        elif str(root/name) in changed:
            z.write(converted/Path(name).name,name)
        elif name.startswith("web/"):
            z.write(root/name,name)
    for name in ("VERSION","LICENSE","cars.json","CARS_NOTICE.md","deploy/checksums","android/NOTICE.txt"):
        z.write(root/name,name)
    for name in ("gt_telem","gt_telem/data"):
        z.writestr(name+"/__init__.py","")
    for f in (lib/"gt_telem/data").glob("*.csv"):
        z.write(f,f.relative_to(lib))
    for package in ("aiohttp","aiosignal","aiohappyeyeballs","multidict","frozenlist","async_timeout",
                    "attr","attrs","propcache","idna","yarl"):
        for f in (lib/package).rglob("*.py"):
            z.write(f,f.relative_to(lib))
    z.write(lib/"typing_extensions.py","typing_extensions.py")
    for f in lib.glob("*.dist-info"):
        if f.name.split("-")[0] in ("gt_telem","aiohttp","aiosignal","aiohappyeyeballs","multidict","frozenlist",
                                     "async_timeout","attrs","propcache","idna","yarl","typing_extensions"):
            for t in f.rglob("*"):
                if t.is_file() and t.name.lower().startswith(("license","copying","notice")):
                    z.write(t,t.relative_to(lib))
    from runpy import run_path
    voices=run_path(str(root/"android/app/src/main/python/mobile_voice.py"))["LANGUAGES"]
    for name in voices:
        if not (prompts/f"{name}_pilotbrake.wav").exists():
            raise FileNotFoundError("Run mobile_voice.py first")
    for f in prompts.glob("*.wav"):
        if f.name.split("_pilot")[0] not in voices:
            continue
        z.write(f,"prompts/"+f.name)
    z.write(root/"discord-bot/runner/tap.cjs","web/mobile-tap.js")
    for f in (root/"android/discord").glob("mobile*.js"):
        z.write(f,"web/"+f.name)
with zipfile.ZipFile(assets/"bot.zip","w",zipfile.ZIP_DEFLATED,compresslevel=3) as z:
    z.write(root/"discord-bot/live.cjs","live.cjs")
    z.write(root/"android/discord/mobile.cjs","mobile.cjs")
    for f in (node/"node_modules").rglob("*"):
        if f.is_file() and not f.is_symlink() and f.suffix not in (".ts",".map",".node") and ".bin" not in f.parts:
            if f.relative_to(node).as_posix() in ("node_modules/@discordjs/builders/dist/index.js",
                                                  "node_modules/discord.js/src/util/Util.js","node_modules/discord-api-types/globals.js"):
                z.writestr(f.relative_to(node).as_posix(),subprocess.check_output(["node",root/"android/discord/unicode.cjs",f]))
            else:
                z.write(f,f.relative_to(node))
print("Android assets ready")
