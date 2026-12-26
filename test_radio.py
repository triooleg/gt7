import unittest

from radio import HEAT, LINES
from ukrainian import translate


class HeatRadio(unittest.TestCase):
    def test_goal(self):
        self.assertEqual(translate(LINES['zone2releasesmooth']), 'Зона 2. Відпускай гальмо плавніше.')
        self.assertEqual(translate(LINES['zone4brakeearlier']), 'Зона 4. Почни гальмувати трохи раніше.')

    def test_group_alerts(self):
        self.assertEqual(len(HEAT), 15)
        self.assertEqual(HEAT["heat1"], "Перегрев. Передняя левая.")
        self.assertEqual(translate(HEAT["heat10"]), "Перегрів. Передня права. Задня права.")
        self.assertEqual(translate(HEAT["heat15"]), "Перегрів усіх шин.")
