"""The local Windows control can replace a remote without invalidating Discord."""
import ipaddress
import json
import os
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import AsyncMock, patch
from types import SimpleNamespace

from aiohttp import DummyCookieJar
from aiohttp.test_utils import TestClient, TestServer
import server


class RemoteReplacement(unittest.IsolatedAsyncioTestCase):
    async def test_unpair_keeps_relay_and_revokes_cookies(self):
        with TemporaryDirectory() as tmp, patch.multiple(
                server, data=Path(tmp), source='demo', net=ipaddress.ip_network('127.0.0.0/8')
        ), patch.dict(os.environ, APEX_LICENSE_HOME=tmp):
            race = server.Race()
            app = server.make_app(race)
            app.cleanup_ctx.pop(0)
            headers = dict(Origin=server.origin, Host=server.origin.split('//')[1])
            pin = Path(tmp, 'pin')
            async with TestClient(TestServer(app), cookie_jar=DummyCookieJar()) as client:
                async def pair():
                    value = secrets.token_hex(3)
                    pin.write_text(value)
                    reply = await client.post('/api/v1/pair', headers=headers, data=value)
                    self.assertEqual(reply.status, 200)
                    return dict(headers, Cookie='hc=' + reply.cookies['hc'].value)

                async def access(cookie):
                    return (await client.get('/api/v1/license', headers=cookie)).status

                old, second = await pair(), await pair()
                self.assertEqual(race.paired(), 2)
                self.assertEqual(await access(old), 200)
                self.assertEqual(await access(second), 200)
                ws, relay = AsyncMock(), AsyncMock()
                race.clients.update({ws: SimpleNamespace(is_relay=False), relay: SimpleNamespace(is_relay=True)})
                pin.write_text(secrets.token_hex(3))
                await race.unpair()
                ws.close.assert_awaited_once()
                relay.close.assert_not_called()
                race.clients.clear()
                self.assertFalse(pin.exists())
                self.assertEqual(race.paired(), 0)
                self.assertEqual(json.loads(Path(tmp, 'sessions.json').read_text()), {})
                self.assertEqual(await access(old), 401)
                self.assertEqual(await access(second), 401)
                fresh = await pair()
                self.assertEqual(await access(fresh), 200)
                self.assertEqual(await access(old), 401)
                self.assertEqual(race.paired(), 1)
