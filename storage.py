import sqlite3, json, queue, threading, shutil, time
from pathlib import Path

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, car INTEGER, profile TEXT, started TEXT DEFAULT CURRENT_TIMESTAMP, ended TEXT);
CREATE TABLE IF NOT EXISTS laps(id TEXT PRIMARY KEY, sid TEXT, lap INT, ms INT, estimate INT, reason TEXT DEFAULT 'open');
CREATE INDEX IF NOT EXISTS lap_session ON laps(sid,lap);
CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY, lid TEXT, seq INTEGER, data TEXT);
CREATE INDEX IF NOT EXISTS sample_lap ON samples(lid,id);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,sid TEXT, data TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
UPDATE laps SET reason='interrupted' WHERE reason='open';
UPDATE sessions SET ended=CURRENT_TIMESTAMP WHERE ended IS NULL;
PRAGMA user_version=1;
"""
SQL = {
    "finished": "UPDATE sessions SET ended=CURRENT_TIMESTAMP WHERE id=?",
    "session": "INSERT INTO sessions(id,car,profile) VALUES(?,?,?)",
    "lap": "INSERT INTO laps(id,sid,lap) VALUES(?,?,?)",
    "confirm": "UPDATE laps SET ms=? WHERE id=?",
    "close": "UPDATE laps SET ms=?,estimate=?,reason=? WHERE id=?",
    "event": "INSERT INTO events(id,sid,data) VALUES(?,?,?)",
    "frame": "INSERT INTO samples(lid,seq,data) VALUES(?,?,?)",
}


class Store:
    def __init__(self, path, budget=10, minimum=2):
        self.path = Path(path)
        self.path.parent.mkdir(exist_ok=True, parents=True)
        self.budget = budget * 2**30
        self.minimum = minimum * 2**30
        self.q = queue.Queue(320)
        self.error = ""
        self.lost = 0
        self.count = 0
        self.free = 0
        with sqlite3.connect(self.path) as con:
            con.executescript(SCHEMA)
        self.thread = threading.Thread(target=self.writer, daemon=True)
        self.thread.start()

    def save(self, k, data):
        try:
            self.q.put_nowait((k, data))
        except queue.Full:
            self.lost += 1
            self.error = "Переполнение очереди записи"

    def writer(self):
        db = sqlite3.connect(self.path)
        done = False
        while not done:
            batch = []
            until = time.monotonic() + 0.25
            while len(batch) < 200:
                try:
                    item = self.q.get(timeout=max(0, until - time.monotonic()))
                except queue.Empty:
                    break
                if item is None:
                    done = True
                    break
                batch.append(item)
            try:
                self.free = shutil.disk_usage(self.path.parent).free
                if (
                    self.free < self.minimum
                    or sum(
                        p.stat().st_size
                        for p in self.path.parent.glob(self.path.name + "*")
                    )
                    >= self.budget
                ):
                    raise OSError("Недостаточно места для записи")
                with db:
                    for k, data in batch:
                        if k == "end":
                            sid, lid, reason = data
                            db.execute(
                                "UPDATE laps SET reason=? WHERE id=?", (reason, lid)
                            )
                            db.execute(
                                "UPDATE sessions SET ended=CURRENT_TIMESTAMP WHERE id=?",
                                (sid,),
                            )
                            continue
                        if k == "frame":
                            data = (
                                data["lid"],
                                data["seq"],
                                json.dumps(data, separators=(",", ":")),
                            )
                        elif k == "event":
                            data = (
                                data["id"],
                                data["sid"],
                                json.dumps(data, ensure_ascii=False),
                            )
                        db.execute(SQL[k], data)
                self.count += sum(k == "frame" for k, _ in batch)
            except (sqlite3.Error, OSError) as e:
                self.error = str(e)
                self.lost += sum(k == "frame" for k, _ in batch)
        db.close()

    def rows(self, sql, args=()):
        with sqlite3.connect(self.path) as db:
            db.row_factory = sqlite3.Row
            return [dict(r) for r in db.execute(sql, args)]

    def close(self):
        self.q.put(None)
        self.thread.join()
