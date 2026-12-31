"""Fixed read-only radio vocabulary shared with the browser."""
import json
import math
from pathlib import Path

phrases = json.loads((Path(__file__).parent / "web" / "answers.js").read_text(encoding="utf8")
                     .split("const PilotAnswers = ", 1)[1].strip().removesuffix(";"))


# One bounded vocabulary is embedded in the already shipped browser module.
intents = json.loads((Path(__file__).parent / "web" / "questions.js").read_text(encoding="utf8")
                     .split("const registry = ", 1)[1].split("; // end registry", 1)[0])


def _spoken_number(n, uk):
    digits = f"{n:.1f}".removesuffix(".0").replace(".", " і " if uk else " и ")
    if not n.is_integer():
        if digits.endswith(" 1"):
            digits = digits[:-1] + ("одна десята" if uk else "одна десятая")
        elif digits.endswith(" 2"):
            digits = digits[:-1] + ("дві десятих" if uk else "две десятых")
        else:
            digits += " десятих" if uk else " десятых"
    return digits


def _value(raw):
    n = float(raw)
    if not math.isfinite(n) or not 0 <= n <= 86400 or n != round(n, 1):
        raise ValueError("number")
    return n


def _form(n, forms):
    return forms[2] if 11 <= n % 100 <= 14 else forms[0] if n % 10 == 1 else forms[1] if 2 <= n % 10 <= 4 else forms[2]


def _english(n):
    return f"{n:.1f}".removesuffix(".0").replace(".", " point ")


def _duration(n, uk, en, lap=False):
    minutes, tenths = divmod(round(n * 10), 600) if lap else (0, round(n * 10))
    sec, frac = divmod(tenths, 10)
    if en:
        prefix = f"{minutes} minute" + ("s" if minutes != 1 else "") if minutes else ""
        if not tenths and prefix:
            return prefix
        return (prefix + " " if prefix else "") + _english(tenths / 10) + (" second" if tenths == 10 else " seconds")
    parts = []
    if minutes:
        unit = _form(minutes, ("хвилина","хвилини","хвилин") if uk else ("минута","минуты","минут"))
        parts.append(unit if minutes == 1 else ("дві" if uk else "две") + " " + unit if minutes == 2 else f"{minutes} {unit}")
    if sec or not (frac or minutes):
        unit = _form(sec, ("секунда","секунди","секунд") if uk else ("секунда","секунды","секунд"))
        number = str(sec)
        if unit != "секунд" and sec % 10 in (1,2):
            number = number[:-1] + ("0 " if sec >= 20 else "") + ("одна" if sec % 10 == 1 else "дві" if uk else "две")
        parts.append(number if frac else number + " " + unit)
    if frac:
        if sec:
            parts.append("і" if uk else "и")
        parts.append(_spoken_number(frac / 10, uk).split(" ", 2)[2])
    return " ".join(parts)


def phrase(key, value, uk, add=None, *, en=False, reach=None):
    text = phrases[key][2 if en else int(uk)]
    if "{n}" not in text:
        return text
    n = _value(value)
    if key in ("forecast", "pace", "best", "last", "ideal"):
        return text.replace("{n}", _duration(n, uk, en, lap=True))
    if key == "summary":
        pace, fuel = _value(add), _value(reach)
        if not (n.is_integer() and 1 <= n <= 100 and pace > 0 and fuel <= 1000):
            raise ValueError("summary")
        text = text.replace("{n}", str(int(n))).replace("{add}", _duration(pace, uk, en, lap=True))
        text = text.replace("{reach}", "{n}")
        n = fuel
    if "{add}" in text:
        extra = _value(add)
        if not 0 < extra <= n <= (100 if key == "fillP" else 10000):
            raise ValueError("amount")
        text = text.replace("{add}", _english(extra) if en else _spoken_number(extra, uk))
    if en:
        if n == 1:
            for label in ("meters", "seconds", "degrees", "liters", "laps"):
                text = text.replace("{n} " + label, "{n} " + label[:-1])
        return text.replace("{unit}", "liter" if n == 1 else "liters").replace("{n}", _english(n))
    if "{n} с." in text:
        amount = _duration(n, uk, en)
        if key in ("gain", "behind", "lapFaster", "areaFaster", "areaSlower"):
            amount = amount.replace("одна секунда", "одну секунду")
            amount = amount.replace("одна десятая", "одну десятую").replace("одна десята", "одну десяту")
        return text.replace("{n} с.", amount + ".")
    if key in ("stops", "taskLeft") and n in (1, 2, 3):
        if key == "stops":
            return (("Раджу одну зупинку.", "Раджу дві зупинки.", "Раджу три зупинки.") if uk else
                    ("Советую одну остановку.", "Советую две остановки.", "Советую три остановки."))[int(n)-1]
        return (("Ще один проїзд.", "Ще два проїзди.", "Ще три проїзди.") if uk else
                ("Ещё один проезд.", "Ещё два проезда.", "Ещё три проезда."))[int(n)-1]
    whole = int(n)
    one = whole % 10 == 1 and whole % 100 != 11
    singular = not n.is_integer() or one
    litres = _form(whole, ("літр","літри","літрів") if uk else ("литр","литра","литров"))
    percent = _form(whole, ("відсоток","відсотки","відсотків") if uk else ("процент","процента","процентов"))
    if not n.is_integer() or key in ("fillL","fillP","toL","toP"):
        litres = ("літра" if uk else "литра") if singular else ("літрів" if uk else "литров")
        percent = ("відсотка" if uk else "процента") if singular else ("відсотків" if uk else "процентов")
    if key in ("tyreLife","range","summary"):
        if n.is_integer():
            laps = _form(whole, ("коло","кола","кіл") if uk else ("круг","круга","кругов"))
        else:
            laps = ("кола" if uk else "круга") if singular else ("кіл" if uk else "кругов")
        text = text.replace(" кр.", " " + laps + ".").replace(" кіл.", " " + laps + ".")
    meters = _form(whole, ("метр","метри","метрів") if uk else ("метр","метра","метров"))
    degrees = _form(whole, ("градус","градуси","градусів") if uk else ("градус","градуса","градусов"))
    text = text.replace("{unit}", litres if key == "fillL" else percent)
    text = text.replace(" л.", " "+litres+".").replace("%", " "+percent)
    text = text.replace(" м ", " "+meters+" ").replace("°", " "+degrees)
    return text.replace("{n}", _spoken_number(n, uk))
