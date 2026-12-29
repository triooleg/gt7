"""Local, versioned Homecat backups. Restore always produces a new directory."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile


DB = "homecat.sqlite"
GUIDES = ("coach", "sugo107376")
FORMAT = "homecat-vault-1"
MANIFEST = "manifest.json"
CHECKSUM = "manifest.sha256"
NAME = re.compile(r"gt7-\d{8}T\d{12}Z")
CUE = re.compile(r"cue-[A-Za-z0-9]+\.wav")
VOICE = re.compile(r"denis|irina|dmitri|denis_uk|irina_uk|dmitri_uk|mykyta|lada|tetiana|alex|sam|jordan")
MIB = 1024 * 1024


def _digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(MIB), b""):
            h.update(block)
    return h.hexdigest()


def _plain(path):
    if path.is_symlink() or getattr(path, "is_junction", lambda: False)():
        raise ValueError("Символические ссылки в копии запрещены")
    return path


def _payload(root):
    # Enumerate known paths locally. Never extract a pathname supplied by a manifest.
    paths = [_plain(root / DB)]
    profile = _plain(root / "profile.json")
    if profile.exists():
        paths.append(profile)
    for name in GUIDES:
        folder = _plain(root / name)
        if not folder.exists():
            continue
        for p in folder.iterdir():
            if p.name == "guide.json" or CUE.fullmatch(p.name):
                paths.append(_plain(p))
            elif VOICE.fullmatch(p.name) and _plain(p).is_dir():
                paths.extend(_plain(f) for f in p.iterdir() if CUE.fullmatch(f.name))
    if not all(p.is_file() for p in paths):
        raise ValueError("Отсутствует база или файл профиля")
    return {p.relative_to(root).as_posix(): p for p in paths}


def _files(root):
    records = {}
    for name, p in _payload(root).items():
        if name.endswith(".json") and not isinstance(json.loads(p.read_text("utf-8-sig")), dict):
            raise ValueError("Некорректный профиль")
        records[name] = {"bytes": p.stat().st_size, "sha256": _digest(p)}
    return records


def _summary(db):
    # Only immutable, fully written SQLite snapshots are opened this way.
    with closing(sqlite3.connect(db.as_uri() + "?mode=ro&immutable=1", uri=True)) as con:
        con.execute("PRAGMA trusted_schema=OFF")
        if con.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("Ошибка целостности SQLite")
        names = [r[0] for r in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'")]
        if not {"sessions", "laps", "samples", "events"} <= set(names):
            raise ValueError("Не найдены таблицы Homecat")
        counts = {}
        for name in names:
            quoted = name.replace('"', '""')
            counts[name] = con.execute(f'SELECT count(*) FROM "{quoted}"').fetchone()[0]
        return {"counts": counts, "schema": con.execute("PRAGMA user_version").fetchone()[0]}


def _space(folder, size, reserve_mib):
    if reserve_mib < 0:
        raise ValueError("Отрицательный резерв диска")
    if shutil.disk_usage(folder).free < size + (reserve_mib + 1) * MIB:
        raise OSError("Недостаточно свободного места с учётом резерва")


def _copy(src, dest):
    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with src.open("rb") as reader, dest.open("xb") as writer:
        shutil.copyfileobj(reader, writer, MIB)


def _manifest(folder, expected=None):
    digest = _digest(_plain(folder / MANIFEST))
    if digest != _plain(folder / CHECKSUM).read_text("ascii").strip() or (expected and digest != expected):
        raise ValueError("Контрольная сумма манифеста не совпадает")
    data = json.loads((folder / MANIFEST).read_text("utf8"))
    if (not isinstance(data, dict) or data.get("format") != FORMAT
            or not isinstance(data.get("files"), dict)):
        raise ValueError("Неизвестный формат копии")
    return data, digest


def verify(snapshot, expected=None):
    folder = _plain(Path(snapshot).absolute())
    data, digest = _manifest(folder, expected)
    if _files(folder) != data["files"]:
        raise ValueError("Контрольная сумма файлов не совпадает")
    summary = _summary(folder / DB)
    if any(summary[k] != data.get(k) for k in summary):
        raise ValueError("Число записей или версия схемы не совпадает")
    return {**data, "path": str(folder), "sha256": digest}


def _prune(vault, keep):
    # Delete only verified, dated snapshots and only their enumerated files.
    candidates = sorted((p for p in vault.iterdir() if NAME.fullmatch(p.name)), reverse=True)
    retained = 0
    for folder in candidates:
        try:
            data, _ = _manifest(_plain(folder))
            if data["id"] != folder.name:
                continue
            retained += 1
            if retained <= keep:
                continue
            verify(folder)
            files = list(_payload(folder).values()) + [folder / MANIFEST, folder / CHECKSUM]
            dirs = {parent for f in files for parent in f.parents if folder in parent.parents}
            if set(folder.rglob("*")) != set(files) | dirs:
                continue
            for path in files:
                path.unlink()
            for path in sorted(dirs, reverse=True):
                path.rmdir()
            folder.rmdir()
        except (KeyError, OSError, ValueError, sqlite3.Error):
            continue


def backup(data, vault, keep=7, reserve_mib=2048):
    if keep < 1:
        raise ValueError("Сохраните хотя бы одну копию")
    root, vault = Path(data).resolve(), Path(vault).resolve()
    if vault == root or any(vault.is_relative_to(root / d) for d in GUIDES):
        raise ValueError("Выберите отдельную папку резервных копий")
    vault.mkdir(mode=0o700, parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    name = now.strftime("gt7-%Y%m%dT%H%M%S%fZ")
    dest = vault / name
    with tempfile.TemporaryDirectory(dir=vault) as tmp:
        stage = Path(tmp) / "payload"
        stage.mkdir(mode=0o700)
        files = _payload(root)
        assets = {n: p for n, p in files.items() if n != DB}
        before = {n: _digest(p) for n, p in assets.items()}
        with closing(sqlite3.connect(files[DB].as_uri() + "?mode=ro", uri=True)) as source:
            source.execute("BEGIN")
            pages = source.execute("PRAGMA page_count").fetchone()[0]
            size = pages * source.execute("PRAGMA page_size").fetchone()[0]
            _space(vault, size + sum(p.stat().st_size for p in assets.values()), reserve_mib)
            with closing(sqlite3.connect(stage / DB)) as out:
                source.backup(out, pages=256)
        for filename, path in assets.items():
            _copy(path, stage / filename)
        records = _files(stage)
        after = {n: _digest(p) for n, p in _payload(root).items() if n != DB}
        if before != after or any(records[n]["sha256"] != digest for n, digest in before.items()):
            raise ValueError("Профили изменились во время копирования")
        version = Path(__file__).with_name("VERSION")
        manifest = dict(format=FORMAT, id=name, created=now.isoformat(),
                        app=version.read_text("utf8").strip() if version.exists() else None,
                        files=records, **_summary(stage / DB))
        (stage / MANIFEST).write_text(json.dumps(manifest, sort_keys=True), encoding="utf8")
        digest = _digest(stage / MANIFEST)
        (stage / CHECKSUM).write_text(digest + "\n", encoding="ascii")
        stage.rename(dest)
    _prune(vault, keep)
    return dict(path=str(dest), sha256=digest, **manifest)


def restore(snapshot, target, reserve_mib=2048, expected=None):
    src = _plain(Path(snapshot).absolute())
    dest = _plain(Path(target).absolute())
    if dest.exists() or dest.resolve().is_relative_to(src.resolve()):
        raise ValueError("Нужен новый каталог вне снимка")
    manifest = verify(src, expected)
    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    _space(dest.parent, sum(f["bytes"] for f in manifest["files"].values()), reserve_mib)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage = Path(tmp) / "payload"
        stage.mkdir(mode=0o700)
        for filename, path in _payload(src).items():
            _copy(path, stage / filename)
        summary = _summary(stage / DB)
        if _files(stage) != manifest["files"] or any(summary[k] != manifest[k] for k in summary):
            raise ValueError("Проверка восстановленных данных не пройдена")
        stage.rename(dest)
    return {**manifest, "path": str(dest)}


def main():
    os.umask(0o077)
    cli = argparse.ArgumentParser(description="Локальные копии Homecat")
    sub = cli.add_subparsers(required=True, dest="action")
    save = sub.add_parser("backup")
    save.add_argument("--data", default=os.getenv("DATA", "/data"))
    save.add_argument("--vault")
    save.add_argument("--keep", default=7, type=int)
    read = sub.add_parser("verify")
    recover = sub.add_parser("restore")
    for p in (save, recover):
        p.add_argument("--reserve-mib", type=int, default=2048)
    for p in (read, recover):
        p.add_argument("snapshot")
        p.add_argument("--sha256", dest="expected")
    recover.add_argument("target")
    args = vars(cli.parse_args())
    command = args.pop("action")
    if command == "backup" and args["vault"] is None:
        args["vault"] = Path(args["data"]) / "vault"
    try:
        result = {"backup": backup, "restore": restore, "verify": verify}[command](**args)
    except (OSError, ValueError, sqlite3.Error) as exc:
        cli.error(str(exc))
    result["files"] = len(result["files"])
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
