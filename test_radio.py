import unittest

from radio import HEAT, LINES
from ukrainian import translate


class HeatRadio(unittest.TestCase):
    def test_compact_turn(self):
        self.assertEqual(LINES["clock57"], "Время 5 и 7.")
        self.assertEqual(translate(LINES["clock57"]), "Час 5 і 7.")
        self.assertEqual(translate(LINES["clock60"]), "Час 6 рівно.")
        self.assertEqual(translate(LINES["faster1"]), "Виграв одну десяту.")
        self.assertEqual(translate(LINES["slower2"]), "Програв дві десяті.")
        self.assertEqual(translate(LINES["slower5"]), "Програв п’ять десятих.")
        self.assertEqual(translate(LINES["faster9"]), "Виграв дев’ять десятих.")
        self.assertEqual(sum(k.startswith(("clock", "slower", "faster")) for k in LINES), 309)
        for n in range(10, 301):
            self.assertTrue(translate(LINES[f"clock{n}"]).startswith("Час "))

    def test_spoken_result(self):
        from speech import cue_name
        from personal import common_lines
        for n in range(1, 100):
            for key, ru, uk in (("lost" if n < 10 else "plus", "Проиграл", "Програв"),
                                ("win" if n < 10 else "minus", "Выиграл", "Виграв")):
                part = key + str(n)
                line = (common_lines() if n < 10 else LINES)[part]
                self.assertTrue(line.startswith(ru + " "), line)
                self.assertTrue(translate(line).startswith(uk + " "), line)
                if ru == "Проиграл":
                    self.assertIn("split391", cue_name("lada", part))

    def test_goal(self):
        self.assertEqual(translate(LINES['zone2releasesmooth']), 'Зона 2. Відпускай гальмо плавніше.')
        self.assertEqual(translate(LINES['zone4brakeearlier']), 'Зона 4. Почни гальмувати трохи раніше.')

    def test_strategy(self):
        self.assertEqual(translate(LINES["box8"]), "У бокси на цьому колі. Долити 8 літрів.")
        self.assertEqual(translate(LINES["save3"]), "Заощаджуй три десяті літра на коло.")
        self.assertTrue(all("лит" not in translate(LINES[f"save{n}"]) for n in range(1, 100)))

    def test_group_alerts(self):
        self.assertEqual(len(HEAT), 15)
        self.assertEqual(HEAT["heat1"], "Перегрев. Передняя левая.")
        self.assertEqual(translate(HEAT["heat10"]), "Перегрів. Передня права. Задня права.")
        self.assertEqual(translate(HEAT["heat15"]), "Перегрів усіх шин.")
