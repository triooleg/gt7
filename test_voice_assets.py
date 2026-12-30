from pathlib import Path
import asyncio
import ipaddress
import json
import time
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
import server
import voice_assets as assets


class IntentTests(unittest.TestCase):
    def test_short_radio_requests(self):
        sender, relay = asyncio.Queue(), asyncio.Queue()
        relay.is_relay = True
        users = [sender, relay]
        for t, k in enumerate('potential|ideal|nextBrake|nextGear|nextGas|nextTurn|wear|tyreLife|paceWhy|strategy|summary|earlier|later|quietLap'.split('|')):
            assets.queue_intent(users, sender, k, 'race', t)
            self.assertEqual(assets.take_intent(relay, users, 'race', t + .1), k)

    def test_transport(self):
        remote, relay = asyncio.Queue(), asyncio.Queue()
        relay.is_relay = True
        both = [remote, relay]
        for k in ('fuel:7','hello world','train100','entry0','../','turn',''):
            assets.queue_intent(both,remote,k,'s',0)
            self.assertIsNone(assets.take_intent(relay,both,'s',0))
        assets.queue_intent(both,remote,'fuel','s',1)
        assets.queue_intent(both,remote,'pedals','s',1.1)
        self.assertEqual(assets.take_intent(relay,both,'s',1.2),'fuel')
        self.assertIsNone(assets.take_intent(relay,both,'s',1.3))
        for i,(users,sid,lag) in enumerate([([relay],'s',0),(both,'other',0),(both,'s',1)],2):
            assets.queue_intent(both,remote,'train4','s',i)
            self.assertIsNone(assets.take_intent(relay,users,sid,i+lag))

    def test_abort(self):
        with TemporaryDirectory() as folder, patch.object(assets,'download',side_effect=InterruptedError):
            with self.assertRaises(InterruptedError):
                assets.install(Path(folder),'uk',lambda:True)
            self.assertFalse(assets.ready(Path(folder),'uk'))
            self.assertEqual(list((Path(folder)/'wake').iterdir()),[])


class AssetTests(unittest.IsolatedAsyncioTestCase):
    async def test_private(self):
        with TemporaryDirectory() as folder, patch.multiple(
            server, source="live", data=Path(folder), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            path = Path(folder)
            (path / "sessions.json").write_text(json.dumps({"fixture":time.time()+60}))
            app=server.make_app()
            app.cleanup_ctx.clear()
            async with TestClient(TestServer(app)) as client:
                origin=str(client.make_url('/')).rstrip('/')
                headers={'Cookie':'hc=fixture','Origin':origin}
                with patch.object(server,'origin',origin), patch.object(assets,'install') as install:
                    url='/api/v1/wake/install?lang=uk'
                    self.assertEqual((await client.post(url,headers={'Origin':origin})).status,401)
                    self.assertEqual((await client.post(url+'x',headers=headers)).status,400)
                    self.assertEqual((await client.get('/api/v1/wake/status?lang=uk',headers=headers)).status,200)
                    install.side_effect=InterruptedError
                    self.assertEqual((await client.post(url,headers=headers)).status,409)
                    install.side_effect=ValueError
                    self.assertEqual((await client.post(url,headers=headers)).status,503)
                    (path/'wake').mkdir()
                    for key in ['vosk.js','uk.tar.gz']:
                        (path/'wake'/key).write_bytes(b'test')
                    self.assertTrue((await (await client.post(url,headers=headers)).json())['ready'])
                    self.assertEqual(install.call_count,2)
                    for key in ['voice-commands','voice-setup']:
                        self.assertEqual((await client.get('/'+key+'.js')).status,200)
