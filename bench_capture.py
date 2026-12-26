"""36k synthetic A packets, parser and ordinary SQLite recording in both runs."""

import json
import struct
import tempfile
import time
from pathlib import Path
from statistics import quantiles
from unittest.mock import patch

from gt_telem.turismo_client import SpanReader
import server
from capture import Recorder
from demo import sample
from storage import Store


def packet(i):
    f = sample(i)
    raw = bytearray(296)
    struct.pack_into("<fff", raw, 4, *f["pos"])
    struct.pack_into("<fff", raw, 0x44, f["fuel"], f["capacity"], f["speed"]/3.6)
    struct.pack_into("<ffff", raw, 0x60, *f["tyres"])
    struct.pack_into("<Ihhii", raw, 0x70, i, f["lap"], 20, f["last"], f["last"])
    struct.pack_into("<hBBB", raw, 0x8e, 9, int(f["gear"]), round(2.55*f["gas"]), round(2.55*f["brake"]))
    struct.pack_into("<i", raw, 0x124, 1)
    return bytes(raw)


def run(folder, capture, frames=36000):
    folder.mkdir()
    recorder = Recorder(folder / "captures", minimum=0)
    if capture and not recorder.start()["active"]:
        raise RuntimeError(recorder.error)
    race = server.Race(replay=True)
    race.recorder = recorder
    # Same synthetic plaintext parser seam as test_formats.py. No UDP socket,
    # console, private packets or decryption cost in either measurement.
    d = race.decoder
    d._handle_data = lambda p: d._parse_telemetry(SpanReader(p[4:], "little"))
    db = race.db = Store(folder / "bench.sqlite", minimum=0)
    race.save = race.engine.save = db.save
    times = []
    try:
        with patch.multiple(server, ps5="fixture", clock=lambda: now):
            for i in range(frames):
                raw = packet(i)
                now = 1000 + i/60
                start = time.perf_counter_ns()
                race.datagram_received(raw, ("fixture", 0))
                times.append((time.perf_counter_ns() - start)/1000)
                if i % 60 == 59:
                    while db.q.qsize() > 150:
                        time.sleep(.005)
                    time.sleep(.002)
    finally:
        status = recorder.stop()
        db.close()
    assert db.count == frames == race.stats["received"] and not db.lost, db.error
    if capture:
        assert status["count"] == frames and not status["overflow"], status
    p = quantiles(times, n=100)
    return dict(received=race.stats["received"], written=db.count, lost=db.lost,
                captured=status["count"], overflow=status["overflow"],
                p50_us=p[49], p95_us=p[94], p99_us=p[98])


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        baseline = run(Path(tmp) / "off", False)
        enabled = run(Path(tmp) / "on", True)
        print(json.dumps(dict(off=baseline, on=enabled,
                              growth_pct=round(100*(enabled["p95_us"]/baseline["p95_us"]-1), 2))))
