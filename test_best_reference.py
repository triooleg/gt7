"""A new guide starts at the next lap, never retroactively."""
import ipaddress
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
import adaptive
import server
import storage
from test_learn_track import lap


def fill(path):
    with sqlite3.connect(path) as db:
        storage.migrate(db)
        db.execute("INSERT INTO sessions(id,car) VALUES('test',712)")
        for n, lid, ms in ((4,'previous',16200),(5,'trial',16000),(6,'next',None)):
            db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES(?,'test',?,?,?)",
                       (lid,n,ms,'candidate' if ms else 'open'))
            db.execute("INSERT INTO lap_meta(lid,config,direction,weather) VALUES(?,'ring','X+','dry')",(lid,))
            if ms:
                db.executemany("INSERT INTO samples(lid,data) VALUES(?,?)",
                              [(lid,json.dumps(dict(f,lid=lid,lap=n))) for f in lap()])
    db.close()


class BestReference(unittest.IsolatedAsyncioTestCase):
    async def test_advance_after_confirm_and_preserve_old_review(self):
        for mode in ('stable','speed'):
            with self.subTest(mode=mode), TemporaryDirectory() as folder, patch.multiple(
                    server, source="live", data=Path(folder), net=ipaddress.ip_network("127.0.0.0/8")):
                path = Path(folder,'homecat.sqlite')
                fill(path)
                Path(folder,'sessions.json').write_text(json.dumps({'fixture':time.time()+60}))
                app = server.make_app()
                race = app.cleanup_ctx[0].__self__
                app.cleanup_ctx.clear()
                race.db = storage.Store(path,minimum=0)
                try:
                    engine = race.engine
                    engine.sid, engine.lid, engine.points = 'test','trial',lap()
                    auth = {'Cookie':'hc=fixture'}
                    async with TestClient(TestServer(app)) as c:
                        async def get(lid, extra=''):
                            r = await c.get('/api/v1/training?mode='+mode+'&lid='+lid+'&surface=dry'+extra,headers=auth)
                            self.assertEqual(r.status,200)
                            return await r.json()
                        previous = adaptive.choose(path,adaptive.starter(),712,[p['pos'] for p in lap()[:60]])
                        previous.update(trackId='ring',reference='previous',times=[[4,16200]])
                        with patch.object(server,'origin',str(c.make_url('/')).rstrip('/')), \
                                patch.object(adaptive,'choose',return_value=previous), \
                                patch.object(server.optimal,'build',return_value=None):
                            self.assertEqual((await get('trial'))['guide']['reference'],'previous')
                            engine.lid,engine.points='next',lap()[:1]
                            engine.candidate=('trial',lap())
                            engine.confirm=SimpleNamespace(lid='trial')
                            self.assertTrue((await get('next'))['waiting'])
                            engine.confirm=None
                            result=await get('next')
                            self.assertEqual(result['guide']['reference'],'trial')
                            self.assertEqual((await get('next','&view=1'))['ms'],16000)
                            self.assertEqual((await get('next'))['guide']['reference'],'trial')
                            self.assertEqual(previous['reference'],'previous')
                            race.db.barrier()
                            refs={r["lid"]: r["reference"] for r in race.db.rows("SELECT lid, reference FROM lap_meta")}
                            self.assertEqual((refs['trial'],refs['next']),('previous','trial'))
                finally:
                    race.db.close()

    def test_keep_matching_guide_when_unsafe(self):
        with TemporaryDirectory() as folder:
            path=Path(folder,'homecat.sqlite')
            fill(path)
            profile=adaptive.choose(path,adaptive.starter(),712,[p['pos'] for p in lap()[:60]])
            profile.update(trackId='ring',reference='previous',times=[[4,16200]])
            for g,sid,surface in [(profile,'wrong','dry'),(profile,'test','wet'),
                                  (dict(profile,car=999),'test','dry'),
                                  (dict(profile,trackId='other'),'test','dry'),
                                  (dict(profile,version='sugo107376'),'test','dry'),
                                  (dict(profile,times=[[4,15900]]),'test','dry')]:
                self.assertIs(adaptive.faster_lap(path,g,sid,'trial',surface),g)
            for sql in ("UPDATE lap_meta SET direction='X-' WHERE lid='trial'",
                        "UPDATE lap_meta SET direction='X+' WHERE lid='trial'; UPDATE laps SET reason='pit' WHERE id='trial'",
                        "UPDATE laps SET reason='partial' WHERE id='trial'",
                        "UPDATE laps SET reason='candidate' WHERE id='trial'; DELETE FROM samples WHERE lid='trial'"):
                with sqlite3.connect(path) as db:
                    db.executescript(sql)
                db.close()
                self.assertIs(adaptive.faster_lap(path,profile,'test','trial','dry'),profile)
