import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from windows import desktop, updates
import apex_license


class ReportingTests(unittest.TestCase):
    def test_installation_scope_and_stability(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp).resolve()
            home = base / 'ApexRadio'
            home.mkdir()
            (home / 'license-start').write_text("1")
            app = base / 'Programs' / 'ApexRadio'
            app.mkdir(parents=True)
            settings = dict(LOCALAPPDATA=str(base), APEX_LICENSE_HOME=str(home), SOURCE='live')
            with patch.dict(os.environ, settings), patch.object(sys, 'platform', 'win32'), \
                    patch.object(apex_license, '__file__', str(app / 'apex_license.py')):
                self.assertIsNone(apex_license.windows_installation())
                (app / '.apex-install').write_text('ApexRadio.Desktop.2')
                with patch.dict(os.environ, SOURCE='demo'):
                    self.assertIsNone(apex_license.windows_installation())
                with patch.object(apex_license, '__file__', str(base / 'fixture' / 'apex_license.py')):
                    self.assertIsNone(apex_license.windows_installation())
                self.assertFalse((home / 'installation-id').exists())
                installation = apex_license.windows_installation()
                self.assertRegex(installation, '^[a-f0-9]{32}$')
                self.assertEqual(installation, apex_license.windows_installation())
                (home / 'installation-id').write_text('invalid')
                self.assertIsNone(apex_license.windows_installation())

    def test_heartbeat_payload(self):
        with patch('urllib.request.build_opener') as opener, \
                patch.dict(os.environ, {}, clear=True), \
                patch.object(apex_license, 'windows_installation', return_value=None) as installation:
            desktop.report('trial', '123', '0')
            opener.assert_not_called()
            installation.return_value = 'a'*32
            for status, expected in [('trial','trial'), ('active','licensed'), ('warning','unknown'),
                                     ('expired','expired'), ('unconfirmed','unknown')]:
                live = status == 'active'
                desktop.main(['report', status, '123' if live else '-', str(int(live))])
                request = opener.return_value.open.call_args.args[0]
                self.assertEqual(request.full_url, apex_license.ORIGIN + '/v1/windows')
                self.assertEqual(json.loads(request.data), dict(id='a'*32, state=expected,
                    version=(desktop.ROOT / 'VERSION').read_text().strip(),
                    expires_at=123 if live else None, running=live))

    def test_heartbeat_first_install_timestamp(self):
        with tempfile.TemporaryDirectory() as home, patch.dict(os.environ, APEX_LICENSE_HOME=home), \
                patch('urllib.request.build_opener') as opener, \
                patch.object(apex_license, 'windows_installation', return_value='a'*32):
            stamp = Path(home) / 'license-start'
            for raw in (None, 'bad', '0', '-1', '9999999999999', '1700000000', '\ufeff1700000000\n'):
                if raw is not None:
                    stamp.write_text(raw, encoding='utf8')
                desktop.report('active', '1900000000', '1')
                payload = json.loads(opener.return_value.open.call_args.args[0].data)
                if raw and '1700000000' in raw:
                    self.assertEqual(payload['installed_at'], 1700000000)
                else:
                    self.assertNotIn('installed_at', payload)

    def test_link_only_on_real_license_verification(self):
        with patch.object(apex_license, 'build_opener') as client, \
                patch.object(apex_license, 'windows_installation', return_value='b'*32):
            client.return_value.open.side_effect = [
                io.BytesIO(b'{"ok":true,"service":"apex-radio-licensing"}'), io.BytesIO(b'{}')]
            apex_license.verify('test-code', 'test-device')
            request = client.return_value.open.call_args.args[0]
            self.assertEqual(json.loads(request.data), dict(code='test-code', device='test-device',
                                                          installation_id='b'*32))


class BetaInstallationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.now = 1800000000
        self.gift = 'AR' + 'C'*30
        self.serial = 'AR-ABCD-1234-5678-EF90-1234'
        self.checked = []
        self.client = apex_license.Entitlement(temp.name, self.verify, lambda: self.now)
        for name in ('windows_installation', 'build_opener'):
            ctx = patch.object(apex_license, name)
            self.addCleanup(ctx.stop)
            setattr(self, name, ctx.start())
        self.windows_installation.return_value = 'f'*32
        self.send = self.build_opener.return_value.open

    def verify(self, code, device):
        self.checked.append((code, device))
        return dict(valid=True, reason='ok', expires_at=self.now+365*86400)

    def respond(self, **changes):
        body = dict(serial=self.serial, code=self.gift, expires_at=self.now+500*86400)
        body.update(changes)
        reply = self.send.return_value.__enter__.return_value
        reply.status = 200
        reply.read.return_value = json.dumps(body).encode()

    def test_trial_redeems_only_through_verification(self):
        self.respond()
        self.assertEqual(self.client.beta_install(background=True), dict(serial=self.serial, assigned=True))
        request = self.send.call_args.args[0]
        self.assertEqual(request.full_url, apex_license.ORIGIN+'/v1/beta-install')
        self.assertIsInstance(self.build_opener.call_args.args[0], apex_license.NoRedirect)
        body = json.loads(request.data)
        self.assertEqual(body, dict(device=self.checked[0][1], platform='windows', paid=False,
                                    trial_end=self.now+apex_license.TRIAL))
        self.assertEqual(self.checked[0][0], self.gift)
        self.assertEqual(self.client.status()['expires_at'], self.now+365*86400)
        self.client.beta_install(background=True)
        self.assertEqual(self.send.call_count, 1)
        self.assertEqual(self.client.beta_install(), dict(serial=self.serial, assigned=False))
        self.assertEqual(len(self.checked), 1)
        self.assertEqual(json.loads(self.send.call_args.args[0].data),
                         dict(body, paid=True, trial_end=0))

    def test_no_profile_invalid_serial_and_no_gift(self):
        self.windows_installation.return_value = None
        self.assertEqual(self.client.beta_install(), {})
        self.send.assert_not_called()
        self.windows_installation.return_value = 'a'*32
        self.respond(serial='invalid')
        self.assertEqual(self.client.beta_install(), {})
        self.respond(code=None)
        self.assertEqual(self.client.beta_install(), dict(serial=self.serial, assigned=False))
        self.assertEqual(self.checked, [])
        self.assertEqual(self.client.status()['status'], 'trial')

    def test_manual_activation_while_registration_pending(self):
        self.respond()
        manual = 'AR' + 'D'*30
        def activate(*args, **kwargs):
            self.client.status(manual)
            return self.send.return_value
        self.send.side_effect = activate
        self.assertFalse(self.client.beta_install()['assigned'])
        self.assertEqual([c for c, _ in self.checked], [manual])

    def test_expired_trial_receives_pending_gift_without_reset_on_network_failure(self):
        self.now += apex_license.TRIAL+100
        self.respond()
        self.client.request = lambda *args: {}
        self.assertFalse(self.client.beta_install()['assigned'])
        self.assertEqual(self.client.status()['status'], 'expired')
        self.client.request = self.verify
        self.assertTrue(self.client.beta_install()['assigned'])
        self.assertEqual(self.client.status()['status'], 'active')


class DesktopTests(unittest.TestCase):
    def test_console_selection(self):
        old = dict(id="first", ip="192.168.1.10")
        moved = dict(old, ip="192.168.1.11")
        other = dict(old, id="second")
        self.assertIsNone(desktop.choose([], old))
        self.assertIsNone(desktop.choose([other], old))
        self.assertIsNone(desktop.choose([other, moved], {}))
        self.assertEqual(desktop.choose([other, moved], old), moved)
        self.assertEqual(desktop.choose([moved], {}), moved)
        self.assertEqual(desktop.choose([other], dict(ip=old["ip"])), other)

    def setUp(self):
        self.blob = b"MZ" + bytes(5000)
        self.asset = dict(name=updates.EXE, size=len(self.blob),
                          digest="sha256:" + hashlib.sha256(self.blob).hexdigest(),
                          browser_download_url="https://github.com/triooleg/gt7/releases/download/v2.10.0/ApexRadioSetup.exe")
        self.release = dict(tag_name="v2.10.0", assets=[self.asset], draft=False, prerelease=False)

    def test_version(self):
        self.assertEqual(updates.select(self.release, "2.9.9")["version"], "2.10.0")
        for previous in ("2.10.0", "3.0.0"):
            self.assertIsNone(updates.select(self.release, previous))
        for field in ("draft", "prerelease"):
            self.assertIsNone(updates.select(dict(self.release, **{field: True}), "2.0.0"))

    def test_untrusted_asset(self):
        for change in ({"digest": None}, {"browser_download_url": "https://example.org/x"}, {"size": -1}):
            with self.assertRaises(ValueError):
                updates.select(dict(self.release, assets=[dict(self.asset, **change)]), "2.0.0")

    def test_compact_update_requires_exact_runtime(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "windows").mkdir()
            (root / "py").mkdir()
            path = root / "py/python.exe"
            path.write_bytes(self.blob)
            manifest = (hashlib.sha256(self.blob).hexdigest()+" py/python.exe\n").encode()
            name = "ApexRadioUpdate-" + hashlib.sha256(manifest).hexdigest() + ".exe"
            asset = dict(self.asset, name=name, browser_download_url=self.asset["browser_download_url"].replace(updates.EXE, name))
            self.release["assets"].append(asset)
            choose = lambda: updates.select(self.release, "2.0.3", root)
            self.assertFalse(choose()["compact"])
            (root / "windows/runtime.sha256").write_bytes(manifest)
            self.assertTrue(choose()["compact"])
            self.assertEqual(choose()["url"], asset["browser_download_url"])
            with patch.dict(asset, digest=""):
                with self.assertRaises(ValueError):
                    choose()
            path.write_bytes(b"broken")
            self.assertFalse(choose()["compact"])
            path.unlink()
            self.assertFalse(choose()["compact"])

    def test_corrupt_update_never_replaces_verified_file(self):
        info = updates.select(self.release, "2.0.0")
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            for i, body in enumerate((self.blob, self.blob[1:], self.blob + b"!", bytes(len(self.blob)))):
                stream = io.BytesIO(body)
                stream.geturl = lambda: info["url"]
                with patch.object(updates, "urlopen", return_value=stream):
                    if not i:
                        updates.download(info, folder)
                    else:
                        with self.assertRaises(ValueError):
                            updates.download(info, folder)
                self.assertEqual((folder / updates.EXE).read_bytes(), self.blob)
                self.assertEqual(len(list(folder.iterdir())), 1)
