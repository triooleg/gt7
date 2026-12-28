"""Ukrainian radio diction. Accents are private to the synthesizer."""
import re

from ukrainian import translate, _form

ACUTE = "\u0301"
_WORD = re.compile(r"[а-яіїєґ'\u0301]+")
_VOWELS = "аеєиіїоуюя"
_IPA = "ɑaɐeɛəiɪouɔʊy"
_FORMS = """
гальму́й пригальму́й гальмо́ гальмува́ти гальмува́ння гальмува́нням
відпуска́й додава́й додава́ти по́вний пла́вно пла́вніше
пра́вий лі́вий ліві́ше праві́ше поворо́т розгі́н переда́ча
шви́дкість шви́дше пові́льніше рані́ше пізні́ше тро́хи
коро́тке трива́ле легке́ зберіга́й почни́ спро́буй діля́нці
ко́ло ко́ла ко́лі найкра́ще найгі́рше найкра́щому твоє́
фі́ніш фі́нішу перего́ни заве́ршено ви́грав втра́тив
етало́на етало́нному те́мпі по́милку
пальне́ пально́го запа́с резе́рв резе́рвом заоща́джуй
зупи́нка зупи́нки зупи́нок дозапра́вки запра́вки доли́ти
бо́кси че́рез цьо́му насту́пному ши́ни зче́плення переві́р
заплану́й плану́й зни́зився ме́нше прибли́зно
замі́ну заміни́ли пере́дня за́дня лі́ва пра́ва перегрі́в
готу́й промі́жні дощові́ бага́то води́ вологі́сть тра́си
лі́тра лі́три лі́трів відсо́ток відсо́тки відсо́тків відсо́тка
хвили́на хвили́ни хвили́н секу́нду секу́нди секу́нд
деся́та деся́ту деся́ті деся́тих рі́вно
зв'язо́к зв'язку́ переві́рено інжене́р пози́ція пози́цію
мі́сце усьо́го маши́н кінце́вий ви́стачить закі́нчується
пе́рша дру́га тре́тя четве́рта п'я́та шо́ста сьо́ма во́сьма дев'я́та
витра́та витра́ти витра́тою вимо́га розраху́нком перева́га
ба́ка ба́ку зали́шок рі́вень варіа́нт піло́та
оди́н одна́ одне́ одну́ чоти́ри ві́сім де́в'ять де́сять
одина́дцять двана́дцять трина́дцять чотирна́дцять п'ятна́дцять
шістна́дцять сімна́дцять вісімна́дцять дев'ятна́дцять
два́дцять три́дцять со́рок п'ятдеся́т шістдеся́т сімдеся́т
вісімдеся́т дев'яно́сто дві́сті три́ста чоти́риста п'ятсо́т
шістсо́т сімсо́т вісімсо́т дев'ятсо́т
"""
LEXICON = {w.replace(ACUTE, ""): w for w in _FORMS.split() if ACUTE in w}
_ORDINAL = ("", "перша", "друга", "третя", "четверта", "п'ята", "шоста", "сьома",
            "восьма", "дев'ята", "десята")


def prepare(source, number):
    """Expand only speech fields. Keep millisecond zeroes and the original UI text."""
    s = translate(source).lower().replace("’", "'").replace("ʼ", "'")
    s = s.replace("перегоновий інженер на зв'язку", "інженер на зв'язку")
    s = re.sub(r"\b(правий|лівий)\. вхід ", r"\1, вхід ", s)
    s = re.sub(r"\b(правий|лівий) (?=\d)", r"\1, ", s)
    s = re.sub(r"\b(дві|[34]) десятих\b", r"\1 десяті", s)
    s = re.sub(r"\bпередача ([1-9]|10)\b", lambda m: "передача " + _ORDINAL[int(m[1])], s)
    s = re.sub(r"\bстартова позиція (\d+) з (\d+)",
               lambda m: "стартова позиція — " + (_ORDINAL[int(m[1])] if 0 < int(m[1]) <= 10
                         else "номер " + m[1]) + ". усього машин — " + m[2], s)
    s = re.sub(r"\bколо (\d+)\. (?=(?:дві )?хвилин|\d+, )", r"коло \1 — ", s)

    def target(m):
        n, unit = int(m[1]), m[2]
        forms = ("літр", "літри", "літрів") if unit.startswith("літр") else (
            "відсоток", "відсотки", "відсотків")
        return f"ціль — {n} " + _form(n, *forms)

    s = re.sub(r"\b(?:заправити )?до (\d+) (літр\w*|відсот\w*)\b", target, s)
    s = re.sub(r"\b(?:заправити )?до (?=\d+ і )", "ціль — ", s)
    s = s.replace(", долити ", ". долити ")
    s = re.sub(r"\b(\d+) градусів\b", lambda m: m[1] + " " +
               _form(int(m[1]), "градус", "градуси", "градусів"), s)

    def expand(m):
        words = number(int(m[0]), lang="uk").replace("’", "'")
        if s[m.end():].startswith(" коло") and words.endswith("один"):
            return words[:-4] + "одне"
        return words

    s = re.sub(r"\d+", expand, s)
    s = _WORD.sub(lambda m: LEXICON.get(m[0], m[0]), s)
    if s and (s[-1].isalpha() or s.endswith(ACUTE)):
        s += "."
    return s


def align(phrase, phonemes):
    """eSpeak ignores the combining acute. Move stress only with unambiguous alignment."""
    tokens = _WORD.findall(phrase)
    parts = re.split(r"(\s+)", "".join(phonemes))
    indices = [i for i, p in enumerate(parts) if any(c in _IPA for c in p)]
    words = [w for w in tokens if any(c in _VOWELS for c in w)]
    if len(words) != len(indices):
        return phonemes
    for word, i in zip(words, indices):
        if ACUTE not in word:
            continue
        pos = sum(c in _VOWELS for c in word.split(ACUTE)[0]) - 1
        plain = parts[i].replace("ˈ", "").replace("ˌ", "")
        vowels = [j for j, c in enumerate(plain) if c in _IPA]
        if len(vowels) == sum(c in _VOWELS for c in word) and 0 <= pos < len(vowels):
            j = vowels[pos]
            parts[i] = plain[:j] + "ˈ" + plain[j:]
    return list("".join(parts))


def pace_report(wav):
    """Shorten only long quiet runs between separately synthesized sentences."""
    import array
    import io
    import sys
    import wave

    with wave.open(io.BytesIO(wav)) as src:
        if src.getnchannels() != 1 or src.getsampwidth() != 2:
            return wav
        rate = src.getframerate()
        pcm = array.array("h", src.readframes(src.getnframes()))
    if sys.byteorder != "little":
        pcm.byteswap()
    step = max(1, rate // 100)
    keep = 15 * step
    output = array.array("h")
    start = quiet = 0
    for i in range(0, len(pcm), step):
        block = pcm[i:i+step]
        if max(block) < 120 and min(block) > -120:
            continue
        if quiet and i - quiet >= 42 * step:
            output.extend(pcm[start:quiet + keep])
            start = i - keep
        quiet = i + step
    if not start:
        return wav
    output.extend(pcm[start:])
    if sys.byteorder != "little":
        output.byteswap()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as dst:
        dst.setparams((1, 2, rate, 0, "NONE", ""))
        dst.writeframes(output.tobytes())
    return buf.getvalue()
