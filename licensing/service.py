"""Apex Radio license issuer. Never proxy the administrative listener publicly."""
import asyncio
import base64
from contextlib import closing
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import ssl
import time

from aiohttp import web

if __package__:
    from . import site_search
else:
    import site_search


DAY = 86400
SESSION_SECONDS = 1800
INSTALL = re.compile(r"[a-f0-9]{32}")
DEVICE = re.compile(r"[a-f0-9]{64}")
CODE = re.compile(r"AR[A-Z2-7]{30}")
BETA_END = 1803938400  # 2027-03-02 00:00 Europe/Kyiv, exclusive


def digest(value):
    return hashlib.sha256(value.encode("ascii")).digest()


def normalize(value):
    if not isinstance(value, str) or not value.isascii():
        return ""
    return "".join(value.split()).replace("-", "").upper()


def create_code():
    chars = base64.b32encode(secrets.token_bytes(19)).decode("ascii")[:30]
    return "AR-" + "-".join(chars[i:i + 5] for i in range(0, 30, 5))


def beta_gift(fingerprint, salt):
    """Match hosting/Beta.php so a trial can collect the gift after a migration."""
    raw = hmac.digest(fingerprint, ("beta2027:" + salt).encode("ascii"), "sha256")
    return "AR" + "".join("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[x & 31] for x in raw[:30])


class Licenses:
    def __init__(self, data):
        self.path = data / "licenses.sqlite3"
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("""
                CREATE TABLE IF NOT EXISTS licenses(
                    id INTEGER PRIMARY KEY,
                    code_hash BLOB NOT NULL UNIQUE,
                    suffix TEXT NOT NULL,
                    label TEXT NOT NULL,
                    days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 36500),
                    created INTEGER NOT NULL,
                    device_hash BLOB,
                    activated INTEGER,
                    expires_at INTEGER,
                    revoked INTEGER
                )
            """)
            # Additive migration. Keep only counters, plus one last-seen time
            # per successful license per UTC day for the rolling unique counts.
            db.executescript("""
                CREATE TABLE IF NOT EXISTS windows_installs(
                    profile BLOB PRIMARY KEY, first_seen INTEGER NOT NULL, seen INTEGER NOT NULL,
                    version TEXT, running INTEGER NOT NULL DEFAULT 0, state TEXT, trial_end INTEGER,
                    license_id INTEGER UNIQUE, activated INTEGER);
                CREATE TABLE IF NOT EXISTS windows_grants(
                    license_id INTEGER PRIMARY KEY, profile BLOB NOT NULL, confirmed INTEGER);
                CREATE TABLE IF NOT EXISTS beta_installations(
                    serial TEXT PRIMARY KEY, fingerprint BLOB NOT NULL UNIQUE, platform TEXT NOT NULL,
                    registered INTEGER NOT NULL, trial_end INTEGER NOT NULL, paid INTEGER NOT NULL,
                    salt TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS beta_feedback(
                    serial TEXT PRIMARY KEY, license_id INTEGER UNIQUE NOT NULL, submitted INTEGER NOT NULL,
                    lang TEXT NOT NULL, answers TEXT NOT NULL, expiry INTEGER NOT NULL, gifted INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS stats_since(
                    id INTEGER PRIMARY KEY CHECK(id=1), started INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS check_seconds(
                    stamp INTEGER PRIMARY KEY, checks INTEGER NOT NULL, confirmed INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS check_days(
                    day INTEGER PRIMARY KEY, checks INTEGER NOT NULL, confirmed INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS check_seen(
                    day INTEGER NOT NULL, license_id INTEGER NOT NULL, seen INTEGER NOT NULL,
                    PRIMARY KEY(day,license_id)) WITHOUT ROWID;
            """)
            with db:
                columns = {r[1] for r in db.execute("PRAGMA table_info(windows_installs)")}
                if "installed_at" not in columns:
                    db.execute("ALTER TABLE windows_installs ADD COLUMN installed_at INTEGER")
                if "last_online" not in columns:
                    db.execute("ALTER TABLE windows_installs ADD COLUMN last_online INTEGER")
                    db.execute("UPDATE windows_installs SET last_online=seen WHERE running=1 AND seen>0")
                db.execute("INSERT OR IGNORE INTO stats_since VALUES(1,?)", (int(time.time()),))

    def beta_install(self, value):
        device, platform = value.get("device"), value.get("platform")
        trial, paid = value.get("trial_end"), value.get("paid")
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            if (not isinstance(device, str) or not DEVICE.fullmatch(device)
                    or platform not in ("windows", "android", "linux") or type(paid) is not bool
                    or type(trial) is not int or not 0 <= trial <= now + 30 * DAY + 300):
                raise web.HTTPBadRequest()
            fingerprint = digest(device)
            row = db.execute("SELECT serial,salt FROM beta_installations WHERE fingerprint=?",
                             (fingerprint,)).fetchone()
            if not row:
                chars = secrets.token_hex(10).upper()
                serial = "AR-" + "-".join(chars[i:i+4] for i in range(0, 20, 4))
                salt = secrets.token_hex(24)
                db.execute("INSERT INTO beta_installations VALUES(?,?,?,?,?,?,?)",
                           (serial, fingerprint, platform, now, min(trial, now + 30 * DAY), paid, salt))
            else:
                serial, salt = row
                if paid:
                    db.execute("UPDATE beta_installations SET paid=1 WHERE serial=?", (serial,))
            gift = db.execute("""SELECT b.gifted,l.expires_at FROM beta_feedback b JOIN licenses l ON l.id=b.license_id
                                 WHERE b.serial=? AND l.revoked IS NULL AND l.expires_at>? AND l.device_hash=?""",
                              (serial, now, fingerprint)).fetchone()
            return dict(serial=serial, code=beta_gift(fingerprint, salt) if not paid and gift and gift[0] else None,
                        expires_at=gift[1] if gift else None)

    def beta_submit(self, value):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            if now >= BETA_END:
                raise web.HTTPGone()
            serial, lang, answers = value.get("serial"), value.get("lang"), value.get("answers")
            if (not isinstance(serial, str) or lang not in ("uk", "en")
                    or not isinstance(answers, list) or len(answers) != 8
                    or any(a not in ("1", "2", "3", "4", "5") and not (i==1 and a=="6" and value.get("revision")==2)
                           for i,a in enumerate(answers[:7]))
                    or not isinstance(answers[7], str)):
                raise web.HTTPBadRequest()
            serial = serial.strip().upper()
            answers = answers[:7] + [answers[7].strip()]
            if (not re.fullmatch(r"AR(?:-[A-F0-9]{4}){5}", serial) or not 150 <= len(answers[7]) <= 2000
                    or re.search(r"[\ud800-\udfff]", answers[7])):
                raise web.HTTPBadRequest()
            row = db.execute("SELECT fingerprint,paid,trial_end,salt FROM beta_installations WHERE serial=?",
                             (serial,)).fetchone()
            if not row:
                raise web.HTTPNotFound()
            if db.execute("SELECT 1 FROM beta_feedback WHERE serial=?", (serial,)).fetchone():
                raise web.HTTPConflict()
            fingerprint, paid, trial_end, salt = row
            active = db.execute("""SELECT id,expires_at,revoked FROM licenses WHERE device_hash=?
                                   ORDER BY (revoked IS NULL) DESC,expires_at DESC LIMIT 1""",
                                (fingerprint,)).fetchone()
            if active:
                license_id, expiry, revoked = active
                if revoked is not None or not expiry or expiry <= now:
                    raise web.HTTPForbidden()
                if db.execute("SELECT 1 FROM beta_feedback WHERE license_id=?", (license_id,)).fetchone():
                    raise web.HTTPConflict()
                expiry += 365 * DAY
                db.execute("UPDATE licenses SET expires_at=? WHERE id=?", (expiry, license_id))
            else:
                if paid or trial_end <= now:
                    raise web.HTTPForbidden()
                expiry = trial_end + 365 * DAY
                code = beta_gift(fingerprint, salt)
                license_id = db.execute("""INSERT INTO licenses(code_hash,suffix,label,days,created,
                    device_hash,activated,expires_at) VALUES(?,?,?,?,?,?,?,?)""",
                    (digest(code), code[-5:], "Beta 2027 · " + serial[-4:], 365, now, fingerprint, now, expiry)).lastrowid
            db.execute("INSERT INTO beta_feedback VALUES(?,?,?,?,?,?,?)",
                       (serial, license_id, now, lang, json.dumps(answers + (["v2"] if value.get("revision")==2 else [])), expiry, not active))
            return dict(ok=True, expires_at=expiry)

    def beta_reviews(self, page):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN")
            rows = db.execute("""SELECT b.serial,b.submitted,b.lang,b.answers,b.expiry,b.license_id,i.platform
                                 FROM beta_feedback b JOIN beta_installations i ON b.serial=i.serial
                                 ORDER BY b.submitted DESC,b.rowid DESC LIMIT 20 OFFSET ?""", (page * 20,))
            return dict(total=db.execute("SELECT count(*) FROM beta_feedback").fetchone()[0],
                        rows=[dict(row, answers=json.loads(row["answers"])) for row in rows])

    def issue(self, days, label):
        if type(days) is not int or not 1 <= days <= 36500:
            raise web.HTTPBadRequest()
        if not isinstance(label, str) or len(label) > 96 or (label and not label.isprintable()):
            raise web.HTTPBadRequest()
        code = create_code()
        with closing(sqlite3.connect(self.path)) as db, db:
            row = db.execute("""
                INSERT INTO licenses(code_hash,suffix,label,days,created)
                VALUES(?,?,?,?,?)
            """, (digest(normalize(code)), code[-5:], label.strip(), days, int(time.time())))
            return {"id": row.lastrowid, "code": code}

    def page(self, page):
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("""
                SELECT id,suffix,label,days,created,activated,expires_at,revoked,
                       CASE WHEN revoked IS NOT NULL THEN 'revoked'
                            WHEN activated IS NULL THEN 'unused'
                            WHEN expires_at <= ? THEN 'expired'
                            ELSE 'active' END AS status
                FROM licenses ORDER BY id DESC LIMIT 51 OFFSET ?
            """, (int(time.time()), page * 50)).fetchall()
            return {"licenses": [dict(row) for row in rows[:50]], "more": len(rows) > 50}

    def revoke(self, license_id):
        with closing(sqlite3.connect(self.path)) as db, db:
            result = db.execute("UPDATE licenses SET revoked=COALESCE(revoked,?) WHERE id=?",
                                (int(time.time()), license_id))
            if not result.rowcount:
                raise web.HTTPNotFound()

    @staticmethod
    def record(db, now, license_id):
        success = int(license_id is not None)
        day = now // DAY
        db.execute("""
            INSERT INTO check_seconds VALUES(?,1,?)
            ON CONFLICT(stamp) DO UPDATE SET checks=checks+1,confirmed=confirmed+excluded.confirmed
        """, (now, success))
        db.execute("""
            INSERT INTO check_days VALUES(?,1,?)
            ON CONFLICT(day) DO UPDATE SET checks=checks+1,confirmed=confirmed+excluded.confirmed
        """, (day, success))
        if success:
            db.execute("""
                INSERT INTO check_seen VALUES(?,?,?)
                ON CONFLICT(day,license_id) DO UPDATE SET seen=excluded.seen
            """, (day, license_id, now))
        # Limit work after long downtime; no cleanup transaction can stall activation.
        db.execute("""DELETE FROM check_seconds WHERE stamp IN
                      (SELECT stamp FROM check_seconds WHERE stamp<=? LIMIT 32)""", (now - DAY,))
        db.execute("DELETE FROM check_days WHERE day<?", (day - 6,))
        db.execute("""DELETE FROM check_seen WHERE (day,license_id) IN
                      (SELECT day,license_id FROM check_seen WHERE day<? LIMIT 32)""", (day - 7,))

    def stats(self):
        now = int(time.time())
        day = now // DAY
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("BEGIN")
            started = db.execute("SELECT started FROM stats_since WHERE id=1").fetchone()[0]
            active = db.execute("""SELECT COUNT(*) FROM licenses WHERE activated IS NOT NULL
                                   AND revoked IS NULL AND expires_at>?""", (now,)).fetchone()[0]
            checks, confirmed = db.execute("""
                SELECT COALESCE(SUM(checks),0),COALESCE(SUM(confirmed),0)
                FROM check_seconds WHERE stamp>? AND stamp<=?
            """, (now - DAY, now)).fetchone()
            seen24, seen7 = db.execute("""
                SELECT COUNT(DISTINCT CASE WHEN seen>? THEN license_id END),COUNT(DISTINCT license_id)
                FROM check_seen WHERE day>=? AND seen>? AND seen<=?
            """, (now - DAY, day - 7, now - 7 * DAY, now)).fetchone()
            counts = {d: (total, ok) for d, total, ok in db.execute(
                "SELECT day,checks,confirmed FROM check_days WHERE day>=?", (day - 6,))}
            devices = dict(db.execute(
                "SELECT day,COUNT(*) FROM check_seen WHERE day>=? GROUP BY day", (day - 6,)))
        days = []
        for d in range(day - 6, day + 1):
            total, ok = counts.get(d, (0, 0))
            days.append(dict(day=time.strftime("%Y-%m-%d", time.gmtime(d * DAY)),
                             checks=total, confirmed=ok, devices=devices.get(d, 0)))
        return dict(ok=True, started=started, now=now, devices24=seen24, devices7=seen7,
                    checks24=checks, confirmed24=confirmed, active=active, days=days)

    def windows_ping(self, data):
        if set(data) - {"installed_at"} != {"id", "version", "state", "running", "expires_at"}:
            raise web.HTTPBadRequest()
        key, version, state, running, expires = (data[k] for k in ("id","version","state","running","expires_at"))
        now = int(time.time())
        if (not isinstance(key, str) or not INSTALL.fullmatch(key)
                or not isinstance(version, str) or not re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,5}){2}", version)
                or state not in ("trial","licensed","expired","unknown")
                or type(running) is not bool
                or (expires is not None and (type(expires) is not int or not 0 <= expires <= 253402300799))):
            raise web.HTTPBadRequest()
        installed = data.get("installed_at")
        if installed is not None and (type(installed) is not int or not 0 < installed <= now + 60):
            installed = None  # Ignore an invalid clock without losing server status.
        trial = min(expires, now + 30 * DAY) if state == "trial" and expires else None
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("""INSERT INTO windows_installs(profile,first_seen,seen,version,running,state,trial_end,installed_at,last_online)
                          VALUES(?,?,?,?,?,?,?,?,?)
                          ON CONFLICT(profile) DO UPDATE SET
                          seen=excluded.seen,version=excluded.version,running=excluded.running,
                          state=excluded.state,trial_end=excluded.trial_end,
                          installed_at=COALESCE(windows_installs.installed_at,excluded.installed_at),
                          last_online=COALESCE(excluded.last_online,windows_installs.last_online)""",
                       (digest(key), now, now, version, running, state, trial, installed, now if running else None))

            grant = db.execute("""SELECT l.id,l.expires_at,g.confirmed FROM windows_installs w
                JOIN licenses l ON l.id=w.license_id JOIN windows_grants g
                ON g.license_id=l.id AND g.profile=w.profile
                WHERE w.profile=? AND l.revoked IS NULL AND l.expires_at>?""",
                (digest(key), now)).fetchone()
            if grant and (grant[2] != grant[1] or state != "licensed" or expires != grant[1]):
                return {"grant": grant[0]}

    @staticmethod
    def ticket(row):
        # A stale form or a retried POST must never add the same days twice.
        stamp = f"{row['slot']}:{row['license_id']}:{row['expires_at']}:{row['revoked']}"
        return str(row['slot']) + "." + hashlib.sha256(row['profile'] + stamp.encode()).hexdigest()

    def grant(self, ticket, days):
        if (type(days) is not int or not 1 <= days <= 36500 or not isinstance(ticket, str)
                or not re.fullmatch(r"[1-9][0-9]{0,17}\.[0-9a-f]{64}", ticket)):
            raise web.HTTPBadRequest()
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("""SELECT w.rowid AS slot,w.profile,w.license_id,l.expires_at,l.revoked
                FROM windows_installs w LEFT JOIN licenses l ON l.id=w.license_id
                WHERE w.rowid=?""", (int(ticket.split('.')[0]),)).fetchone()
            if not row or not secrets.compare_digest(self.ticket(row), ticket):
                raise web.HTTPConflict()
            now = int(time.time())
            profile = row["profile"]
            if row["expires_at"] and not row["revoked"] and row["expires_at"] > now:
                license_id = row["license_id"]
                expiry = row["expires_at"] + days * DAY
                if expiry > now + 36500 * DAY:
                    raise web.HTTPBadRequest()
                db.execute("UPDATE licenses SET expires_at=? WHERE id=?", (expiry,license_id))
            else:
                expiry = now + days * DAY
                ref = hashlib.sha256(profile).hexdigest()[:10].upper()
                # No transferable manual key for a directly assigned license.
                license_id = db.execute("""INSERT INTO licenses
                    (code_hash,suffix,label,days,created,activated,expires_at)
                    VALUES(?,?,?,?,?,?,?)""", (secrets.token_bytes(32),ref[-5:],"Windows #"+ref,
                                              days,now,now,expiry)).lastrowid
                db.execute("UPDATE windows_installs SET license_id=? WHERE profile=?", (license_id,profile))
            db.execute("""INSERT INTO windows_grants(license_id,profile) VALUES(?,?)
                          ON CONFLICT(license_id) DO UPDATE SET profile=excluded.profile,confirmed=NULL""",
                       (license_id,profile))
            return {"expires_at":expiry}

    def windows_page(self, page):
        size = 20
        now = int(time.time())
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN")
            total = db.execute("SELECT count(*) FROM windows_installs").fetchone()[0]
            page = min(page, max(0, (total - 1) // size))
            rows = db.execute("""SELECT w.rowid AS slot,w.license_id,g.license_id AS assigned,g.confirmed,w.profile,w.first_seen,w.installed_at,w.last_online,
                    w.version,w.running,w.seen,w.state,w.trial_end,l.expires_at,l.revoked
                FROM windows_installs w LEFT JOIN licenses l ON l.id=w.license_id
                LEFT JOIN windows_grants g ON g.license_id=w.license_id AND g.profile=w.profile
                ORDER BY w.first_seen DESC,w.rowid DESC LIMIT ? OFFSET ?""", (size,page*size))
            items = []
            for row in rows:
                expiry = row["expires_at"]
                if expiry and not row["revoked"] and expiry > now:
                    status = "licensed"
                elif row["state"] == "trial" and row["trial_end"] and not row["assigned"]:
                    expiry = row["trial_end"]
                    status = "trial" if expiry > now else "expired"
                elif row["revoked"] is not None:
                    status, expiry = "revoked", None
                elif expiry or row["state"] == "expired":
                    status = "expired"
                else:
                    status = "unknown"
                days = max(0, (expiry - now + DAY - 1) // DAY) if expiry else (
                    0 if status in ("expired", "revoked") else None)
                items.append(dict(
                    ticket=self.ticket(row),
                    pending=bool(status=="licensed" and row["assigned"] and row["confirmed"] != expiry),
                    ref=hashlib.sha256(row["profile"]).hexdigest()[:10].upper(),
                    installed_at=row["installed_at"], first_seen=row["first_seen"],
                    last_online=row["last_online"], version=row["version"],
                    online=bool(row["running"] and row["seen"] > now-180),
                    status=status, expires_at=expiry, days=days))
        return dict(items=items, page=page, total=total, pages=(total + size - 1)//size)

    def windows_report(self):
        now = int(time.time())
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            return dict(db.execute("""SELECT COUNT(*) AS installs,
                COUNT(*) FILTER (WHERE w.running=1 AND w.seen>?) AS online,
                COUNT(*) FILTER (WHERE w.state='trial' AND w.trial_end>? AND
                    NOT EXISTS(SELECT 1 FROM windows_grants g WHERE g.license_id=w.license_id AND g.profile=w.profile) AND
                    (l.id IS NULL OR l.revoked IS NOT NULL OR l.expires_at<=?)) AS trial,
                COUNT(*) FILTER (WHERE l.revoked IS NULL AND l.expires_at>?) AS licensed,
                COUNT(w.activated) AS activated,
                COUNT(*) FILTER (WHERE w.first_seen>=?) AS today
                FROM windows_installs w LEFT JOIN licenses l ON l.id=w.license_id""",
                (now-180, now, now, now, now//DAY*DAY)).fetchone())

    def check(self, code, device, installation_id=None):
        code = normalize(code)
        with closing(sqlite3.connect(self.path)) as db, db:
            # A second first-time request cannot bind a second machine.
            db.execute("BEGIN IMMEDIATE")
            now = int(time.time())

            def result(reason, expires_at=None, confirmed=None):
                self.record(db, now, confirmed)
                return {"valid": reason == "ok", "reason": reason, "expires_at": expires_at}

            if not CODE.fullmatch(code) or not isinstance(device, str) or not DEVICE.fullmatch(device):
                return result("invalid")
            fingerprint = digest(device)
            row = db.execute("""
                SELECT id,days,device_hash,expires_at,revoked FROM licenses WHERE code_hash=?
            """, (digest(code),)).fetchone()
            profile = digest(installation_id) if isinstance(installation_id, str) and INSTALL.fullmatch(installation_id) else None
            if not row and profile:
                assigned = db.execute("""SELECT l.id,l.days,l.device_hash,l.expires_at,l.revoked
                    FROM windows_grants g JOIN windows_installs w ON w.profile=g.profile AND w.license_id=g.license_id
                    JOIN licenses l ON l.id=g.license_id WHERE g.profile=?""", (profile,)).fetchone()
                if assigned:
                    # Both ends derive the local credential. Only the numeric ID travels in the report.
                    raw = digest(f"apex-grant:{installation_id}:{assigned[0]}")
                    expected = "AR" + base64.b32encode(raw).decode("ascii")[:30]
                    if secrets.compare_digest(expected, code):
                        row = assigned
            if not row:
                return result("invalid")
            license_id, days, bound, expires, revoked = row
            if revoked is not None:
                return result("revoked")
            if bound is None:
                expires = expires or now + days * DAY
                db.execute("UPDATE licenses SET device_hash=?,activated=COALESCE(activated,?),expires_at=? WHERE id=?",
                           (fingerprint, now, expires, license_id))
            elif not secrets.compare_digest(bound, fingerprint):
                return result("bound")
            if now >= expires:
                return result("expired", expires)
            if profile:
                db.execute("UPDATE windows_grants SET confirmed=? WHERE license_id=? AND profile=?",
                           (expires,license_id,profile))
                db.execute("UPDATE windows_installs SET license_id=NULL WHERE license_id=? AND profile<>?",
                           (license_id, profile))
                db.execute("""INSERT INTO windows_installs(profile,first_seen,seen,license_id,activated)
                              VALUES(?,?,?,?,?) ON CONFLICT(profile) DO UPDATE SET
                              license_id=excluded.license_id, activated=COALESCE(activated,excluded.activated)""",
                           (profile, now, 0, license_id, now))
            return result("ok", expires, license_id)


class AdminAccount:
    """Import the legacy bootstrap once. Future starts use only the database."""
    def __init__(self, data, path):
        self.path = path
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""CREATE TABLE IF NOT EXISTS admin_account(
                         id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL,
                         salt BLOB NOT NULL, pwd_hash BLOB NOT NULL)""")
            if not db.execute("SELECT 1 FROM admin_account").fetchone():
                password = (data / "admin-password").read_bytes().strip()
                if not re.fullmatch(rb"[!-~]{24,256}", password):
                    raise RuntimeError("Expected 24–256 printable non-space ASCII characters in admin-password")
                salt = secrets.token_bytes(16)
                db.execute("INSERT INTO admin_account VALUES(1, 'admin', ?, ?)",
                           (salt, self.derive(password, salt)))

    @staticmethod
    def derive(password, salt):
        return hashlib.pbkdf2_hmac("sha256", password, salt, 600_000)

    def verify(self, password, username=None):
        if not isinstance(password, str) or not password.isprintable() or len(password) > 256:
            return False
        with closing(sqlite3.connect(self.path)) as db:
            login, salt, saved = db.execute("SELECT username,salt,pwd_hash FROM admin_account").fetchone()
        valid = secrets.compare_digest(self.derive(password.encode(), salt), saved)
        return valid and (username is None or username == login)

    def change(self, username, password):
        with closing(sqlite3.connect(self.path)) as db, db:
            if password:
                salt = secrets.token_bytes(16)
                db.execute("UPDATE admin_account SET username=?,salt=?,pwd_hash=?",
                           (username, salt, self.derive(password.encode(), salt)))
            else:
                db.execute("UPDATE admin_account SET username=?", (username,))


class Limit:
    """Bounded per-peer counters. Do not trust client-supplied proxy headers."""
    def __init__(self, count):
        self.count = count
        self.window = 0
        self.peers = {}

    def take(self, request):
        minute = int(time.monotonic() // 60)
        if self.window != minute:
            self.window = minute
            self.peers.clear()
        peer = request.remote
        if peer not in self.peers and len(self.peers) >= 4096:
            peer = None
        n = self.peers.get(peer, 0)
        if n >= self.count:
            raise web.HTTPTooManyRequests(headers={"Retry-After": "60"})
        self.peers[peer] = n + 1


async def body(request):
    if request.content_type != "application/json":
        raise web.HTTPUnsupportedMediaType()
    try:
        value = json.loads(await request.read())
    except (ValueError, RecursionError):
        raise web.HTTPBadRequest() from None
    if not isinstance(value, dict):
        raise web.HTTPBadRequest()
    return value


@web.middleware
async def no_cache(request, handler):
    headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
               "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer"}
    if request.path.startswith(("/api/", "/v1/", "/relay/")) or request.path == "/healthz":
        headers["X-Robots-Tag"] = "noindex"
    try:
        response = await handler(request)
    except web.HTTPException as exc:
        exc.headers.update(headers)
        raise
    response.headers.update(headers)
    return response


class SiteTraffic:
    """Daily counts in a separate file. Only active browsers stay in memory."""
    def __init__(self, data):
        self.path = data / "traffic.sqlite3"
        self.active = {}
        self.lock = asyncio.Lock()

    def prune(self, now):
        while self.active and (now - self.active[next(iter(self.active))][0] >= 60
                               or len(self.active) > 5000):
            del self.active[next(iter(self.active))]

    def database(self, day):
        db = sqlite3.connect(self.path, timeout=1)
        try:
            db.execute("""CREATE TABLE IF NOT EXISTS daily(
                day INTEGER PRIMARY KEY, visitors INTEGER, home INTEGER, discord INTEGER,
                uk INTEGER, en INTEGER, downloads INTEGER, telegram INTEGER)""")
            db.execute("CREATE TABLE IF NOT EXISTS seen(day INTEGER, browser BLOB PRIMARY KEY)")
            db.execute("CREATE INDEX IF NOT EXISTS seen_day ON seen(day)")
            db.execute("DELETE FROM seen WHERE day < ?", (day,))
            db.execute("DELETE FROM daily WHERE day < ?", (day - 6,))
            return db
        except Exception:
            db.close()
            raise

    def record(self, day, key, page, lang, event):
        view = event == "view"
        with closing(self.database(day)) as db, db:
            new = db.execute("INSERT OR IGNORE INTO seen VALUES(?,?)", (day, key)).rowcount
            db.execute("""INSERT INTO daily VALUES(?,?,?,?,?,?,?,?)
                ON CONFLICT(day) DO UPDATE SET visitors=visitors+excluded.visitors,
                home=home+excluded.home, discord=discord+excluded.discord,
                uk=uk+excluded.uk, en=en+excluded.en, downloads=downloads+excluded.downloads,
                telegram=telegram+excluded.telegram""",
                (day, new, view and page == "/", view and page == "/discord",
                 view and lang == "uk", view and lang == "en",
                 event == "download", event == "telegram"))

    async def visit(self, value):
        if set(value) != {"id", "page", "lang", "event"}:
            raise web.HTTPBadRequest()
        browser, page, lang, event = (value[k] for k in ("id", "page", "lang", "event"))
        if (not isinstance(browser, str) or not re.fullmatch("[0-9a-f]{32}", browser)
                or page not in ("/", "/discord") or lang not in ("uk", "en")
                or event not in ("view", "pulse", "download", "telegram", "leave")):
            raise web.HTTPBadRequest()
        async with self.lock:
            day = int(time.time() // DAY)
            key = digest(f"{day}:{browser}")
            self.prune(time.monotonic())
            if event == "leave":
                self.active.pop(key, None)
                return
            if event != "pulse" or key not in self.active:
                await asyncio.to_thread(self.record, day, key, page, lang, event)
            # Merge tabs and keep the most recently visible page.
            self.active.pop(key, None)
            self.active[key] = (time.monotonic(), page)
            self.prune(time.monotonic())

    def history(self, day):
        with closing(self.database(day)) as db, db:
            db.row_factory = sqlite3.Row
            rows = {r["day"]: dict(r) for r in db.execute("SELECT * FROM daily")}
        return [rows.get(i, dict(day=i, visitors=0, home=0, discord=0,
                                 uk=0, en=0, downloads=0, telegram=0))
                for i in range(day - 6, day + 1)]

    async def report(self, request):
        async with self.lock:
            days = await asyncio.to_thread(self.history, int(time.time() // DAY))
            self.prune(time.monotonic())
            online = len(self.active)
            home = sum(page == "/" for _, page in self.active.values())
            return dict(online=online, home=home, discord=online-home, days=days)


def applications(data):
    db = Licenses(data)
    account = AdminAccount(data, db.path)
    account_lock = asyncio.Lock()
    sessions = {}
    login_limit = Limit(8)
    checks = Limit(600)
    reports = Limit(1800)
    beta_registrations = Limit(120)
    beta_submissions = Limit(20)

    async def beta_install(request):
        beta_registrations.take(request)
        value = await body(request.clone(client_max_size=32769))
        return web.json_response(await asyncio.to_thread(db.beta_install, value))

    async def beta_submit(request):
        nonlocal generation
        beta_submissions.take(request)
        # Match the hosted 32 KiB cap, without changing existing API limits.
        value = await body(request.clone(client_max_size=32769))
        result = await asyncio.to_thread(db.beta_submit, value)
        generation += 1
        return web.json_response(result)

    async def beta_reviews(request):
        page = request.query.get("page", "0")
        if not re.fullmatch("[0-9]{1,7}", page):
            raise web.HTTPBadRequest()
        return web.json_response(await asyncio.to_thread(db.beta_reviews, int(page)))

    async def windows(request):
        reports.take(request)
        grant = await asyncio.to_thread(db.windows_ping, await body(request))
        if grant:
            return web.json_response(grant)
        return web.Response(status=204)

    async def analytics(request):
        result = await traffic.report(request)
        result["windows"] = await asyncio.to_thread(db.windows_report)
        return web.json_response(result)

    visits = Limit(3000)
    traffic = SiteTraffic(data)

    async def visit(request):
        visits.take(request)
        if request.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin":
            raise web.HTTPForbidden()
        await traffic.visit(await body(request))
        return web.Response(status=204)

    stats_lock = asyncio.Lock()
    cached_stats = None
    generation = 0
    strings = json.loads(Path(__file__).with_name("strings.json").read_text("utf-8"))
    pages = {}
    for name in (*site_search.PATHS, "admin"):
        for lang in site_search.LANGS:
            pages[name, lang] = site_search.render(name, lang, strings)

    def language(request):
        for choice in (request.query.get("lang"), request.cookies.get("apex_lang")):
            if choice in ("uk", "en"):
                return choice
        if request.app is admin:
            return "uk"
        best, lang = 0.0, "en"
        for item in request.headers.get("Accept-Language", "").lower().split(","):
            match = re.fullmatch(r"([a-z]{1,8})(?:-[a-z0-9]{1,8})*(?:\s*;\s*q=(0(?:\.\d*)?|1(?:\.0*)?))?", item.strip())
            if match and float(match[2] or 1) > best:
                best = float(match[2] or 1)
                lang = "uk" if match[1] in ("uk", "ru") else "en"
        return lang

    logo = Path(__file__).with_name("icon-192.png")
    if not logo.is_file():
        logo = Path(__file__).resolve().parents[1] / "web" / "icon-192.png"

    async def chat(request):
        try:
            target = (data / "telegram-chat").read_text("ascii").strip()
        except (OSError, UnicodeError):
            target = ""
        if not re.fullmatch(r"https://t\.me/(?:\+[A-Za-z0-9_-]{12,64}|[A-Za-z][A-Za-z0-9_]{4,31})", target):
            raise web.HTTPServiceUnavailable(text="Chat temporarily unavailable. Please try again later."
                                             if language(request) == "en" else
                                             "Чат тимчасово недоступний. Спробуйте пізніше.")
        raise web.HTTPFound(location=target)

    async def health(request):
        return web.json_response({"ok": True, "service": "apex-radio-licensing"})

    async def check(request):
        nonlocal generation
        checks.take(request)
        value = await body(request)
        response = await asyncio.to_thread(db.check, value.get("code"), value.get("device"), value.get("installation_id"))
        generation += 1
        return web.json_response(response)

    async def stats(request):
        nonlocal cached_stats
        # Serve concurrent dashboard polls from one snapshot per second.
        # An activation, revocation or check invalidates it immediately.
        async with stats_lock:
            version = generation
            if (not cached_stats or cached_stats[0] != version or
                    cached_stats[1]["now"] != int(time.time())):
                cached_stats = version, await asyncio.to_thread(db.stats)
            return web.json_response(cached_stats[1])

    def html(request, name):
        lang = language(request)
        template = pages[name, lang]
        # Navigation in automatic mode must not create a manual preference.
        if name in ("public", "discord", "beta") and lang == "en" and request.query.get("lang") != "en":
            template = template.replace('href="/discord?lang=en', 'href="/discord').replace('href="/?lang=en', 'href="/')
        nonce = secrets.token_urlsafe(24)
        policy = (f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; "
                  "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        if name != "admin":
            policy += "; img-src 'self'; media-src 'self'"
        if name == "discord":
            policy = policy.replace("img-src 'self'", "img-src 'self' https://support.discord.com")
        if name not in ("admin", "beta"):
            collect = " https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com"
            for directive in ("connect-src 'self'", "img-src 'self'"):
                policy = policy.replace(directive, directive + collect)
        response = web.Response(text=template.replace("__NONCE__", nonce), content_type="text/html",
                                headers={"Content-Security-Policy": policy, "Content-Language": lang,
                                         "Vary": "Cookie, Accept-Language"})
        if name == "admin" or (name == "beta" and time.time() >= BETA_END):
            response.headers["X-Robots-Tag"] = "noindex"
        if request.query.get("lang") in ("uk", "en"):
            # Host-only display preference, independent of in-memory admin authentication.
            response.set_cookie("apex_lang", lang, max_age=31536000, httponly=True,
                                samesite="Lax", secure=True)
        return response

    async def landing(request):
        return html(request, "public")

    async def discord(request):
        return html(request, "discord")

    async def beta(request):
        return html(request, "beta")

    async def media(request):
        name = request.match_info["name"]
        if name not in {"tour-driver-en.png", "tour-driver.png", "tour-pace-en.png", "tour-pace.png", "tour-review-en.png", "tour-review.png", "tour-track-en.png", "tour-track.png", "tour.js",
                        "rookie.webp", "pro.webp", "coach-line.webp", "android-voice.webp", "platform-android.webp", "platform-windows.webp", "platform-linux.webp",
                        "card-android.webp", "card-linux.webp", "card-windows.webp", "chat-1600.webp",
                        "chat-800.webp", "preview-driver-en.webp", "preview-driver.webp", "preview-pace-en.webp",
                        "preview-pace.webp", "preview-review-en.webp", "preview-review.webp", "preview-track-en.webp",
                        "preview-track.webp", "track-1800.webp", "track-900.webp",
                        "traffic.js", "seaside.jpg", "discord-ps5.jpg", "remote.png", "discord.png", "pair.png",
                        "windows.png", "windows-en.png", "remote-en.png", "discord-en.png", "pair-en.png",
                        "coach-uk.wav", "engineer-uk.wav", "spotter-uk.wav",
                        "coach-en.wav", "engineer-en.wav", "spotter-en.wav"}:
            raise web.HTTPNotFound()
        headers = {"Content-Type": "image/webp"} if name.endswith(".webp") else None
        return web.FileResponse(Path(__file__).with_name("media") / name, headers=headers)

    async def icon(request):
        return web.FileResponse(logo, headers={"Content-Type": "image/png"})

    async def index(request):
        return html(request, "admin")

    # The hosted frontend forwards only these public operations over TLS.
    # Match the resolved handler, never a URL prefix or a client-supplied header.
    public_operations = (chat, health, windows, visit, stats, check, beta_install, beta_submit)

    @web.middleware
    async def auth(request, handler):
        if handler in public_operations:
            return await handler(request)
        # The browser keeps the token in page memory, never in a cookie or URL.
        if request.method != "GET" and request.method != "HEAD":
            if request.headers.get("Origin") != f"{request.scheme}://{request.host}":
                raise web.HTTPForbidden()
        if request.path == "/" or request.path == "/api/login":
            return await handler(request)
        token = request.headers.get("Authorization", "")
        if not token.startswith("Bearer ") or sessions.get(token, 0) <= time.monotonic():
            raise web.HTTPUnauthorized()
        return await handler(request)

    async def login(request):
        login_limit.take(request)
        value = await body(request)
        username = value.get("username")
        async with account_lock:
            if not isinstance(username, str) or not await asyncio.to_thread(
                    account.verify, value.get("password"), username):
                raise web.HTTPUnauthorized()
        now = time.monotonic()
        for key in list(sessions):
            if sessions[key] <= now:
                del sessions[key]
        if len(sessions) >= 16:
            del sessions[next(iter(sessions))]
        token = secrets.token_urlsafe(32)
        sessions["Bearer " + token] = now + SESSION_SECONDS
        return web.json_response({"token": token})

    async def credentials(request):
        login_limit.take(request)
        value = await body(request)
        username, password = value.get("username"), value.get("new_password", "")
        if not isinstance(username, str) or not re.fullmatch(r"[a-zA-Z0-9._-]{3,48}", username):
            raise web.HTTPBadRequest()
        if not isinstance(password, str) or (password and (
                not 12 <= len(password) <= 256 or not password.isprintable() or not password.strip())):
            raise web.HTTPBadRequest()
        async with account_lock:
            token = request.headers.get("Authorization")
            if sessions.get(token, 0) <= time.monotonic():
                raise web.HTTPUnauthorized()
            if not await asyncio.to_thread(account.verify, value.get("current_password")):
                raise web.HTTPForbidden()
            if sessions.get(token, 0) <= time.monotonic():
                raise web.HTTPUnauthorized()
            await asyncio.to_thread(account.change, username, password)
            sessions.clear()
        return web.json_response({"ok": True})

    async def logout(request):
        sessions.pop(request.headers["Authorization"], None)
        return web.json_response({"ok": True})

    async def issue(request):
        data = await body(request)
        result = await asyncio.to_thread(db.issue, data.get("days"), data.get("label", ""))
        return web.json_response(result, status=201)

    async def assign(request):
        nonlocal generation
        value = await body(request)
        result = await asyncio.to_thread(db.grant, value.get("ticket"), value.get("days"))
        generation += 1
        return web.json_response(result)

    async def servers(request):
        page = request.query.get("page", "0")
        if not re.fullmatch("[0-9]{1,8}", page):
            raise web.HTTPBadRequest()
        return web.json_response(await asyncio.to_thread(db.windows_page, int(page)))

    async def listing(request):
        page = request.query.get("page", "0")
        if not re.fullmatch("[0-9]{1,8}", page):
            raise web.HTTPBadRequest()
        return web.json_response(await asyncio.to_thread(db.page, int(page)))

    async def revoke(request):
        nonlocal generation
        await asyncio.to_thread(db.revoke, int(request.match_info["id"]))
        generation += 1
        return web.json_response({"ok": True})

    public = web.Application(client_max_size=2048, middlewares=[no_cache])
    async def discovery(request):
        if request.path == "/sitemap.xml":
            return web.Response(text=site_search.sitemap(), content_type="application/xml")
        return web.Response(text=Path(__file__).with_name(request.path[1:]).read_text("utf8"))

    async def unslash(request):
        raise web.HTTPMovedPermanently(location=request.rel_url.with_path(request.path[:-1], keep_query=True))

    public.add_routes([web.get(path, discovery) for path in ("/robots.txt", "/llms.txt", "/sitemap.xml")])
    async def guide(request):
        return html(request, request.path[1:])

    public.add_routes([web.get(path + "/", unslash) for path in site_search.PATHS.values() if path != "/"])
    public.add_routes([web.get("/" + name, guide) for name in site_search.GUIDES])
    public.add_routes([web.get("/", landing), web.get("/discord", discord), web.get("/beta", beta),
                       web.get("/media/{name}", media), web.get("/icon-192.png", icon)])
    admin = web.Application(client_max_size=2048, middlewares=[no_cache, auth])
    for listener, prefix in ((public, ""), (admin, "/relay")):
        listener.add_routes([web.get(prefix + "/chat", chat), web.get(prefix + "/healthz", health),
                             web.post(prefix + "/v1/beta-install", beta_install), web.post(prefix + "/api/v1/beta", beta_submit),
                             web.post(prefix + "/v1/windows", windows), web.post(prefix + "/api/visit", visit),
                             web.get(prefix + "/v1/stats", stats), web.post(prefix + "/v1/check", check)])
    admin.add_routes([web.get("/", index), web.post("/api/login", login), web.post("/api/credentials", credentials),
                      web.get("/api/beta", beta_reviews),
                      web.post("/api/logout", logout), web.post("/api/licenses", issue),
                      web.get("/api/windows", servers), web.post("/api/windows/grant", assign), web.get("/api/analytics", analytics), web.get("/api/licenses", listing),
                      web.post(r"/api/licenses/{id:[0-9]{1,18}}/revoke", revoke)])
    return public, admin


def admin_tls(data):
    cert, key = data / "admin.pem", data / "admin.key"
    if not (cert.exists() or key.exists()):
        return None
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    return context


async def serve():
    os.umask(0o077)
    data = Path("/data")
    tls = admin_tls(data)
    runners = []
    try:
        for app, port in zip(applications(data), (8080, 8081)):
            runner = web.AppRunner(app, access_log=None, handle_signals=not runners)
            await runner.setup()
            runners.append(runner)
            await web.TCPSite(runner, "0.0.0.0", port, ssl_context=tls if port == 8081 else None).start()
        await asyncio.Event().wait()
    finally:
        for runner in reversed(runners):
            await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(serve())
