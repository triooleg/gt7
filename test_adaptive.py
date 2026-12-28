import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import adaptive
from test_learn_track import lap


class SelectionTests(unittest.TestCase):
    def test_car_layout_pairs(self):
        from contextlib import closing
        from storage import migrate
        with TemporaryDirectory() as folder:
            path = Path(folder) / "laps.db"
            base = adaptive.starter()
            with closing(sqlite3.connect(path)) as db:
                migrate(db)
                def add(lid, car, track, offset=0, brake=3, recorded=None):
                    rows = lap(brakes=(brake, 10))
                    for p in rows:
                        p.update(sid=lid, lid=lid, car=recorded or car)
                        p["pos"][0] += offset
                    db.execute("INSERT INTO sessions(id,car) VALUES(?,?)", (lid, car))
                    db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES(?,?,5,16000,'candidate')", (lid,lid))
                    db.execute("INSERT INTO lap_meta(lid,config) VALUES(?,?)", (lid, track))
                    db.executemany("INSERT INTO samples(lid,data) VALUES(?,?)",
                                   [(lid, json.dumps(p)) for p in rows])
                    db.commit()
                    return [p["pos"] for p in rows[:100:3]]

                first = add("a", 712, "ring")
                add("b", 713, "ring", brake=4)
                second = add("c", 712, "oval", offset=900)
                add("bad", 714, "ring", recorded=712)
                for fast in (False, True):
                    for car, trace, lid, track, brake in ((712, first, "a", "ring", 3),
                                                          (713, first, "b", "ring", 4),
                                                          (712, second, "c", "oval", 3),
                                                          (712, first, "a", "ring", 3)):
                        g = adaptive.choose(path, base, car, trace, fastest=fast)
                        self.assertEqual((g["car"], g["reference"], g["trackId"]), (car, lid, track))
                        self.assertEqual(g["zones"][0]["marks"][0]["t"], brake)
                self.assertIsNone(adaptive.choose(path, base, 713, second))
                self.assertIsNone(adaptive.choose(path, base, 714, first))
                self.assertIsNone(adaptive.choose(path, base, 715, first))
                add("other", 712, "shortcut")
                self.assertIsNone(adaptive.choose(path, base, 712, first))
                with patch("track_names.identify", return_value="shortcut"):
                    self.assertEqual(adaptive.choose(path, base, 712, first)["reference"], "other")

    def test_entry_on_installed_guide(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "guide.json"
            data = dict(zones=[dict(n=4, side="Правый", v=90), dict(n=5, side="Левый", v=120)],
                        lines=dict(in4="Правый 90", in5="Левый. Вход 120", brake="Тормози"))
            path.write_text(json.dumps(data), encoding="utf8")
            self.assertEqual(adaptive.read_guide(path)["lines"],
                             dict(in4="Правый 90", in5="Левый 120", brake="Тормози"))
            self.assertEqual(json.loads(path.read_text(encoding="utf8")), data)

    def test_selection(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "laps.db"
            db = sqlite3.connect(path)
            db.executescript("""
                CREATE TABLE sessions(id,car);
                CREATE TABLE laps(id,sid,ms,reason);
                CREATE TABLE samples(id INTEGER PRIMARY KEY,lid,data);
                INSERT INTO sessions VALUES('test',712);
                INSERT INTO laps VALUES('trial','test',16000,'candidate');
            """)
            rows = lap()
            db.executemany("INSERT INTO samples(lid,data) VALUES('trial',?)",
                           [(json.dumps(p),) for p in rows])
            db.commit()
            db.close()
            base = adaptive.starter()
            trace = [p["pos"] for p in rows[:100:3]]
            g = adaptive.choose(path, base, 712, trace)
            self.assertEqual(g["reference"], "trial")
            exit_trace = [p["pos"] for p in rows[230:335:3]]
            self.assertIsNone(adaptive.choose(path, base, 712, exit_trace))
            self.assertEqual(adaptive.choose(path, base, 712, exit_trace, True)["reference"], "trial")
            self.assertIn("in2", g["lines"])
            self.assertIs(adaptive.choose(path, g, 712, trace), g)
            pinned = dict(g, reference="pinned", times=[[4, 16200]])
            self.assertIs(adaptive.choose(path, pinned, 712, trace), pinned)
            fastest = adaptive.choose(path, pinned, 712, trace, fastest=True)
            self.assertEqual(fastest["reference"], "trial")
            self.assertEqual(pinned["times"][0][1], 16200)
            self.assertIs(adaptive.choose(path, g, 712, trace, fastest=True), g)
            self.assertIsNone(adaptive.choose(path, base, 713, trace))
            self.assertIsNone(adaptive.choose(path, base, 712, trace[:3]))
            wrapped = dict(g, path=[*g["path"][1:], g["path"][0]])
            self.assertTrue(adaptive.matches(wrapped, trace))
            self.assertFalse(adaptive.matches(g, trace[::-1]))
            self.assertFalse(adaptive.matches(g, [p["pos"] for p in lap(-1)[:100:3]]))
