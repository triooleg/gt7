"""Optional synthetic pixel benchmark. No game, capture, audio, network or database."""
import argparse
from collections import Counter
from dataclasses import dataclass
import json
import math
import subprocess
import sys
from threading import Condition, Event, Thread
from time import perf_counter as monotonic, process_time, sleep

MODES = ("baseline", "roi", "full")
WIDTH, HEIGHT = 640, 360
CONTEXT = dict(sid="lab", profile="synthetic-640x360-v1", state="running", synced=True)
# Independent synthetic 3x5 monochrome font. Three bits per row.
DIGITS = ((7,5,5,5,7), (2,6,2,2,7), (7,1,7,4,7), (7,1,7,1,7),
          (5,5,7,1,1), (7,4,7,1,7), (7,4,7,5,7), (7,1,1,1,1),
          (7,5,7,5,7), (7,5,7,1,7))
WHEELS = ("FL", "FR", "RL", "RR")


@dataclass(frozen=True)
class Pixels:
    index: int
    captured: float
    gray: bytes


def labels(index):
    # Position and trailing gap in hundredths. The two values change independently.
    return 3 + index // 420 % 3, max(80, 110-index//10)


def synthetic(index, captured):
    """One deterministic test frame. No HUD every 360th frame."""
    image = bytearray(WIDTH*HEIGHT)
    if index % 360 != 359:
        image[0] = 255
        position, gap = labels(index)
        for x, digit in zip((10, 30, 35, 40, 60, 80, 100),
                            (position, gap//100, gap//10%10, gap%10, 3, 4, 3)):
            for y, bits in enumerate(DIGITS[digit], 10):
                for i in range(3):
                    image[y*WIDTH+x+i] = 255 if bits & (4 >> i) else 0
        for i in range(4):
            start = (100+i*10)*WIDTH+20
            size = 90-i*10
            image[start:start+size] = bytes([255])*size
        if index % 10 < 8:
            image[300*WIDTH+320] = 255  # radar panel marker
            image[300*WIDTH+(310 if index % 2 else 330)] = 255
    return Pixels(index, captured, bytes(image))


def read_pixels(frame, secondary=False):
    """Fail closed on unknown glyphs and hidden panels. No general OCR."""
    data = frame.gray
    visible = len(data) == WIDTH*HEIGHT and data[0] == 255
    candidates = []
    result = dict(sid=CONTEXT["sid"], profile=CONTEXT["profile"], source="synthetic",
                  captured=frame.captured, visible=visible, candidates=candidates)
    if not visible:
        return result

    def digit(x):
        shape = tuple(sum((4 >> i) for i in range(3) if data[y*WIDTH+x+i] > 127)
                      for y in range(10, 15))
        return DIGITS.index(shape) if shape in DIGITS else None

    def add(kind, value, **meta):
        if value is not None:
            candidates.append(dict(type=kind, value=value, quality=1., **meta))

    add("position", digit(10))
    gap = [digit(x) for x in (30, 35, 40)]
    if None not in gap:
        add("gap", (100*gap[0]+10*gap[1]+gap[2])/100,
            relation="behind", target="car2", lap_delta=0)
    if secondary:
        add("tcs", digit(60))
        add("fuel_map", digit(80))
        bias = digit(100)
        if bias is not None:
            add("bias", bias-5)
        for i, side in enumerate(WHEELS):
            start = (100+i*10)*WIDTH+20
            line = data[start:start+100]
            filled = line.count(255)
            if line == bytes([255])*filled + bytes(100-filled):
                add("tyre", filled, target=side)
        if data[300*WIDTH+320] == 255:
            for target, x in (("left", 310), ("right", 330)):
                add("radar", data[300*WIDTH+x] == 255, target=target)
    return result


class Latest:
    """Single pending frame. The producer never waits for the recognizer."""

    def __init__(self):
        self.lock = Condition()
        self.item = None
        self.closed = False
        self.dropped = 0

    def put(self, frame):
        with self.lock:
            if self.item is not None:
                self.dropped += 1
            self.item = frame
            self.lock.notify()

    def close(self):
        with self.lock:
            self.closed = True
            self.lock.notify_all()

    def take(self):
        with self.lock:
            self.lock.wait_for(lambda: self.closed or self.item is not None)
            value, self.item = self.item, None
            return value


def peak_rss_mib():
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes
        # PROCESS_MEMORY_COUNTERS consists of two DWORDs and eight SIZE_Ts.
        class Memory(ctypes.Structure):
            _fields_ = [("size", wintypes.DWORD), ("faults", wintypes.DWORD),
                        ("values", ctypes.c_size_t*8)]
        info = Memory()
        info.size = ctypes.sizeof(info)
        if not ctypes.windll.psapi.GetProcessMemoryInfo(wintypes.HANDLE(-1), ctypes.byref(info), info.size):
            return None
        return info.values[0] / 2**20
    import resource
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return rss / (2**20 if sys.platform == "darwin" else 1024)


def p95(histogram):
    """Nearest rank in milliseconds from a histogram of microseconds."""
    rank = math.ceil(sum(histogram.values())*.95)
    for us, count in sorted(histogram.items()):
        rank -= count
        if rank <= 0:
            return us/1000


def benchmark(mode, frames, fps, delay_ms=0):
    if mode not in MODES or not 1 <= frames <= 216000 or not 1 <= fps <= 120 or not 0 <= delay_ms <= 1000:
        raise ValueError("Недопустимый режим, число кадров, частота или задержка")
    if mode != "baseline":
        from vision import Fusion
        fusion = Fusion()
    queue, stop = Latest(), Event()
    latencies, ages = Counter(), Counter()
    counts = {key: dict(visible=0, accepted=0, correct=0, false_accepts=0) for key in ("position","gap")}
    produced = skipped = busy = 0
    degraded = False

    def produce():
        nonlocal produced
        try:
            for index in range(frames):
                if stop.wait(max(0., start + index/fps - monotonic())):
                    break
                queue.put(synthetic(index, monotonic()))
                produced += 1
        finally:
            queue.close()

    start, cpu = monotonic(), process_time()
    thread = Thread(target=produce, daemon=True)
    thread.start()
    try:
        while (frame := queue.take()) is not None:
            if mode != "baseline":
                extra = mode == "full" and (not degraded or frame.index % 4 == 0)
                skipped += int(mode == "full" and not extra)
                parsed = read_pixels(frame, extra)
                if delay_ms:
                    sleep(delay_ms/1000)
                events = fusion.update(parsed, CONTEXT, monotonic())
                position, gap = labels(frame.index)
                expected = dict(position=position, gap=gap/100)
                for item in events:
                    if item["voice"]:
                        raise RuntimeError("Голос в лаборатории запрещён")
                    if not item["accepted"]:
                        continue
                    ages[round((monotonic()-frame.captured)*1e6)] += 1
                    key = item["type"]
                    if key in counts:
                        correct = parsed["visible"] and item["value"] == expected[key]
                        counts[key]["accepted"] += 1
                        counts[key]["correct" if correct else "false_accepts"] += 1
            elapsed = monotonic()-frame.captured
            latencies[round(elapsed*1e6)] += 1
            busy = busy+1 if elapsed*fps > 1 else 0
            if mode != "baseline" and busy >= 3:
                degraded = True
                if busy >= 8:
                    break
    finally:
        stop.set()
        thread.join()
    wall = monotonic()-start
    cpu_pct = round((process_time()-cpu)*100/wall, 3)
    for row in counts.values():
        row["visible"] = produced-produced//360
        row["precision"] = row["correct"]/row["accepted"] if row["accepted"] else None
        row["coverage"] = row["correct"]/row["visible"] if row["visible"] else None
    return dict(mode=mode, source="synthetic", width=WIDTH, height=HEIGHT, fps=fps,
                requested=frames, produced=produced, processed=sum(latencies.values()), dropped=queue.dropped,
                wall_s=round(wall, 3), cpu_pct_one_core=cpu_pct, peak_rss_mib=peak_rss_mib(),
                frame_p95_ms=p95(latencies), event_p95_ms=p95(ages), speech_p95_ms=None,
                udp_missing=None, voice=False, degraded=degraded, secondary_skipped=skipped,
                stopped_overload=mode!="baseline" and busy>=8, channels=counts if mode!="baseline" else {})


def main():
    cli = argparse.ArgumentParser(description="Синтетические кадры 640×360. Без UDP, речи и видеозахвата.")
    cli.add_argument("--frames", type=int, default=600)
    cli.add_argument("--fps", type=int, default=60)
    cli.add_argument("--delay-ms", type=float, default=0)
    cli.add_argument("--mode", choices=("all", *MODES), default="all")
    args = cli.parse_args()
    if args.mode == "all":
        # A fresh interpreter per mode keeps peak RSS measurements independent.
        results = [json.loads(subprocess.check_output([
            sys.executable, "-B", __file__, "--mode", mode, "--frames", str(args.frames),
            "--fps", str(args.fps), "--delay-ms", str(args.delay_ms)])) for mode in MODES]
        print(json.dumps(dict(prototype=True, synthetic_only=True, results=results)))
    else:
        print(json.dumps(benchmark(args.mode, args.frames, args.fps, args.delay_ms)))


if __name__ == "__main__":
    main()
