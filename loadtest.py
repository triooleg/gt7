"""Accelerated 600 s race fixture, isolated storage and two WS clients."""

import asyncio, time, tempfile, ipaddress, os
from pathlib import Path
import server
from demo import sample
from aiohttp import web, ClientSession, CookieJar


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
                    frames = 0
                    for i in range(36000):
                        race.receive(dict(sample(i), total=20), start + i / 60)
                        if i == 18000:
                            await b.close()
                        if i % 60 == 59:
                            while race.db.q.qsize() > 150:
                                await asyncio.sleep(0.005)
                            await asyncio.sleep(0.002)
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
