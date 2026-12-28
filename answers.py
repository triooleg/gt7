"""Fixed read-only radio vocabulary shared with the browser."""
import json
import math
from pathlib import Path

phrases = json.loads((Path(__file__).parent / "web" / "answers.js").read_text(encoding="utf8")
                     .split("const PilotAnswers = ", 1)[1].strip().removesuffix(";"))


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


def phrase(key, value, uk, add=None):
    text = phrases[key][int(uk)]
    if "{n}" in text:
        n = float(value)
        if not math.isfinite(n) or not 0 <= n <= 86400 or n != round(n, 1):
            raise ValueError("number")
        whole = int(n)
        def form(forms):
            return forms[2] if 11 <= whole % 100 <= 14 else forms[0] if whole % 10 == 1 else forms[1] if 2 <= whole % 10 <= 4 else forms[2]
        if key == "forecast":
            whole, seconds = divmod(round(n * 10), 600)
            unit = form(("хвилина","хвилини","хвилин") if uk else ("минута","минуты","минут"))
            prefix = f"{whole} {unit} " if whole else ""
            return text.replace("{n}", prefix + _spoken_number(seconds / 10, uk))
        litres = form(("літр","літри","літрів") if uk else ("литр","литра","литров"))
        percent = form(("відсоток","відсотки","відсотків") if uk else ("процент","процента","процентов"))
        if not n.is_integer():
            litres, percent = ("літра","відсотка") if uk else ("литра","процента")
        if "{add}" in text:
            extra = float(add)
            cap = 100 if key == "fillP" else 10000
            if not (0 < extra <= n <= cap and extra == round(extra, 1)):
                raise ValueError("amount")
            singular = not n.is_integer() or whole % 10 == 1 and whole % 100 != 11
            if key == "fillL":
                unit = ("літра" if uk else "литра") if singular else ("літрів" if uk else "литров")
            else:
                unit = ("відсотка" if uk else "процента") if singular else ("відсотків" if uk else "процентов")
            return text.replace("{n}", _spoken_number(n, uk)).replace("{unit}", unit).replace(
                "{add}", _spoken_number(extra, uk))
        text = text.replace(" л.", " "+litres+".").replace("%", " "+percent)
        text = text.replace("{n}", _spoken_number(n, uk))
    return text
