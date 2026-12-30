"""Authenticated desktop-only routes. Never accept a recording from the LAN."""
import asyncio
from aiohttp import web


def attach(app, pack, busy, install_lock):
    processing = asyncio.Lock()
    engines = {"faster-whisper", "whisper-cpp"}

    async def close(app):
        await pack.close()

    def response(payload):
        return web.json_response(payload, headers={"Cache-Control": "no-store"})

    async def handle(request):
        if request.remote != "127.0.0.1" or "hc_relay" in request.cookies:
            raise web.HTTPForbidden()
        action = request.match_info.get("action", "profile")
        if action == "profile":
            info = await pack.profile()
            info["busy"] = info.get("busy", False) or busy() or install_lock.locked()
            return response(info)
        engine = request.query.get("engine")
        if engine not in engines:
            raise web.HTTPBadRequest()
        if processing.locked() or install_lock.locked():
            raise web.HTTPConflict()
        async with processing:
            if action == "install":
                if busy() or request.content_type != "application/json" or await request.read() != b"{}":
                    raise web.HTTPConflict()
                async with install_lock:
                    meta = await pack.profile()
                    item = next((x for x in meta["engines"] if x["id"] == engine), None)
                    if not item or not item["supported"] or busy():
                        raise web.HTTPConflict()
                    run = pack.prepare if item["ready"] else pack.install
                    task = asyncio.create_task(run(engine))
                    try:
                        while not task.done():
                            if busy() or request.transport is None or request.transport.is_closing():
                                raise web.HTTPConflict()
                            await asyncio.wait({task}, timeout=.2)
                        return response({"ready": bool(task.result())})
                    finally:
                        if not task.done():
                            task.cancel()
                            await asyncio.gather(task, return_exceptions=True)
            lang = request.query.get("lang")
            length = request.content_length or 0
            if (lang not in {"ru", "uk", "en"} or request.content_type != "application/octet-stream"
                    or not 9600 <= length <= 192000 or length % 2 or "Content-Encoding" in request.headers):
                raise web.HTTPBadRequest()
            try:
                pcm = await asyncio.wait_for(request.content.readexactly(length), 3)
            except (asyncio.TimeoutError, asyncio.IncompleteReadError):
                raise web.HTTPBadRequest()
            info = await pack.profile()
            if not any(e["id"] == engine and e.get("active") for e in info["engines"]):
                raise web.HTTPConflict()
            try:
                text = await asyncio.wait_for(pack.transcribe(engine, lang, pcm), 3)
            except asyncio.TimeoutError:
                raise web.HTTPGatewayTimeout()
            return response({"text": text or ""})

    app.router.add_get("/api/v1/ai/profile", handle)
    app.router.add_post("/api/v1/ai/{action:install|transcribe}", handle)
    app.on_shutdown.append(close)
