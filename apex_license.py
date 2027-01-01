"""Persistent installation entitlement shared by the Windows shell and HTTP host."""
import calendar
import contextlib
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import time
from urllib.request import build_opener, HTTPRedirectHandler, Request

ORIGIN = 'https://ap-radio.yoleotard.com'
TRIAL = 30 * 86400
INTERVAL = 3 * 3600
BETA_POLL_END = int(datetime(2027, 4, 2, tzinfo=timezone.utc).timestamp())
UNAVAILABLE = 'Сервер лицензий недоступен. Проверьте подключение и повторите попытку.'
ERRORS = {'expired': 'Срок лицензии истёк.', 'revoked': 'Лицензия отозвана.',
          'invalid': 'Неверный код лицензии.', 'bound': 'Код уже привязан к другой установке.'}


def trial_end(started):
    return started + TRIAL


def legacy_trial(started, expires):
    """Recognize only the original 15-day or calendar-month trial."""
    if expires == started + 15 * 86400:
        return True
    if expires == trial_end(started):
        return False
    start = datetime.fromtimestamp(started, timezone.utc)
    year = start.year + (start.month == 12)
    month = start.month % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return expires == int(start.replace(year=year, month=month, day=day).timestamp())


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def windows_installation():
    """Random per-profile ID, independent of the license and the PS5."""
    if sys.platform != 'win32' or os.environ.get('SOURCE') != 'live':
        return None
    try:
        base = Path(os.environ['LOCALAPPDATA'])
        root = Path(__file__).resolve().parent
        home = base / 'ApexRadio'
        if (root != base / 'Programs' / 'ApexRadio'
                or Path(os.environ['APEX_LICENSE_HOME']) != home
                or (root / '.apex-install').read_text('utf-8-sig') != 'ApexRadio.Desktop.2'
                or not (home / 'license-start').is_file()):
            return None
        path = home / 'installation-id'
        if not path.exists():
            try:
                with path.open('x', encoding='ascii') as output:
                    output.write(secrets.token_hex(16))
            except FileExistsError:
                pass
        value = path.read_text('ascii').strip()
        return value if re.fullmatch('[a-f0-9]{32}', value) else None
    except (OSError, KeyError, ValueError):
        return None


def linux_installation():
    """Only the live native Linux server (including Docker), never Android's embedded Python."""
    return (sys.platform == "linux" and os.environ.get("SOURCE", "live") == "live"
            and not hasattr(sys, "getandroidapilevel") and "ANDROID_ROOT" not in os.environ)


def verify(code, device):
    # Never follow a redirect with a license or send a code to a default proxy site.
    client = build_opener(NoRedirect())
    with client.open(ORIGIN + '/healthz', timeout=4) as response:
        health = json.loads(response.read(1024))
        if health.get('service') != 'apex-radio-licensing' or health.get('ok') is not True:
            raise ValueError('Wrong upstream')
    payload = dict(code=code, device=device)
    installation = windows_installation()
    if installation:
        payload['installation_id'] = installation
    body = json.dumps(payload).encode()
    req = Request(ORIGIN + '/v1/check', data=body, headers={'Content-Type': 'application/json'})
    with client.open(req, timeout=5) as response:
        return json.loads(response.read(4096))


def seal(raw, decrypt=False):
    if os.name == 'nt':
        from windows.relay import protect
        return protect(raw, decrypt=decrypt)
    return raw


class Entitlement:
    def __init__(self, home, request=verify, clock=time.time):
        self.home = Path(home)
        self.request, self.clock = request, clock
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.path = self.home / 'license.sqlite3'
        stamp = self.home / 'license-start'
        now = int(clock())
        with self.connection() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS entitlement (
                id INTEGER PRIMARY KEY CHECK(id=1), device TEXT NOT NULL,
                started INTEGER NOT NULL, code BLOB, expires INTEGER NOT NULL,
                failures INTEGER DEFAULT 0, due INTEGER DEFAULT 0, reason TEXT DEFAULT '',
                seen INTEGER NOT NULL)""")
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT started,expires,code IS NULL AS trial FROM entitlement WHERE id=1').fetchone()
            if row is None:
                if not stamp.exists():
                    with stamp.open('x', encoding='ascii') as f:
                        f.write(str(now))
                started = self.read_start(stamp)
                if not 0 < started <= now + 60:
                    started = 0
                db.execute('INSERT INTO entitlement(id,device,started,expires,seen) VALUES(1,?,?,?,?)',
                           (secrets.token_hex(32), started, trial_end(started) if started else 0, now))
            elif (row['trial'] and 0 < row['started'] <= now + 60
                  and legacy_trial(row['started'], row['expires'])
                  and (not stamp.exists() or self.read_start(stamp) == row['started'])):
                # Only a legacy trial can enter here. Never change a paid expiry.
                db.execute('UPDATE entitlement SET expires=? WHERE id=1', (trial_end(row['started']),))

    @staticmethod
    def read_start(stamp):
        try:
            return int(stamp.read_text('utf-8-sig').strip())
        except ValueError:
            return 0

    @contextlib.contextmanager
    def connection(self):
        with contextlib.closing(sqlite3.connect(self.path, timeout=12)) as db:
            if os.name != 'nt':
                os.chmod(self.path, 0o600)
            db.row_factory = sqlite3.Row
            with db:
                yield db

    @staticmethod
    def result(row, now):
        failed = row['failures']
        if now >= row['expires']:
            status = 'expired'
            message = ERRORS['expired'] if row['code'] else 'Пробный период закончился. Введите код лицензии.'
        elif failed >= 3:
            status = 'unconfirmed'
            message = 'Три проверки не пройдены. Проверьте лицензию. ' + ERRORS.get(row['reason'], UNAVAILABLE)
        elif failed:
            status, message = 'warning', f'Проверка не пройдена ({failed} из 3). Повтор через 3 часа.'
        elif row['code']:
            status, message = 'active', 'Лицензия подтверждена.'
        else:
            status, message = 'trial', 'Пробный период — 30 дней.'
        return dict(status=status, allowed=status in ('trial', 'active', 'warning'),
                    expires_at=row['expires'], failures=failed, message=message, success=True)

    def beta_install(self, *, background=False, platform="windows"):
        """Only the installed Windows shell and live Linux host can request a public serial."""
        if platform == "windows":
            if not windows_installation():
                return {}
        elif platform != "linux" or not linux_installation():
            return {}
        with self.connection() as db:
            row = db.execute('SELECT device, expires, code IS NOT NULL AS paid FROM entitlement WHERE id=1').fetchone()
        paid = bool(row['paid'])
        if paid and background:
            return {}
        payload = dict(platform=platform, device=row['device'], paid=paid,
                       trial_end=0 if paid else row['expires'])
        request = Request(ORIGIN + '/v1/beta-install', data=json.dumps(payload).encode(),
                          headers={'Content-Type': 'application/json'})
        # Do not hold a database lock while registering. The server may be offline.
        with build_opener(NoRedirect()).open(request, timeout=5) as response:
            if response.status != 200:
                return {}
            reply = json.loads(response.read(4096))
        serial = reply.get('serial')
        if not isinstance(serial, str) or not re.fullmatch(r'AR(?:-[0-9A-F]{4}){5}', serial):
            return {}
        assigned = False
        code = reply.get('code')
        if not paid and isinstance(code, str) and code:
            # Use the same device binding, expiry check and DPAPI storage as manual activation.
            assigned = self.status(code, trial_device=row['device'])['success']
        return dict(serial=serial, assigned=assigned)

    def status(self, activation=None, *, trial_device=None):
        # A write transaction serializes the check across the desktop and server.
        # All calls from aiohttp execute on a worker thread.
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            def current():
                return db.execute('SELECT * FROM entitlement WHERE id=1').fetchone()
            row = current()
            now = max(int(self.clock()), row['seen'])
            if trial_device is not None and (row['code'] is not None or row['device'] != trial_device):
                # A manual activation or administrator grant won while the registration was in flight.
                return dict(self.result(row, now), success=False)
            if now - row['seen'] >= 60 or now >= row['expires'] > row['seen']:
                db.execute('UPDATE entitlement SET seen=?', (now,))
            if activation is None and (not row['code'] or now < row['due']):
                return self.result(row, now)
            if activation is not None:
                code = re.sub(r'[\s-]', '', activation.upper())
                if not re.fullmatch(r'AR[A-Z2-7]{30}', code):
                    return dict(self.result(row, now), success=False, message=ERRORS['invalid'])
            try:
                if activation is None:
                    code = seal(row['code'], True).decode('ascii')
                reply = self.request(code, row['device'])
                expiry, reason = reply['expires_at'], reply['reason']
                now = max(now, int(self.clock()))
                if reply['valid'] is True and reason == 'ok' and type(expiry) is int and now < expiry < 253402300800:
                    db.execute("""UPDATE entitlement SET code=?,expires=?,due=?,failures=0,reason='',seen=?""",
                               (seal(code.encode('ascii')), expiry, now + INTERVAL, now))
                    return self.result(current(), now)
                if reply['valid'] is not False or reason not in ERRORS:
                    reason = 'unavailable'
            except Exception:
                # Network errors and malformed responses never leak the submitted code.
                reason = 'unavailable'
            if activation is not None:
                return dict(self.result(row, now), success=False, message=ERRORS.get(reason, UNAVAILABLE))
            db.execute('UPDATE entitlement SET failures=min(3,failures+1),due=?,reason=?,seen=?',
                       (now + INTERVAL, reason, now))
            return self.result(current(), now)


if __name__ == '__main__':
    try:
        home = os.environ['APEX_LICENSE_HOME']
        action, = sys.argv[1:]
        if action not in ('activate', 'status'):
            raise ValueError()
        value = Entitlement(home).status(sys.stdin.readline(256).strip() if action == 'activate' else None)
    except Exception:
        value = dict(allowed=False, status='storage_error', failures=0, expires_at=0, success=False,
                     message='Проверьте доступ к папке лицензии.')
    # The native Windows shell is Ukrainian. The web API keeps both UI languages.
    messages = {
        UNAVAILABLE: 'Сервер ліцензій недоступний. Перевірте з’єднання й повторіть спробу.',
        ERRORS['expired']: 'Строк дії ліцензії минув.',
        ERRORS['revoked']: 'Ліцензію відкликано.',
        ERRORS['invalid']: 'Неправильний код ліцензії.',
        ERRORS['bound']: 'Код уже прив’язано до іншої інсталяції.',
        'Пробный период закончился. Введите код лицензии.': 'Пробний період закінчився. Введіть код ліцензії.',
        'Три проверки не пройдены. Проверьте лицензию. ': 'Три невдалі перевірки. Перевірте ліцензію. ',
        'Лицензия подтверждена.': 'Ліцензію підтверджено.',
        'Пробный период — 30 дней.': 'Пробний період — 30 днів.',
        'Проверьте доступ к папке лицензии.': 'Перевірте доступ до папки ліцензії.',
    }
    for source, translation in messages.items():
        value['message'] = value['message'].replace(source, translation)
    if value['status'] == 'warning' and value['success']:
        value['message'] = f"Перевірку не пройдено ({value['failures']} з 3). Повтор через 3 години."
    print(json.dumps(value))
