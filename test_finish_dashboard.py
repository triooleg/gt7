import tempfile
import unittest
from pathlib import Path

from demo import sample
from engineer import Engineer
import lap_dashboard
from storage import Store


class FinishDashboardTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = Store(Path(folder.name) / "test.sqlite", minimum=0)
        self.addCleanup(self.db.close)
        self.events = []
        self.engine = Engineer(self.events.append, self.db.save)
        for i in range(0, 7200, 12):
            self.feed(i, last=0 if i < 1800 else 30500)
            if i % 1200 == 0:
                self.db.barrier()
        self.sid, self.lid = self.engine.sid, self.engine.lid

    def feed(self, i, **changes):
        f = dict(sample(i), car=3256, total=4)
        f.update(changes)
        self.engine.feed(f, 100 + i / 60)
        return f

    def check_finish(self, f, ms):
        self.assertTrue(f["finished"])
        self.assertNotIn("sid", f)
        self.assertIsNone(self.engine.sid)
        self.assertEqual((f["finishSid"], f["finishLid"], f["finishLap"], f["finishMs"]),
                         (self.sid, self.lid, 4, ms))
        self.db.barrier()
        self.assertFalse(self.db.lost)
        laps = lap_dashboard.session(self.db.path, self.sid)["laps"]
        self.assertEqual([lap["lap"] for lap in laps], [1, 2, 3, 4])
        self.assertEqual((laps[-1]["id"], laps[-1]["ms"]), (self.lid, ms))

    def test_finish_stays_visible_after_total_resets_until_restart(self):
        self.check_finish(self.feed(7200, last=30021), 30021)
        self.check_finish(self.feed(7201, total=0, last=0), 30021)
        self.check_finish(self.feed(7202, state="pause"), 30021)
        restart = self.feed(0, last=0)
        self.assertNotEqual(self.sid, restart["sid"])
        self.assertNotIn("finishSid", restart)

    def test_total_reset_at_line_and_late_confirmation(self):
        self.check_finish(self.feed(7200, total=0, last=30500), None)
        self.check_finish(self.feed(7230, total=0, last=30072), 30072)
        self.check_finish(self.feed(7231, total=0, last=30072), 30072)
        self.assertEqual([e["last_ms"] for e in self.events if e.get("finished")], [30072])

    def test_no_copy_from_previous_lap_or_local_timer(self):
        self.check_finish(self.feed(7200, last=30500), None)
        self.check_finish(self.feed(7380, last=30500), None)
        self.assertFalse(any(e.get("finished") for e in self.events))

    def test_new_car_or_counter_jump_is_not_a_finish_with_reset_total(self):
        f = self.feed(7200, total=0, car=123)
        self.assertNotIn("finished", f)
        self.assertNotEqual(f["sid"], self.sid)

    def test_finish_without_driving_flag_and_late_result(self):
        self.check_finish(self.feed(7200, state="unconfirmed", last=30500), None)
        self.check_finish(self.feed(7201, state="unconfirmed", last=30014), 30014)

    def test_unconfirmed_requires_fresh_final_transition(self):
        for changes in (dict(car=12), dict(total=5), dict(lap=6), dict(lap=4)):
            self.assertNotIn("finished", self.feed(7200, state="unconfirmed", **changes))
        self.assertNotIn("finished", self.feed(7320, state="unconfirmed"))

    def test_menu_does_not_complete_an_unfinished_lap(self):
        f = self.feed(7199, state="menu", lap=0, total=0, last=30500)
        self.assertNotIn("finishSid", f)
        self.db.barrier()
        last = lap_dashboard.session(self.db.path, self.sid)["laps"][-1]
        self.assertEqual((last["ms"], last["reason"]), (None, "outside"))
