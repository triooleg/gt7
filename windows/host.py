"""Win32 headless service. The controlling process owns stdin."""
import asyncio
import json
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
    race = server.Race()
    runner = web.AppRunner(server.make_app(race), access_log=None)
    try:
        await runner.setup()
        await web.TCPSite(runner, server.bind, server.port).start()
        tls = server.data / "tls"
        if server.source == "live" and (tls / "server.pem").is_file():
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(tls / "server.pem", tls / "server.key")
            await web.TCPSite(runner, server.bind, server.port + 1, ssl_context=context).start()
        while peek(pipe, None, 0, None, ctypes.byref(available), None) and not available.value:
            print(json.dumps({"state": race.state(), "voices": len(race.voices),
                              "clients": len(race.clients)}), flush=True)
            await asyncio.sleep(1)
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    server.data.mkdir(parents=True, exist_ok=True)
    asyncio.run(main())
