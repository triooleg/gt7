"""Regression tests for distance matching, metric quality and review-only HTTP endpoints."""
import ipaddress
import json
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

import pilot_duel
import pilot_history
import pilot_metrics
import server
from storage import SCHEMA
from test_pilot_metrics import loop


def lap(n,delay=0,offset=0):
    frames=loop()
    for i,f in enumerate(frames):
        f.update(lid=str(n),lap=n)
        f['pos'][0]+=offset
        if 60<=i<120+delay:
            f.update(brake=50,gas=0)
        elif 120+delay<=i<150+delay:
            f.update(gas=30)
    return dict(pilot_metrics.analyze(frames),lap=n,ms=20000+(n-2)*100,lid=str(n))


class Duel(unittest.TestCase):
    def test_spatial(self):
        a,b,c=lap(2),lap(3,12),lap(4,12)
        pair=pilot_duel.pair(a,b,[a,b,c],pilot_metrics.potential([a,b,c]))
        self.assertEqual(pair['points'][-1][5:7],[20000,20100])
        self.assertTrue(all(x[0]<y[0] and x[5]<y[5] and x[6]<y[6]
                            for x,y in zip(pair['points'],pair['points'][1:])))
        first=pair['segments'][0]
        self.assertGreater(first['trail_ms'],first['ref_trail_ms'])
        self.assertGreater(first['gas_m'],5)
        self.assertGreater(first['full_m'],5)
        self.assertEqual(first['line_m'],0)
        self.assertEqual(sum(s['loss_ms'] for s in pair['segments']),100)
        self.assertTrue(all(s['spread_ms'] is not None for s in pair['segments']))
        self.assertIsNone(pilot_duel.pair(a,a))
        self.assertIsNone(pilot_duel.pair(a,dict(b,car=2)))
        self.assertIsNone(pilot_duel.pair(a,lap(3,offset=100)))
        self.assertGreater(pilot_duel.pair(a,lap(3,offset=2))['segments'][0]['line_m'],0)

    def test_badges_and_repeated_deficit(self):
        a,b,c=lap(2),lap(3),lap(4)
        self.assertEqual(pilot_duel.achievements([a,b,c],True),['record'])
        ms=[20500,20400,20400,20000,20050,20050]
        self.assertEqual(pilot_duel.achievements([dict(ms=x) for x in ms],False),
                         ['consistent','clean5','improved'])
        self.assertEqual(pilot_duel.review([a,b],[],None)['recommendations'],[])
        r=pilot_duel.review([a,dict(b,ms=21000),dict(c,ms=21000)],[],None,True)
        self.assertIsNone(r['pair'])
        self.assertEqual(r['recommendations'][0]['history'],2)
        self.assertGreaterEqual(r['recommendations'][0]['loss_ms'],150)

    def test_session_isolation(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'tmp.db'
            db=sqlite3.connect(path)
            db.executescript(SCHEMA)
            db.execute("INSERT INTO sessions(id,car) VALUES('a',1)")
            for n,reason,weather in [(1,'partial','dry'),(2,'candidate','dry'),
                                     (3,'candidate','dry'),(4,'candidate','wet')]:
                lid=str(n)
                db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES(?,'a',?,20000,?)",(lid,n,reason))
                db.execute("INSERT INTO lap_meta(lid,track,config,direction,weather) VALUES(?,'A','B','C',?)",
                           (lid,weather))
                db.executemany("INSERT INTO samples(lid,seq,data) VALUES(?,?,?)",
                               [(lid,f['seq'],json.dumps(dict(f,lid=lid,lap=n))) for f in loop()])
            db.commit()
            db.close()
            self.assertEqual(pilot_history.garage(path)[0]['count'],3)
            for a,b in [('1','2'),('2','4'),('2','5'),('3','3')]:
                self.assertIsNone(pilot_history.duel(path,'a',a,b))
            self.assertIsNone(pilot_history.duel(path,'other','2','3'))
            self.assertEqual(pilot_history.duel(path,'a','3','2')['a']['lap'],3)


class ReviewAPI(unittest.IsolatedAsyncioTestCase):
    async def test_gates(self):
        with tempfile.TemporaryDirectory() as d, patch.multiple(
                server,source='live',data=Path(d),net=ipaddress.ip_network('127.0.0.0/8')):
            (Path(d)/'sessions.json').write_text(json.dumps({'fixture':time.time()+60}))
            app=server.make_app()
            race=app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            race.replay=False
            race.finish_sid='done'
            race.voices['denis']=object()
            async with TestClient(TestServer(app)) as client:
                url=str(client.make_url('/')).rstrip('/')
                headers={'Origin':url,'Cookie':'hc=fixture'}
                path='/api/v1/audio/finish-review?sid=done'
                async def get(route=path):
                    return await client.get(route,headers=headers)
                with patch.object(server,'origin',url),patch.object(race,'state',return_value='menu'), \
                        patch.object(pilot_history,'report',return_value={'count':3,'achievements':['record']}) as report, \
                        patch.object(server,'spoken',return_value=b'audio') as spoken:
                    for route in [path,'/api/v1/garage','/api/v1/sessions/a/pilot?a=2&b=3']:
                        self.assertEqual((await client.get(route)).status,401)
                        with patch.object(race,'state',return_value='running'):
                            self.assertEqual((await get(route)).status,409)
                    self.assertEqual((await get(path+'-wrong')).status,409)
                    with patch.object(race,'replay',True):
                        self.assertEqual((await get()).status,409)
                    with patch.object(race.engine,'sid','new'):
                        self.assertEqual((await get()).status,409)
                    self.assertFalse(spoken.called)
                    response=await get()
                    self.assertEqual(response.status,200)
                    self.assertEqual(await response.read(),b'audio')
                    self.assertIn('рекорд',spoken.call_args.args[-1])
                    report.return_value={'count':2}
                    self.assertEqual((await get()).status,409)
                    report.return_value={'count':3,'achievements':['record']}
                    def moved(voice,text):
                        race.finish_sid=None
                        return b'expired'
                    spoken.side_effect=moved
                    self.assertEqual((await get()).status,409)
