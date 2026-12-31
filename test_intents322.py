import asyncio
import unittest
from answers import intents, phrase, phrases
from voice_assets import queue_intent, take_intent


class IntentRegistry(unittest.TestCase):
    def test_relay(self):
        remote, receiver = asyncio.Queue(), asyncio.Queue()
        receiver.is_relay = True
        clients = [remote, receiver]
        for i, (key, rule) in enumerate(intents.items()):
            self.assertIn(rule['fallback'], phrases)
            queue_intent(clients, remote, key, 'race', i)
            self.assertEqual(take_intent(receiver, clients, 'race', i+.1), key)
            self.assertIsNone(take_intent(receiver, clients, 'race', i+.2))
        for i, (sid, age) in enumerate([('other',.1), ('race',.81)], 1000):
            queue_intent(clients, remote, 'previousLoss', 'race', i)
            self.assertIsNone(take_intent(receiver, clients, sid, i+age))

    def test_fallback(self):
        for uk, en in ((False, False),(True, False),(False, True)):
            prefix = phrase('noWear', 0, uk, en=en)
            for value in (0,1,2,5,11,91,92,95):
                text = phrase('noWearGrip', value, uk, en=en)
                self.assertTrue(text.startswith(prefix))
                self.assertNotIn('{', text)
