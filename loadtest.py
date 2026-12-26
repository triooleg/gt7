"""Accelerated 600 s race fixture, isolated storage and two WS clients."""

import asyncio, time, tempfile, ipaddress, os
from pathlib import Path
import server
from demo import sample
from aiohttp import web, ClientSession, CookieJar


def seed(path):
    import sqlite3
    import storage
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO sessions(id,car) VALUES('load',1)")
        for i in range(10000):
            lid = f"synthetic{i}"
            db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES(?,'load',?,?,'candidate')",
                       (lid, i+1, 90000+i%5*1000))
            storage.write_meta(db, dict(lid=lid, source="live", started="2026-01-01 12:00:00",
                                        track="Test", config="Test", direction="X+"))
            storage.write_review(db, dict(lid=lid, config="one", reference="sample",
                rows=[dict(n=n, ms=15000+(i%5*1000 if n==5 else 0), loss_ms=0, start_m=n*250, end_m=(n+1)*250) for n in range(6)]))


async def pages(client, api):
    results = []
    for _ in range(20):
        start = time.monotonic()
        async with client.get(api+"analysis?car=1") as r:
            assert r.status == 200 and (await r.json())["total"] >= 10000
        results.append(time.monotonic()-start)
    print("10k first page p95 ms", round(sorted(results)[-2]*1000))
    assert sorted(results)[-2] <= 1


async def run():
    with tempfile.TemporaryDirectory() as d:
        server.data = Path(d)
        server.data.joinpath("pin").write_text("222111")
        server.source = "fixture"
        server.bind = "127.0.0.1"
        server.port = 18880
        server.net = ipaddress.ip_network("127.0.0.0/8")
        server.origin = "http://127.0.0.1:18880"
        app = server.make_app()
        race = app.cleanup_ctx[0].__self__
        runner = web.AppRunner(app)
        await runner.setup()
        try:
            await web.TCPSite(runner, server.bind, server.port).start()
            server.source = "live"
            # The fixture never owns a UDP socket.
            race.task.cancel()
            async with ClientSession(cookie_jar=CookieJar(unsafe=True)) as c:
                api = server.origin + "/api/v1/"
                assert (
                    await c.post(
                        api + "pair", headers={"Origin": server.origin}, data="222111"
                    )
                ).status == 200
                async with c.ws_connect(
                    api + "live", origin=server.origin
                ) as a, c.ws_connect(api + "live", origin=server.origin) as b:
                    assert (await b.receive_json())["clients"] == 2
                    start = time.monotonic()
                    benchmark = os.getenv("HISTORY_BENCH", "0") == "1"
                    if benchmark:
                        await asyncio.to_thread(seed, race.db.path)
                        load = asyncio.create_task(pages(c, api))
                        start = time.monotonic()
                    frames = 0
                    for i in range(36000):
                        race.receive(dict(sample(i), total=20), start + i / 60)
                        if i == 18000:
                            await b.close()
                        if i % 60 == 59:
                            while race.db.q.qsize() > 150:
                                await asyncio.sleep(0.005)
                            await asyncio.sleep(0.002)
                    if benchmark:
                        await load
                    await asyncio.sleep(0.8)
                    assert (await a.receive_json())["type"] == "frame"
                    print(
                        "received",
                        race.stats["received"],
                        "written",
                        race.db.count,
                        "lost",
                        race.db.lost,
                        "seconds",
                        time.monotonic() - start,
                    )
                    assert race.db.count == 36000 and race.db.lost == 0
                    assert (
                        race.db.rows("select count(*) n from samples")[0]["n"] == 36000
                    )
                    print(
                        "session size",
                        sum(p.stat().st_size for p in server.data.glob("*.sqlite*")),
                    )
        finally:
            server.source = "fixture"
            await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(run())
