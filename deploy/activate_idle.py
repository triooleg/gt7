"""One-time update for the deployed N100 instance. Only while GT7 is idle."""

import json, os, shutil, subprocess, time, urllib.request
from pathlib import Path

os.umask(0o077)
os.chdir(Path(__file__).resolve().parent.parent)
cfg = dict(x.split("=", 1) for x in Path(".env").read_text().splitlines() if "=" in x)
url = "http://" + cfg["HTTP_BIND"] + ":" + cfg.get("HTTP_PORT", "8787")


def idle():
    tokens = json.loads(Path("data/sessions.json").read_text())
    token = max(tokens, key=tokens.get)
    req = urllib.request.Request(
        url + "/api/v1/status", headers={"Cookie": "hc=" + token}
    )
    with urllib.request.urlopen(req, timeout=3) as response:
        s = json.load(response)
    return (
        s["state"] in ("menu", "unconfirmed", "waiting", "offline")
        or (s.get("f") or {}).get("lap", 0) < 0
        or (s.get("f") and s["f"].get("lap")==0 and s["f"].get("speed")==0 and s["f"].get("total")==0 and s["f"].get("rpm")==0)
    ) and not s["err"]


def activate():
    previous = Path("src-prev-" + str(int(time.time())))
    shutil.copytree("src", previous)
    subprocess.run(["python3", "deploy/backup.py"], check=True)
    if not idle():
        return False
    for path in Path("stage").rglob("*"):
        if path.is_file() and (path.name in ("VERSION", "cars.json", "CARS_NOTICE.md", "LAME-NOTICE.txt") or path.suffix in (".py", ".js", ".html", ".css", ".webmanifest", ".png", ".svg")):
            dest = Path("src") / path.relative_to("stage")
            new = dest.with_suffix(".update")
            shutil.copy2(path, new)
            new.replace(dest)
    if not idle():
        return False
    subprocess.run(["docker", "compose", "restart", "-t", "4", "engineer"], check=True)
    for _ in range(20):
        time.sleep(1)
        try:
            with urllib.request.urlopen(url + "/healthz", timeout=2) as r:
                if r.status == 200:
                    return True
        except OSError:
            pass
    shutil.copytree(previous, "src", dirs_exist_ok=True)
    subprocess.run(["docker", "compose", "restart", "engineer"], check=True)
    raise RuntimeError("Health failed, restored previous code")


if __name__ == "__main__":
    log = Path("check.log").read_text()
    assert (
        "Ran " in log
        and "tests" in log
        and "written 36000 lost 0" in log
        and "demo isolation OK" in log
        and "Traceback" not in log
    )
    count = 0
    for _ in range(1800):
        count = count + 1 if idle() else 0
        if count >= 8 and activate():
            print("Activated, healthy", flush=True)
            break
        time.sleep(2)
    else:
        print("Skipped: no idle interval")

