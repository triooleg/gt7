"""HIS-03. No network or personal data is needed."""
from contextlib import closing
from datetime import datetime
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import storage
import vault


class VaultTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.live = self.root / "live"
        self.live.mkdir()
        self.store = self.live / "vault"
        self.target = self.root / "restored"
        self.db = sqlite3.connect(self.live / vault.DB)
        self.addCleanup(self.db.close)
        self.db.executescript(storage.SCHEMA)
        self.db.execute("INSERT INTO sessions(id,car) VALUES ('session',1)")
        self.db.execute("INSERT INTO laps(id,sid,lap,ms) VALUES ('lap','session',1,107376)")
        self.db.execute("INSERT INTO samples(lid,seq) VALUES ('lap',5)")
        self.db.commit()
        for folder in ("coach", "sugo107376"):
            p = self.live / folder
            (p / "irina").mkdir(parents=True)
            (p / "guide.json").write_text('{"reference":"lap"}')
            (p / "irina/cue-brake.wav").write_bytes(b"sample")
        (self.live / "profile.json").write_text('{"litres":true}')

    def save(self, keep=7):
        return vault.backup(self.live, self.store, keep, reserve_mib=0)

    def test_open_wal_database_and_independent_restore(self):
        self.db.execute("INSERT INTO samples(lid,seq) VALUES ('lap',6)")  # not committed
        result = self.save()
        self.db.commit()
        self.assertEqual(result["counts"]["samples"], 1)
        self.assertIsNotNone(datetime.fromisoformat(result["created"]).tzinfo)
        self.assertEqual(vault.verify(result["path"], result["sha256"]), result)
        restored = vault.restore(result["path"], self.target, 0, expected=result["sha256"])
        self.assertEqual(restored["counts"], result["counts"])
        with closing(sqlite3.connect(self.target / vault.DB)) as con:
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(con.execute("SELECT ms FROM laps").fetchone()[0], 107376)
            self.assertEqual(con.execute("SELECT count(*) FROM samples").fetchone()[0], 1)
            con.executescript(storage.SCHEMA)
            con.executescript(storage.SCHEMA)
            self.assertEqual(con.execute("SELECT count(*) FROM laps").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT count(*) FROM samples").fetchone()[0], 2)
        for name in ("profile.json", "coach/guide.json", "sugo107376/irina/cue-brake.wav"):
            self.assertEqual((self.live / name).read_bytes(), (self.target / name).read_bytes())

    def test_sensitive_files_not_included(self):
        for name in ("pin", "sessions.json", "tls/key.pem", "captures/sample.hc7",
                     ".env", "coach/extra.json", "sugo107376/private.txt"):
            path = self.live / name
            path.parent.mkdir(exist_ok=True)
            path.touch()
        self.assertEqual(set(self.save()["files"]),
                         {vault.DB, "profile.json", "coach/guide.json", "coach/irina/cue-brake.wav",
                          "sugo107376/guide.json", "sugo107376/irina/cue-brake.wav"})

    def test_no_overwrite_or_recursive_restore(self):
        snap = self.save()["path"]
        self.target.mkdir()
        for dest in (self.target, self.live, Path(snap) / "sub"):
            with self.assertRaises(ValueError):
                vault.restore(snap, dest, 0)

    def test_space_limits_before_writing(self):
        snap = self.save()["path"]
        with patch("vault.shutil.disk_usage", return_value=SimpleNamespace(free=1)):
            with self.assertRaises(OSError):
                self.save()
            with self.assertRaises(OSError):
                vault.restore(snap, self.target, 0)
        self.assertFalse(self.target.exists())
        self.assertEqual(list(self.store.iterdir()), [Path(snap)])

    def test_partial_backup_never_published(self):
        with patch("vault._copy", side_effect=OSError("disk full")), self.assertRaises(OSError):
            self.save()
        self.assertEqual(list(self.store.iterdir()), [])

    def test_change_during_backup(self):
        original = vault._copy

        def changed(src, dst):
            original(src, dst)
            (self.live / "profile.json").write_text("{}")

        with patch("vault._copy", changed), self.assertRaises(ValueError):
            self.save()
        self.assertEqual(list(self.store.iterdir()), [])

    def test_wrong_checksum_or_changed_payload(self):
        snap = Path(self.save()["path"])
        with self.assertRaises(ValueError):
            vault.verify(snap, "0"*64)
        (snap / "profile.json").write_text("{}")
        with self.assertRaises(ValueError):
            vault.restore(snap, self.target, 0)
        self.assertFalse(self.target.exists())

    def test_record_count_checked_separately(self):
        snap = Path(self.save()["path"])
        p = snap / vault.MANIFEST
        data = json.loads(p.read_text())
        data["counts"]["laps"] += 1
        p.write_text(json.dumps(data))
        (snap / vault.CHECKSUM).write_text(vault._digest(p))
        with self.assertRaisesRegex(ValueError, "Число записей"):
            vault.verify(snap)

    def test_retention_ignores_foreign_files(self):
        original = Path(self.save()["path"])
        third_party = original / "foreign.txt"
        third_party.touch()
        untouched = self.store / "gt7-20000101T000000000000Z"
        untouched.mkdir()
        old = Path(self.save()["path"])
        latest = self.save(keep=1)["path"]
        self.assertTrue(third_party.exists())
        self.assertTrue(untouched.exists())
        self.assertFalse(old.exists())
        vault.verify(latest)
        with self.assertRaises(ValueError):
            self.save(keep=0)
