"""USB-only Redmi Java benchmark. No installation, pairing, UDP or PS5.
Default smoke: two seconds at 60 Hz. Example load: --seconds 300 --hz 60 240.
Synthetic static position, no saved references, Python, UI, TTS or Discord.
"""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
JAVA = ROOT / "android/app/src/main/java/com/apexradio/gt7"
SDK = Path(os.environ.get("ANDROID_HOME", ROOT / "runtime/android"))
JDK = SDK / "jdk/bin"
ANDROID = SDK / "platforms/android-35/android.jar"
BC = Path(os.environ.get("PARITY_BC", SDK / "bc.jar"))


def build(folder):
    bridge = (JAVA / "MobileHost.java").read_text(encoding="utf8")
    methods = bridge[bridge.index("private static JSONArray wheelData"):bridge.index("void offer(")]
    source = (ROOT / "android/tests/Bench.java").read_text(encoding="utf8")
    harness = folder / "Bench.java"
    harness.write_text(source.replace("// INSERT_MOBILE_SERIALIZER", methods), encoding="utf8")
    classes = folder / "classes"
    classes.mkdir()
    subprocess.run([JDK / "javac", "-encoding", "UTF-8", "--release", "8", "-cp",
                    os.pathsep.join(map(str, [ANDROID, BC])), "-d", classes, JAVA / "Telemetry.java",
                    JAVA / "Coach.java", ROOT / "android/tests/TelemetryTest.java", harness], check=True)
    jar = folder / "bench.jar"
    with zipfile.ZipFile(jar, "w") as out:
        for entry in classes.rglob("*.class"):
            out.write(entry, entry.relative_to(classes))
        with zipfile.ZipFile(BC) as bc:
            for name in bc.namelist():
                if name.startswith("org/bouncycastle/") and name.endswith(".class"):
                    out.writestr(name, bc.read(name))
    dex = folder / "bench.zip"
    subprocess.run([JDK / "java", "-cp", SDK / "build-tools/35.0.0/lib/d8.jar",
                    "com.android.tools.r8.D8", "--min-api", "28", "--lib", ANDROID,
                    "--output", dex, jar], check=True)
    return dex


def adb(*args, timeout=30):
    return subprocess.check_output([SDK / "platform-tools/adb", "-d", *args],
                                   encoding="utf8", timeout=timeout).strip()


def temp():
    m = re.search(r"temperature:\s*(-?\d+)", adb("shell", "dumpsys", "battery"))
    return int(m[1]) / 10 if m else None


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--seconds", type=int, default=2)
    p.add_argument("--hz", type=int, nargs="+", default=[60])
    p.add_argument("--ext", action="store_true")
    opts = p.parse_args()
    if not 1 <= opts.seconds <= 3600 or not all(1 <= hz <= 480 for hz in opts.hz):
        p.error("seconds 1..3600, hz 1..480")
    if adb("shell", "getprop", "ro.product.device") != "sweet":
        p.error("Expected a USB Redmi Note 10 Pro (sweet)")
    work = ROOT / "runtime/bench-android"
    work.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work) as scratch:
        dex = build(Path(scratch))
        remote = "/data/local/tmp/apex-bench-" + secrets.token_hex(8)
        archive = remote + "/bench.zip"
        adb("shell", "mkdir", remote)
        try:
            adb("push", dex, archive)
            adb("shell", "chmod", "444", archive)
            for hz in opts.hz:
                before = temp()
                result = adb("shell", "CLASSPATH=" + archive, "app_process", "/system/bin",
                             "com.apexradio.gt7.Bench", str(opts.seconds*hz), str(hz),
                             str(opts.ext).lower(), remote, timeout=opts.seconds*2+30)
                report = json.loads(result.splitlines()[-1])
                report.update(ext=opts.ext, batteryStartC=before, batteryEndC=temp())
                print(json.dumps(report), flush=True)
        finally:
            adb("shell", "rm", "-f", archive)
            adb("shell", "rmdir", remote)


if __name__ == "__main__":
    main()
