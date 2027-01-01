import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from capture import Recorder, EVENT, SEGMENT, BUDGET, events, _header


class CaptureTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)
        self.rec = Recorder(self.path, minimum=0)
        self.addCleanup(self.rec.stop)

    def capture(self):
        self.assertTrue(self.rec.start("Auto", game="1.23")["active"])
        self.rec.record(b"raw", 17., 0xffffffff)
        self.rec.record(b"bad", 17.005, result="size", actual="B")
        self.assertEqual(self.rec.stop()["count"], 2)
        return self.rec.id

    def test_roundtrip(self):
        self.rec.record(b"ignored", 0)
        self.assertFalse(self.rec.list())
        self.assertEqual((self.rec.limit, self.rec.budget), (SEGMENT, BUDGET))
        key = self.capture()
        with (self.path / (key + ".hc7")).open("rb") as fp:
            meta = _header(fp, key)
            self.assertEqual(set(meta), {"mode", "app", "adapter", "game", "id", "created"})
            self.assertEqual(meta["game"], "1.23")
            self.assertEqual(list(events(fp)), [
                (0., b"raw", 0xffffffff, "ok", "A"), (.005, b"bad", None, "size", "B")])
        self.assertEqual(self.rec.list()[0]["bytes"], self.rec.status()["bytes"])
        with self.rec.open(key), self.assertRaises(RuntimeError):
            self.rec.delete(key)
        self.assertTrue(self.rec.delete(key))
        self.assertEqual(self.rec.list(), [])

    def test_c_and_fallback(self):
        self.rec.start("Auto")
        self.rec.record(bytes(368), 1., 1, actual="C")
        self.rec.record(bytes(296), 2., 2, actual="A")
        self.assertEqual(self.rec.stop()["formats"], {"C": 1, "A": 1})
        with self.rec.open(self.rec.id) as fp:
            self.assertEqual([(len(x[1]),x[-1]) for x in events(fp)], [(368,"C"),(296,"A")])

    def test_invalid_container(self):
        key = self.capture()
        path = self.path / (key + ".hc7")
        raw = path.read_bytes()
        with self.rec.open(key) as fp:
            start = fp.tell()
        corrupt = EVENT.pack(0, 1, 2**31, 0, b"A")
        for bad in (raw[:10], raw[:-2], raw[:-EVENT.size], raw[:start]+corrupt, raw+b"x"):
            path.write_bytes(bad)
            with self.assertRaises(ValueError), self.rec.open(key) as fp:
                list(events(fp))

    def test_foreign_and_active(self):
        self.rec.start()
        with self.assertRaises(RuntimeError):
            self.rec.delete(self.rec.id)
        with self.assertRaises(RuntimeError):
            self.rec.start()
        self.rec.stop()
        unrelated = self.path / ("0"*32 + ".hc7")
        unrelated.write_bytes(b"foreign")
        for key in (unrelated.stem, "..", "../"+self.rec.id, "", None):
            with self.assertRaises(ValueError):
                self.rec.delete(key)
        self.assertEqual(unrelated.read_bytes(), b"foreign")
        for key in ("not-a-version", "1.2\n"):
            with self.assertRaises(ValueError):
                self.rec.start(game=key)

    def test_budget_and_overflow(self):
        rec = Recorder(self.path, minimum=0, limit=500)
        rec.start()
        rec.record(bytes(400), 0)
        self.assertIn("сегмента", rec.stop()["error"])
        self.assertLessEqual(rec.size, 500)
        self.assertFalse(Recorder(self.path, budget=rec.size).start()["active"])
        rec = Recorder(self.path, minimum=0, queue_size=1)
        rec.start()
        for i in range(100):
            rec.record(b"packet", i)
        rec.stop()
        self.assertGreater(rec.overflow, 0)
        self.assertEqual(rec.count+rec.overflow, 100)

    def test_full_disk_and_failed_writer(self):
        with patch("capture.shutil.disk_usage", return_value=SimpleNamespace(free=0)):
            self.assertFalse(self.rec.start()["active"])
            self.assertIn("места", self.rec.error)
        self.rec.start()
        with patch("capture.shutil.disk_usage", side_effect=OSError("private")):
            self.rec.record(b"one", 1.)
            state = self.rec.stop()
        self.assertFalse(state["active"])
        self.assertIn("диск", state["error"])
        self.assertNotIn("private", state["error"])
        self.capture()
