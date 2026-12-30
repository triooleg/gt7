import re
import unittest

from adaptive import WEATHER, turn_lines
from answers import phrase, phrases
from english import translate
from engineer import spoken_time
from personal import common_lines
from radio import LINES
from server import service_text
from speech import EN_SPEAKERS, TEST, model
from ukrainian import _LINES


class EnglishRadio(unittest.TestCase):
    def test_catalog(self):
        turns = turn_lines({"zones": [{"side": side, "v": n}
                          for side in ("Левый", "Правый") for n in range(20,451)]}, shifts=(0,))
        samples = [TEST, *_LINES, *common_lines().values(), *WEATHER.values(), *LINES.values(), *turns.values()]
        for key in phrases:
            for value in (1, 2, 12.1, 12.2, 12.3):
                samples.append(phrase(key, value if key not in ("pit","position","loss","heat","summary") else 2,
                                      False, 1, en=True, reach=3))
        for litres in (True, False):
            for value in (None, 0, .01, .1, 1, 2, 11, 12.5, 21, 32):
                samples.append(service_text(dict(added=value, capacity=50, tyres="likely"), litres))
        bad = set()
        for source in samples:
            try:
                if re.search("[а-яё]", translate(source), re.I):
                    bad.add(source)
            except ValueError:
                bad.add(re.sub("[0-9]+", "N", source))
        self.assertFalse(bad, sorted(bad)[:25])

    def test_dynamic(self):
        self.assertEqual(translate("Тормози. Газ. Полный газ."), "Brake. Throttle. Full throttle.")
        self.assertEqual(translate("Правый 90. Левый 120."), "Right 90. Left 120.")
        self.assertEqual(translate("Проиграл одну десятую."), "Lost 0 point 1 seconds.")
        self.assertEqual(translate("Выиграл 2 позиции."), "Gained 2 places.")
        self.assertEqual(translate("Старт. Место 5."), "Starting grid. Position 5.")
        self.assertEqual(translate("Поворот 3. Торможение на 5 метров раньше."),
                         "Turn 3. Braking 5 meters earlier.")
        self.assertEqual(translate("Лучший — " + spoken_time(107376)), "Best lap, 1 minute 47 point 3 7 6")
        self.assertEqual(translate(spoken_time(42007)), "42 point 0 0 7")
        self.assertEqual(translate("Запас на 3 круга."), "Fuel for 3 laps.")
        self.assertEqual(translate("По плану в боксы на круге 6."), "Scheduled stop on lap 6.")

    def test_engine_events(self):
        from engineer import Engineer, LapResult
        from race_position import rank_line
        from debrief import lines
        for delta in (-11, -1, 0, 1, 2, 21):
            self.assertIn("Position 7", translate(rank_line(7, delta)))
        for missing in (0, 1, 2):
            self.assertIn("Not enough data", translate(lines(None, missing, False)[0]))
        events = []
        engine = Engineer(events.append, lambda *_: None, {})
        engine.now = 1
        for lap, ms in enumerate([110050, 109005, 120021, 113050], start=1):
            record = LapResult("s", str(lap), lap, True, 0, 0, None, lap == 4)
            engine.report_lap(record, ms, include_finish=record.finished)
        for litres in (False, True):
            for rate, fuel, total in [(10,21.5,8), (10,11,8), (10,2,4), (10,21.5,18),
                                      (1.1,95,8), (.2,3,0), (3.5,45,21), (11,100,9)]:
                engine = Engineer(events.append, lambda *_: None, {"litres": litres})
                engine.sid, engine.lap, engine.now, engine.tank = "s", 4, 0, 100
                engine.burn.append(rate)
                frame = dict(total=total, capacity=100, fuel=fuel, speed=130, brake=0, t=15)
                engine.prepare_fuel(frame)
                engine.now = 15
                engine.fuel_update(frame)
        for event in events:
            with self.subTest(text=event["text"]):
                self.assertNotRegex(translate(event["text"]), "[А-я]")

    def test_lap_deltas(self):
        for n, spoken in [(3, "0 point 3 seconds"), (10, "1 second"), (11, "1 point 1 seconds"),
                          (25, "2 point 5 seconds"), (50, "5 seconds"), (125, "12 point 5 seconds")]:
            for ru, en in [("Проигрываем", "Losing"), ("Выигрываем", "Gaining"),
                           ("Потеря", "Loss"), ("Выигрыш", "Gain")]:
                self.assertEqual(translate(f"{ru} {n} десятых секунды."), f"{en} {spoken}.")
        self.assertEqual(translate("Поворот за 12 и 5 десятых."), "Corner time 12 point 5 seconds.")

    def test_model(self):
        self.assertEqual(len(set(EN_SPEAKERS.values())), 3)
        self.assertEqual({model(n) for n in EN_SPEAKERS}, {"en_US-libritts_r-medium"})
