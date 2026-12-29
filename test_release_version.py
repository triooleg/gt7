import re
import unittest
from pathlib import Path


class ReleaseVersionTest(unittest.TestCase):
    def test_remote_matches_server(self):
        root = Path(__file__).resolve().parent
        version = (root / "VERSION").read_text().strip()
        page = (root / "web/index.html").read_text(encoding="utf-8")
        self.assertIn(f'name="app-version" content="{version}"', page)
        self.assertIn(f' v{version}</summary>', page)
        self.assertEqual(set(re.findall(r'[?]v=([^"]+)', page)), {version})
