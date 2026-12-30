import ipaddress
import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch, Mock
from aiohttp.test_utils import TestClient, TestServer
import server


class Questions(unittest.IsolatedAsyncioTestCase):
    async def test_answer_access(self):
        with TemporaryDirectory() as d, patch.multiple(server, source="live", data=Path(d),
                                                        net=ipaddress.ip_network("127.0.0.0/8")):
            Path(d,"sessions.json").write_text(json.dumps({"fixture": time.time()+60}))
            app=server.make_app()
            race=app.cleanup_ctx[0].__self__
            app.cleanup_ctx.clear()
            race.engine.sid="race"
            race.voices={"denis": Mock()}
            race.voices["denis"].wav.return_value=b"RIFF"
            auth={"Cookie":"hc=fixture"}
            async with TestClient(TestServer(app)) as c:
                with patch.object(server,"origin",str(c.make_url("/")).rstrip("/")):
                    url="/api/v1/audio/answer?sid=race&code=addL&n=23"
                    self.assertEqual((await c.get(url)).status,401)
                    self.assertEqual((await c.get(url.replace("race","other"),headers=auth)).status,403)
                    for bad in ("NaN","-1","inf","900000"):
                        self.assertEqual((await c.get(url.replace("23",bad),headers=auth)).status,400)
                    for _ in range(2):
                        self.assertEqual(await (await c.get(url,headers=auth)).read(),b"RIFF")
                    self.assertIn("23",race.voices["denis"].wav.call_args.args[0])
                    fill="/api/v1/audio/answer?sid=race&code=fillL&n=35&add=23"
                    self.assertEqual((await c.get(fill)).status,401)
                    self.assertEqual((await c.get(fill.replace("race","other"),headers=auth)).status,403)
                    self.assertEqual((await c.get(fill.replace("23","36"),headers=auth)).status,400)
                    for _ in range(2):
                        self.assertEqual((await c.get(fill,headers=auth)).status,200)
                    self.assertIn("35 литров, добавить 23",race.voices["denis"].wav.call_args.args[0])

    def test_entry_templates(self):
        from answers import phrase
        self.assertEqual(phrase("fillL",35,False,23),"До 35 литров, добавить 23.")
        self.assertEqual(phrase("fillL",35,True,23),"До 35 літрів, долити 23.")
        self.assertIn("відсотків",phrase("fillP",35,True,23))
        self.assertNotIn("литр",phrase("fillP",35,False,23))
        for target, add in [(0,0),(5,6),(50,-1),(35,"inf"),(None,10),(101,1)]:
            with self.assertRaises((TypeError,ValueError)):
                phrase("fillP",target,False,add)

    def test_language(self):
        from answers import phrase
        self.assertIn("Долити",phrase("addL",23,True))
        self.assertNotIn("литр",phrase("fuelP",45,False))
        with self.assertRaises(KeyError):
            phrase("anything",1,False)

    def test_short_radio(self):
        from answers import phrase, phrases
        self.assertEqual(phrase("best", 107.4, False), "Лучший круг — минута 47 и 4 десятых.")
        self.assertEqual(phrase("areaFaster", .1, False), "Здесь выиграл одну десятую.")
        self.assertEqual(phrase("areaSlower", .1, True), "Тут втратив одну десяту.")
        self.assertEqual(phrase("nextBrake", 21, True), "За еталоном гальмування за 21 метр до входу.")
        self.assertEqual(phrase("nextGas", 3, False), "По эталону разгон через 3 метра после входа.")
        self.assertEqual(phrase("summary", 4, False, 107.4, reach=5),
                         "Позиция 4. Темп минута 47 и 4 десятых. Запас 5 кругов.")
        self.assertEqual(phrase("summary", 4, False, 107.4, reach=1, en=True),
                         "Position 4. Pace 1 minute 47 point 4 seconds. Fuel for 1 lap.")
        for pos, pace, reach in [(4, None, 2), (4, 107, None), (4, 107, "NaN"), (0, 107, 1), (2, -1, 1)]:
            with self.assertRaises((ValueError, TypeError)):
                phrase("summary", pos, False, pace, reach=reach)
        for key in phrases:
            for language in range(3):
                with self.subTest(key=key, language=language):
                    line = phrase(key, 3, language==1, 2, en=language==2, reach=4)
                    self.assertNotRegex(line, r"[{}%°]|\b[лмс]\.")
                    self.assertNotRegex(line, r"[а-яА-Я]" if language==2 else r"[a-zA-Z]")
