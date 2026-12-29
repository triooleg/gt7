"""Local-only Apex Radio control plane. No server, Docker or login secrets in responses."""
import contextlib
import datetime as dt
import hashlib
import hmac
import ipaddress
import json
import math
import os
import locale
from pathlib import Path
import re
import secrets
import shutil
import signal
import sqlite3
import stat
import subprocess
import tempfile
import threading
import time
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


HERE = Path(__file__).resolve().parent
BASE = HERE.parent
SESSION = 12 * 3600
COOKIE = "apex_control"
STATIC = {"/": "index.html", "/index.html": "index.html",
          "/app.js": "app.js", "/style.css": "style.css"}
TYPES = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}
OPS = {"/api/start": "start", "/api/stop": "stop"}
SCRYPT = b"apex-scrypt-v1\n"


def encode_password(password, salt=None):
    # Fixed cost per format revision. The file cannot request arbitrary work.
    if salt is None:
        salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password, salt=salt, n=32768, r=8, p=1, maxmem=64 << 20, dklen=32)
    return SCRYPT + (salt + digest).hex().encode("ascii")


def matches_password(password, record):
    if not password.isprintable() or len(password) > 256:
        return False
    candidate = password.encode()
    if record.startswith(SCRYPT):
        salt = bytes.fromhex(record[len(SCRYPT):len(SCRYPT)+32].decode("ascii"))
        candidate = encode_password(candidate, salt)
    return hmac.compare_digest(candidate, record)


def parse_password(record):
    value = record.rstrip(b"\r\n")
    if value.startswith(SCRYPT):
        if not re.fullmatch(b"[0-9a-f]{96}", value[len(SCRYPT):]):
            raise ValueError("Invalid password record")
        return value
    # Existing deployments store a single printable line until the first change.
    password = value.decode("utf8")
    if not 12 <= len(password) <= 256 or not password.isprintable():
        raise ValueError("Expected a single 12–256 character password")
    return value


def read_password(path):
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077
            or info.st_uid != os.getuid() or info.st_size > 1024):
        raise ValueError("Password file must be private and owned by the service user")
    return parse_password(path.read_bytes())


def save_password(path, password):
    pending = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".control-", suffix=".env",
                                         delete=False) as f:
            pending = Path(f.name)
            if hasattr(os, "fchmod"):
                os.fchmod(f.fileno(), 0o600)
            f.write(password + b"\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(pending, path)
        pending = None
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)


def database(folder):
    values = dict(sessions=None, laps=None, lastActivity=None, activeRun=None,
                  databaseBytes=None, backupBytes=None, diskFreeBytes=None, diskTotalBytes=None)
    db = folder / "homecat.sqlite"
    with contextlib.suppress(OSError):
        usage = shutil.disk_usage(folder)
        values.update(diskFreeBytes=usage.free, diskTotalBytes=usage.total)
    with contextlib.suppress(OSError):
        values["backupBytes"] = sum(p.stat().st_size for p in folder.glob("backup-*.sqlite")
                                    if not p.is_symlink() and p.is_file())
    if db.is_symlink() or not db.is_file():
        return values
    with contextlib.suppress(OSError):
        files = [db, db.with_name(db.name+"-wal"), db.with_name(db.name+"-shm")]
        values["databaseBytes"] = sum(p.stat().st_size for p in files if p.is_file())
    # Keep WAL visibility. immutable=1 can hide the most recent laps.
    with contextlib.suppress(sqlite3.Error, OSError, ValueError):
        with contextlib.closing(sqlite3.connect(db.as_uri()+"?mode=ro", uri=True, timeout=.25)) as conn:
            conn.execute("PRAGMA query_only=ON")
            conn.execute("PRAGMA trusted_schema=OFF")
            end = time.monotonic() + .5
            conn.set_progress_handler(lambda: int(time.monotonic() > end), 2000)
            count, active, last, laps = conn.execute("""
                SELECT count(*), max(ended IS NULL),
                       strftime('%s', max(coalesce(ended,started))),
                       (SELECT count(*) FROM laps WHERE ms > 0)
                FROM sessions
            """).fetchone()
            values.update(sessions=count, activeRun=bool(active), laps=laps,
                          lastActivity=int(last) if last is not None else None)
    return values


def bytes_value(value):
    match = re.fullmatch(r"([0-9.]+)\s*([KMGT]?)I?B", value.strip().upper())
    if not match:
        return None
    return int(float(match[1]) * (1024 ** " KMGT".index(match[2] or " ")))


class Engineer:
    def __init__(self, base):
        self.base = base
        self.lock = threading.Lock()
        self.read_lock = threading.Lock()
        self.last = None
        self.until = 0

    def docker(self, *args):
        return subprocess.run(["/usr/bin/docker", *args], cwd=self.base, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=25,
                              check=True, text=True).stdout.strip()

    def compose(self, *args):
        return self.docker("compose", "-p", "homecat80", "-f", "compose.yaml", *args, "engineer")

    def inspect(self):
        cid = self.compose("ps", "--all", "--quiet")
        if not re.fullmatch("[0-9a-f]{12,64}", cid):
            raise ValueError("Container missing or ambiguous")
        fields = self.docker("inspect", "--type", "container", "--format",
                             '{{.Config.Image}} {{index .Config.Labels "com.docker.compose.project"}} '
                             '{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} '
                             '{{.State.StartedAt}} {{if .State.Health}}{{.State.Health.Status}}{{end}}',
                             cid).split()
        if fields[:3] != ["homecat80:voice", "homecat80", "engineer"] or len(fields) not in (5, 6):
            raise ValueError("Unexpected container")
        return cid, fields[3], fields[4], fields[5] if len(fields) == 6 else None

    def snapshot(self):
        with self.read_lock:
            if self.last is None or self.until <= time.monotonic():
                self.last = self._read()
                self.until = time.monotonic() + 3
            return dict(self.last, busy=self.lock.locked())

    def _read(self):
        result = dict(ok=True, state="unavailable", running=False, health=None, version=None,
                      uptimeSeconds=None, cpuPercent=None, memoryBytes=None, memoryLimitBytes=None)
        with contextlib.suppress(OSError, UnicodeError):
            version = (self.base/"src"/"VERSION").read_text().strip()
            if re.fullmatch(r"\d+\.\d+\.\d+", version):
                result["version"] = version
        result.update(database(self.base/"data"))
        with contextlib.suppress(OSError, subprocess.SubprocessError, ValueError, OverflowError):
            cid, state, start, health = self.inspect()
            if state in ("exited", "created"):
                result.update(state="stopped", activeRun=False)
            elif state == "restarting":
                result.update(state=state, running=True)
            elif state == "running":
                result.update(state="starting" if health == "starting" else state, running=True,
                              health=health if health in ("starting", "healthy", "unhealthy") else None)
                stamp = dt.datetime.fromisoformat(re.sub(r"(\.\d{6})\d+", r"\1", start).replace("Z", "+00:00"))
                result["uptimeSeconds"] = max(0, int(time.time()-stamp.timestamp()))
                usage = self.docker("stats", "--no-stream", "--format", "{{.CPUPerc}}|{{.MemUsage}}", cid)
                cpu, memory = usage.split("|")
                used, limit = memory.split("/")
                percent = float(cpu.rstrip("%"))
                result.update(cpuPercent=percent if math.isfinite(percent) else None,
                              memoryBytes=bytes_value(used), memoryLimitBytes=bytes_value(limit))
        return result

    def change(self, operation):
        if not self.lock.acquire(blocking=False):
            return 409, dict(ok=False, error="busy")
        try:
            _, state, _, _ = self.inspect()
            if operation == "stop" and state in ("running", "restarting"):
                self.compose("stop", "--timeout", "15")
            elif operation == "start" and state in ("exited", "created"):
                self.compose("start")
            elif (operation, state) not in (("start", "running"), ("stop", "exited"), ("stop", "created")):
                return 409, dict(ok=False, error="busy")
        except (subprocess.SubprocessError, OSError, ValueError):
            return 503, dict(ok=False, error="unavailable")
        finally:
            with self.read_lock:
                self.until = 0
            self.lock.release()
        result = self.snapshot()
        if result["state"] == "unavailable" or result["running"] != (operation == "start"):
            return 503, dict(ok=False, error="unavailable")
        return 200, result


class Access:
    def __init__(self, password, path=None):
        self.password = password
        self.path = path
        self.lock = threading.Lock()
        self.sessions = {}
        self.failures = {}

    def _verify(self, ip, password, now):
        self.failures = {addr: (count, until) for addr, (count, until) in self.failures.items() if until > now}
        count, until = self.failures.get(ip, (0, now+300))
        if count >= 5:
            return 429
        if not matches_password(password, self.password):
            self.failures[ip] = (count+1, until)
            return 401
        self.failures.pop(ip, None)
        return 200

    def change_password(self, key, ip, current, new):
        with self.lock:
            now = time.monotonic()
            owner, until = self.sessions.get(key, (None, 0))
            if owner != ip or until <= now:
                return 401, "unauthorized"
            code = self._verify(ip, current, now)
            if code == 429:
                return 429, "rate_limit"
            if code != 200:
                return 400, "wrong_password"
            if not 12 <= len(new) <= 128 or not new.isprintable() or new == current:
                return 400, "invalid_password"
            if self.path is None:
                return 503, "unavailable"
            try:
                updated = encode_password(new.encode())
                save_password(self.path, updated)
            except (OSError, ValueError, MemoryError):
                return 503, "unavailable"
            self.password = updated
            self.sessions.clear()
            self.failures.clear()
            return 200, ""

    def login(self, ip, password):
        with self.lock:
            now = time.monotonic()
            code = self._verify(ip, password, now)
            if code != 200:
                return code, ""
            self.sessions = {key: value for key, value in self.sessions.items() if value[1] > now}
            if len(self.sessions) >= 64:
                self.sessions.pop(next(iter(self.sessions)))
            key = secrets.token_urlsafe(32)
            self.sessions[key] = (ip, now + SESSION)
            return 200, key

    def valid(self, key, ip, logout=False):
        with self.lock:
            owner, until = self.sessions.get(key, (None, 0))
            if owner != ip or until <= time.monotonic():
                return False
            if logout:
                del self.sessions[key]
            return True


class Handler(BaseHTTPRequestHandler):
    server_version = "ApexRadio"
    sys_version = ""

    def log_message(self, *args):
        pass

    def reply(self, status, data, cookie=None, mime="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", mime+"; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        if cookie is not None:
            self.send_header("Set-Cookie", f"{COOKIE}={cookie}; Path=/api; Max-Age={SESSION if cookie else 0}; HttpOnly; SameSite=Strict")
        self.end_headers()
        self.wfile.write(body)

    def error(self, code, label="invalid"):
        self.reply(code, dict(ok=False, error=label))

    def do_GET(self):
        if self.headers.get_all("Host") != [self.server.host]:
            return self.error(403, "forbidden")
        if self.path in STATIC:
            file = HERE/"web"/STATIC[self.path]
            try:
                body = file.read_bytes()
                if file.name == "index.html" and (locale.getlocale()[0] or "").split("_")[0] != "ru":
                    body = body.replace(b'<html lang="uk">', b'<html lang="en">')
            except OSError:
                return self.error(404)
            return self.reply(200, body, mime=TYPES[file.suffix])
        return self.api(False)

    def do_POST(self):
        if self.headers.get_all("Host") != [self.server.host]:
            return self.error(403, "forbidden")
        return self.api(True)

    def api(self, post):
        ip = self.client_address[0]
        origins = self.headers.get_all("Origin")
        if (self.headers.get_all("X-Apex-Request") != ["1"] or
                ((post or origins) and origins != ["http://"+self.server.host])):
            return self.error(403, "forbidden")
        if self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) > 1:
            return self.error(400)
        if post:
            if self.path not in ("/api/login", "/api/logout", "/api/password", *OPS):
                return self.error(404)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                limit = 5120 if self.path == "/api/password" else 2048
                if not 0 <= size <= limit or (size and self.headers.get_content_type() != "application/json"):
                    return self.error(400)
                data = json.loads(self.rfile.read(size).decode("utf8")) if size else {}
                if not isinstance(data, dict):
                    return self.error(400)
            except (ValueError, RecursionError):
                return self.error(400)
            if self.path == "/api/login":
                if list(data) != ["password"] or not isinstance(data["password"], str):
                    return self.error(400)
                code, key = self.server.access.login(ip, data["password"])
                if code == 200:
                    return self.reply(200, dict(ok=True), cookie=key)
                return self.error(code, "rate_limit" if code == 429 else "unauthorized")
            if data and self.path != "/api/password":
                return self.error(400)
        elif self.path != "/api/status":
            return self.error(404)
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except CookieError:
            return self.error(401, "unauthorized")
        logout = self.path == "/api/logout"
        if COOKIE not in jar or not self.server.access.valid(jar[COOKIE].value, ip, logout):
            return self.error(401, "unauthorized")
        if logout:
            return self.reply(200, dict(ok=True), cookie="")
        if self.path == "/api/password":
            if set(data) != {"currentPassword", "newPassword"} or not all(isinstance(v, str) for v in data.values()):
                return self.error(400)
            code, error = self.server.access.change_password(
                jar[COOKIE].value, ip, data["currentPassword"], data["newPassword"])
            if code != 200:
                return self.error(code, error)
            return self.reply(200, dict(ok=True), cookie="")
        if post:
            return self.reply(*self.server.engine.change(OPS[self.path]))
        return self.reply(200, self.server.engine.snapshot())


class LocalServer(ThreadingHTTPServer):
    def __init__(self, address, network, access, engine):
        self.network, self.access, self.engine = network, access, engine
        super().__init__(address, Handler)
        self.host = "%s:%s" % self.server_address

    def verify_request(self, request, client_address):
        request.settimeout(7)
        return ipaddress.ip_address(client_address[0]) in self.network

    def handle_error(self, request, client_address):
        # Avoid logging headers or payloads on broken connections.
        pass


def main():
    address = ipaddress.IPv4Address(os.environ["APEX_ADDRESS"])
    network = ipaddress.IPv4Network(os.environ["APEX_LAN"])
    private = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    if address not in network or not any(network.subnet_of(ipaddress.IPv4Network(n)) for n in private):
        raise ValueError("Expected a private LAN address and network")
    path = BASE/".control-password"
    access = Access(read_password(path), path)
    engine = Engineer(BASE)
    port = int(os.environ.get("APEX_PORT", "8793"))
    with LocalServer((str(address), port), network, access, engine) as lan, \
            LocalServer(("127.0.0.1", port), ipaddress.IPv4Network("127.0.0.0/8"), access, engine) as local:
        threading.Thread(target=local.serve_forever, daemon=True).start()
        signal.signal(signal.SIGTERM, lambda *args: exit_service())
        try:
            lan.serve_forever()
        finally:
            local.shutdown()


def exit_service():
    raise SystemExit


if __name__ == "__main__":
    main()
