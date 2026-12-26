import json
import unittest
from unittest.mock import Mock

from server import Race, clock


class Recovery(unittest.TestCase):
    def setUp(self):
        self.race = Race(replay=True)
        self.race.db = Mock()
        self.event = dict(id='lap3', kind='lap_result', lap=3, sid='old', seq=38718,
                          last_ms=146961, ttl=300, finished=False)
        self.frame = dict(car=3657, lap=4, last=146961, seq=38824, state='running')
        self.race.engine.sid = 'new'

    def restore(self, age=2, **changes):
        self.race.db.rows.side_effect = [[dict(data=json.dumps(self.event), age=age, car=3657)], []]
        self.race.restore_voice_log()
        self.race.frame = dict(self.frame, **changes)
        self.race.last = clock()
        self.race.bind_result(self.race.frame, self.race.last)

    def test_restart_then_pause(self):
        self.restore()
        event, _, car = self.race.recent_result
        self.assertIsNone(car)
        self.assertEqual(event['sid'], 'new')
        self.assertTrue(self.race.voice_session(event, 0))
        self.race.frame['state'] = 'pause'
        self.assertTrue(self.race.voice_session(event, 3))
        self.race.frame['lap'] += 1
        self.assertFalse(self.race.voice_session(event, 3))
        self.race.db.save.assert_not_called()

    def test_unrelated(self):
        for change in [dict(age=21),dict(last=0),dict(car=1),dict(lap=1),dict(seq=12),dict(seq=40200)]:
            self.restore(**change)
            self.assertIsNone(self.race.recent_result)
