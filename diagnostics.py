"""Authenticated controls for private captures and a separate, silent replay."""
import asyncio

from aiohttp import web, WSMsgType
from adapter import Decoder
from capture import MODES
from replay import Replay


def routes(race):
    lock = asyncio.Lock()
    players = set()

    async def captures(r):
        rec = race.recorder
        if not rec:
            raise web.HTTPConflict(text="Только источник PS5")
        async with lock:
            if r.method == "POST":
                try:
                    msg = await r.json()
                    if not isinstance(msg, dict):
                        raise ValueError()
                    action = msg.get("action")
                    if action == "format" and msg.get("mode") in MODES:
                        if rec.active or race.state() in ("running", "pause", "stale"):
                            raise web.HTTPConflict(text="Сначала завершите заезд и запись")
                        race.decoder = Decoder(msg["mode"])
                        race.format_generation = -1
                        race.sync_format()
                    elif action == "start":
                        await asyncio.to_thread(rec.start, race.decoder.requested, msg.get("game"))
                    elif action == "stop":
                        await asyncio.to_thread(rec.stop)
                    elif action == "delete":
                        await asyncio.to_thread(rec.delete, msg.get("id"))
                    else:
                        raise ValueError()
                except (ValueError, TypeError, RecursionError):
                    raise web.HTTPBadRequest(text="Проверьте команду и версию игры")
                except (OSError, RuntimeError):
                    raise web.HTTPConflict(text="Запись занята или недоступна")
            items = await asyncio.to_thread(rec.list)
            return web.json_response(dict(files=items, capture=rec.status(), format=race.decoder.status()),
                                     headers={"Cache-Control": "no-store"})

    async def play(r):
        if not race.recorder or players:
            raise web.HTTPConflict(text="Повтор недоступен или уже открыт")
        ws = web.WebSocketResponse(heartbeat=15, max_msg_size=256)
        players.add(ws)
        player = None
        try:
            await ws.prepare(r)
            player = await asyncio.to_thread(Replay, race.recorder, r.match_info["id"])
            await ws.send_json(player.snapshot())
            while not ws.closed:
                try:
                    msg = await ws.receive(timeout=None if player.paused else .1)
                except asyncio.TimeoutError:
                    await ws.send_json(await asyncio.to_thread(player.tick))
                    continue
                if msg.type != WSMsgType.TEXT:
                    break
                command = msg.json()
                if not isinstance(command, dict):
                    raise ValueError()
                action = command.get("action")
                if action in ("step", "play", "pause"):
                    await asyncio.to_thread(getattr(player, action))
                elif action == "speed":
                    await asyncio.to_thread(player.set_speed, command.get("value"))
                elif action == "seek":
                    try:
                        await asyncio.to_thread(player.seek, command.get("value"))
                    except ValueError:
                        await ws.send_json(dict(player.snapshot(), error=player.error or "Круг не найден"))
                        continue
                else:
                    raise ValueError()
                await ws.send_json(player.snapshot())
        except (OSError, ValueError, RuntimeError):
            if not ws.closed and ws.prepared:
                await ws.send_json({"source": "replay", "error": "Повтор недоступен. Проверьте целостность записи."})
        finally:
            if player:
                player.close()
            players.discard(ws)
            await ws.close()
        return ws

    async def shutdown(app):
        for ws in list(players):
            await ws.close(code=1001)

    return shutdown, [web.get("/api/v1/captures", captures), web.post("/api/v1/captures", captures),
                      web.get("/api/v1/replay/{id}/live", play)]
