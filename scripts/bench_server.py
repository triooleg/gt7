"""Windows/Linux synthetic Race benchmark. Two loopback WS clients. No PS5, TTS or real data."""
import argparse
import asyncio
import ctypes
import ipaddress
import json
import math
import os
from pathlib import Path
import secrets
import sys
import tempfile
import time
from array import array
from unittest.mock import patch

from aiohttp import ClientSession, CookieJar, web

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from demo import sample
import server


def affinity(n):
    if os.name != "nt":
        allowed = sorted(os.sched_getaffinity(0))
        if len(allowed) < n:
            raise ValueError("Not enough CPUs in current affinity")
        os.sched_setaffinity(0, allowed[:n])
        return len(os.sched_getaffinity(0))
    kernel = ctypes.windll.kernel32
    mask, system = ctypes.c_size_t(), ctypes.c_size_t()
    handle = ctypes.c_void_p(-1)
    if not kernel.GetProcessAffinityMask(handle, ctypes.byref(mask), ctypes.byref(system)):
        raise ctypes.WinError()
    bits = [1 << k for k in range(mask.value.bit_length()) if mask.value & (1 << k)]
    if len(bits) < n:
        raise ValueError("Not enough CPUs in current affinity")
    if not kernel.SetProcessAffinityMask(handle, ctypes.c_size_t(sum(bits[:n]))):
        raise ctypes.WinError()
    return n


def rss():
    if os.name != "nt":
        return int(Path("/proc/self/statm").read_text().split()[1])*os.sysconf("SC_PAGE_SIZE")
    # PROCESS_MEMORY_COUNTERS starts with two DWORDs and eight SIZE_T fields.
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_uint32), ("faults", ctypes.c_uint32),
                    ("peak", ctypes.c_size_t), ("working", ctypes.c_size_t),
                    ("rest", ctypes.c_size_t*6)]
    info = Counters()
    info.cb = ctypes.sizeof(info)
    if not ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(info), info.cb):
        raise ctypes.WinError()
    return info.working


def percentiles(values):
    ordered = sorted(values)
    return {name: round(ordered[math.ceil(q*len(ordered))-1], 4) if ordered else None
            for name, q in [("p95", .95), ("p99", .99), ("max", 1)]}


async def consume(ws, times):
    async for msg in ws:
        if msg.type != web.WSMsgType.TEXT:
            raise RuntimeError("WebSocket read failed")
        data = msg.json()
        if data.get("type") == "frame" and data.get("f"):
            times.append((server.clock()-data["sentMono"])*1000)


async def measure(race, opts, sockets):
    hz = opts.hz
    count = hz*opts.seconds
    ws = [array("d"), array("d")]
    readers = [asyncio.create_task(consume(sock, times)) for sock, times in zip(sockets, ws)]
    work, total = array("d"), array("d")
    db_peak = event_peak = missed = 0
    await asyncio.to_thread(time.sleep, 0)
    rss0 = peak = rss()
    cpu0 = time.process_time()
    start = server.clock()
    try:
        for i in range(count):
            due = start+i/hz
            while (remaining := due-server.clock()) > 0:
                # Windows asyncio timers may use coarse tick counts. Use the high
                # resolution sleep on a helper thread so WS readers keep running.
                await asyncio.to_thread(time.sleep, remaining)
            frame = dict(sample(i), total=max(20, math.ceil(count/1800)))
            now = server.clock()
            race.receive(frame, now)
            done = server.clock()
            work.append((done-now)*1000)
            total.append((done-due)*1000)
            missed += done-due > 1/hz
            db_peak = max(db_peak, race.db.q.qsize())
            event_peak = max(event_peak, *(q.qsize() for q in race.clients.values()), 0)
            if i % hz == 0:
                peak = max(peak, rss())
            if i % 8 == 7:
                await asyncio.sleep(0)
        await asyncio.to_thread(time.sleep, max(0, start+opts.seconds-server.clock()))
        elapsed = server.clock()-start
        cpu = time.process_time()-cpu0
        end_rss = rss()
        queued = race.db.q.qsize()
        await asyncio.to_thread(race.db.barrier, 30)
        if len(race.clients) != 2 or not all(ws):
            raise RuntimeError("WS benchmark needs two active clients")
    finally:
        for task in readers:
            task.cancel()
        for result in await asyncio.gather(*readers, return_exceptions=True):
            if isinstance(result, Exception):
                raise result
    return dict(hz=hz, cores=opts.cores, elapsedSec=round(elapsed, 4), generated=count,
                received=race.stats["received"], missing=race.stats["missing"],
                written=race.db.count, lost=race.db.lost, dbError=bool(race.db.error),
                storedRows=race.db.rows("SELECT count(*) n FROM samples")[0]["n"],
                workMs=percentiles(work), scheduledToDoneMs=percentiles(total),
                missedDeadlines=missed, dbQueuePeak=db_peak, dbQueueBeforeDrain=queued,
                clientEventQueuePeak=event_peak,
                ws=[dict(frames=len(v), sentToReadMs=percentiles(v)) for v in ws],
                cpuSec=round(cpu, 4), cpuOneCorePct=round(100*cpu/elapsed, 3),
                rssStartBytes=rss0, rssEndBytes=end_rss, maxSampledRssBytes=max(end_rss, peak))


async def run(opts, folder):
    server.data = folder
    pin = str(100000+secrets.randbelow(900000))
    (folder/"pin").write_text(pin)
    server.source = "fixture"
    server.clock = time.perf_counter
    server.bind = "127.0.0.1"
    server.net = ipaddress.ip_network("127.0.0.0/8")
    app = server.make_app()
    race = app.cleanup_ctx[0].__self__
    runner = web.AppRunner(app, access_log=None)
    # Only skip startup synthesis. Race and the storage writer run unmodified.
    with patch.object(race.speech, "wav", return_value=b""):
        await runner.setup()
    try:
        await web.TCPSite(runner, server.bind, 0).start()
        server.port = runner.addresses[0][1]
        server.origin = f"http://127.0.0.1:{server.port}"
        race.task.cancel()
        server.source = "live"
        async with ClientSession(cookie_jar=CookieJar(unsafe=True)) as c:
            api = server.origin+"/api/v1/"
            async with c.post(api+"pair", headers={"Origin": server.origin}, data=pin) as response:
                response.raise_for_status()
            async with (c.ws_connect(api+"live", origin=server.origin) as a,
                        c.ws_connect(api+"live", origin=server.origin) as b):
                if (await b.receive_json())["clients"] != 2:
                    raise RuntimeError("Pairing failed")
                return await measure(race, opts, [a, b])
    finally:
        server.source = "fixture"
        await runner.cleanup()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--seconds", type=int, default=5)
    p.add_argument("--hz", type=int, default=60)
    p.add_argument("--cores", type=int, choices=[1, 2], default=1)
    opts = p.parse_args()
    if not 1 <= opts.seconds <= 3600 or not 1 <= opts.hz <= 480:
        p.error("seconds 1..3600, hz 1..480")
    if affinity(opts.cores) != opts.cores:
        raise RuntimeError("CPU affinity failed")
    timer = os.name == "nt" and ctypes.windll.winmm.timeBeginPeriod(1) == 0
    try:
        with tempfile.TemporaryDirectory() as d:
            report = asyncio.run(run(opts, Path(d)))
    finally:
        if timer:
            ctypes.windll.winmm.timeEndPeriod(1)
    print(json.dumps(report))


if __name__ == "__main__":
    main()
