"""Isolated, silent local replay. Run python replay.py --help."""

import argparse
import os
import queue
import sys
import threading
import time
from collections import deque
from pathlib import Path

from adapter import Decoder
from capture import Recorder, events

SEEK_SECONDS = 30
SEEK_EVENTS = 900_000  # More than a full 256 MiB segment at 296 bytes/frame.


class Replay:
    """Drive the production race processor with original monotonic intervals."""

    def __init__(self, recorder, key, *, clock=time.monotonic, decoder=Decoder):
        self.id, self.clock, self.decoder = key, clock, decoder
        self.speed = 1.
        self.cancel = threading.Event()
        self.stream = recorder.open(key)
        self.start = self.stream.tell()
        try:
            self._rewind()
        except Exception:
            self.close()
            raise

    def _rewind(self):
        from server import Race, stale

        class LocalRace(Race):
            def save(self, kind, data):
                pass

            def emit(self, event):
                self.event = event
                self.history.append(event)

        self.race = LocalRace(replay=True)
        self.stale = stale
        self.race.history = deque(maxlen=100)
        self.stream.seek(self.start)
        self.iterator = events(self.stream)
        self.pending = next(self.iterator, None)
        self.paused = True
        self.offset = self.cursor = 0.
        self.mode = None
        self.error = ""

    def _advance(self):
        offset, packet, seq, result, mode = self.pending
        gap = offset - self.offset
        self.offset = offset
        if result != "ok":
            self.race.stats["invalid"] += 1
        else:
            try:
                if self.mode != mode or getattr(self.reader, "heartbeat_type", mode) != mode or (
                        gap >= .75):
                    self.reader = self.decoder(mode)
                    self.mode = mode
                frame = self.reader.decode(packet, 1000. + offset)
                if seq is not None and frame["seq"] != seq:
                    raise ValueError("Не совпадает номер кадра")
            except ValueError:
                self.race.stats["invalid"] += 1
            else:
                # Keep zero distinct from the receiver's no-frame sentinel.
                self.race.receive(frame, 1000. + offset)
        try:
            self.pending = next(self.iterator, None)
        except ValueError:
            self.pending = None
            self.error = "Повреждена или оборвана запись"
            self.paused = True
            raise
        if self.pending is None:
            self.paused = True

    def play(self):
        if self.paused and self.pending:
            self.anchor = self.clock()
            self.paused = False

    def pause(self):
        if not self.paused:
            self.tick()
            self.paused = True

    def set_speed(self, speed):
        if type(speed) not in (int, float) or speed not in (.5, 1, 2):
            raise ValueError("Допустимы скорости 0,5, 1 и 2")
        self.tick()
        self.speed = speed

    def tick(self):
        if not self.paused:
            now = self.clock()
            self.cursor += max(0., now - self.anchor)*self.speed
            self.anchor = now
            # Bound work per UI poll even on pathological packet bursts.
            for _ in range(120):
                if self.pending is None or self.pending[0] > self.cursor + 1e-9:
                    break
                self._advance()
        return self.snapshot()

    def step(self):
        self.paused = True
        if self.pending:
            self._advance()
            self.cursor = self.offset
        return self.snapshot()

    def seek(self, lap):
        if type(lap) is not int or not 1 <= lap <= 32767:
            raise ValueError("Недопустимый круг")
        self._rewind()
        deadline = time.monotonic() + SEEK_SECONDS
        for _ in range(SEEK_EVENTS):
            if not self.pending:
                raise ValueError("Круг отсутствует в записи")
            if self.cancel.is_set() or time.monotonic() > deadline:
                break
            self._advance()
            self.cursor = self.offset
            f = self.race.frame
            if f and f["state"] == "running" and f["lap"] == lap:
                return self.snapshot()
        self.error = "Превышен лимит поиска круга"
        raise ValueError(self.error)

    def snapshot(self):
        race = self.race
        f = race.frame
        state = f["state"] if f else "waiting"
        age = max(0., 1000. + self.cursor - race.last) if f else None
        if f and age > self.stale:
            state = "offline" if age > 3 else "stale"
        return dict(source="replay", id=self.id, paused=self.paused, speed=self.speed,
                    ended=self.pending is None, offset=self.offset, f=f, muted=True,
                    state=state, age=round(1000*age) if f else None, stats=dict(race.stats),
                    event=race.event, grip=race.wheel_report if state == "running" else None, plan=race.engine.plan, pitStop=race.pit_stop,
                    error=self.error)

    def close(self):
        self.cancel.set()
        self.paused = True
        self.pending = None
        self.stream.close()


def _read_commands(commands):
    for line in sys.stdin:
        commands.put(line.strip())
        if line.strip() == "quit":
            return
    commands.put("quit")


def main():
    parser = argparse.ArgumentParser(description="Локальный повтор GT7 без звука и связи с PS5")
    parser.add_argument("id", nargs="?", help="ID записи, без него выводится список")
    parser.add_argument("--folder", type=Path,
                        default=Path(os.getenv("DATA", "runtime")) / "captures")
    args = parser.parse_args()
    rec = Recorder(args.folder)
    if not args.id:
        for meta in rec.list():
            print(meta["id"], meta["mode"], meta["bytes"])
        return
    replay = Replay(rec, args.id)
    commands = queue.Queue(maxsize=32)
    threading.Thread(target=_read_commands, args=(commands,), daemon=True).start()
    help_text = "play · pause · speed 0.5|1|2 · step · lap N · quit"
    print(help_text)
    previous = None
    try:
        while True:
            try:
                command = commands.get(timeout=.02) if not replay.paused else commands.get()
            except queue.Empty:
                command = ""
            try:
                if command == "quit":
                    break
                if command.startswith("lap "):
                    replay.seek(int(command[4:]))
                elif command.startswith("speed "):
                    replay.set_speed(float(command[6:]))
                elif command in ("play", "pause", "step"):
                    getattr(replay, command)()
                elif command:
                    print(help_text)
                state = replay.tick()
                frame = state["f"] or {}
                key = (frame.get("lap"), (state["event"] or {}).get("id"), state["ended"])
                if command or key != previous:
                    print(f'{state["offset"]:.3f} с · круг {key[0]} · кадр {frame.get("seq")}',
                          (state["event"] or {}).get("text", ""), "Конец" if key[2] else "")
                previous = key
            except ValueError as exc:
                print(exc)
    finally:
        replay.close()


if __name__ == "__main__":
    main()
