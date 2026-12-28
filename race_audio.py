"""Per-session, constant-rate MP3 from the authenticated headless voice mix."""
import asyncio
import re
import shutil
import time
from pathlib import Path

from aiohttp import web

FRAME = 288  # MPEG-1 layer III, 96 kbit/s, 48 kHz, 24 ms
HEADER = bytes.fromhex("fffb74c4")
SILENCE = HEADER + bytes(FRAME-4)
NAME = re.compile(r"[0-9a-f]{32}\.mp3")


def recordings(root):
    folder = Path(root) / "race-audio"
    if folder.is_symlink():
        return
    for path in folder.glob("*.mp3"):
        if NAME.fullmatch(path.name) and not path.is_symlink() and path.is_file():
            yield path


class RaceAudio:
    def __init__(self, root):
        self.folder = Path(root) / "race-audio"
        self.lock = asyncio.Lock()
        self.times = {}

    def observe(self, sid, now, enabled=True):
        # Also retain the engineer's final lap call after the finish packet.
        for key, (_, seen) in list(self.times.items()):
            if key != sid and now-seen > 30:
                del self.times[key]
        if sid and (enabled or sid in self.times):
            self.times[sid] = (self.times.get(sid, (now,))[0], now)
        elif not sid and self.times:
            sid = next(reversed(self.times))
            if now-self.times[sid][1] > 22:
                return None
        if sid and enabled:
            return dict(sid=sid, offset=int((now-self.times[sid][0])/.024)*FRAME)
        return None

    def path(self, sid):
        if not NAME.fullmatch(sid+".mp3") or self.folder.is_symlink():
            raise web.HTTPNotFound()
        path = self.folder / (sid+".mp3")
        if path.is_symlink():
            raise web.HTTPNotFound()
        return path

    def sizes(self, rows):
        for row in rows:
            try:
                row["audioBytes"] = self.path(row["id"]).stat().st_size
            except (OSError, web.HTTPNotFound):
                row["audioBytes"] = 0

    def append(self, sid, offset, chunk):
        path = self.path(sid)
        self.folder.mkdir(exist_ok=True)
        if shutil.disk_usage(self.folder).free < 1024**3:
            raise web.HTTPInsufficientStorage()
        with path.open("ab") as fp:
            size = fp.tell()
            if offset > size:
                # Preserve video sync if the browser reconnected or retried a batch.
                gap = (offset-size)//FRAME
                while gap:
                    n = min(gap, 500)
                    fp.write(SILENCE*n)
                    gap -= n
            fp.write(chunk[max(0,size-offset):])

    def active(self, sid):
        return sid in self.times and time.monotonic()-self.times[sid][1] < 30

    async def upload(self, request):
        if not request.get("relay"):
            raise web.HTTPForbidden()
        sid = request.query.get("sid", "")
        offset = request.query.get("offset", "")
        if (not self.active(sid) or not re.fullmatch("[0-9]{1,10}", offset)
                or int(offset)%FRAME or request.content_type != "audio/mpeg"
                or not request.content_length or request.content_length > 20000):
            raise web.HTTPBadRequest()
        body = await request.clone(client_max_size=20000).read()
        if not body or len(body)%FRAME or any(body[i:i+4] != HEADER for i in range(0,len(body),FRAME)):
            raise web.HTTPBadRequest()
        async with self.lock:
            if not self.active(sid) or int(offset) > (time.monotonic()-self.times[sid][0]+4)*12000:
                raise web.HTTPConflict()
            await asyncio.to_thread(self.append, sid, int(offset), body)
        return web.Response(status=204)

    async def file(self, request):
        sid = request.match_info["id"]
        path = self.path(sid)
        async with self.lock:
            if self.active(sid):
                raise web.HTTPConflict()
            if not path.is_file():
                raise web.HTTPNotFound()
            if request.method == "DELETE":
                await asyncio.to_thread(path.unlink)
                return web.json_response({"ok": True})
            return web.FileResponse(path, headers={
                "Content-Disposition": f'attachment; filename="Apex-Radio-{sid}.mp3"',
                "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff"})
