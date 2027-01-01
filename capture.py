"""Private, opt-in capture of raw console datagrams. No socket or DB access."""

import json
import os
import re
import shutil
import stat
import struct
import threading
import time
import weakref
from collections import deque
from pathlib import Path
from uuid import uuid4

from adapter import ADAPTER_VERSION

SEGMENT = 256 << 20
BUDGET = 2 << 30
MAGIC = b"HC80GT7\x01"
HEADER = struct.Struct("<8sI")
# Monotonic microseconds, optional sequence (-1 unknown), length, result, format.
EVENT = struct.Struct("<QqIBc")
END = 255
RESULTS = ("ok", "invalid", "size", "range", "packet", "unsupported")
MODES = ("A", "B", "~", "C", "Auto")
MAX_PACKET = 65535


def _read(stream, size):
    data = stream.read(size)
    if len(data) != size:
        raise ValueError("Оборванная запись")
    return data


def _header(stream, key):
    magic, size = HEADER.unpack(_read(stream, HEADER.size))
    if magic != MAGIC or size > 1024:
        raise ValueError("Неизвестный формат записи")
    try:
        meta = json.loads(_read(stream, size))
    except (ValueError, RecursionError):
        raise ValueError("Повреждён заголовок") from None
    if (not isinstance(meta, dict) or meta.get("id") != key
            or meta.get("mode") not in MODES or type(meta.get("created")) is not int):
        raise ValueError("Неизвестная запись")
    return meta


def events(stream):
    """Read one bounded segment. An explicit end marker detects lost whole events."""
    previous = count = 0
    while True:
        offset, seq, size, code, mode = EVENT.unpack(_read(stream, EVENT.size))
        if code == END:
            if size or seq != count or offset != previous or stream.read(1):
                raise ValueError("Повреждён конец записи")
            return
        if (offset < previous or size > MAX_PACKET or not -1 <= seq < 2**32
                or code >= len(RESULTS) or mode not in (b"A", b"B", b"~", b"C")
                or stream.tell() + size > SEGMENT):
            raise ValueError("Ошибка события записи")
        yield (offset/1e6, _read(stream, size), None if seq == -1 else seq,
               RESULTS[code], mode.decode("ascii"))
        previous = offset
        count += 1


class Recorder:
    def __init__(self, folder, *, limit=SEGMENT, budget=BUDGET, minimum=2 << 30, queue_size=512):
        self.folder = Path(folder)
        self.limit, self.budget = min(limit, SEGMENT), min(budget, BUDGET)
        self.minimum, self.queue_size = minimum, queue_size
        self.lock = threading.RLock()
        self.formats = {}
        self.readers = weakref.WeakKeyDictionary()
        self.ingress = threading.Lock()
        self.thread = self.id = None
        self.active = False
        self.error = ""
        self.count = self.overflow = self.size = 0
        self.queue = deque()

    def status(self):
        return dict(active=self.active, id=self.id, count=self.count, bytes=self.size,
                    formats=self.formats.copy(), overflow=self.overflow, error=self.error, limit=self.limit, budget=self.budget)

    def _path(self, key):
        if not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key):
            raise ValueError("Неверный идентификатор")
        if self.folder.is_symlink():
            raise ValueError("Недоступная папка")
        return self.folder / (key + ".hc7")

    def _open(self, key):
        path = self._path(key)
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > SEGMENT:
            raise ValueError("Недопустимый файл")
        with_fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0))
        stream = os.fdopen(with_fd, "rb")
        try:
            if not os.path.samestat(info, os.fstat(stream.fileno())):
                raise ValueError("Файл изменился")
            meta = _header(stream, key)
            return stream, dict(id=key, bytes=info.st_size, created=meta["created"], mode=meta["mode"])
        except Exception:
            stream.close()
            raise

    def _busy(self, key):
        return key == self.id and self.thread and self.thread.is_alive()

    def open(self, key):
        with self.lock:
            if self._busy(key):
                raise RuntimeError("Запись ещё идёт")
            stream = self._open(key)[0]
            self.readers[stream] = key
            return stream

    def list(self):
        with self.lock:
            result = []
            for path in self.folder.glob("*.hc7"):
                if self._busy(path.stem):
                    continue
                try:
                    stream, meta = self._open(path.stem)
                    stream.close()
                    result.append(meta)
                except (ValueError, OSError):
                    continue
            return sorted(result, key=lambda m: m["created"], reverse=True)

    def delete(self, key):
        with self.lock:
            if any(not fp.closed and k == key for fp, k in self.readers.items()):
                raise RuntimeError("Запись используется для повтора")
            with self.open(key) as stream:
                info = os.fstat(stream.fileno())
            path = self._path(key)
            if not os.path.samestat(info, path.lstat()):
                raise ValueError("Файл изменился")
            path.unlink()
            return True

    def start(self, mode="A", game=None):
        if mode not in MODES or (game is not None and (
                not isinstance(game, str) or not re.fullmatch(r"\d{1,3}\.\d{1,3}", game))):
            raise ValueError("Неверный режим или версия игры")
        with self.lock:
            if self._busy(self.id):
                raise RuntimeError("Запись уже идёт")
            self.id = uuid4().hex
            self.count = self.overflow = self.size = 0
            self.queue.clear()
            self.error = ""
            self.formats = {}
            self.first = None
            try:
                meta = dict(id=self.id, created=int(time.time()), mode=mode, game=game,
                            app=Path(__file__).with_name("VERSION").read_text().strip(),
                            adapter=ADAPTER_VERSION)
                raw = json.dumps(meta).encode()
                header = HEADER.pack(MAGIC, len(raw)) + raw
                path = self._path(self.id)
                self.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
                self.available = self.budget - sum(m["bytes"] for m in self.list())
                if min(self.limit, self.available) < len(header) + 2*EVENT.size:
                    self.error = "Исчерпан лимит диагностических записей"
                    return self.status()
                if shutil.disk_usage(self.folder).free < self.minimum + len(header):
                    self.error = "Недостаточно свободного места"
                    return self.status()
                stream = open(path, "xb", opener=lambda p, flags: os.open(p, flags, 0o600))
            except OSError:
                self.error = "Не удалось открыть файл записи"
                return self.status()
            self.active = True
            self.thread = threading.Thread(target=self._write, args=(stream, header), daemon=True)
            self.thread.start()
            return self.status()

    def record(self, packet, now, seq=None, result="ok", actual="A"):
        if not self.active:
            return
        with self.ingress:
            if not self.active:
                return
            if len(self.queue) >= self.queue_size or len(packet) > MAX_PACKET:
                self.overflow += 1
                return
            self.queue.append((packet, now, seq, result, actual))

    def stop(self):
        with self.lock:
            with self.ingress:
                self.active = False
            if self.thread:
                self.thread.join()
            return self.status()

    def _write(self, stream, header):
        try:
            with stream:
                stream.write(header)
                self.size = len(header)
                offset = 0
                while self.active or self.queue:
                    if not self.queue:
                        time.sleep(.01)
                        continue
                    packet, now, seq, result, actual = self.queue.popleft()
                    if self.first is None:
                        self.first = now
                    end = self.size + 2*EVENT.size + len(packet)
                    if end > min(self.limit, self.available):
                        self.error = ("Достигнут лимит сегмента" if end > self.limit
                                      else "Исчерпан лимит диагностических записей")
                        break
                    if not self.count % 60:
                        stream.flush()
                        if shutil.disk_usage(self.folder).free < self.minimum + 60*MAX_PACKET:
                            self.error = "Недостаточно свободного места"
                            break
                    offset = max(offset, round((now-self.first)*1e6))
                    code = RESULTS.index(result) if result in RESULTS else RESULTS.index("invalid")
                    stream.write(EVENT.pack(offset, -1 if seq is None else seq, len(packet),
                                            code, actual.encode("ascii")))
                    stream.write(packet)
                    if result == "ok":
                        self.formats[actual] = self.formats.get(actual, 0) + 1
                    self.count += 1
                    self.size = end - EVENT.size
                stream.write(EVENT.pack(offset, self.count, 0, END, b"-"))
                self.size += EVENT.size
        except (OSError, ValueError, struct.error, OverflowError):
            self.error = "Ошибка записи на диск"
        finally:
            with self.ingress:
                self.active = False
                self.queue.clear()
