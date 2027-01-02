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

    def test_reconstruct_only_on_request_without_changing_history(self):
        import test_optimal as fixture
        self.assertIsNone(lap_dashboard.archived(self.path, "race", "c"))
        self.db.execute("UPDATE sessions SET ended=CURRENT_TIMESTAMP WHERE id='race'")
        self.db.execute("UPDATE sessions SET car=3659 WHERE id='race'")
        self.db.execute("UPDATE laps SET ms=18000 WHERE sid='race'")
        for key, lap in (("b",2),("c",3)):
            self.db.execute("DELETE FROM samples WHERE lid=?", (key,))
            samples = [dict(f, sid="race", lid=key) for f in fixture.lap(lap, [360]*3)]
            for offset in range(0, len(samples), 100):
                sample_codec.insert_frames(self.db, samples[offset:offset+100])
        self.db.commit()
        guide = dict(fixture.profile(3), reference="b")
        with patch("learn_track.make_guide", return_value=guide):
            result = lap_dashboard.archived(self.path, "race", "c")
            self.assertTrue(result["retrospective"])
            self.assertEqual(result["ref_lap"], 2)
            self.assertEqual(len(result["rows"]), 3)
            self.assertIsNone(lap_dashboard.archived(self.path, "race", "a"))
            self.assertIsNone(lap_dashboard.archived(self.path, "race", "z"))
            self.assertEqual(self.db.execute("SELECT COUNT(*) FROM lap_reviews").fetchone()[0], 0)
            storage.write_meta(self.db, dict(lid="b", config="Other"))
            self.db.commit()
            self.assertIsNone(lap_dashboard.archived(self.path, "race", "c"))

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

    def test_fixed_turns_different_cars_rolling_start_and_lift(self):
        self.db.execute("UPDATE sessions SET ended=CURRENT_TIMESTAMP")
        self.db.execute("UPDATE lap_meta SET config=NULL,direction=NULL WHERE lid='a'")
        for lid, radius in (("a",110),("b",100),("c",101),("z",102)):
            self.db.execute("DELETE FROM samples WHERE lid=?", (lid,))
            frames = []
            for i in range(401):
                theta = math.tau*i/400
                x, z = math.cos(theta), math.sin(theta)
                scale = radius/max(abs(x),abs(z))
                pressed = 20 <= i%100 <= 45
                frames.append(dict(lid=lid, seq=i,state="running",pos=[x*scale,1,z*scale],
                    speed=95, t=i*.1, brake=55 if pressed and lid=="b" else 0,
                    gas=0 if pressed else 100,gear=3))
            for offset in range(0,len(frames),100):
                sample_codec.insert_frames(self.db,frames[offset:offset+100])
        self.review()
        data=lap_dashboard.session(self.path,"race")
        self.assertEqual(len(data["turns"]),4)
        self.assertEqual(data["turns"],lap_dashboard.session(self.path,"other")["turns"])
        self.assertEqual(data["turns"],lap_dashboard.track_map(self.path,"Layout")["turns"])
        self.assertEqual(data["turns"],lap_dashboard.session(self.path,"race",before=2)["turns"])
        for lid,sid in (("a","race"),("b","race"),("c","race"),("z","other")):
            result=lap_dashboard.review_or_trace(self.path,sid,lid)
            self.assertEqual([z["n"] for z in result["fixed"]],[1,2,3,4])
            if lid=="c":
                self.assertTrue(any(z["actual"].get("lift_m") and z["ref"].get("brake_m")
                                    for z in result["fixed"]))
            if lid=="z":
                self.assertFalse(any(z["ref"] or z["loss_ms"] is not None for z in result["fixed"]))
        # A composite uses the referenced source at both gates, and refuses
        # to attribute a whole corner across a change of source.
        self.add("prior",1,sid="old")
        row = self.review()
        self.review(rows=[dict(row,source="b",start_m=0,end_m=300),
                          dict(row,source="prior",start_m=300,end_m=800,n=2)],total_ms=59000)
        result=lap_dashboard.review_or_trace(self.path,"race","c")
        self.assertTrue(result["ideal"])
        self.assertIsNotNone(result["fixed"][0]["loss_ms"])
        self.assertIsNone(result["fixed"][1]["loss_ms"])

    def test_exit_gas_follows_braking_and_crossing_does_not_repeat_brake(self):
        from turn_layout import _pedals
        def markers(brake,gas):
            rows = [(90,b,i/10,g,3) for i,(b,g) in enumerate(zip(brake,gas))]
            axis = list(range(0,10*len(rows),10))
            return _pedals(rows,0,len(rows)-1,axis,0,axis[-1])
        # A feather of the throttle on the straight isn't corner exit.
        r=markers([0,0,0,0,90,55,0,0,0],[95,0,90,90,0,0,0,80,95])
        self.assertLess(r['brake_m'],r['gas_m'])
        self.assertGreaterEqual(r['gas_m'],60)
        self.assertIsNone(r['lift_m'])
        r=markers([90,80,10,0,0],[0,0,0,90,95])
        self.assertIsNone(r['brake_m'])
        self.assertIsNotNone(r['gas_m'])
        self.assertIsNone(markers([0,0,0,0,0],[90,0,70,0,0])['gas_m'])

    def test_first_closed_trace_needs_no_reference(self):
        self.db.execute("UPDATE laps SET reason='open' WHERE sid='race' AND lap>1")
        self.db.execute("UPDATE lap_meta SET config=NULL,direction=NULL WHERE lid='a'")
        for reason in ("partial", "surface", "candidate", "pit", "gap", "open"):
            self.db.execute("UPDATE laps SET reason=? WHERE id='a'", (reason,))
            self.db.commit()
            data = lap_dashboard.session(self.path, "race")
            self.assertEqual(bool(data["path"]), reason in ("partial", "surface", "candidate"))
            self.assertIsNone(data["trackId"])
            self.assertFalse(any(lap["rows"] for lap in data["laps"]))
        self.db.execute("UPDATE laps SET reason='partial' WHERE id='a'")
        self.db.execute("DELETE FROM samples WHERE lid='a' AND id>50")
        self.db.commit()
        self.assertFalse(lap_dashboard.session(self.path, "race")["path"])

    def test_neutral_zones_without_reference(self):
        self.db.execute("UPDATE sessions SET ended=CURRENT_TIMESTAMP WHERE id='race'")
        self.db.execute("DELETE FROM samples WHERE lid='a'")
        sample_codec.insert_frames(self.db,[dict(lid='a',seq=i,state='running',
            pos=[math.cos(i*math.tau/100)*50,1,math.sin(i*math.tau/100)*50],
            speed=160-min(60,max(0,i-10)*6),brake=85 if 10<=i<20 else 0) for i in range(101)])
        self.db.commit()
        result = lap_dashboard.review_or_trace(self.path, 'race', 'a')
        self.assertEqual(len(result['brakingZones']),1)
        self.assertEqual(result['brakingZones'][0]['minimum'],100)
        self.assertNotIn('loss_ms',result['brakingZones'][0])
        self.assertIsNone(lap_dashboard.review_or_trace(self.path, 'other', 'a'))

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
