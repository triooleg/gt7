import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from capture import Recorder
from data_usage import cleanup, reset_all, usage
import storage


class StorageUsageTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.path = self.folder / "homecat.sqlite"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        storage.migrate(self.db)
        self.rec = Recorder(self.folder / "captures", minimum=0)
        self.addCleanup(self.rec.stop)

    def seed(self):
        with self.db as db:
            db.execute("INSERT INTO sessions(id,started,ended) VALUES('old','2001-01-01','2001-01-02')")
            db.execute("INSERT INTO sessions(id,ended) VALUES('new',CURRENT_TIMESTAMP)")
            db.execute("INSERT INTO sessions(id) VALUES('active')")
            for n in range(10):
                db.execute("INSERT INTO sessions(id,started,ended) VALUES(?,'2002-01-01','2002-01-02')",
                           (str(n),))
            for lid in ("removable", "candidate", "best", "guide", "linked", "profile", "review",
                        "learning", "estimate", "open", "recent", "active", "new", "review_ref"):
                sid = dict(recent="9", active="active", new="new").get(lid, "old")
                reason = lid if lid in ("candidate", "open") else "interrupted"
                db.execute("INSERT INTO laps(id,sid,reason) VALUES(?,?,?)", (lid, sid, reason))
                db.executemany("INSERT INTO samples(lid,seq,data) VALUES(?,?,'{}')",
                               [(lid, 1), (lid, 2)])
            db.execute("UPDATE laps SET ms=107376 WHERE id='best'")
            db.execute("UPDATE laps SET estimate=100000 WHERE id='estimate'")
            db.execute("INSERT INTO drive_sources(profile,lid,version,data) VALUES('driver','learning',1,'{}')")
            storage.write_review(db, dict(lid="review", reference="review_ref"))
            storage.write_meta(db, dict(lid="best", reference="linked"))
        (self.folder / "profile.json").write_text('{"reference":"profile"}')
        (self.folder / "sugo107376").mkdir()
        (self.folder / "sugo107376/guide.json").write_text('{"reference":"guide"}')

    def test_only_interrupted_old_frames(self):
        self.seed()
        original = usage(self.path)
        self.assertEqual((original["telemetryLaps"], original["telemetryFrames"]), (1, 2))
        self.assertEqual(original["telemetryBytes"], 4)
        with patch("data_usage._SIZE_LIMIT", 1):
            self.assertIsNone(usage(self.path)["telemetryBytes"])
        self.assertGreater(original["dbBytes"], 0)
        self.assertGreater(original["profileBytes"], 0)
        other = ("sessions", "laps", "events", "lap_meta", "lap_reviews", "drive_sources")

        def metadata():
            return [self.db.execute("SELECT * FROM " + table).fetchall() for table in other]

        initial = metadata()
        kept = self.db.execute("SELECT * FROM samples WHERE lid!='removable'").fetchall()
        after = cleanup(self.path, self.rec, "telemetry")
        self.assertEqual((after["deleted"], after["telemetryLaps"]), (2, 0))
        self.assertEqual(metadata(), initial)
        self.assertEqual(self.db.execute("SELECT * FROM samples").fetchall(), kept)
        self.assertEqual(cleanup(self.path, self.rec, "telemetry")["deleted"], 0)

    def test_voice_is_separate_from_race_events(self):
        diagnostic = json.dumps({"type": "voice-log", "message": "Голос"}, ensure_ascii=False)
        with self.db as db:
            db.executemany("INSERT INTO events(id,data) VALUES(?,?)", [
                ("voice-123", diagnostic), ("voice-bad", "{"), ("voice-other", "{}"),
                ("pit-one", "{}"), ("lap", '{"kind":"lap_result"}'), ("other", diagnostic)])
        self.assertEqual(usage(self.path)["voiceBytes"], len(diagnostic.encode()))
        self.assertEqual(cleanup(self.path, None, "voice")["deleted"], 1)
        self.assertEqual(usage(self.path)["voiceCount"], 0)
        self.assertEqual(self.db.execute("SELECT count(*) FROM events").fetchone()[0], 5)

    def test_capture_reader_and_writer_protect_whole_group(self):
        for _ in range(2):
            self.rec.start()
            self.rec.record(b"frame", 100)
            with self.assertRaises(RuntimeError):
                cleanup(self.path, self.rec, "captures")
            self.rec.stop()
        other = self.rec.folder / ("a" * 32 + ".hc7")
        other.write_bytes(b"not a capture")
        with self.rec.open(self.rec.id), self.assertRaises(RuntimeError):
            cleanup(self.path, self.rec, "captures")
        self.assertEqual(usage(self.path, self.rec)["captureCount"], 2)
        self.assertEqual(cleanup(self.path, self.rec, "captures")["deleted"], 2)
        self.assertTrue(other.exists())

    def test_capture_start_cannot_interleave_with_delete(self):
        self.rec.start()
        self.rec.stop()
        blocked = []

        def probe_lock():
            acquired = self.rec.lock.acquire(blocking=False)
            blocked.append(not acquired)
            if acquired:
                self.rec.lock.release()

        original = self.rec.delete

        def concurrent_delete(key):
            worker = threading.Thread(target=probe_lock)
            worker.start()
            worker.join()
            return original(key)

        with patch.object(self.rec, "delete", concurrent_delete):
            self.assertEqual(cleanup(self.path, self.rec, "captures")["deleted"], 1)
        self.assertEqual(blocked, [True])

    def test_refuse_unknown_requests_and_rollback_on_new_race(self):
        self.seed()
        for invalid in ("all", "../", None, ["voice"]):
            with self.assertRaises(ValueError):
                cleanup(self.path, None, invalid)
        check = iter((False, True))
        with self.assertRaises(RuntimeError):
            cleanup(self.path, self.rec, "telemetry", busy=lambda: next(check, True))
        self.assertEqual(usage(self.path)["telemetryFrames"], 2)
        self.assertEqual(self.db.execute("PRAGMA integrity_check").fetchone(), ("ok",))
        missing = self.folder / "missing.sqlite"
        with self.assertRaises(ValueError):
            cleanup(missing, None, "voice")
        self.assertFalse(missing.exists())

    def test_full_reset_after_writer_barrier_preserves_installation_and_writer(self):
        self.seed()
        for name in ("coach/guide.json", "coach/audio.wav", "backups/history.sqlite",
                     "sessions.json", "pin", "sugo107376/audio.wav"):
            file = self.folder / name
            file.parent.mkdir(exist_ok=True)
            file.write_bytes(b"{}")
        self.rec.start()
        self.rec.stop()
        identity = self.path.stat().st_ino
        store = storage.Store(self.path, minimum=0)
        self.addCleanup(store.close)
        store.save("event", dict(id="one", sid="old"))
        self.assertTrue(store.barrier())
        self.assertEqual(store.rows("SELECT id FROM events"), [dict(id="one")])
        audio = self.folder / "race-audio" / ("a"*32+".mp3")
        audio.parent.mkdir()
        audio.write_bytes(b"sample")
        self.assertEqual(usage(self.path)["audioBytes"], 6)
        result = reset_all(self.path, self.rec, busy=lambda: False)
        self.assertFalse(audio.exists())
        self.assertTrue(result["reset"])
        self.assertTrue(result["compacted"])
        self.assertEqual(result["remaining"], 0)
        self.assertEqual(self.path.stat().st_ino, identity)
        self.assertEqual(self.rec.list(), [])
        for name in ("profile.json", "coach/guide.json"):
            self.assertFalse((self.folder / name).exists())
        for name in ("coach/audio.wav", "backups/history.sqlite", "sessions.json",
                     "pin", "sugo107376/audio.wav"):
            self.assertEqual((self.folder / name).read_bytes(), b"{}")
        self.assertEqual((self.folder / "sugo107376/guide.json").read_text(), '{"reference":"guide"}')
        for table in ("sessions", "laps", "events", "samples", "lap_meta", "lap_reviews", "drive_sources"):
            self.assertEqual(self.db.execute("SELECT count(*) FROM " + table).fetchone()[0], 0)
        self.assertEqual(self.db.execute("PRAGMA integrity_check").fetchone(), ("ok",))
        store.save("session", ("next", 1, None))
        self.assertTrue(store.barrier())
        self.assertEqual(store.rows("SELECT id FROM sessions"), [dict(id="next")])

    def test_reset_rolls_back_all_tables_before_touching_files(self):
        self.seed()
        self.rec.start()
        self.rec.stop()
        initial = list(self.db.iterdump())
        # Simulate an error at the final table and a race starting during reset.
        self.db.execute("CREATE TRIGGER fail BEFORE DELETE ON sessions "
                        "BEGIN SELECT RAISE(ABORT,'stop'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            reset_all(self.path, self.rec, busy=lambda: False)
        self.db.execute("DROP TRIGGER fail")
        check = iter((False, True))
        with self.assertRaises(RuntimeError):
            reset_all(self.path, self.rec, busy=lambda: next(check, True))
        self.assertEqual(list(self.db.iterdump()), initial)
        self.assertTrue((self.folder / "profile.json").exists())
        self.assertEqual(len(self.rec.list()), 1)

    def test_new_race_after_commit_reports_files_left(self):
        self.seed()
        self.rec.start()
        self.rec.stop()
        def committed():
            return self.db.execute("SELECT count(*) FROM sessions").fetchone()[0] == 0
        result = reset_all(self.path, self.rec, busy=committed)
        self.assertTrue(result["reset"])
        self.assertFalse(result["compacted"])
        self.assertEqual(result["remaining"], 2)
        self.assertEqual(result["captureCount"], 1)
        self.assertTrue((self.folder / "profile.json").exists())

    def test_writer_timeout_does_not_drop_pending_entries(self):
        store = storage.Store(self.path, minimum=0)
        self.addCleanup(store.close)
        self.db.execute("BEGIN IMMEDIATE")
        try:
            store.save("session", ("one", 1, None))
            with self.assertRaises(RuntimeError):
                store.barrier(timeout=.03)
        finally:
            self.db.rollback()
        self.assertTrue(store.barrier())
        self.assertEqual(store.rows("SELECT id FROM sessions"), [dict(id="one")])


if __name__ == "__main__":
    unittest.main()
