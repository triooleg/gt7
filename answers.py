"""Fixed read-only radio vocabulary shared with the browser."""
import json
import math
from pathlib import Path

phrases = json.loads((Path(__file__).parent / "web" / "answers.js").read_text(encoding="utf8")
                     .split("const PilotAnswers = ", 1)[1].strip().removesuffix(";"))


def phrase(key, value, uk):
    text = phrases[key][int(uk)]
    if "{n}" in text:
        n = float(value)
        if not math.isfinite(n) or not 0 <= n <= 86400 or n != round(n, 1):
            raise ValueError("number")
        whole = int(n)
        def form(forms):
            return forms[2] if 11 <= whole % 100 <= 14 else forms[0] if whole % 10 == 1 else forms[1] if 2 <= whole % 10 <= 4 else forms[2]
        litres = form(("літр","літри","літрів") if uk else ("литр","литра","литров"))
        percent = form(("відсоток","відсотки","відсотків") if uk else ("процент","процента","процентов"))
        if not n.is_integer():
            litres, percent = ("літра","відсотка") if uk else ("литра","процента")
        text = text.replace(" л.", " "+litres+".").replace("%", " "+percent)
        digits = f"{n:.1f}".removesuffix(".0").replace(".", " і " if uk else " и ")
        if not n.is_integer():
            if digits.endswith(" 1"):
                digits = digits[:-1] + ("одна десята" if uk else "одна десятая")
            else:
                digits += " десятих" if uk else " десятых"
        text = text.replace("{n}", digits)
    return text
