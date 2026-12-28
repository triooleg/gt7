import re
import unittest

from adaptive import WEATHER, turn_lines
from engineer import Engineer, LapResult, spoken_time
from personal import common_lines
from server import service_text
from speech import TEST
from ukrainian import translate


class UkrainianSpeech(unittest.TestCase):
    def check_phrases(self, text):
        for sentence in re.split(r"[.!?]\s*", text):
            if not sentence or sentence in ("Газ", "Плавно газ", "Сухо", "Мокро", "Без дозаправки"):
                continue
            translated = translate(sentence)
            self.assertNotEqual(sentence, translated)
            self.assertNotRegex(translated, "[ыэёъЫЭЁЪ]")

    def test_coach(self):
        lines = common_lines()
        self.assertEqual(translate(lines["brake"]), "Гальмуй")
        self.assertEqual(translate(lines["release"]), "Відпускай гальмо")
        self.assertEqual(translate(lines["win1"]), "Виграв одну десяту")
        self.assertEqual(translate(lines["lost2"]), "Програв дві десяті")
        self.assertEqual(translate(lines["win9"]), "Виграв дев’ять десятих")
        for phrase in [TEST, *lines.values(), *WEATHER.values()]:
            self.check_phrases(phrase)
        self.assertEqual(translate("Правый. Вход 112"), "Правий. Вхід 112")
        zones = [dict(side=side, v=v) for side in ("Левый", "Правый") for v in range(20,451)]
        variants = turn_lines({"zones": zones}, shifts=(0,))
        self.assertEqual(len(variants), 862)
        for key, value in variants.items():
            self.assertEqual(translate(value), ("Лівий " if key[0] == "l" else "Правий ") + key[1:])

    def test_time(self):
        self.assertEqual(translate(spoken_time(42007)), "42, нуль нуль 7")
        self.assertEqual(translate(spoken_time(104000)), "хвилина 44, нуль нуль 0")
        self.assertEqual(translate(spoken_time(125019)), "дві хвилини 5, нуль 19")
        self.assertEqual(translate(spoken_time(180250)), "3 хвилини 0, 250")
        self.assertEqual(translate(spoken_time(606100)), "10 хвилин 6, 100")
        events = []
        engine = Engineer(events.append, lambda *_: None, {})
        engine.now = 1
        for lap, ms in enumerate([110050, 109005, 120021, 113050], start=1):
            record = LapResult("s", str(lap), lap, True, 0, 0, None, lap == 4)
            engine.report_lap(record, ms, include_finish=record.finished)
        reports = [translate(e["text"]) for e in events]
        self.assertIn("Це твоє найкраще коло.", reports[1])
        self.assertIn("Це твоє найгірше коло.", reports[2])
        self.assertEqual(reports[3], "Фініш. Коло 4. хвилина 53, нуль 50. "
                         "Найкраще — хвилина 49, нуль нуль 5. Найгірше — дві хвилини 0, нуль 21.")

    def test_fuel(self):
        for litres in (False, True):
            for rate, fuel, total in [(10,21.5,8), (10,11,8), (10,2,4), (10,21.5,18),
                                      (1.1,95,8), (.2,3,0), (3.5,45,21), (11,100,9)]:
                calls = []
                engine = Engineer(calls.append, lambda *_: None, {"litres": litres})
                engine.sid, engine.lap, engine.now, engine.tank = "s", 4, 0, 100
                engine.burn.append(rate)
                frame = dict(total=total, capacity=100, fuel=fuel, speed=130, brake=0, t=15)
                engine.prepare_fuel(frame)
                engine.now = 15
                engine.fuel_update(frame)
                self.check_phrases(calls[0]["text"])
        self.assertEqual(translate("За круг примерно 2 и одна десятая процента."),
                         "За коло приблизно 2 і одна десята відсотка.")
        self.assertEqual(translate("В боксы на этом круге."), "У бокси на цьому колі.")
        self.assertEqual(translate("Боксы на следующем круге."), "У бокси на наступному колі.")

    def test_service(self):
        for litres in (True, False):
            for value in (None, 0, .01, .1, 1, 2, 11, 12.5, 21, 32):
                for tyres in ("likely", "unknown"):
                    self.check_phrases(service_text(dict(added=value, capacity=50, tyres=tyres), litres))
        self.assertEqual(translate("Добавили 2 и 5 десятых литра."), "Додали 2 і п’ять десятих літра.")
        self.assertEqual(translate("Смена шин не подтверждена."), "Заміну шин не підтверджено.")

    def test_race(self):
        self.assertEqual(translate("Стартовая позиция 7 из 16."), "Стартова позиція 7 з 16.")
        self.assertEqual(translate("Круг 8. Скорость 160. Передача 3"), "Коло 8. Швидкість 160. Передача 3")
        self.assertEqual(translate("Круг 2 из 4"), "Коло 2. Усього 4")
        self.assertEqual(translate("Выиграли позицию. Место 6."), "Виграли позицію. Місце 6.")
        self.assertEqual(translate("Позиции меняются. Место 6."), "Позиції змінюються. Місце 6.")
        self.assertEqual(translate("Лидируем."), "Лідируємо.")
        self.assertEqual(translate("Потеряли позицию. Место 12."), "Втратили позицію. Місце 12.")
        self.assertEqual(translate("Зона 3. В следующий раз. На входе держись левее"),
                         "Зона 3. Наступного разу. На вході тримайся лівіше")
        self.assertEqual(translate("Зона 2. Потеря 3 десятых секунды"), "Зона 2. Втрата три десяті секунди")
        self.assertEqual(translate("Сцепление падает. Планируй замену шин примерно через 5 кругов."),
                         "Зчеплення погіршується. Плануй заміну шин приблизно через 5 кіл.")
        self.assertEqual(translate("Свой текст GT7."), "Свой текст GT7.")
