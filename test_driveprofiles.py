import ipaddress
import json
from pathlib import Path
from contextlib import closing
import sqlite3
from tempfile import TemporaryDirectory
import time
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
import server
import storage
import driveprofiles as p


def settings(**changes):
    key = dict(car=99, config="course", direction="X+", surface="dry", front="RM", rear="RM",
               setup="road", gearbox="standard", engine="standard", fuel_x=1, wear_x=1)
    key.update(changes)
    return key


def prepare(path):
    db = sqlite3.connect(path)
    storage.migrate(db)
    db.execute("INSERT INTO sessions(id,car) VALUES('s',99)")
    db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES('a','s',2,100000,'candidate')")
    db.execute("INSERT INTO lap_meta(lid,config,direction,front) VALUES('a','course','X+','RM')")
    for i in range(101):
        db.execute("INSERT INTO samples(lid,seq,data) VALUES('a',?,?)",
                   (i,json.dumps(dict(t=i,capacity=80,fuel=60-.04*i))))
    db.commit()
    db.close()


class DriveProfiles(TestCase):
    def test_compatibility(self):
        for field, value in [('gearbox','long'), ('engine','stage2'), ('fuel_x',5), ('wear_x',5),
                             ('direction','X−'), ('car',42), ('fuel_x',None)]:
            self.assertNotEqual(p.key(settings()), p.key(settings(**{field:value})))

    def test_curves(self):
        runs = [{str(g):{str(v):[5-(v-100)/10 if g==3 else 5, v*(70 if g==3 else 52)]
                         for v in range(90,111,5)} for g in [3,4]} for _ in range(3)]
        self.assertFalse(p.crossings(runs[:2]))
        self.assertEqual(p.crossings(runs)["3"]["rpm"],7000)
        for run in runs:
            run["4"]={"120":[1,5100]}
        self.assertFalse(p.crossings(runs))

    def test_reject_reverse_and_change(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)/"history.sqlite"
            prepare(path)
            for invalid in ({"gear":"R"},{"surface":"wet"}):
                with closing(sqlite3.connect(path)) as db,db:
                    db.execute("UPDATE samples SET data=? WHERE seq=1",(json.dumps(dict(t=1,**invalid)),))
                with self.assertRaises(ValueError):
                    p.calculate(path,dict(sid="s",action="add",lid="a",key=settings()))

    def test_economy(self):
        rows = [dict(rate=4,pace=101,rpm={"2":6200}),dict(rate=5,pace=100,rpm={"2":7000})]*3
        self.assertNotIn("eco", p.economy({"2":{"rpm":7000}},rows[:4])["2"])
        self.assertEqual(p.economy({"2":{"rpm":7000}},rows)["2"]["eco"],
                         dict(saved=1,cost=1,rpm=6200))

    def test_filter(self):
        frames=[dict(pos=[i,0,0],t=i/60,gear=3,gas=100,brake=0,rpm=5000+i*10,
                     speed=90+i*.2,wheelKmh=[90+i*.2]*4) for i in range(120)]
        self.assertTrue(p.curve(frames))
        for bad in (dict(brake=30),dict(pitActive=True),dict(wheelKmh=[120]*4),
                    dict(gas=20),dict(gear="R"),dict(offTrack=True),dict(pos=[1,10,3])):
            self.assertFalse(p.curve([dict(r,**bad) for r in frames]))

    def test_reopen_exclusion_and_delete(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)/"old.sqlite"
            prepare(path)
            def call(action,**extras):
                return p.calculate(path,dict(dict(sid="s",key=settings(),action=action,lid="a"),**extras))
            self.assertAlmostEqual(call("add")["rate"]["median"],5)
            self.assertEqual(call("add")["pace"]["count"],1)
            with closing(sqlite3.connect(path)) as db,db:
                storage.migrate(db)
            self.assertEqual(call("read")["pace"]["median"],100)
            self.assertFalse(call("read",key=settings(fuel_x=5))["sources"])
            self.assertIsNone(call("exclude")["pace"]["median"])
            self.assertEqual(call("include")["pace"]["median"],100)
            self.assertEqual(call("delete")["sources"],[])
            call("add")
            with closing(sqlite3.connect(path)) as db,db:
                db.execute("DELETE FROM laps")
            self.assertFalse(call("read")["sources"])


class Access(IsolatedAsyncioTestCase):
    async def test_auth(self):
        with TemporaryDirectory() as folder, patch.multiple(server,source="live",data=Path(folder),
                net=ipaddress.ip_network("127.0.0.0/8")):
            prepare(Path(folder)/"homecat.sqlite")
            Path(folder,"sessions.json").write_text(json.dumps({"first":time.time()+100,"next":time.time()+100}))
            app=server.make_app()
            app.cleanup_ctx[0].__self__.engine.sid="s"
            app.cleanup_ctx.clear()
            async with TestClient(TestServer(app)) as client:
                origin=str(client.make_url("/")).rstrip("/")
                with patch.object(server,"origin",origin):
                    async def send(sid="s",token="first"):
                        return await client.post("/api/v1/drive-profile",
                            json=dict(sid=sid,key=settings(),action="read"),
                            headers={"Origin":origin,"Cookie":"hc="+token})
                    self.assertEqual((await send(token="")).status,401)
                    self.assertEqual((await send("other")).status,403)
                    for token in ("first","first","next"):
                        self.assertEqual((await send(token=token)).status,200)
