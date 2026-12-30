from pathlib import Path
import asyncio
import ipaddress
import io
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
            race=server.Race()
            app=server.make_app(race)
            app.cleanup_ctx.clear()
            async with TestClient(TestServer(app)) as client:
                origin=str(client.make_url('/')).rstrip('/')
                headers={'Cookie':'hc=fixture','Origin':origin}
                with patch.object(server,'origin',origin), patch.object(assets,'install') as install:
                    url='/api/v1/wake/install?lang=uk'
                    query='/api/v1/voice-profile?lang=uk'
                    self.assertEqual((await client.get(query)).status,401)
                    self.assertEqual((await client.get(query+'x',headers=headers)).status,400)
                    race.last=server.clock()
                    for state in ('running','pause'):
                        race.frame={'state':state}
                        with patch.object(assets,'_benchmark',side_effect=AssertionError):
                            r=await client.get(query,headers=headers)
                            self.assertEqual((await r.json())['reason'],'busy')
                            self.assertEqual((await client.post(url,headers=headers)).status,409)
                    race.frame=None
                    with patch.object(assets,'_memory',return_value=(8192,64)):
                        self.assertEqual((await client.post(url,headers=headers)).status,409)
                    install.assert_not_called()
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
                    report=await (await client.get(query,headers=headers)).json()
                    self.assertTrue(report['installed'] and report['allowed'])
                    self.assertEqual(report['bytes'],0)
                    self.assertEqual(install.call_count,2)
                    for key in ['voice-commands','voice-setup']:
                        self.assertEqual((await client.get('/'+key+'.js')).status,200)


class ProfileTests(unittest.TestCase):
    def test_limits_and_offline_reuse(self):
        with TemporaryDirectory() as folder, patch.object(assets, '_memory',return_value=(16384,8192)), \
                patch.object(assets,'_benchmark',return_value=4), patch.object(assets.urllib.request,'urlopen') as fetch:
            base=Path(folder)
            dest=base/'wake'
            dest.mkdir()
            def profile():
                return assets.profile(base, 'uk', lambda:False)
            self.assertEqual(profile()['tier'],'premium')
            self.assertEqual(profile()['bytes'],assets.SIZES['uk']+assets.LIBRARY_BYTES)
            (dest/'vosk.js').write_bytes(b'js')
            assets._archive(dest,'uk').write_bytes(b'part')
            self.assertEqual(profile()['bytes'],assets.SIZES['uk']-4)
            with patch.object(assets,'_benchmark',return_value=200):
                self.assertEqual(profile()['reason'],'slow')
            with patch.object(assets.shutil,'disk_usage') as usage:
                usage.return_value.free=0
                self.assertEqual(profile()['reason'],'space')
                self.assertFalse(profile()['allowed'])
                (dest/'uk.tar.gz').write_bytes(b'packed')
                self.assertTrue(profile()['allowed'])
            fetch.assert_not_called()

    def test_resume_and_checksum(self):
        with TemporaryDirectory() as folder:
            path=Path(folder)/'archive.zip.part'
            expected=assets.sha256(b'abcdef').hexdigest()
            def request(status, payload, size='bytes 3-5/6'):
                response=io.BytesIO(payload)
                response.status=status
                response.headers={'Content-Range':size}
                with patch.object(assets.urllib.request,'urlopen',return_value=response) as fetch:
                    assets.download('https://example.org/file',path,expected,lambda:False,6)
                    return fetch.call_args.args[0].get_header('Range')
            with self.assertRaises(OSError):
                request(200,b'abc')
            self.assertEqual(request(206,b'def'),'bytes=3-')
            self.assertEqual(path.read_bytes(),b'abcdef')
            path.write_bytes(b'abc')
            self.assertEqual(request(200,b'abcdef'),'bytes=3-')
            path.write_bytes(b'abc')
            with self.assertRaises(ValueError):
                request(206,b'def','bytes 2-4/6')
            self.assertFalse(path.exists())
            with self.assertRaises(ValueError):
                request(200,b'badbad')
            self.assertFalse(path.exists())
