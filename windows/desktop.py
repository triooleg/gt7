"""Short-lived helpers called by the Windows Forms shell, JSON on stdout."""
import json
import os
from pathlib import Path
import secrets
import sys

from windows import discovery, updates

ROOT = Path(__file__).resolve().parents[1]


def choose(found, previous):
    identity = previous.get("id")
    if identity:
        return next((row for row in found if row["id"] == identity), None)
    if previous.get("ip"):
        return next((row for row in found if row["ip"] == previous["ip"]), None)
    return found[0] if len(found) == 1 else None


def report(status, expiry, running):
    import time
    from apex_license import Entitlement, NoRedirect, ORIGIN, windows_installation
    from urllib.request import Request, build_opener

    installation = windows_installation()
    if not installation:
        return
    state = {'trial': 'trial', 'active': 'licensed', 'expired': 'expired'}.get(status, 'unknown')
    payload = dict(id=installation, version=(ROOT / 'VERSION').read_text().strip(),
                   state=state, running=running == '1',
                   expires_at=int(expiry) if expiry.isdigit() else None)
    try:
        started = Entitlement.read_start(Path(os.environ['APEX_LICENSE_HOME']) / 'license-start')
        if 0 < started <= time.time():
            payload['installed_at'] = started
    except (KeyError, OSError, ValueError):
        pass  # An unavailable installation date must not suppress the heartbeat.
    request = Request(ORIGIN + '/v1/windows', data=json.dumps(payload).encode(),
                      headers={'Content-Type': 'application/json'})
    with build_opener(NoRedirect()).open(request, timeout=5) as response:
        if response.status != 200:
            return False
        grant = json.loads(response.read(1024)).get('grant')
    if type(grant) is not int or grant <= 0:
        return False
    import base64
    import hashlib
    raw = hashlib.sha256(f"apex-grant:{installation}:{grant}".encode("ascii")).digest()
    credential = "AR" + base64.b32encode(raw).decode("ascii")[:30]
    # Use the same online verification, device binding and local storage as manual activation.
    result = Entitlement(os.environ['APEX_LICENSE_HOME']).status(credential)
    return result['success'] and result['status'] == 'active'


def main(args):
    cmd, *values = args
    if cmd == "report":
        return {"assigned": bool(report(*values))}
    if cmd == "beta-install":
        from apex_license import Entitlement
        try:
            return Entitlement(os.environ['APEX_LICENSE_HOME']).beta_install(background=values == ['background'])
        except (OSError, ValueError, AttributeError):
            # Do not print upstream errors, device credentials or activation data.
            return {}
    data = Path(os.environ["DATA"])
    data.mkdir(parents=True, exist_ok=True)
    profile = data / "windows-console.json"
    if cmd in ("scan", "select", "manual"):
        previous = json.loads(profile.read_text("utf8")) if profile.exists() else {}
        if cmd == "manual":
            selected = discovery.manual(values[0])
            found = [selected]
        else:
            found = discovery.discover()
            selected = choose(found, {"id": values[0]} if cmd == "select" else previous)
            if not selected and not found and previous.get("ip") and not previous.get("id"):
                selected = discovery.manual(previous["ip"])
        if selected:
            tmp = profile.with_suffix(".tmp")
            tmp.write_text(json.dumps(selected), "utf8")
            tmp.replace(profile)
        return {"found": found, "selected": selected}
    if cmd == "pair":
        import qrcode
        from io import BytesIO
        from base64 import b64encode
        import time
        pin = data / "pin"
        if not pin.exists() or time.time() - pin.stat().st_mtime > 890 or len(values) > 1:
            tmp = pin.with_suffix(".tmp")
            tmp.write_text(f"{secrets.randbelow(1000000):06}", "ascii")
            tmp.replace(pin)
        image = BytesIO()
        qrcode.make(values[0], box_size=6, border=4).save(image, format="PNG")
        return dict(code=pin.read_text("ascii"), qr=b64encode(image.getvalue()).decode())
    if cmd in ("check", "download"):
        info = updates.latest((ROOT / "VERSION").read_text().strip(), ROOT if cmd == "download" else None)
        if cmd == "check":
            return {"version": info["version"] if info else ""}
        if not info or info["version"] != values[0]:
            raise ValueError("Release changed")
        return {"file": str(updates.download(info, data.parent / "updates"))}
    raise ValueError("Unknown command")


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1:])))
