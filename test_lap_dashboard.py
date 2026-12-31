"""Session scope, geometry-only reuse and read-only HTTP contract."""
import ipaddress
import json
import math
from pathlib import Path
import sqlite3
import tempfile
import time
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

import lap_dashboard
import sample_codec
import server
import storage


class DashboardTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)/"homecat.sqlite"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        storage.migrate(self.db)
        self.db.executemany("INSERT INTO sessions(id,car) VALUES(?,?)",
                            [("race",11),("old",11),("other",22)])
        self.add("a",1,"partial")
        self.add("b",2)
        self.add("c",3)
        self.add("z",4,sid="other")
        self.db.commit()

    def add(self,lid,lap,reason="candidate",sid="race"):
        self.db.execute("INSERT INTO laps(id,sid,lap,reason,ms) VALUES(?,?,?,?,?)",
                        (lid,sid,lap,reason,60000))
        storage.write_meta(self.db,dict(lid=lid,config="Layout",track="Test",direction="X+",source="live"))
        sample_codec.insert_frames(self.db,[dict(lid=lid,seq=(2**32-5+i)%2**32,state="running",
            pos=[math.cos(i*math.tau/100)*50,1,math.sin(i*math.tau/100)*50])
            for i in range(101)])

    def review(self,ref="b",**changes):
        m = dict(entry_kmh=103,gas_m=210,pad={"trace":[[1,2,3]]})
        row = dict(kind="corner",n=1,source=ref,start_m=10,end_m=55,actual=m,ref=m,
                   quality=.85,ms=2456,ref_ms=2500,loss_ms=-44)
        data = dict(sid="race",lid="c",car=11,trackId="Layout",reference=ref,
                    actual_ms=60000,total_ms=60000,rows=[row])
        data.update(changes)
        storage.write_review(self.db,data)
        self.db.commit()
        return row

    def test_report_and_separate_map(self):
        self.review()
        guide = dict(car=11,reference="b",trackId="Layout",zones=[dict(n=1,side="Левый")])
        data = lap_dashboard.session(self.path,"race",[guide])
        self.assertEqual(len(data["path"]),101)
        first,second,last = data["laps"]
        self.assertEqual(first["rows"],[])
        self.assertEqual(second["rows"],[])
        self.assertEqual(last["ref_lap"],2)
        self.assertEqual(last["rows"][0]["side"],"left")
        self.assertEqual(last["rows"][0]["loss_ms"],-44)
        self.assertTrue(last["rows"][0]["path"])
        self.assertNotIn("pad",json.dumps(data))
        self.assertEqual(lap_dashboard.track_map(self.path,"Layout"),
                         {"trackId":"Layout","path":data["path"]})
        self.assertEqual(lap_dashboard.track_map(self.path,"Missing")["path"],[])
        self.assertIsNone(lap_dashboard.session(self.path,"missing"))

    def test_invalid_refs_or_other_cars_cannot_supply_colours(self):
        for key in ("a","z","missing"):
            self.review(key)
            self.assertEqual(lap_dashboard.session(self.path,"race")["laps"][-1]["rows"],[])
        for changes in (dict(car=22),dict(trackId="Other"),dict(actual_ms=5),dict(reason="gap")):
            self.review(**changes)
            self.assertEqual(lap_dashboard.session(self.path,"race")["laps"][-1]["rows"],[])
        self.review()
        storage.write_meta(self.db,dict(lid="b",direction="X−"))
        self.db.commit()
        self.assertEqual(lap_dashboard.session(self.path,"race")["laps"][-1]["rows"],[])
        self.assertEqual(lap_dashboard.track_map(self.path,"Layout")["path"],[])

    def test_uncertain_and_damaged_samples(self):
        row = self.review()
        self.review(rows=[dict(row,quality=.4),dict(row,n=2,reason="gap")])
        data = lap_dashboard.session(self.path,"race")
        for r in data["laps"][-1]["rows"]:
            self.assertIsNone(r["loss_ms"])
            self.assertEqual(r["actual"],{})
        self.db.execute("UPDATE samples SET seq=0")
        self.db.commit()
        self.assertEqual(lap_dashboard.track_map(self.path,"Layout")["path"],[])

    def test_page_boundary_and_ideal(self):
        row = self.review()
        self.add("prior",1,sid="old")
        self.review(rows=[dict(row,source="prior")],total_ms=59000)
        with patch.object(lap_dashboard,"PAGE",2):
            data = lap_dashboard.session(self.path,"race")
            self.assertEqual(data["before"],2)
            self.assertTrue(data["laps"][-1]["ideal"])
            self.assertIsNone(data["laps"][-1]["ref_lap"])
            prev = lap_dashboard.session(self.path,"race",before=data["before"])
            self.assertEqual([l["lap"] for l in prev["laps"]],[1])


class DashboardAPI(unittest.IsolatedAsyncioTestCase):
    async def test_http_auth_and_missing_session(self):
        with tempfile.TemporaryDirectory() as d, patch.multiple(
            server,source="live",data=Path(d),net=ipaddress.ip_network("127.0.0.0/8")
        ):
            Path(d,"sessions.json").write_text(json.dumps({"fixture":time.time()+90}))
            db=sqlite3.connect(Path(d)/"homecat.sqlite")
            storage.migrate(db)
            with db:
                db.execute("INSERT INTO sessions(id,car) VALUES('s',7)")
            db.close()
            app=server.make_app()
            app.cleanup_ctx.clear()
            auth={"Cookie":"hc=fixture"}
            async with TestClient(TestServer(app)) as c:
                with patch.object(server,"origin",str(c.make_url("/")).rstrip("/")):
                    for path in ("/api/v1/sessions/s/dashboard","/api/v1/track-map?trackId=Ring"):
                        self.assertEqual((await c.get(path)).status,401)
                        for _ in range(2):
                            response=await c.get(path,headers=auth)
                            self.assertEqual(response.status,200)
                            self.assertEqual(response.headers["Cache-Control"],"no-store")
                            self.assertEqual((await response.json())["path"],[])
                        self.assertEqual((await c.get(path,headers={"Cookie":"hc=unknown"})).status,401)
                    for path,code in (("/api/v1/sessions/missing/dashboard",404),
                                      ("/api/v1/sessions/s/dashboard?before=x",400),
                                      ("/api/v1/track-map",400)):
                        self.assertEqual((await c.get(path,headers=auth)).status,code)
