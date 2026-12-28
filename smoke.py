"""Run in disposable process. No PS5 socket and no live DB."""

import asyncio, tempfile, os, wave, io, time
from pathlib import Path
from aiohttp import web, ClientSession, CookieJar
import server
from demo import sample


async def smoke():
    with tempfile.TemporaryDirectory() as d:
        server.source = "demo"
        server.data = Path(d)
        server.port = 18879
        server.bind = "127.0.0.1"
        import ipaddress

        server.net = ipaddress.ip_network("127.0.0.0/8")
        u = server.origin = "http://127.0.0.1:18879"
        server.data.joinpath("pin").write_text("555111")
        runner = web.AppRunner(server.make_app())
        await runner.setup()
        try:
            await web.TCPSite(runner, server.bind, server.port).start()
            async with ClientSession(cookie_jar=CookieJar(unsafe=True)) as c:
                launch = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate",
                          "Sec-Fetch-Dest": "document"}
                page = await c.get(u + "/", headers=launch)
                assert page.status == 200 and page.headers["X-Frame-Options"] == "DENY"
                assert (await c.get(u + "/", headers={**launch, "Sec-Fetch-Dest":"iframe"})).status == 403
                assert (await c.get(u + "/api/v1/status", headers=launch)).status == 403
                assert (await c.post(u + "/api/v1/pair", headers=launch)).status == 403
                assert (await c.get(u + "/", headers={"Host":"other"})).status == 403
                reload_headers = {**launch, "Sec-Fetch-Dest":"empty", "Origin":"null"}
                for path in ("/", "/app.js", "/manifest.webmanifest", "/sw.js", "/style.css"):
                    assert (await c.get(u+path,headers=reload_headers)).status == 200
                    assert (await c.head(u+path,headers=reload_headers)).status == 200
                manifest = await c.get(u + "/manifest.webmanifest")
                assert manifest.content_type == "application/manifest+json"
                config = await manifest.json(content_type=None)
                assert config["display"] == "standalone" and config["start_url"] == "/"
                for name in ["remote.css","bootstrap.css","remote.js","presets.js","panel.js","icon-180.png","icon-192.png","icon-512.png","sw.js","install.js","race.js","race-model.js","race-context.js","dashboard.js"]:
                    asset = await c.get(u + "/" + name)
                    assert asset.status == 200 and len(await asset.read()) > 200
                assert (await c.get(u + "/appXjs")).status == 404
                api = u + "/api/v1/"
                assert (await c.get(api + "sessions")).status == 401
                assert (await c.get(api + "live", headers={"Origin": u})).status == 401
                assert (
                    await c.post(api + "pair", data="555111", headers={"Origin": u})
                ).status == 200
                assert (
                    await c.get(api + "live", headers={"Origin": "http://other"})
                ).status == 403
                assert (await c.get(api + "audio/test")).status == 200
                voices = (await (await c.get(api+"status")).json())["voices"]
                assert "denis" in voices
                assert (await c.get(api+"audio/test?voice=unknown")).status == 404
                for _ in range(3):
                    assert (await c.get(u+"/", headers=reload_headers)).status == 200
                    assert (await c.get(api+"status")).status == 200
                    assert (await c.get(api+"status", headers=reload_headers)).status == 403
                async with c.ws_connect(api + "live", origin=u) as a, c.ws_connect(
                    api + "live", origin=u
                ) as b:
                    snap = await b.receive_json()
                    assert snap["source"] == "demo" and snap["clients"] == 2
                    await b.send_str("ping:123.45")
                    for _ in range(8):
                        reply = await b.receive_json(timeout=2)
                        if reply["type"]=="pong":
                            assert reply["stamp"]=="123.45" and reply["now"]>0
                            break
                    else:
                        raise AssertionError("clock sync failed")
                    await b.close()
                    selected = "irina" if "irina" in voices else "denis"
                    await a.send_str("voice:"+selected)
                    start = time.monotonic()
                    while time.monotonic() - start < 32:
                        event = await a.receive_json(timeout=3)
                        if event["type"] == "event":
                            assert event["voice"] == selected
                            wav = await (
                                await c.get(api + "audio/" + event["id"])
                            ).read()
                            with wave.open(io.BytesIO(wav)) as w:
                                assert w.getnframes() > 5000
                                print(
                                    "TTS event",
                                    event["text"],
                                    "WAV",
                                    len(wav),
                                    "elapsed",
                                    round(time.monotonic() - start, 3),
                                )
                            break
                    else:
                        raise AssertionError("no voice")
                    assert await (await c.get(api + "sessions")).json() == []
                    print("Origin, pairing, WebSocket x2, demo isolation OK")
        finally:
            await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(smoke())
