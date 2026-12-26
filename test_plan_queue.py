import asyncio
import unittest
from types import SimpleNamespace

from server import Race, clock


class PlanQueue(unittest.IsolatedAsyncioTestCase):
    async def test_revision(self):
        race = Race.__new__(Race)
        race.engine = SimpleNamespace(sid="s", lap=4, plan={"version": 2})
        race.generation = 1
        race.state = lambda: "running"
        race.stats = {}
        q = asyncio.Queue()
        q.voice = "denis"
        race.clients = {"phone": q}
        e = dict(kind="fuel", id="old", sid="s", lap=4, planVersion=1, ttl=10, text="pit")
        race.updates = {"fuel": (e, 1, clock())}
        race.event = e
        race.discard_old_plan()
        self.assertNotIn("fuel", race.updates)
        self.assertIsNone(race.event)
        self.assertTrue(race.current_plan(dict(kind="position")))
        e["planVersion"] = 2
        self.assertTrue(race.current_plan(e))
        self.assertFalse(race.current_plan(dict(e, sid="other")))
        self.assertFalse(race.current_plan(dict(e, lap=3)))
        race.voices = {"denis": SimpleNamespace(wav=lambda text: race.engine.plan.update(version=3))}
        await race.render_voice(e, 1, clock(), "denis")
        self.assertTrue(q.empty())
