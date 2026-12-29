import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import pilot_history
from pilot_program import program
from storage import SCHEMA
from test_pilot_metrics import loop
from test_pilot_profile import lap


class Review(unittest.TestCase):
    def test_progress(self):
        baseline=[lap(), lap(90800, rebrakes=3), lap(90900, rebrakes=4)]
        self.assertIsNone(program(baseline[:2]))
        self.assertEqual(program(baseline)['skill'], 'braking')
        self.assertEqual(program(baseline+[lap(),lap()])['done'], 2)
        self.assertEqual(program(baseline+[lap(),lap(rebrakes=4)])['done'], 0)
        self.assertEqual(program(baseline+[lap(),lap(smooth_pct=None)])['done'], 0)
        self.assertEqual(program(baseline+[lap(),lap(95000)])['done'], 0)
        self.assertNotIn('braking',[item['skill'] for item in program(baseline)['next']])
        self.assertEqual(len(program(baseline)['next']), 2)
        advanced=program(baseline+[lap(),lap(),lap()])
        self.assertIn('braking',advanced['completed'])
        self.assertNotEqual(advanced['skill'],'braking')

    def test_isolation_and_time_order(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/'runs.db'
            db = sqlite3.connect(path)
            db.executescript(SCHEMA)
            for i, (car,track,weather,ms) in enumerate([
                    (1,'A','dry',20200),(2,'A','dry',19900),(1,'B','dry',19800),
                    (1,'A','wet',19700),(1,'A','dry',20000),(1,'A','dry',19600)]):
                key = str(i)
                db.execute('INSERT INTO sessions(id,car) VALUES(?,?)',(key,car))
                db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES(?,?,2,?,'candidate')",(key,key,ms))
                db.execute("INSERT INTO lap_meta(lid,track,config,direction,weather) VALUES(?,?,?,'N',?)",
                           (key,track,track,weather))
                for f in loop():
                    f.update(sid=key,lid=key,car=car)
                    db.execute('INSERT INTO samples(lid,seq,data) VALUES(?,?,?)',(key,f['seq'],json.dumps(f)))
            db.commit()
            db.close()
            self.assertIsNone(pilot_history.report(path,'missing'))
            summary = pilot_history.report(path,'4')
            self.assertEqual(summary['previous']['best_ms'],20200)
            self.assertEqual([x['best_ms'] for x in summary['timeline']], [20200,20000])
            self.assertEqual(summary['lap_times'], [dict(lap=2,ms=20000)])
            self.assertIsNone(summary['rating'])
            self.assertTrue(summary['record'])
            self.assertIsNone(summary['potential'])
            self.assertNotIn('trace',json.dumps(summary))
            self.assertIsNone(pilot_history.report(path,'2')['previous'])
