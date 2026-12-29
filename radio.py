"""Allowlisted local clips. Index order FL, FR, RL, RR."""
from corner_advice import LINES as GOALS
from engineer import plural

WHEELS = ("Передняя левая", "Передняя правая", "Задняя левая", "Задняя правая")
HEAT = {
    f"heat{mask}": "Перегрев всех шин." if mask == 15 else
    "Перегрев. " + ". ".join(w for i, w in enumerate(WHEELS) if mask & (1 << i)) + "."
    for mask in range(1, 16)
}
LINES = HEAT.copy()
LINES["spotcheck"] = "Лидируем."

LINES.update({
    f"zone{n}{code.replace('_', '')}": f"Зона {n}. {text}"
    for n in range(1, 65) for code, text in GOALS.items()
})

# The client combines only the parts that fit before the existing approach call.
# These are allowlisted strings, rendered only on demand, never a pack per turn.
LINES.update({"tip" + code.replace("_", ""): text for code, text in GOALS.items()})
LINES.update(tipshort="Короткое торможение.", tiplong="Длинное торможение.",
             tipsoft="Лёгкое торможение.", tipgradual="Плавный разгон.")


def turn_time(verb, tenths):
    whole, fraction = divmod(tenths, 10)
    if not fraction:
        word = {1: "одну", 2: "две", 21: "двадцать одну", 22: "двадцать две"}.get(whole, whole)
        return f"{verb} {word} " + plural(whole, "секунду.", "секунды.", "секунд.")
    part = {1: "одну десятую", 2: "две десятых"}.get(fraction, f"{fraction} десятых")
    return f"{verb} {whole} и {part}."


for n in range(10, 301):
    LINES[f"turn{n}"] = turn_time("Поворот за", n)
for n in range(10, 100):
    LINES[f"plus{n}"] = turn_time("Проиграл", n)
    LINES[f"minus{n}"] = turn_time("Выиграл", n)

# Spoken split and signed delta are separate, shareable clips. Keep old turn
# keys valid for installed clients. New keys avoid stale audio from disk.
for n in range(10, 301):
    seconds, digit = divmod(n, 10)
    LINES[f"clock{n}"] = f"Время {seconds} " + (f"и {digit}." if digit else "ровно.")
for n in range(1, 10):
    fraction = {1: "одну десятую", 2: "две десятых"}.get(n, f"{n} десятых")
    LINES[f"slower{n}"] = f"Проиграл {fraction}."
    LINES[f"faster{n}"] = f"Выиграл {fraction}."


# Unit-specific pit messages are used only for plans in litres.
def saving(tenths):
    litres, fraction = divmod(tenths, 10)
    if not fraction:
        return f"{litres} " + plural(litres, "литр", "литра", "литров")
    prefix = f"{litres} и " if litres else ""
    return prefix + ("одну десятую" if fraction == 1 else
                     "две десятых" if fraction == 2 else f"{fraction} десятых") + " литра"


LINES.update(box="В боксы на этом круге.", fuelcritical="Топливо на исходе.")
LINES.update(fuelsoon="До финиша с резервом не хватит. Планируй заправку через два круга.",
             fuelnext="До финиша с резервом не хватит. Планируй заправку на следующем круге.",
             reach0="Запас меньше круга.")
for n in range(1, 201):
    LINES[f"reach{n}"] = f"Запас на {n} " + plural(n, "круг.", "круга.", "кругов.")
    LINES[f"box{n}"] = LINES["box"] + f" Долить {n} " + plural(n, "литр.", "литра.", "литров.")
for n in range(1, 100):
    LINES[f"save{n}"] = f"Экономь {saving(n)} на круг."

# These state changes apply equally to litres and percentage points.
LINES.update(ecopre="Предварительно. Есть первый замер расхода.",
             ecorisk="Цель пока не подтверждена. Проверь остановку.",
             ecogood="Расход в пределах цели.",
             ecoover="Расход выше цели.",
             ecook="По расходу есть запас.")

LINES.update(paceeco="По прогнозу экономить быстрее.",
             pacepit="По прогнозу остановка быстрее.")

# Render individual fragments on demand. Never bake every time/lap pair.
LINES.update(finishsave="Экономь топливо.", finishok="Топлива до финиша хватит.")
for n in range(1, 201):
    laps = f"{n} " + plural(n, "круг.", "круга.", "кругов.")
    LINES[f"finish{n}"] = "Последний круг." if n == 1 else "До финиша " + laps
    LINES[f"estimate{n}"] = "До финиша примерно " + laps
for n in range(1, 1441):
    LINES[f"timeleft{n}"] = f"До конца гонки около {n} " + plural(n, "минуты.", "минут.", "минут.")

# A bounded, on-demand list. No race or telemetry text is injected into TTS.
LINES.update(runfaster="Последние три круга быстрее.",
             runslower="Последние три круга медленнее.",
             runsteady="Стабильный темп.",
             runspread="Темп неровный. Поработай над стабильностью.")
for n in range(5, 1801):
    minutes, seconds = divmod(n, 60)
    if minutes:
        value = {1: "минута", 2: "две минуты", 21: "двадцать одна минута",
                 22: "двадцать две минуты"}.get(minutes, f"{minutes} " + plural(minutes, "минута", "минуты", "минут"))
        if seconds:
            value += (" ноль " if seconds < 10 else " ") + str(seconds)
    else:
        value = f"{seconds} " + plural(seconds, "секунда", "секунды", "секунд")
    LINES[f"runpace{n}"] = "Темп заезда — " + value + "."
