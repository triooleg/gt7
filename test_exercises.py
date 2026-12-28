import ipaddress
import json
from pathlib import Path
import sqlite3
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer

import server
from exercises import Exercises, phrase, score, seed
from storage import Store
from test_driver_review import sample


def rows():
    for i in (3, 2, 1):
        r = sample(i, (200, 160), sid="a"*32, trackId="East", tyres=["RM", "RM"], input="stick")
        data = json.loads(r["data"])
        for zone in data["rows"]:
            zone.update(ms=2000+zone["loss_ms"], ref_ms=2000)
        yield dict(r, data=json.dumps(data))


class TrainingTests(unittest.IsolatedAsyncioTestCase):
    def test_incomplete_plan_does_not_break_startup(self):
        valid = dict(seed(list(rows())), revision=42)
        missing_revision = dict(seed(list(rows())), trackId="West")
        damaged = dict(valid, trackId="South", index=9, revision=44)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/"exercise-plans.json").write_text(json.dumps([valid, missing_revision, damaged]))
            with self.assertLogs(level="WARNING"):
                book = Exercises(root)
            self.assertEqual(book.plans, {(10, "East"): valid})
            self.assertEqual(book.selected, (10, "East"))

    def test_invalid_scores_are_not_stored(self):
        plan = seed(list(rows()))
        result = json.loads(next(rows())["data"])
        for changes in (dict(input="gyro"), dict(tyres=["RH", "RH"]), dict(surface="wet"),
                        dict(mode="stable"), dict(reference=None)):
            self.assertFalse(score(plan, dict(result, **changes)))
        for changes in (dict(start_m=None), dict(ms=float("nan")), dict(end_m=float("inf"))):
            self.assertFalse(score(plan, dict(result, rows=[dict(result["rows"][0], **changes)])))
        self.assertEqual(plan["goals"][0]["attempts"], [])

    def test_attempts(self):
        plan = seed(list(rows()))
        self.assertIn("50 миллисекунд", phrase(plan))
        self.assertIn("відіграти", phrase(plan, True))
        result = json.loads(next(rows())["data"])
        for edits in (dict(reason="pit"), dict(quality=.2), dict(car=42), dict(trackId="West")):
            self.assertFalse(score(plan, dict(result, **edits)))
        for i, loss in enumerate([220, 210, 110, 100, 40, 35, -20]):
            result["lid"] = str(i)
            result["rows"][plan["index"]]["ms"] = 2000+loss
            self.assertTrue(score(plan, result))
            self.assertFalse(score(plan, result))
            if i == 2:
                self.assertEqual(plan["index"], 0)
                self.assertIn("До цели", phrase(plan))
            if i == 3:
                self.assertIn("Далі", phrase(plan, True))
                self.assertEqual(plan["index"], 1)
        self.assertEqual(plan["status"], "done")
        self.assertEqual(plan["completed"], 2)
        self.assertIn("выполнен", phrase(plan))

    async def test_http_progress(self):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(
            server, source="live", data=Path(tmp), net=ipaddress.ip_network("127.0.0.0/8")
        ):
            (Path(tmp)/"sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
            app = server.make_app()
            race = app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            race.db = Store(Path(tmp)/"test.sqlite", minimum=0)
            sid = "a"*32
            try:
                with sqlite3.connect(race.db.path) as db:
                    db.execute("INSERT INTO sessions(id,car,ended) VALUES(?,10,CURRENT_TIMESTAMP)", (sid,))
                    for row in reversed(list(rows())):
                        db.execute("INSERT INTO laps(id,sid,lap,ms,reason) VALUES(?,?,?,?,?)",
                                   (str(row["lap"]), sid, row["lap"], row["ms"], row["reason"]))
                        db.execute("INSERT INTO lap_reviews VALUES(?, '', ?)", (str(row["lap"]), row["data"]))
                db.close()
                async with TestClient(TestServer(app)) as client:
                    url = str(client.make_url("/")).rstrip("/")
                    headers = {"Origin": url, "Cookie": "hc=fixture"}
                    path = "/api/v1/exercise"
                    async def post(action):
                        return await client.post(path, json=dict(sid=sid, action=action), headers=headers)
                    with patch.object(server, "origin", url):
                        self.assertEqual((await client.get(path+"?sid="+sid)).status, 401)
                        from debrief import BrakeHold
                        self.assertEqual(race.hold.seconds, 10)
                        for seconds in (True, -1, 2, 60, 0, 10):
                            response = await client.post("/api/v1/hold-time", headers=headers, json={"seconds": seconds})
                            self.assertEqual(response.status, 200 if seconds in (60, 0, 10) else 400)
                            self.assertEqual(BrakeHold(Path(tmp)).seconds, race.hold.seconds)
                        sessions = "/api/v1/sessions?id="
                        self.assertEqual(await (await client.get(sessions+"b"*32, headers=headers)).json(), [])
                        only = await (await client.get(sessions+sid, headers=headers)).json()
                        self.assertEqual([r["id"] for r in only], [sid])
                        # No prior lap in this new session. A stop must still give a useful answer.
                        race.frame = dict(state="running", sid="new", lid="first", car=10,
                                          seq=23, brake=100, speed=0)
                        for i in range(160):
                            race.hold.update(race.frame, i/10)
                        race.last = server.clock()
                        url_stop = "/api/v1/audio/debrief?voice=denis&stop=23"
                        with patch.dict(race.voices, {"denis": object()}), patch.object(server, "spoken", return_value=b"RIFF"):
                            msg = await client.get(url_stop, headers=headers)
                            self.assertIn("два чистых круга", (await msg.json())[0])
                            clip = await client.get(url_stop+"&part=0", headers=headers)
                            self.assertEqual(await clip.read(), b"RIFF")
                            race.hold.update(dict(race.frame, speed=1), 16)
                            self.assertEqual((await client.get(url_stop, headers=headers)).status, 409)
                        race.frame = None
                        plan = await (await post("start")).json()
                        self.assertEqual(plan["index"], 0)
                        self.assertEqual((await post("start")).status, 409)
                        self.assertEqual((await post("pause")).status, 200)
                        self.assertEqual((await post("resume")).status, 200)
                        book = race.exercises
                        engine = SimpleNamespace(sid="next", lid="new")
                        guide = dict(car=10, trackId="East", zones=[dict(n=1), dict(n=2)])
                        for car, track, surface, wait in [(12,"East","dry","track"), (10,"West","dry","track"),
                                                         (10,"East","wet","conditions"), (10,"East","dry","")]:
                            book.bind("next", "new", dict(guide, car=car, trackId=track), "speed", "stick", surface, ["RM"]*2)
                            self.assertEqual(book.current(engine)["waiting"], wait)
                        report = dict(json.loads(next(rows())["data"]), lid="new")
                        with patch("exercises.measure", return_value=report):
                            book.finish(SimpleNamespace(engine=engine, db=race.db), "new", None)
                            self.assertFalse(book.tasks)
                            book.confirm(race.db, "new")
                            await next(iter(book.tasks))
                        restored = Exercises(Path(tmp))
                        self.assertEqual(restored.plans[(10,"East")]["goals"][0]["attempts"], [200])
                        self.assertEqual((await client.get("/api/v1/data-usage", headers=headers)).status, 200)
                        self.assertEqual((await (await post("restart")).json())["goals"][0]["attempts"], [])
            finally:
                race.db.close()
