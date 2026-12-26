"""On-demand storage accounting and selective maintenance, run off the event loop."""

from contextlib import closing, nullcontext
import json
from pathlib import Path
import shutil
import sqlite3

import storage


# Reading the payloads is optional. Never scan a large history to show sizes.
_SIZE_LIMIT = 25_000

# Keep all completed laps (including estimates), potential training samples,
# active sessions and anything referenced by a guide, review or driving profile.
_ELIGIBLE = """
SELECT l.id FROM laps l JOIN sessions s ON s.id=l.sid
WHERE l.reason IN ('interrupted','outside','restart','reset','idle')
  AND l.ms IS NULL AND l.estimate IS NULL
  AND datetime(s.ended) < datetime('now','-30 days')
  AND s.id NOT IN (SELECT id FROM sessions ORDER BY rowid DESC LIMIT 10)
  AND s.id NOT IN (SELECT id FROM sessions ORDER BY started DESC, rowid DESC LIMIT 10)
  AND l.id NOT IN (?, ?, ?)
  AND l.id NOT IN (SELECT reference FROM lap_meta WHERE reference IS NOT NULL)
  AND l.id NOT IN (SELECT coalesce(json_extract(summary,'$[1]'),'') FROM lap_reviews)
  AND NOT EXISTS (SELECT 1 FROM drive_sources WHERE lid=l.id)
  AND NOT EXISTS (SELECT 1 FROM lap_reviews WHERE lid=l.id)
  AND EXISTS (SELECT 1 FROM samples WHERE lid=l.id)
"""
_VOICE = """id GLOB 'voice-*' AND
            CASE WHEN json_valid(data) THEN json_extract(data,'$.type')='voice-log' END"""


def _profiles(folder):
    size, refs = 0, []
    for name in ("profile.json", "coach/guide.json", "sugo107376/guide.json"):
        file = folder / name
        if file.is_symlink() or file.parent.is_symlink():
            raise ValueError("Недоступный профиль")
        try:
            raw = file.read_bytes()
        except FileNotFoundError:
            refs.append("")
            continue
        size += len(raw)
        profile = json.loads(raw)
        if not isinstance(profile, dict):
            raise ValueError("Неизвестный профиль")
        refs.append(profile.get("reference") or "")
    return size, refs


def _open(path, mode):
    if path.is_symlink() or not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError("Недоступная база")
    db = sqlite3.connect(path.absolute().as_uri() + "?mode=" + mode, uri=True, timeout=1)
    if db.execute("PRAGMA user_version").fetchone()[0] != storage.VERSION:
        db.close()
        raise ValueError("Неизвестная версия базы")
    return db


def usage(path, recorder=None):
    """SQLite file sizes include WAL and shared memory, free pages are a subset."""
    path = Path(path)
    profile_size, refs = _profiles(path.parent)
    with closing(_open(path, "ro")) as db:
        db.execute("BEGIN")
        sessions, laps = db.execute(
            "SELECT (SELECT count(*) FROM sessions), (SELECT count(*) FROM laps)"
        ).fetchone()
        voice, voice_size = db.execute(
            "SELECT count(*), coalesce(sum(length(CAST(data AS BLOB))),0) FROM events WHERE "
            + _VOICE
        ).fetchone()
        # Count using the covering sample_lap index, without reading frame JSON.
        partial, frames = db.execute(
            "SELECT count(*), coalesce(sum((SELECT count(*) FROM samples WHERE lid=p.id)),0) "
            "FROM (" + _ELIGIBLE + ") p", refs
        ).fetchone()
        frame_size = None if frames else 0
        if 0 < frames <= _SIZE_LIMIT:
            frame_size = db.execute(
                "SELECT coalesce(sum(length(CAST(data AS BLOB))),0) "
                "FROM samples WHERE lid IN (" + _ELIGIBLE + ")", refs
            ).fetchone()[0]
        reusable = (db.execute("PRAGMA freelist_count").fetchone()[0]
                    * db.execute("PRAGMA page_size").fetchone()[0])
        size = 0
        for suffix in ("", "-wal", "-shm"):
            try:
                size += path.with_name(path.name + suffix).lstat().st_size
            except FileNotFoundError:
                pass

    files = recorder.list() if recorder else []
    return dict(dbBytes=size, reusableBytes=reusable, freeBytes=shutil.disk_usage(path.parent).free,
                profileBytes=profile_size, sessions=sessions, laps=laps, voiceCount=voice,
                voiceBytes=voice_size, telemetryLaps=partial, telemetryFrames=frames,
                telemetryBytes=frame_size,
                captureCount=len(files), captureBytes=sum(f["bytes"] for f in files))


def cleanup(path, recorder, kind, *, busy=lambda: False):
    """Remove only one named category. Never compact or replace the live database."""
    if kind not in ("voice", "telemetry", "captures"):
        raise ValueError("Неизвестная категория")
    path = Path(path)
    deleted = 0
    # Recorder.start, open and delete take this same reentrant lock.
    with recorder.lock if recorder else nullcontext():
        if busy() or (recorder and (recorder.active or recorder._busy(recorder.id)
                                   or any(not fp.closed for fp in list(recorder.readers)))):
            raise RuntimeError("Запись или заезд ещё идёт")
        if kind == "captures":
            if not recorder:
                raise RuntimeError("Записи недоступны")
            for file in recorder.list():
                if busy():
                    break
                recorder.delete(file["id"])
                deleted += 1
        else:
            with closing(_open(path, "rw")) as db, db:
                db.execute("BEGIN IMMEDIATE")
                db.set_progress_handler(busy, 2000)
                try:
                    if kind == "voice":
                        deleted = db.execute("DELETE FROM events WHERE " + _VOICE).rowcount
                    else:
                        _, refs = _profiles(path.parent)
                        deleted = db.execute(
                            "DELETE FROM samples WHERE lid IN (" + _ELIGIBLE + ")", refs
                        ).rowcount
                except sqlite3.OperationalError as exc:
                    if str(exc) == "interrupted":
                        raise RuntimeError("Очистка прервана") from exc
                    raise
                finally:
                    db.set_progress_handler(None, 0)
                if busy():
                    raise RuntimeError("Начался заезд")

    return dict(usage(path, recorder), deleted=deleted)
