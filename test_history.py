import csv
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import history
import storage


class HistoryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "race #1.sqlite"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        storage.migrate(self.db)
        with self.db:
            self.db.execute("INSERT INTO sessions VALUES('a',42,NULL,'2026-01-01 20:30:00',NULL)")

    def lap(self, number, ms, reason="candidate", **kw):
        lid = f"lap{number}"
        with self.db:
            self.db.execute("INSERT INTO laps VALUES(?,?,?,?,NULL,?)", (lid,"a",number,ms,reason))
            data = dict(lid=lid, started=f"2026-01-01 22:{number:02d}:00", config="east",
                        direction="forward", source="live", front="RH", rear="RM", weather="dry")
            storage.write_meta(self.db, dict(data, **kw))
        return lid

    def test_export_ranges_filter_other_sessions_and_gaps(self):
        from server import _export_batch, _lap_json
        from sample_codec import insert_frames
        lid = self.lap(1, 20000)
        with self.db as db:
            db.execute("INSERT INTO sessions(id,car) VALUES('other',42)")
            db.execute("INSERT INTO laps(id,sid,lap) VALUES('b','other',2)")
            for n in range(0, 600, 100):
                insert_frames(db, [dict(seq=i, lid=lid, text='коло, "A"') for i in range(n,n+100)])
            db.execute("INSERT INTO samples(id,lid,seq,data) VALUES(601,'b',0,'{}')")
            db.execute("INSERT INTO samples(id,lid,seq,data) VALUES(9000,?,600,?)",
                       (lid, json.dumps(dict(seq=600))))
        store = object.__new__(storage.Store)
        store.path = self.path
        for fields in (None, ['seq','text']):
            start = 0
            chunks = []
            while part := _export_batch(store.rows, 'a', start, fields):
                self.assertGreater(part[0], start)
                start, chunk = part
                chunks.append(chunk)
            output = b''.join(chunks).decode()
            if fields:
                rows = list(csv.reader(io.StringIO(output)))
                self.assertEqual(rows[0], ['0','коло, "A"'])
                self.assertEqual(rows[-1], ['600',''])
                self.assertEqual(len(rows), 601)
            else:
                frames = json.loads('['+output+']')
                self.assertEqual([f['seq'] for f in frames], list(range(601)))
                self.assertEqual(frames, json.loads(_lap_json(store.rows, lid)))
        with self.assertRaises(ValueError):
            _lap_json(lambda *args: [{'data':'{},{}'}], lid)

    def test_recent_sessions_match_profile(self):
        for i in range(1, 9):
            self.lap(i, 90000+i, direction="reverse" if i==8 else "forward",
                     weather="wet" if i == 7 else "dry")
            with self.db:
                self.db.execute("INSERT INTO sessions VALUES(?,42,NULL,'2026-01-01',NULL)",(f"s{i}",))
                self.db.execute("UPDATE laps SET sid=? WHERE id=?",(f"s{i}",f"lap{i}"))
                storage.write_review(self.db,dict(lid=f"lap{i}", config="same", reference="ref",
                    rows=[dict(n=1,start_m=0,end_m=300,ms=90000+i,loss_ms=400,code="gas_smooth")]))
        q=dict(trend=3,anchor="lap1",sid="s1")
        result=history.page(self.path,q)
        self.assertEqual([row["best_ms"] for row in result["runs"]], [90006,90005,90004])
        self.assertEqual(result["errors"], [dict(n=1,count=3,median_ms=400)])
        self.assertNotIn("lid",json.dumps(result))
        for size,count in [(5,5),(10,6)]:
            self.assertEqual(len(history.page(self.path,dict(q,trend=size))["runs"]),count)
        with self.assertRaises(KeyError):
            history.page(self.path,dict(q,sid="other"))
        with self.assertRaises(ValueError):
            history.page(self.path,dict(q,trend=4))

    def test_population_summary(self):
        self.lap(1,90000)
        self.assertIsNone(history.page(self.path,{})["stats"]["std_ms"])
        for n in range(2,6):
            self.lap(n,89000+n*1000)
        self.lap(6,80000,"pit")
        self.lap(7,70000,source="demo")
        result = history.page(self.path, dict(page="2",limit="2"))
        stats = result["stats"]
        self.assertEqual((result["total"], stats["count"],stats["avg5_ms"]),(5,5,92000))
        self.assertEqual((stats["best_lid"],stats["best_ms"]),("lap1",90000))
        self.assertAlmostEqual(stats["std_ms"]/1000,1.41421356)
        self.assertEqual([r["lap"] for r in result["items"]],[3,2])
        all_rows = history.page(self.path, {"all":"1"})
        self.assertEqual(all_rows["total"],7)
        self.assertEqual(all_rows["stats"],stats)
        self.assertFalse(all_rows["items"][0]["valid"])

    def test_utc_dates_and_filters(self):
        self.lap(1,91111, kind="race", input="sticks")
        q = dict(offset="120",sid="a",car="42",input="sticks",compound="RM",kind="race",
                 config="east",direction="forward",weather="dry")
        q["from"] = q["to"] = "2026-01-02"
        row = history.page(self.path,q)["items"][0]
        self.assertEqual((row["started"], row["day"]),("2026-01-01T22:01:00Z","2026-01-02"))
        for change in (dict(offset=0),dict(car=43),dict(weather="wet"),dict(compound="RS"),
                       dict(config="east' OR 1=1 --")):
            self.assertEqual(history.page(self.path,dict(q,**change))["total"],0)
        for bad in (dict(page=0),dict(limit=101),dict(period="invalid"),dict(offset=900)):
            with self.assertRaises(ValueError):
                history.page(self.path,bad)

    def test_sector_origins_and_compatibility(self):
        for n, split, error in ((1,40000,"brake"),(2,41000,None)):
            lid = self.lap(n,90000)
            data = dict(lid=lid, config="version", reference="ref", rows=[
                dict(n=1,ms=split,loss_ms=n*100,code=error,start_m=0,end_m=110),
                dict(n=None,ms=90000-split,start_m=110,end_m=230)])
            with self.db:
                storage.write_review(self.db,data)
                storage.write_review(self.db,data)
        stats = history.page(self.path,{})["stats"]
        self.assertEqual(stats["ideal_ms"],89000)
        self.assertEqual([r["lid"] for r in stats["sectors"]],["lap1","lap2"])
        self.assertEqual(stats["errors_per_lap"],.5)
        self.assertEqual(stats["zones"][0]["median_ms"],150)
        a,b = [history.detail(self.path,k) for k in ("lap1","lap2")]
        self.assertTrue(history.compatible(a,b))
        self.assertFalse(history.compatible(a,dict(b,direction="reverse")))
        self.assertFalse(history.compatible(a,dict(b,config=None)))
        with self.db:
            storage.write_meta(self.db,dict(lid="lap2",direction="reverse"))
        self.assertIsNone(history.page(self.path,{})["stats"]["ideal_ms"])

    def test_grouped_observations_use_full_weights_after_edits(self):
        for n, loss in enumerate((10,10,10,15,25,25),1):
            lid = self.lap(n,90000)
            with self.db:
                storage.write_review(self.db, dict(lid=lid, config="same", reference="one",
                    rows=[dict(n=1,ms=90000,loss_ms=loss,confirmations=3 if loss==10 else 0)]))
        stats = history.page(self.path,dict(limit=1,page=3))["stats"]
        self.assertEqual(stats["zones"],[dict(n=1,count=6,median_ms=12.5,errors=3)])
        self.assertEqual(stats["std_ms"],0)
        with self.db:
            self.db.execute("UPDATE laps SET reason='pit' WHERE id='lap2'")
        self.assertEqual(history.page(self.path,{})["stats"]["zones"][0]["median_ms"],15)
        with self.db:
            storage.write_meta(self.db,dict(lid="lap1",direction="reverse"))
        self.assertIsNone(history.page(self.path,{})["stats"]["ideal_ms"])

    def test_migration_twice_with_legacy_rows(self):
        with self.db:
            self.db.executescript("DROP TABLE lap_meta; DROP TABLE lap_reviews; PRAGMA user_version=1;")
            self.db.execute("INSERT INTO laps VALUES('old','a',3,92000,NULL,'candidate')")
            self.db.execute("INSERT INTO samples(lid,seq,data) VALUES('old',8,'{}')")
        for _ in range(2):
            storage.migrate(self.db)
        lap = history.detail(self.path,"old")
        self.assertIsNone(lap["input"])
        self.assertEqual(lap["time_source"],"session")
        self.assertEqual(lap["samples"],[{}])
        self.assertEqual(history.page(self.path,{})["total"],1)
        self.db.execute("PRAGMA user_version=999")
        with self.assertRaises(ValueError):
            storage.migrate(self.db)

    def test_queued_metadata_details_and_csv(self):
        store = storage.Store(self.path,minimum=0)
        try:
            store.save("lap",("lap","a",1))
            store.save("meta",dict(lid="lap",track="=unsafe",settings={"mode":"stable"}))
            store.save("meta",dict(lid="lap",weather="wet",stint=2))
            store.save("frame",dict(lid="lap",seq=7))
            store.save("event",dict(lid="lap",sid="a",id="voice1",text="Test"))
            store.save("event",dict(lid="other",sid="a",lap=1,id="voice2"))
            store.save("close",(90000,90000,"candidate","lap"))
            store.save("review",dict(lid="lap",rows=[]))
        finally:
            store.close()
        self.assertEqual(store.error,"")
        row = history.detail(self.path,"lap")
        self.assertEqual((row["weather"],row["settings"]["mode"]),("wet","stable"))
        self.assertEqual([r["id"] for r in row["events"]],["voice1"])
        self.assertEqual(row["report"]["lid"],"lap")
        self.assertEqual(row["samples"][0]["seq"],7)
        json.dumps(row)
        csv_rows=list(csv.DictReader(io.StringIO(history.export_csv(self.path,{}))))
        self.assertEqual(csv_rows[0]["track"],"'=unsafe")
        with self.assertRaises(KeyError):
            history.detail(self.path,"absent")
