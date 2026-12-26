"""Loopback UDP fixture at game rate during authenticated history requests."""
import asyncio
import ipaddress
import socket
import tempfile
import time
from pathlib import Path

from aiohttp.test_utils import TestServer, TestClient
import json
import server
from demo import sample
from storage import Store
from loadtest import seed, pages


def send(address, count):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        start = time.monotonic()
        for i in range(count):
            time.sleep(max(0., start+i/60-time.monotonic()))
            sock.sendto(i.to_bytes(4, "little"), address)


async def run(root):
    server.data, server.source = root, "live"
    server.net = ipaddress.ip_network("127.0.0.0/8")
    (root / "sessions.json").write_text(json.dumps({"fixture": time.time()+120}))
    app = server.make_app()
    race = app.cleanup_ctx[0].__self__
    app.cleanup_ctx.clear()
    race.db = Store(root/"homecat.sqlite", minimum=0)
    seed(race.db.path)

    class Fixture(asyncio.DatagramProtocol):
        def datagram_received(self, data, addr):
            i = int.from_bytes(data, "little")
            race.receive(dict(sample(i), total=20), start+i/60)

    transport, _ = await asyncio.get_running_loop().create_datagram_endpoint(
        Fixture, local_addr=("127.0.0.1", 0))
    try:
        async with TestClient(TestServer(app), headers={"Cookie":"hc=fixture"}) as c:
            server.origin = str(c.make_url("/")).rstrip("/")
            start = time.monotonic()
            count = 480
            await asyncio.gather(pages(c, "/api/v1/"),
                                 asyncio.to_thread(send, transport.get_extra_info("sockname"), count))
            await asyncio.sleep(.5)
            print("60 Hz UDP synthetic received/written/lost",race.stats["received"],race.db.count,race.db.lost)
            assert race.stats["received"] == race.db.count == count and not race.db.lost
    finally:
        transport.close()
        race.db.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(run(Path(folder)))
