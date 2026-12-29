"""Write a new verified SQLite copy. Never modify the original or replace a file."""
import argparse
from contextlib import closing
from itertools import zip_longest
import os
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sample_codec import MAX_FRAMES, POINTER, REF, pack, reader

QUERY = "SELECT id,lid,seq,data FROM samples ORDER BY id"


def rows(db):
    read = reader(db)
    for i, lid, seq, data in db.execute(QUERY):
        yield i, lid, seq, read(data, lid, i)


def write(db, group, legacy):
    if not group:
        return
    values = [r[3] for r in group]
    block = None if legacy else pack(values)
    if block:
        head = group[0][0]
        values = [block] + [POINTER + REF.pack(head, i) for i in range(1, len(group))]
    db.executemany("UPDATE samples SET data=? WHERE id=?",
                   ((v, row[0]) for v, row in zip(values, group)))


def convert(source, destination, legacy=False):
    source, destination = Path(source).resolve(strict=True), Path(destination).absolute()
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as src:
        src.execute("BEGIN")
        if src.execute("PRAGMA user_version").fetchone()[0] not in (2, 3):
            raise ValueError("Expected schema 2 or 3")
        for suffix in ("-wal", "-shm", "-journal"):
            if Path(str(destination)+suffix).exists():
                raise FileExistsError(destination)
        os.close(os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
        try:
            with closing(sqlite3.connect(destination)) as out:
                src.backup(out)
                out.execute("PRAGMA journal_mode=DELETE")
                out.execute("PRAGMA trusted_schema=OFF")
                with out:
                    group = []
                    for row in rows(src):
                        if group and (row[1] != group[0][1] or row[0] != group[-1][0]+1
                                      or len(group) >= MAX_FRAMES):
                            write(out, group, legacy)
                            group = []
                        group.append(row)
                    write(out, group, legacy)
                    out.execute("PRAGMA user_version=2" if legacy else "PRAGMA user_version=3")
                out.execute("VACUUM")
                if out.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("SQLite integrity check failed")
                if any(a != b for a, b in zip_longest(rows(src), rows(out))):
                    raise ValueError("Telemetry mismatch")
        except BaseException:
            destination.unlink(missing_ok=True)
            raise
    return destination.stat().st_size


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("destination")
    parser.add_argument("--legacy", action="store_true", help="Export schema 2 for Apex Radio 2.15")
    print(convert(**vars(parser.parse_args())), "bytes verified")
