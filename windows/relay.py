"""Opt-in Windows Discord transport. Never read the Linux bot's credentials."""
import argparse
import base64
import ctypes
from datetime import datetime, timedelta, timezone
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import subprocess
import sys
import tempfile
import time
import wave

ROOT = Path(__file__).resolve().parents[1]
BOT = ROOT / "discord-bot"
STORE = "discord-win.dpapi"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class Blob(ctypes.Structure):
    _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.c_void_p)]


def protect(raw, decrypt=False):
    """DPAPI CurrentUser, UI disabled. Token is never an argument or env var."""
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    op = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    buf = ctypes.create_string_buffer(raw)
    src = Blob(len(raw), ctypes.addressof(buf))
    dst = Blob()
    if not op(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(dst)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(dst.data, dst.size)
    finally:
        ctypes.memset(dst.data, 0, dst.size)
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(dst.data))


def bind_job():
    # Desktop package is x64. JOBOBJECT_EXTENDED_LIMIT_INFORMATION starts
    # with two LARGE_INTEGER fields, followed by the job's limit flags.
    if ctypes.sizeof(ctypes.c_void_p) != 8:
        raise OSError("x64 only")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = ctypes.c_void_p
    job = ctypes.c_void_p(kernel.CreateJobObjectW(None, None))
    info = ctypes.create_string_buffer(144)
    ctypes.c_uint32.from_buffer(info, 16).value = 0x2000  # KILL_ON_JOB_CLOSE
    if not (job and kernel.SetInformationJobObject(job, 9, info, len(info))
            and kernel.AssignProcessToJobObject(job, ctypes.c_void_p(-1))):
        raise ctypes.WinError(ctypes.get_last_error())
    # Only this process owns the non-inheritable handle until it exits.


def validated(channel, token):
    if not isinstance(channel, str) or not re.fullmatch(r"[0-9]{15,22}", channel):
        raise ValueError("Channel ID")
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9._-]{30,256}", token):
        raise ValueError("Bot token")
    return {"channel": channel, "token": token}


def save(path, raw):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(raw)
    try:
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)


DIALOG = r"""
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$f=New-Object System.Windows.Forms.Form
$f.Text='Apex Radio  /  Discord'
$f.StartPosition='CenterScreen'
$f.ClientSize=New-Object Drawing.Size(465,272)
$f.FormBorderStyle='FixedDialog'
$f.MaximizeBox=$false
$f.Font=New-Object Drawing.Font('Segoe UI',10)
function Add-Field($kind,$x,$y,$w,$h,$text) {
    $c=New-Object ("System.Windows.Forms."+$kind)
    $c.SetBounds($x,$y,$w,$h)
    $c.Text=$text
    $f.Controls.Add($c)
    return $c
}
function Get-LabelText($uk, $en) {
    if ($env:APEX_UI_LANGUAGE -eq 'en') { return $en }
    return $uk
}
$null=Add-Field Label 18 15 435 48 (Get-LabelText 'Для власного бота Discord. Не використовуйте токен сервера, який уже працює.' 'Use your own Discord bot. Do not reuse the token of a server that is already running.')
$null=Add-Field Label 18 69 430 22 (Get-LabelText 'ID голосового каналу' 'Voice channel ID')
$channel=Add-Field TextBox 18 92 427 26 ''
$null=Add-Field Label 18 132 420 22 (Get-LabelText 'Токен бота (захист Windows для цього користувача)' 'Bot token (protected by Windows for this user)')
$token=Add-Field TextBox 18 155 427 26 ''
$token.UseSystemPasswordChar=$true
$ok=Add-Field Button 192 215 120 35 (Get-LabelText 'Зберегти' 'Save')
$cancel=Add-Field Button 325 215 120 35 (Get-LabelText 'Скасувати' 'Cancel')
$cancel.DialogResult='Cancel'
$f.CancelButton=$cancel
$f.AcceptButton=$ok
$ok.Add_Click({
 if($channel.Text.Trim() -notmatch '^[0-9]{15,22}$' -or $token.Text.Trim() -notmatch '^[a-zA-Z0-9_.-]{30,256}$'){
  $null=[Windows.Forms.MessageBox]::Show((Get-LabelText 'Перевірте ID каналу та токен бота.' 'Check the channel ID and bot token.'))
 }else{$f.DialogResult='OK'}
})
if($f.ShowDialog() -eq 'OK'){
 $payload=@{channel=$channel.Text.Trim();token=$token.Text.Trim()}|ConvertTo-Json -Compress
 [Console]::Write($payload)
}
$f.Dispose()
"""


def setup(data):
    ps = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand",
                            base64.b64encode(DIALOG.encode("utf-16le")).decode("ascii")],
                            capture_output=True, creationflags=HIDDEN, check=True)
    if not result.stdout.strip():
        return 2  # cancelled
    credentials = validated(**json.loads(result.stdout))
    save(data / STORE, protect(json.dumps(credentials).encode("ascii")))
    return 0


def disable(data):
    """After host shutdown, restore local playback without losing voice choices."""
    config = data / "discord.json"
    if config.is_file():
        state = json.loads(config.read_text("ascii"))
        if state.get("enabled") is True:
            state["enabled"] = False
            state["revision"] += 1
            save(config, json.dumps(state).encode("ascii"))
    (data / STORE).unlink(missing_ok=True)


def browser():
    for root in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
        if os.getenv(root):
            for suffix in ("Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"):
                path = Path(os.environ[root]) / suffix
                if path.is_file():
                    return str(path)
    raise OSError("Missing Edge or Chrome")


def prepare(data, ip):
    address = ipaddress.IPv4Address(ip)
    if not address.is_private or address.is_unspecified:
        raise ValueError("Local bind address required")
    key = data / "discord-relay.key"
    if not key.exists():
        with key.open("x", encoding="ascii") as f:
            f.write(secrets.token_hex(32))
    if not re.fullmatch(rb"[0-9a-f]{64}", key.read_bytes().strip()):
        raise ValueError("Invalid existing engineer key")
    prepare_tls(data, address)


def prepare_tls(data, address):
    from cryptography import x509
    tls = data / "tls"
    marker = tls / "apex-win.sha256"
    cert = tls / "server.pem"
    if tls.exists():
        # Never replace an imported certificate or its key.
        if not marker.is_file() or marker.read_text("ascii") != hashlib.sha256(cert.read_bytes()).hexdigest():
            raise ValueError("Unmanaged TLS folder")
        leaf = x509.load_pem_x509_certificate(cert.read_bytes())
        ips = leaf.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        if (address in ips.get_values_for_type(x509.IPAddress)
                and leaf.not_valid_after_utc > datetime.now(timezone.utc) + timedelta(days=7)
                and (tls / "server.key").is_file() and (tls / "Homecat80.crt").is_file()):
            return
    with tempfile.TemporaryDirectory(dir=data) as temp:
        folder = Path(temp)
        (folder / "data").mkdir()
        (folder / ".env").write_text("HTTP_BIND=" + str(address), encoding="ascii")
        subprocess.run([sys.executable, ROOT / "deploy/local_tls.py"], check=True, cwd=folder, timeout=30,
                       capture_output=True, creationflags=HIDDEN)
        fresh = folder / "data/tls"
        digest = hashlib.sha256((fresh / "server.pem").read_bytes()).hexdigest()
        (fresh / marker.name).write_text(digest, encoding="ascii")
        previous = folder / "previous"
        if tls.exists():
            tls.rename(previous)
        try:
            fresh.rename(tls)
        except OSError:
            if previous.exists():
                previous.rename(tls)
            raise


def clips(data):
    """Build /radio checks from existing short voice cues, without extra synthesis."""
    import audioop
    sys.path.insert(0, str(ROOT))
    from speech import VOICES, cue_name
    out = data / "discord-audio"
    out.mkdir(exist_ok=True)
    for name in VOICES:
        folder = data / "sugo107376"
        if name != "denis":
            folder /= name
        sound = bytearray()
        for cue in ("brake", "quick", "full"):
            source = folder / cue_name(name, cue)
            if not source.is_file():
                continue
            with wave.open(str(source)) as f:
                if f.getnchannels() != 1 or f.getsampwidth() != 2 or f.getnframes() > 5*f.getframerate():
                    continue
                pcm = audioop.ratecv(f.readframes(f.getnframes()), 2, 1, f.getframerate(), 48000, None)[0]
                sound.extend(audioop.tostereo(pcm, 2, .85, .85))
                sound.extend(bytes(96000))
        if sound:
            save(out / (name + ".pcm"), sound + bytes(-len(sound) % 3840))
    return out


def run(data, ip, port):
    bind_job()
    env = {k: v for k, v in os.environ.items() if k.upper() not in
           {"NODE_OPTIONS", "NODE_PATH", "NODE_TLS_REJECT_UNAUTHORIZED", "NODE_EXTRA_CA_CERTS"}}
    env["CHROMIUM"] = browser()
    tls = data / "tls"
    store = data / STORE
    original = store.read_bytes()
    config = validated(**json.loads(protect(original, decrypt=True)))
    config.update(origin=f"https://{ip}:{port+1}", audio=str(clips(data)),
                  cert=(tls / "server.pem").read_text("ascii"),
                  ca=ssl.DER_cert_to_PEM_cert((tls / "Homecat80.crt").read_bytes()),
                  key=(data / "discord-relay.key").read_text("ascii").strip())
    delay = 5
    while store.exists() and store.read_bytes() == original:
        before = time.monotonic()
        with subprocess.Popen([BOT / "node.exe", BOT / "windows.cjs"], env=env, cwd=BOT,
                              stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, creationflags=HIDDEN) as child:
            try:
                child.stdin.write(json.dumps(config).encode("ascii"))
                child.stdin.close()
                while child.poll() is None:
                    if not store.exists() or store.read_bytes() != original:
                        return
                    time.sleep(1)
            finally:
                if child.poll() is None:
                    child.terminate()
        if time.monotonic() - before > 60:
            delay = 5
        time.sleep(delay)
        delay = min(180, delay*2)


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--setup", action="store_true")
    mode.add_argument("--prepare", action="store_true")
    mode.add_argument("--disable", action="store_true")
    args = parser.parse_args()
    data = Path(os.environ["DATA"]).resolve()
    data.mkdir(parents=True, exist_ok=True)
    if args.setup:
        return setup(data)
    if args.disable:
        disable(data)
        return 0
    if not (data / STORE).exists():
        return 0
    ip = str(ipaddress.IPv4Address(os.environ["HTTP_BIND"]))
    if args.prepare:
        prepare(data, ip)
    else:
        run(data, ip, int(os.environ.get("HTTP_PORT", "8787")))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Avoid printing secrets, environment values or pipe contents.
        print("Discord setup or connection failed.", file=sys.stderr)
        sys.exit(1)
