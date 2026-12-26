"""Allowlisted local clips. Index order FL, FR, RL, RR."""
WHEELS = ("Передняя левая", "Передняя правая", "Задняя левая", "Задняя правая")
HEAT = {
    f"heat{mask}": "Перегрев всех шин." if mask == 15 else
    "Перегрев. " + ". ".join(w for i, w in enumerate(WHEELS) if mask & (1 << i)) + "."
    for mask in range(1, 16)
}
LINES = HEAT.copy()

from corner_advice import LINES as GOALS
LINES.update({
    f"zone{n}{code.replace('_', '')}": f"Зона {n}. {text}"
    for n in range(1, 65) for code, text in GOALS.items()
})

# Unit-specific pit messages are used only for plans in litres.
from engineer import plural


def saving(tenths):
    litres, fraction = divmod(tenths, 10)
    if not fraction:
        return f"{litres} " + plural(litres, "литр", "литра", "литров")
    prefix = f"{litres} и " if litres else ""
    return prefix + ("одну десятую" if fraction == 1 else
                     "две десятых" if fraction == 2 else f"{fraction} десятых") + " литра"


LINES.update(box="В боксы на этом круге.", fuelcritical="Топливо на исходе.")
for n in range(1, 201):
    LINES[f"box{n}"] = LINES["box"] + f" Долить {n} " + plural(n, "литр.", "литра.", "литров.")
for n in range(1, 100):
    LINES[f"save{n}"] = f"Экономь {saving(n)} на круг."
