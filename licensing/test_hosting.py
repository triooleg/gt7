"""Cross-runtime regression on an isolated database. No network or real codes."""
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import unittest

from licensing import service


@unittest.skipUnless(shutil.which("php"), "PHP CLI required")
class HostingTests(unittest.TestCase):
    def test_migration_roundtrip(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            password = secrets.token_urlsafe(32)
            (folder / "admin-password").write_text(password, encoding="ascii")
            licenses = service.Licenses(folder)
            account = service.AdminAccount(folder, licenses.path)
            device = secrets.token_hex(32)
            issued = licenses.issue(7, "Перенос")
            old = licenses.check(issued["code"], device, None)
            args = ["php"]
            if "pdo_sqlite" not in subprocess.check_output(["php", "-m"], text=True):
                ext = Path(shutil.which("php")).parent / "ext"
                if (ext / "php_pdo_sqlite.dll").exists():
                    args += ["-d", f"extension_dir={ext}", "-d", "extension=pdo_sqlite"]
                else:
                    self.skipTest("PHP pdo_sqlite required")
            script = """
                require 'Auth.php';
                require 'Licenses.php';
                [$path,$password,$code,$device] = json_decode(stream_get_contents(STDIN), true);
                $db = new PDO('sqlite:'.$path);
                $auth = new Auth($db);
                $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer '.$auth->login([
                    'username'=>'admin', 'password'=>$password])['token'];
                $_SERVER['REQUEST_METHOD'] = 'GET';
                $auth->authorize('/api/licenses');
                $licenses = new Licenses($db);
                $same = $licenses->check($code,$device);
                $other = $licenses->check($code,hash('sha256',$device));
                $new = $licenses->issue(3,'QA');
                $licenses->revoke(1);
                $auth->logout();
                echo json_encode([$same,$other,$new]);
            """
            result = subprocess.run(args + ["-r", script], check=True, capture_output=True,
                                    cwd=Path(__file__).parent / "hosting",
                                    input=json.dumps([str(licenses.path), password, issued["code"], device]).encode())
            same, other, new = json.loads(result.stdout)
            self.assertTrue(same["valid"])
            self.assertEqual(same["expires_at"], old["expires_at"])
            self.assertEqual(other["reason"], "bound")
            self.assertTrue(account.verify(password))
            self.assertEqual(licenses.check(issued["code"], device, None)["reason"], "revoked")
            self.assertTrue(licenses.check(new["code"], device, None)["valid"])
