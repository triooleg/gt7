"""Synthetic A parity through the deployed decoders. No network or real database."""
import base64
from copy import deepcopy
from itertools import count
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from uuid import UUID

import server
from adapter import Decoder


ROOT = Path(__file__).resolve().parent
JAVA = ROOT / "android/app/src/main/java/com/apexradio/gt7"
SDK = Path(os.environ.get("ANDROID_HOME", ROOT / "runtime/android"))


def tool(name):
    for folder in [SDK / "jdk/bin", Path(os.environ.get("JAVA_HOME", "")) / "bin"]:
        exe = shutil.which(name, path=str(folder))
        if exe:
            return exe
    return shutil.which(name)


def jar(variable, path):
    if os.environ.get(variable):
        return Path(os.environ[variable]).resolve(strict=True)
    for base in [SDK / "gradle-cache", Path.home() / ".gradle"]:
        for file in (base / "caches/modules-2/files-2.1").glob(path):
            return file
    return None


def fixtures(folder):
    if not (JAVA / "MobileHost.java").is_file() or not (ROOT / "tests/parity/ParityA.java").is_file():
        reason = "Parity A needs the repository with Android and JVM fixtures"
        if os.getenv("PARITY_REQUIRED") == "1":
            raise AssertionError(reason)
        raise unittest.SkipTest(reason)
    jars = [jar("PARITY_BC", "org.bouncycastle/bcprov-jdk18on/1.80/*/*.jar"),
            jar("PARITY_JSON", "org.json/json/*/*/json-[0-9]*.jar")]
    if not all(jars + [tool("java"), tool("javac")]):
        reason = "Parity A requires JDK, PARITY_BC and PARITY_JSON (tests/parity/README.md)"
        if os.getenv("PARITY_REQUIRED") == "1":
            raise AssertionError(reason)
        raise unittest.SkipTest(reason)
    cp = os.pathsep.join(map(str, [folder, *jars]))
    bridge = (JAVA / "MobileHost.java").read_text(encoding="utf8")
    methods = bridge[bridge.index("private static JSONArray wheelData"):bridge.index("void offer(")]
    source = (ROOT / "tests/parity/ParityA.java").read_text(encoding="utf8")
    harness = folder / "ParityA.java"
    harness.write_text(source.replace("// INSERT_MOBILE_SERIALIZER", methods), encoding="utf8")
    # Populate spare channels of the synthetic fixture only, never the decoder.
    fixture = folder / "TelemetryTest.java"
    template = (ROOT / "android/tests/TelemetryTest.java").read_text(encoding="utf8")
    fixture.write_text(template.replace("int seed =", """
        data.putFloat(16, 3.7f).putFloat(40, .12f).putFloat(44, -.57f);
        data.putFloat(80, 1.32f).putFloat(84, 3.9f);
        data.putShort(136, (short)4800).putShort(138, (short)6000);
        data.putShort(142, (short)(flags|16));
        data.putFloat(244, .123f).putFloat(248, .87f).putFloat(252, 4321f);
        for(int i=0;i<4;i++){
            data.putFloat(164+4*i, -40f-i).putFloat(180+4*i, .32f+i*.01f);
            data.putFloat(196+4*i, .1f*i).putFloat(260+4*i, 3.2f-i);
        }
        int seed =""", 1), encoding="utf8")
    subprocess.run([tool("javac"), "-encoding", "UTF-8", "-cp", cp, "-d", folder,
                    JAVA / "Telemetry.java", fixture, harness],
                   check=True, timeout=60)
    lines = subprocess.check_output([tool("java"), "-Dfile.encoding=UTF-8", "-Dgt7.ext=true", "-cp", cp,
                                     "com.apexradio.gt7.ParityA"], encoding="utf8", timeout=30)
    for line in lines.splitlines():
        ms, packet, payload = line.split("\t")
        yield int(ms) / 1000, base64.b64decode(packet), payload


def project(rows, java):
    from android.app.src.main.python import mobile_engine
    race = server.Race(replay=True)
    decoder = mobile_engine._Decoder() if java else Decoder()
    events = []
    race.engine.emit = race.emit = events.append
    results = []
    ids = count(1)
    with patch("engineer.uuid4", lambda: UUID(int=next(ids))):
        for now, packet, payload in rows:
            if not java or payload != "-":
                race.receive(decoder.decode(payload if java else packet, now), now)
            results.append(deepcopy(dict(frame=race.frame, events=events, lap=race.engine.lap,
                                         received=race.stats["received"], missing=race.stats["missing"])))
            events.clear()
    return results


def compare(index, desktop, mobile, path=""):
    tolerance = {"frame.speed": .0051, "frame.gas": .0501, "frame.brake": .0501,
                 "frame.rpm": .5, "frame.fuel": .00051}.get(path, 0)
    if path.startswith("frame.wheelKmh["):
        tolerance = .0051
    elif path.startswith(("frame.ext.", "frame.tyres[", "frame.pos[")) or path == "frame.capacity":
        if isinstance(desktop, float):
            tolerance = max(1e-7, abs(desktop)*1e-7)
    if isinstance(desktop, dict) and isinstance(mobile, dict):
        if desktop.keys() == mobile.keys():
            for k in sorted(desktop):
                compare(index, desktop[k], mobile[k], f"{path}.{k}" if path else k)
            return
        desktop, mobile = sorted(desktop.keys() - mobile.keys()), sorted(mobile.keys() - desktop.keys())
        path += ".missingKeysOnOtherSide"
    elif isinstance(desktop, list) and isinstance(mobile, list) and len(desktop) == len(mobile):
        for i, (a, b) in enumerate(zip(desktop, mobile)):
            compare(index, a, b, f"{path}[{i}]")
        return
    elif type(desktop) in (float, int) and type(mobile) in (float, int):
        if math.isclose(desktop, mobile, rel_tol=0, abs_tol=tolerance):
            return
    elif type(desktop) == type(mobile) and desktop == mobile:
        return
    raise AssertionError(f"packet={index} field={path} Python={desktop!r} "
                         f"Java+Android={mobile!r} tolerance={tolerance}")


class ParityA(unittest.TestCase):
    def test_pipeline(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(server, "data", Path(temp)), \
                patch.dict(os.environ, GT7_EXT="1", GT7_GROUP_A="1"):
            rows = list(fixtures(Path(temp)))
            self.assertEqual(len(rows), 100)
            desktop, mobile = project(rows, False), project(rows, True)
            for index, (a, b) in enumerate(zip(desktop, mobile), 1):
                compare(index, a, b)
            self.assertEqual(desktop[-1]["received"], 98)
            self.assertEqual(mobile[0]["frame"]["ext"]["suggestedGear"]["value"], 7)
            self.assertAlmostEqual(mobile[0]["frame"]["ext"]["boost"]["value"], .32, places=5)
            self.assertEqual(desktop[-1]["missing"], 4)
            events = [e for row in desktop for e in row["events"]]
            self.assertTrue(any(e.get("kind") == "grid" for e in events))
            self.assertTrue(any("Финиш" in e.get("text", "") for e in events))
            self.assertEqual(desktop[46]["frame"]["state"], "pause")
            self.assertTrue(desktop[80]["frame"]["finished"])
            self.assertNotEqual(desktop[0]["frame"]["sid"], desktop[-1]["frame"]["sid"])
            print(f"A: Python vs JVM + Android bridge, packets={len(rows)}, "
                  f"accepted={desktop[-1]['received']}, events={len(events)}, differences=0")

    def test_difference_report(self):
        with self.assertRaisesRegex(AssertionError, r"packet=31 field=frame.speed Python=90 "
                                    r"Java\+Android=91 tolerance=0.0051"):
            compare(31, {"frame": {"speed": 90}}, {"frame": {"speed": 91}})
