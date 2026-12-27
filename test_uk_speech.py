import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from answers import phrase
from speech import UK_NAMES, cue_name, uk_symbols
from uk_speech import ACUTE, LEXICON, align, prepare
from ukrainian import translate


def number(n, lang):
    assert lang == "uk"
    return {0: "нуль", 1: "один", 2: "два", 3: "три", 4: "чотири",
            7: "сім", 16: "шістнадцять", 21: "двадцять один", 47: "сорок сім",
            90: "дев'яносто", 103: "сто три", 376: "триста сімдесят шість"}[n]


class Diction(unittest.TestCase):
    def test_agreement(self):
        for src, expected in [
            ("Запас на 1 круг", "запа́с на одне́ ко́ло."),
            ("Проверь шины через 21 круг", "переві́р ши́ни че́рез два́дцять одне́ ко́ло."),
            ("Передача 3", "переда́ча тре́тя."),
            ("Стартовая позиция 2 из 16", "стартова пози́ція — дру́га. усьо́го маши́н — шістна́дцять."),
            (phrase("fillL", 2, True, 1), "ціль — два лі́три. доли́ти оди́н."),
            (phrase("toL", 1, True), "ціль — оди́н літр."),
        ]:
            self.assertEqual(prepare(src, number), expected)

    def test_new_entry(self):
        self.assertEqual(prepare("Правый 90", number), "пра́вий, дев'яно́сто.")
        self.assertEqual(prepare("Левый 103", number), "лі́вий, сто три.")
        for name in ["denis", "irina", "dmitri", *UK_NAMES]:
            for key in ("in1", "in4", "in6"):
                self.assertIn("entry37", cue_name(name, key))
            self.assertNotIn("entry37", cue_name(name, "release"))

    def test_time_and_turn(self):
        self.assertEqual(prepare("Правый. Вход 103", number), "пра́вий, вхід сто три.")
        self.assertEqual(prepare("Левый 90", number), "лі́вий, дев'яно́сто.")
        self.assertIn("нуль нуль сім.", prepare("минута 47, ноль ноль 7.", number))
        self.assertEqual(prepare("Круг 3. минута 47, 376. Это твой лучший круг.", number),
                         "ко́ло три — хвили́на со́рок сім, три́ста сімдеся́т шість. це твоє́ найкра́ще ко́ло.")

    def test_ipa_and_native(self):
        for text, raw, ipa in [
            ("Отпускай тормоз", "βiːtpˈuskaj hˈaʎmo.", "vitpuskˈɑj ɡɑɭʲmˈo."),
            ("Топливо", "pˈaʎnɛ.", "pɑɭʲnˈe."),
            ("Притормози", "prɪhˈaʎmuj.", "pryɡɑɭʲmˈuj."),
            ("твоє", "d̪βˈojɛ.", "tvojˈe."),
            ("інженер", "iːnʒˈɛnɛr.", "inʒenˈer."),
        ]:
            marked = prepare(text, number)
            self.assertIn(ACUTE, marked)
            self.assertEqual("".join(uk_symbols(align(marked, list(raw)))), ipa)
            self.assertNotIn(ACUTE, translate(text))
        for word in LEXICON.values():
            self.assertEqual(word.count(ACUTE), 1)
            self.assertRegex(word, "[аеєиіїоуюя]" + ACUTE)
        self.assertEqual(align("гальму́й", list("x y")), list("x y"))
        self.assertEqual(align("гальму́й", list("ˈu")), list("ˈu"))

    def test_packs(self):
        from prepare_voices import pack_lines
        with TemporaryDirectory() as d:
            for key in pack_lines(Path(d)):
                prefix = "split391" if key.startswith("lost") or key in ("gain", "loss") else ""
                self.assertEqual(cue_name("denis", key), "cue-"+prefix+key+".wav")
                for name in UK_NAMES:
                    self.assertNotEqual(cue_name(name, key), cue_name("denis", key))

    def test_report_pauses(self):
        import io
        import wave
        from uk_speech import pace_report

        def wav(n):
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                w.setparams((1, 2, 8000, 0, "NONE", ""))
                w.writeframes(b"\x00\x10"*800 + b"\x00\x00"*n + b"\x00\xf0"*800)
            return buf.getvalue()

        self.assertEqual(pace_report(wav(6000)), wav(2400))
        self.assertEqual(pace_report(wav(800)), wav(800))
