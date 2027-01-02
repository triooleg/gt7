import sqlite3, json, queue, threading, shutil, time
from concurrent.futures import Future, TimeoutError as FutureTimeout
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from sample_codec import MAX_FRAMES, insert_frames, reader

VERSION = 3
SCHEMA = """
PRAGMA journal_mode=WAL;
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, car INTEGER, profile TEXT, started TEXT DEFAULT CURRENT_TIMESTAMP, ended TEXT);
CREATE TABLE IF NOT EXISTS laps(id TEXT PRIMARY KEY, sid TEXT, lap INT, ms INT, estimate INT, reason TEXT DEFAULT 'open');
CREATE INDEX IF NOT EXISTS lap_session ON laps(sid,lap);
CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY, lid TEXT, seq INTEGER, data TEXT);
CREATE INDEX IF NOT EXISTS sample_lap ON samples(lid,id);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,sid TEXT, data TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS lap_meta(
    lid TEXT PRIMARY KEY REFERENCES laps(id), started TEXT, track TEXT, config TEXT,
    direction TEXT, version TEXT, input TEXT, front TEXT, rear TEXT, weather TEXT,
    kind TEXT, stint INTEGER, settings TEXT, source TEXT, reference TEXT
);
CREATE TABLE IF NOT EXISTS lap_reviews(
    lid TEXT PRIMARY KEY REFERENCES laps(id), summary TEXT NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drive_sources(
    profile TEXT NOT NULL, lid TEXT PRIMARY KEY REFERENCES laps(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, data TEXT NOT NULL, excluded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS drive_key ON drive_sources(profile,version);
CREATE TRIGGER IF NOT EXISTS drive_cleanup AFTER DELETE ON laps
BEGIN
    DELETE FROM drive_sources WHERE lid=OLD.id;
END;
CREATE INDEX IF NOT EXISTS lap_eligible ON laps(reason, ms, sid);
CREATE INDEX IF NOT EXISTS car_sessions ON sessions(car,id);
CREATE INDEX IF NOT EXISTS session_events ON events(sid);
CREATE INDEX IF NOT EXISTS meta_time ON lap_meta(started DESC);
CREATE INDEX IF NOT EXISTS meta_layout ON lap_meta(config,direction,started DESC);
CREATE INDEX IF NOT EXISTS meta_track ON lap_meta(track,started DESC);
CREATE INDEX IF NOT EXISTS meta_controls ON lap_meta(input,weather,kind);
CREATE INDEX IF NOT EXISTS meta_front ON lap_meta(front);
CREATE INDEX IF NOT EXISTS meta_rear ON lap_meta(rear);
UPDATE laps SET reason='interrupted' WHERE reason='open';
UPDATE sessions SET ended=CURRENT_TIMESTAMP WHERE ended IS NULL;
PRAGMA user_version=3;
COMMIT;
"""


def migrate(db):
    if db.execute("PRAGMA user_version").fetchone()[0] > VERSION:
        raise ValueError("Неизвестная версия базы")
    db.executescript(SCHEMA)


META = ("started", "track", "config", "direction", "version", "input", "front",
        "rear", "weather", "kind", "stint", "settings", "source", "reference")


def write_meta(db, data):
    """Patch fields explicitly supplied by recorder, profile or driver."""
    fields = [k for k in META if k in data]
    if not fields:
        return
    values = [json.dumps(data[k], ensure_ascii=False) if k == "settings" else data[k]
              for k in fields]
    db.execute("INSERT INTO lap_meta(lid," + ",".join(fields) + ") VALUES(?"
               + ",?"*len(fields) + ") ON CONFLICT(lid) DO UPDATE SET "
               + ",".join(f"{k}=excluded.{k}" for k in fields), [data["lid"], *values])


def write_review(db, data):
    # The summary is deliberately separate from the much larger pedal traces.
    rows = data.get("rows", [])
    usable = (rows and not data.get("reason") and (data.get("quality", 1) or 0) >= .6
              and all(not r.get("reason") and (r.get("quality", 1) or 0) >= .6 for r in rows))
    sectors = [[r.get("n"), r.get("start_m"), r.get("end_m"), r.get("ms"),
                r.get("loss_ms"), int(bool(r.get("code")) or (r.get("confirmations") or 0) >= 3)]
               for r in rows] if usable else []
    summary = json.dumps([data.get("config"), data.get("reference"), sectors], separators=(",", ":"))
    db.execute("INSERT INTO lap_reviews(lid,summary,data) VALUES(?,?,?) "
               "ON CONFLICT(lid) DO UPDATE SET summary=excluded.summary,data=excluded.data",
               (data["lid"], summary, json.dumps(data, ensure_ascii=False, separators=(",", ":"))))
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
        with closing(sqlite3.connect(self.path)) as con:
            migrate(con)
        self.thread = threading.Thread(target=self.writer, daemon=True)
        self.thread.start()

    def save(self, k, data):
        if k == "lap":
            # Stamp at the timing line, not when the SQLite batch is flushed.
            data = (data, datetime.now(timezone.utc).isoformat(timespec="milliseconds"))
        try:
            self.q.put_nowait((k, data))
        except queue.Full:
            self.lost += 1
            self.error = "Переполнение очереди записи"

    def barrier(self, timeout=5):
        """Wait for the writer to finish all entries before the marker, off the event loop."""
        if not self.thread.is_alive():
            raise RuntimeError("Запись остановлена")
        marker = Future()
        deadline = time.monotonic() + timeout
        try:
            self.q.put(marker, timeout=max(0, timeout))
            return marker.result(timeout=max(0, deadline - time.monotonic()))
        except (queue.Full, FutureTimeout) as exc:
            raise RuntimeError("Очередь записи занята") from exc

    def writer(self):
        db = sqlite3.connect(self.path)
        done = False
        while not done:
            batch = []
            marker = None
            until = time.monotonic() + 0.25
            while len(batch) < MAX_FRAMES:
                try:
                    item = self.q.get(timeout=max(0, until - time.monotonic()))
                except queue.Empty:
                    break
                if item is None:
                    done = True
                    break
                if isinstance(item, Future):
                    marker = item
                    break
                batch.append(item)
            if marker is not None and not batch:
                marker.set_result(True)
                continue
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
                    frames = []
                    for k, data in batch:
                        if k == "frame":
                            if frames and frames[0]["lid"] != data["lid"]:
                                insert_frames(db, frames)
                                frames.clear()
                            frames.append(data)
                            continue
                        if k == "lap":
                            data, started = data
                            db.execute(SQL[k], data)
                            db.execute("INSERT OR IGNORE INTO lap_meta(lid,started) VALUES(?,?)",
                                       (data[0], started))
                            continue
                        if k == "meta":
                            write_meta(db, data)
                            continue
                        if k == "review":
                            write_review(db, data)
                            continue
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
                        if k == "event":
                            data = (
                                data["id"],
                                data["sid"],
                                json.dumps(data, ensure_ascii=False),
                            )
                        db.execute(SQL[k], data)
                    insert_frames(db, frames)
                self.count += sum(k == "frame" for k, _ in batch)
                if marker is not None:
                    marker.set_result(True)
            except (sqlite3.Error, OSError) as e:
                self.error = str(e)
                self.lost += sum(k == "frame" for k, _ in batch)
                if marker is not None:
                    marker.set_exception(RuntimeError("Ошибка записи данных"))
        db.close()

    def rows(self, sql, args=()):
        # sqlite3's context manager ends the transaction but retains the handle.
        with closing(sqlite3.connect(self.path)) as db, db:
            read = reader(db)
            cursor = db.execute(sql, args)
            if cursor.description and tuple(c[0] for c in cursor.description) == ("id", "lid", "data"):
                return [{"id": i, "lid": lid, "data": read(data, lid, i)}
                        for i, lid, data in cursor]
            cursor.row_factory = sqlite3.Row
            result = []
            for row in cursor:
                item = dict(row)
                if isinstance(item.get("data"), bytes):
                    item["data"] = read(item["data"], item.get("lid"), item.get("id"))
                result.append(item)
            return result

    def close(self):
        self.q.put(None)
        self.thread.join()
