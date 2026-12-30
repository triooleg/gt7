"""Win32 headless service. The controlling process owns stdin."""
import asyncio
import json
import ipaddress
import re
import time
import ctypes
import msvcrt
import ssl
import sys

from aiohttp import web
import server


async def main():
    # Keep stdin out of the C runtime's blocking read while NumPy loads its DLLs.
    # Closing the parent pipe ends the service even if the tray process crashed.
    pipe = ctypes.c_void_p(msvcrt.get_osfhandle(sys.stdin.fileno()))
    peek = ctypes.WinDLL("kernel32").PeekNamedPipe
    available = ctypes.c_uint32()
    if server.source == "live":
        from windows.relay import prepare_tls
        ip = ipaddress.IPv4Address(server.bind)
        if ip.is_private and not ip.is_unspecified:
            try:
                prepare_tls(server.data, ip)
            except Exception:
                print("Could not prepare local HTTPS; check the TLS folder.", file=sys.stderr)
    race = server.Race()
    runner = web.AppRunner(server.make_app(race), access_log=None)
    try:
        await runner.setup()
        await web.TCPSite(runner, server.bind, server.port).start()
        if server.desktop_ai and server.bind != "127.0.0.1":
            await web.TCPSite(runner, "127.0.0.1", server.port).start()
        tls = server.data / "tls"
        if server.source == "live" and (tls / "server.pem").is_file():
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(tls / "server.pem", tls / "server.key")
            await web.TCPSite(runner, server.bind, server.port + 1, ssl_context=context).start()
        request = server.data / "unpair-request"
        pin = server.data / "pin"
        unpaired = ""
        while peek(pipe, None, 0, None, ctypes.byref(available), None) and not available.value:
            has_pin = False
            try:
                if request.exists():
                    age = time.time() - request.stat().st_mtime
                    action = request.read_text("utf-8-sig").strip()
                    request.unlink()
                    if (0 <= age < 10 and re.fullmatch("[0-9a-f]{32}", action)
                            and (server.source == "demo" or race.state() not in ("running", "pause", "stale"))):
                        await race.unpair()
                        unpaired = action
                has_pin = pin.exists() and time.time() - pin.stat().st_mtime < 900
            except OSError:
                pass
            print(json.dumps({"state": race.state(), "voices": len(race.voices),
                              "paired": race.paired(), "has_pin": has_pin, "unpaired": unpaired,
                              "clients": len(race.clients)}), flush=True)
            await asyncio.sleep(1)
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    server.data.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
