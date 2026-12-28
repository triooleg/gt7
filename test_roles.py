import asyncio
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from server import Race, client_voice, set_roles, clock


class TeamVoices(unittest.IsolatedAsyncioTestCase):
    async def test_client_routing(self):
        phone, runner = asyncio.Queue(5), asyncio.Queue(5)
        phone.voice = runner.voice = "denis"
        event = dict(kind="position", ttl=5, position=4)
        self.assertEqual(client_voice(phone, event), "denis")
        voices = {"denis", "irina", "lada"}
        roles = dict(coach="lada", spotter="irina", engineer="denis")
        set_roles(runner, json.dumps(roles), voices)
        for bad in ("[]", "{", "{}", json.dumps(dict(roles, coach=[])),
                    json.dumps(dict(roles, engineer="unknown"))):
            set_roles(runner, bad, voices)
            self.assertEqual(runner.roles, roles)
        set_roles(phone, json.dumps(dict.fromkeys(roles)), voices)
        race = SimpleNamespace(clients={1: phone, 2: runner}, voice_wait=[], render_voice=AsyncMock())
        for kind, name in [("position", "irina"), ("grid", "irina"), ("coach_tip", "lada"),
                           ("lap_result", "denis"), ("fuel", "denis")]:
            e = dict(event, kind=kind)
            t = clock()
            await Race.render(race, e, 2, t)
            race.render_voice.assert_awaited_once_with(e, 2, t, name)
            race.render_voice.reset_mock()
        self.assertEqual(phone.qsize(), 2)
        self.assertTrue(phone.get_nowait()[0]["visualOnly"])
        race.clients.pop(2)
        await Race.render(race, event, 2, clock())
        race.render_voice.assert_not_awaited()
