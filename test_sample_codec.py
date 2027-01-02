import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from sample_codec import BLOCK, POINTER, REF, insert_frames, reader, samples, unpack
from scripts.compact_races import convert
from storage import Store, migrate


class BlockTests(unittest.TestCase):
    def test_sequential_heads_need_no_lookup_and_never_cross_laps(self):
        with closing(sqlite3.connect(":memory:")) as db:
            migrate(db)
            frames = [dict(lid="a", seq=i, text="коло"*40) for i in range(12)]
            for start in range(0, 12, 4):
                insert_frames(db, frames[start:start+4])
            rows = db.execute("SELECT id,lid,data FROM samples ORDER BY id").fetchall()
            self.assertTrue(rows[1][2].startswith(POINTER))
            queries = []
            db.set_trace_callback(queries.append)
            read = reader(db)
            self.assertEqual([read(data, lid, i) for i, lid, data in rows],
                             [json.dumps(f, separators=(",", ":")) for f in frames])
            self.assertEqual(queries, [])
            with self.assertRaises(ValueError):
                read(rows[-1][2], "b", 12)
            self.assertEqual(len(queries), 1)
            # Page begins inside a block, so the cursor must verify its head.
            read = reader(db)
            self.assertEqual(json.loads(read(rows[1][2], "a", 2)), frames[1])
            self.assertEqual(json.loads(read(rows[2][2], "a", 3)), frames[2])
            self.assertEqual(len(queries), 2)

    def test_paged_stride_delete_and_conversion(self):
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder)/"race.sqlite"
            dest = Path(folder)/"copy.sqlite"
            old = Path(folder)/"legacy.sqlite"
            frames = [dict(lid=str(i//350), seq=i, pos=[1.2, 3, i/7], t=i/60,
                           name="Коло", detail="road"*30) for i in range(700)]
            store = Store(src, minimum=0)
            try:
                for i in range(0, 700, 100):
                    for f in frames[i:i+100]:
                        store.save("frame", f)
                    store.barrier()
                self.assertEqual(store.lost, 0)
                batch = store.rows("SELECT id,lid,data FROM samples WHERE id>500 ORDER BY id")
                self.assertEqual([json.loads(x["data"]) for x in batch], frames[500:])
                with closing(sqlite3.connect(src)) as db:
                    self.assertTrue(db.execute("SELECT data FROM samples WHERE id=1").fetchone()[0].startswith(BLOCK))
                    rows = samples(db,"SELECT data FROM samples WHERE lid=? AND id%10=0 ORDER BY id",("1",))
                    self.assertEqual([json.loads(r[0]) for r in rows], frames[359::10])
                    with self.assertRaises(ValueError):
                        reader(db)(POINTER+REF.pack(1, 1), "1", 2)
                    with self.assertRaises(ValueError):
                        reader(db)(POINTER+REF.pack(1, 1), "0", 3)
                    with db:
                        db.execute("DELETE FROM samples WHERE lid='0'")
                        db.execute("INSERT INTO samples(lid,seq,data) VALUES('2',1000,'{}')")
            finally:
                store.close()
            with self.assertRaises(FileExistsError):
                convert(src, src)
            convert(src, dest)
            convert(dest, old, True)
            with closing(sqlite3.connect(old)) as db:
                self.assertEqual(db.execute("pragma user_version").fetchone()[0], 2)
                self.assertEqual([json.loads(r[0]) for r in db.execute("SELECT data FROM samples ORDER BY id")],
                                 frames[350:]+[{}])
                migrate(db)
                self.assertEqual(db.execute("pragma user_version").fetchone()[0], 3)

    def test_corruption_and_cross_lap(self):
        with self.assertRaises(ValueError):
            unpack(BLOCK+b"bad data")
        with self.assertRaises(ValueError):
            insert_frames(None, [dict(lid="a"),dict(lid="b")])
