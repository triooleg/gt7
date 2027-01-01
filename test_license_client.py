import asyncio
from datetime import datetime, timezone
import ipaddress
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from aiohttp.test_utils import TestClient, TestServer

import apex_license as lic
import server


class Checks(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.now = 1800000000
        self.calls = []
        self.available = True
        self.code = 'AR' + 'B'*30

    def request(self, code, device):
        self.calls.append((code, device))
        if not self.available:
            raise TimeoutError()
        return dict(valid=True, reason='ok', expires_at=1800000000 + 90*86400)

    def client(self):
        return lic.Entitlement(self.home, self.request, lambda: self.now)

    def test_install_and_expiry_boundary(self):
        (self.home/'license-start').write_text(str(self.now), 'ascii')
        self.now = lic.trial_end(self.now) - 1
        self.assertTrue(self.client().status()['allowed'])
        self.now += 1
        self.assertEqual(self.client().status()['status'], 'expired')
        self.now -= 20
        self.assertFalse(self.client().status()['allowed'])
        self.assertFalse(self.calls)

    def test_calendar_trial_migration(self):
        def stamp(y, m, d):
            return int(datetime(y, m, d, 23, 59, 47, tzinfo=timezone.utc).timestamp())
        for y, m, d, ny, nm, nd in (
            (2026, 12, 29, 2027, 1, 29), (2027, 1, 31, 2027, 2, 28),
            (2028, 1, 31, 2028, 2, 29), (2028, 2, 29, 2028, 3, 29),
            (2027, 3, 31, 2027, 4, 30), (2027, 2, 1, 2027, 3, 1)
        ):
            with self.subTest(start=(y, m, d)), TemporaryDirectory() as tmp:
                start, old_end = stamp(y, m, d), stamp(ny, nm, nd)
                self.home = Path(tmp)
                self.now = start
                expected = start + 30 * 86400
                client = self.client()
                self.assertEqual(client.status()['expires_at'], expected)
                self.assertIn('30 дней', client.status()['message'])
                with client.connection() as db:
                    db.execute('UPDATE entitlement SET expires=?', (old_end,))
                self.now = expected - 1
                self.assertTrue(self.client().status()['allowed'])
                self.now = expected
                self.assertEqual(self.client().status()['status'], 'expired')
                self.assertEqual(self.client().status()['expires_at'], expected)
                self.assertFalse(self.calls)

    def test_migrate_trial_preserves_start_and_device(self):
        client = self.client()
        start = self.now
        with client.connection() as db:
            device = db.execute('SELECT device FROM entitlement').fetchone()[0]
            db.execute('UPDATE entitlement SET expires=?', (start + 15 * 86400,))
        self.now += 17 * 86400
        self.assertEqual(client.status()['status'], 'expired')
        self.assertEqual(self.client().status()['status'], 'trial')
        with client.connection() as db:
            row = db.execute('SELECT started, device, seen, expires FROM entitlement').fetchone()
            self.assertEqual(tuple(row), (start, device, self.now, lic.trial_end(start)))
        self.now = lic.trial_end(start)
        self.assertEqual(self.client().status()['status'], 'expired')
        self.assertFalse(self.calls)

    def test_paid_expiry_unchanged(self):
        self.now = int(datetime(2027, 1, 1, tzinfo=timezone.utc).timestamp())
        for days in (15, 31):
            with self.subTest(days=days):
                client = self.client()
                expiry = self.now + days * 86400
                client.request = lambda *_: dict(valid=True, reason='ok', expires_at=expiry)
                self.assertEqual(client.status(self.code)['status'], 'active')
                self.assertEqual(self.client().status()['expires_at'], expiry)

    def test_invalid_marker_does_not_renew_trial(self):
        stamp = self.home / 'license-start'
        stamp.write_text(str(self.now + 86400), 'ascii')
        client = self.client()
        self.assertFalse(client.status()['allowed'])
        with client.connection() as db:
            db.execute('UPDATE entitlement SET started=?,expires=?', (self.now-15*86400, self.now))
        self.assertFalse(self.client().status()['allowed'])

    def test_three_checks_recovery_and_restart(self):
        self.assertTrue(self.client().status(self.code)['success'])
        self.available = False
        for i in range(1, 4):
            self.now += lic.INTERVAL - 1
            self.assertTrue(self.client().status()['allowed'])
            self.assertEqual(len(self.calls), i)
            self.now += 1
            state = self.client().status()
            self.assertEqual(state['failures'], i)
            self.assertEqual(state['allowed'], i < 3)
            self.assertEqual(self.client().status(), state)
        self.available = True
        self.now += lic.INTERVAL
        self.assertEqual(self.client().status()['status'], 'active')
        self.assertEqual(len(self.calls), 5)
        self.assertEqual(len(set(self.calls)), 1)

    def test_bad_activation_does_not_replace_license(self):
        m = self.client()
        state = m.status(self.code)
        self.assertFalse(m.status('wrong')['success'])
        self.available = False
        self.assertFalse(m.status('AR' + 'X'*30)['success'])
        self.assertEqual(m.status(), state)
        self.assertNotIn(self.code, json.dumps(state))

    def test_revocation_and_reset(self):
        m = self.client()
        m.status(self.code)
        m.request = lambda *_: dict(valid=False, reason='revoked', expires_at=None)
        for failures in [1, 2]:
            self.now += lic.INTERVAL
            self.assertEqual(m.status()['failures'], failures)
        self.now += lic.INTERVAL
        self.assertEqual(self.client().status()['failures'], 0)
        for failures in [1, 2, 3]:
            self.now += lic.INTERVAL
            self.assertEqual(m.status()['failures'], failures)
        self.assertEqual(m.status()['status'], 'unconfirmed')
        self.assertTrue(self.client().status(self.code)['allowed'])


class LockedApp(unittest.IsolatedAsyncioTestCase):
    async def test_linux_serial_only_for_paired_remotes(self):
        with TemporaryDirectory() as tmp, patch.multiple(
                server, data=Path(tmp), source='live', net=ipaddress.ip_network('127.0.0.0/8')
        ), patch.object(lic, 'linux_installation', return_value=True), patch.object(lic, 'BETA_POLL_END', 0), \
                patch.object(lic, 'build_opener') as opener:
            Path(tmp, 'sessions.json').write_text(json.dumps({'fixture': time.time()+60}))
            serial = 'AR-ABCD-0123-CDEF-4567-AB89'
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.read.return_value = json.dumps(dict(serial=serial, code=None, expires_at=None))
            app = server.make_app(linux_serial=True)
            app.cleanup_ctx.pop(0)
            host = {'Host': server.origin.split('//')[1], 'Origin': server.origin}
            auth = dict(host, Cookie='hc=fixture')
            async with TestClient(TestServer(app)) as c:
                uri = '/api/v1/license/serial'
                self.assertEqual((await c.post(uri, headers=host)).status, 401)
                self.assertEqual((await c.post(uri, headers=dict(host, Cookie='hc=unpaired'))).status, 401)
                self.assertEqual((await c.post(uri, headers=dict(auth, Origin='http://other'))).status, 403)
                self.assertEqual((await c.post(uri, headers=dict(host, Cookie='hc_relay=fake'))).status, 401)
                self.assertEqual((await c.get(uri, headers=auth)).status, 405)
                opener.assert_not_called()
                reply = await c.post(uri, headers=auth)
                self.assertEqual(reply.headers['Cache-Control'], 'no-store')
                self.assertEqual(await reply.json(), dict(serial=serial))
                self.assertEqual(await (await c.post(uri, headers=auth)).json(), dict(serial=serial))
                opener.return_value.open.assert_called_once()
                request = opener.return_value.open.call_args.args[0]
                self.assertEqual(request.full_url, lic.ORIGIN+'/v1/beta-install')
                body = json.loads(request.data)
                self.assertEqual(body['platform'], 'linux')
                self.assertFalse(body['paid'])
                self.assertRegex(body['device'], r'^[0-9a-f]{64}$')
                result = await (await c.get('/api/v1/license', headers=auth)).json()
                self.assertTrue(result['serial_available'])
                self.assertNotIn(serial, json.dumps(result))

    async def test_linux_background_verifies_trial_gift_and_hides_code(self):
        with TemporaryDirectory() as tmp, patch.multiple(
                server, data=Path(tmp), source='live', net=ipaddress.ip_network('127.0.0.0/8')
        ), patch.object(lic, 'linux_installation', return_value=True), patch.object(lic, 'BETA_POLL_END', time.time()+60), \
                patch.object(lic, 'build_opener') as opener, patch.object(lic, 'windows_installation', return_value=None):
            Path(tmp, 'sessions.json').write_text(json.dumps({'fixture': time.time()+60}))
            code = 'AR' + 'X'*30
            end = int(time.time()) + 365*86400
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.read.side_effect = [
                json.dumps(dict(serial='AR-ABCD-0123-CDEF-4567-AB89', code=code, expires_at=end+60)),
                json.dumps(dict(ok=True, service='apex-radio-licensing')),
                json.dumps(dict(valid=True, reason='ok', expires_at=end))]
            app = server.make_app(linux_serial=True)
            app.cleanup_ctx.pop(0)
            auth = {'Cookie': 'hc=fixture', 'Origin': server.origin, 'Host': server.origin.split('//')[1]}
            async with TestClient(TestServer(app)) as c:
                for _ in range(50):
                    info = await (await c.get('/api/v1/license', headers=auth)).json()
                    if info['status']=='active':
                        break
                    await asyncio.sleep(.02)
                self.assertEqual(info['status'], 'active')
                self.assertEqual(info['expires_at'], end)
                self.assertNotIn(code, json.dumps(info))
                self.assertEqual(opener.return_value.open.call_count, 3)

    def test_linux_registration_scope(self):
        with patch.dict(os.environ, {'SOURCE':'live'}, clear=True), patch.object(lic.sys, 'platform', 'linux'):
            self.assertTrue(lic.linux_installation())
            for settings in ({'SOURCE':'demo'}, {'SOURCE':'fixture'}, {'ANDROID_ROOT':'/system'}):
                with patch.dict(os.environ, settings):
                    self.assertFalse(lic.linux_installation())
            with patch.object(lic.sys, 'platform', 'win32'):
                self.assertFalse(lic.linux_installation())

    async def test_activation_while_locked(self):
        with TemporaryDirectory() as tmp, patch.multiple(
                server, data=Path(tmp), source='demo', net=ipaddress.ip_network('127.0.0.0/8')
        ), patch.dict(os.environ, APEX_LICENSE_HOME=tmp):
            Path(tmp, 'license-start').write_text(str(int(time.time())-32*86400), 'ascii')
            Path(tmp, 'sessions.json').write_text(json.dumps({'fixture': time.time()+60}))
            app = server.make_app()
            app.cleanup_ctx.pop(0)  # no telemetry, database or synthesized audio
            auth = {'Cookie': 'hc=fixture', 'Origin': server.origin, 'Host':server.origin.split('//')[1]}
            async with TestClient(TestServer(app)) as c:
                uri = '/api/v1/license'
                self.assertEqual((await c.get(uri, headers={'Host':auth['Host']})).status, 401)
                self.assertEqual((await c.get('/api/v1/live', headers=auth)).status, 403)
                self.assertEqual((await (await c.get(uri, headers=auth)).json())['status'], 'expired')
                self.assertEqual((await c.post(uri, headers=dict(auth, Origin='http://other'), json={})).status, 403)
                with patch('apex_license.build_opener') as opener:
                    fetch = opener.return_value.open.return_value.__enter__.return_value
                    fetch.read.side_effect = [
                        json.dumps(dict(ok=True,service='apex-radio-licensing')),
                        json.dumps(dict(valid=True,reason='ok',expires_at=int(time.time())+600))]
                    res = await c.post(uri, headers=auth, json={'code':'AR'+'C'*30})
                    self.assertTrue((await res.json())['allowed'])
                    self.assertEqual((await (await c.get(uri, headers=auth)).json())['status'], 'active')
