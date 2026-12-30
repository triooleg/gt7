"""English race radio. Translate only the local, allowlisted GT7 vocabulary."""
import re


_LINES = {
    "Последние три круга быстрее": "Last three laps faster",
    "Последние три круга медленнее": "Last three laps slower",
    "Стабильный темп": "Consistent pace",
    "Темп неровный": "Uneven pace",
    "Поработай над стабильностью": "Work on consistency",
    "Последний круг": "Final lap",
    "Топлива до финиша хватит": "Enough fuel to finish",
    "По прогнозу экономить быстрее": "Saving fuel should be faster",
    "По прогнозу остановка быстрее": "Pitting should be faster",
    "Предварительно": "Early estimate",
    "Есть первый замер расхода": "First fuel reading recorded",
    "Цель пока не подтверждена": "Target not confirmed yet",
    "Проверь остановку": "Check your pit stop",
    "Расход в пределах цели": "Fuel use on target",
    "Расход выше цели": "Fuel use above target",
    "По расходу есть запас": "Fuel to spare",
    "Короткое торможение": "Short braking zone",
    "Длинное торможение": "Long braking zone",
    "Лёгкое торможение": "Light braking",
    "Сохраняй скорость в апексе": "Carry speed through the apex",
    "Сверь точку сброса газа": "Check your lift point",
    "Плавный разгон": "Smooth acceleration",
    "Начни тормозить чуть раньше": "Brake a little earlier",
    "Попробуй тормозить чуть позже": "Try braking a little later",
    "Начни разгон чуть раньше": "Accelerate a little earlier",
    "Отпускай тормоз плавнее": "Release the brake more smoothly",
    "Сохрани скорость на выходе": "Carry speed on exit",
    "Начни отпускать тормоз чуть раньше": "Start releasing the brake earlier",
    "На выходе чуть левее": "Move left on exit",
    "На выходе чуть правее": "Move right on exit",
    "В апексе чуть левее": "Move left at the apex",
    "В апексе чуть правее": "Move right at the apex",
    "Открывай газ плавнее": "Ease onto the throttle",
    "Топливо на исходе": "Low fuel",
    "Перегрев": "Overheating",
    "Перегрев всех шин": "All four tires overheating",
    "Проверь шины на ближайшем пит-стопе": "Check the tires at the next stop",
    "Связь проверена": "Radio check",
    "Гоночный инженер на связи": "Race engineer online",
    "Связь": "Radio",
    "Тормози": "Brake",
    "Притормози": "Brake lightly",
    "Отпускай тормоз": "Release the brake",
    "Отпускай": "Release",
    "Газ": "Throttle",
    "Плавно газ": "Ease on",
    "Полный газ": "Full throttle",
    "Сбрось газ": "Lift",
    "Участок быстрее": "Faster sector",
    "Проиграл больше девяти секунд": "Lost over nine seconds",
    "Выиграл больше девяти секунд": "Gained over nine seconds",
    "Участок медленнее": "Slower sector",
    "В темпе": "On pace",
    "Темп эталона": "Reference pace",
    "Правый": "Right",
    "Левый": "Left",
    "В следующий раз": "Next time",
    "Тормози чуть раньше": "Brake a little earlier",
    "Попробуй тормозить чуть раньше": "Try braking a little earlier",
    "Добавляй газ плавнее": "Ease onto the throttle",
    "Начинай добавлять газ чуть раньше": "Get on the throttle a little earlier",
    "Попробуй плавнее отпускать тормоз": "Try releasing the brake more smoothly",
    "Попробуй чуть раньше добавлять газ": "Try getting on the throttle earlier",
    "Торможение раньше эталона": "Braking earlier than reference",
    "Торможение позже эталона": "Braking later than reference",
    "Газ открыт позже эталона": "Later on the throttle than reference",
    "Газ открыт раньше эталона": "Earlier on the throttle than reference",
    "На входе держись левее": "Stay left on entry",
    "На входе держись правее": "Stay right on entry",
    "Выиграли позицию": "Gained a place",
    "Позиции меняются": "Positions changing",
    "Лидируем": "You are leading",
    "Без риска до финиша": "Bring it home safely",
    "Приоритет выходу": "Prioritize the exit",
    "Потеряли позицию": "Lost a place",
    "Финиш": "Finish",
    "Гонка завершена": "Race over",
    "Это твой лучший круг": "Your best lap",
    "Это твой худший круг": "Your slowest lap",
    "Топливо": "Fuel",
    "По расчёту до финиша хватит": "Enough to finish at this rate",
    "До финиша с резервом не хватит": "Not enough fuel to finish with reserve",
    "Планируй заправку через два круга": "Plan to refuel in two laps",
    "Возможен износ шин": "Possible tire wear",
    "Планируй заправку на следующем круге": "Plan to refuel next lap",
    "Запас меньше круга": "Less than one lap left",
    "Экономь топливо": "Save fuel",
    "В боксы на этом круге": "Box this lap",
    "Боксы на следующем круге": "Box next lap",
    "Потребуется несколько остановок": "Multiple stops needed",
    "За круг уровень не изменился": "No change in fuel level this lap",
    "Проверь запас топлива": "Check fuel level",
    "Пит-стоп": "Pit stop",
    "Пит-стоп завершён": "Pit stop complete",
    "Заправку определить не удалось": "Fuel added unknown",
    "Без дозаправки": "No fuel added",
    "Похоже, сменили все четыре шины": "All four tires appear to have been changed",
    "Смена шин не подтверждена": "Tire change unconfirmed",
    "Темп упал": "Pace dropped",
    "Спереди меньше сцепления": "Less front grip",
    "Сзади меньше сцепления": "Less rear grip",
    "Тормози раньше": "Brake earlier",
    "Планируй замену шин на ближайшем пит-стопе": "Plan to change tires at the next stop",
    "Сцепление падает": "Grip is dropping",
    "Проверь шины": "Check tires",
    "Подготовь замену на ближайшем пит-стопе": "Prepare new tires for the next stop",
    "Передняя левая": "Front left",
    "Передняя правая": "Front right",
    "Задняя левая": "Rear left",
    "Задняя правая": "Rear right",
    "По твоей оценке скоро дождь": "Rain expected based on your report",
    "Проверь радар": "Check the radar",
    "Время по радару вышло": "Radar estimate has expired",
    "Проверь влажность трассы": "Check track conditions",
    "Сухо": "Dry",
    "Используй разрешённые сухие шины": "Use permitted dry tires",
    "Сыро": "Damp",
    "Готовь промежуточные шины": "Get intermediates ready",
    "Мокро": "Wet",
    "Рекомендую промежуточные шины": "Recommend intermediates",
    "Много воды": "Standing water",
    "Рекомендую дождевые шины": "Recommend full wets",
    "Четвёртый из двенадцати": "Lap four of twelve",
    "Третий правый": "Third right",
    "Пятый правый": "Fifth right",
    "После второго поребрика плавно на газ": "Ease onto the throttle after the second curb",
    "Темп упал на семь десятых": "Pace dropped by seven tenths",
    "Добавь четыре литра": "Add four liters",
    "До двадцати двух": "Up to twenty two",
}

_PREFIX = {
    "Зона": "Zone",
    "Правый": "Right",
    "Левый": "Left",
    "Вход": "Entry",
    "На лучшем вход": "Best lap entry speed",
    "На эталоне перед торможением": "Reference speed before braking",
    "На эталоне вход около": "Reference entry speed about",
    "Цель на входе —": "Target entry speed",
    "Место": "Position",
    "Круг": "Lap",
    "Скорость": "Speed",
    "Передача": "Gear",
    "Остаток в процентах:": "Fuel remaining in percent",
    "До финиша с резервом не хватает литров:": "Liters short of finishing with reserve",
}

_LINES.update({
    "Несколько вариантов остановки близки по времени": "Several pit strategies are close on time",
    "Старт": "Starting grid", "Передача R": "Reverse", "Передача N": "Neutral",
    "Передача —": "Gear unknown", "Ровно с эталоном": "Matched the reference",
    "Разбор круга": "Lap review", "Недостаточно данных": "Not enough data",
    "Недостаточно данных для сравнения": "Not enough data to compare",
    "Не удалось сопоставить повороты": "Could not match the corners",
    "Проедь ещё два чистых круга": "Complete two more clean laps",
    "Проедь ещё один чистый круг": "Complete one more clean lap",
    "План выполнен": "Training complete", "Цель достигнута": "Target reached",
    "Без изменений": "No change", "Прогноз круга": "Predicted lap time",
    "План без остановок": "No stop strategy", "Выбран вариант пилота": "Driver strategy selected",
    "Преимущество по времени не подтверждено": "Time advantage not confirmed",
    "У плана минимальное расчётное время в своём сценарии": "Fastest predicted strategy for this scenario",
    "Пока нет чистого круга": "No clean lap yet", "Топлива или кругов до финиша": "Fuel level or laps to the finish",
    "Топлива или кругов на баке": "Fuel level or laps of fuel",
    "Нужно три сопоставимых круга": "I need three comparable laps",
    "Последние три круга медленнее": "Last three laps slower",
    "Последние три круга быстрее": "Last three laps faster",
    "Устойчивого изменения пока не видно": "No clear trend yet",
    "Разница меньше пяти сотых": "Difference under five hundredths",
    "Упражнение остановлено": "Exercise stopped",
    "По расчёту топлива хватит до финиша": "Fuel should last to the finish",
    "По расчёту топлива до финиша не хватит": "Not enough fuel to finish at this rate",
    "Нет подтверждённых данных": "No confirmed data", "Уточни вопрос": "Please repeat the question",
})
_PREFIX.update({"Поворот": "Turn", "Дальше Поворот": "Next turn", "Заданий пройдено": "Tasks completed",
                "Позиция": "Position", "Больше всего потеряно в зоне": "Biggest loss in zone",
                "По плану в боксы на круге": "Scheduled stop on lap"})
_ACTION = {"Выиграл": "Gained", "Выигрываем": "Gaining", "Выигрыш": "Gain",
           "Проиграл": "Lost", "Потерял": "Lost", "Проигрываем": "Losing", "Потеря": "Loss",
           "Поворот за": "Corner time", "Темп упал на": "Slower by",
           "Темп упал примерно на": "Slower by about", "Плюс": "Plus", "Минус": "Minus",
           "До цели": "Still to gain", "Цель — отыграть": "Target gain"}
_NUM = {"одна": "1", "одну": "1", "две": "2", "двадцать одну": "21", "двадцать две": "22",
        "три": "3", "четыре": "4", "пять": "5", "шесть": "6", "семь": "7", "восемь": "8", "девять": "9"}


def units(n, noun):
    return f"{n} {noun}" + ("" if str(n) == "1" else "s")


def sentence(s):
    if m := re.fullmatch(r"Темп заезда — (.+?)(?: (?:ноль )?([0-9]+))?", s):
        minutes = {"минута": 1, "две минуты": 2, "двадцать одна минута": 21, "двадцать две минуты": 22}
        count = minutes.get(m[1], m[1].split()[0])
        value = units(str(count), "minute" if "минут" in m[1] else "second")
        return "Race pace, " + value + ((" " + units(m[2], "second")) if m[2] else "")
    if s in _LINES:
        return _LINES[s]
    if m := re.fullmatch(r"До финиша (примерно )?(\d+) круг(?:а|ов)?", s):
        return ("About " if m[1] else "") + units(m[2], "lap") + " to go"
    if m := re.fullmatch(r"До конца гонки около (\d+) минуты?", s):
        return "About " + units(m[1], "minute") + " remaining"
    if re.fullmatch(r"\d+, (?:ноль ){0,2}\d+", s):
        whole, fraction = s.split(", ")
        return whole + " point " + " ".join(fraction.replace("ноль ", "0"))
    if not re.search("[а-яА-ЯёЁ]", s):
        return s
    head, _, tail = s.rpartition(" ")
    if tail.isdecimal() and head.rstrip(",") in _PREFIX:
        return _PREFIX[head.rstrip(",")] + " " + tail
    if m := re.fullmatch(r"(Стартовая позиция|Круг) (\d+) из (\d+)", s):
        return ("Starting position " if m[1].startswith("Старт") else "Lap ") + m[2] + " of " + m[3]
    if m := re.fullmatch(r"Скорость на входе (\d+), эталон (\d+)", s):
        return f"Entry speed {m[1]}, reference {m[2]}"
    if m := re.fullmatch(r"(Газ|Торможение) на (\d+) метр(?:а|ов)? (раньше|позже)", s):
        return ("Throttle " if m[1] == "Газ" else "Braking ") + units(m[2], "meter") + (
            " earlier" if m[3] == "раньше" else " later")
    if m := re.fullmatch(r"(Выиграл|Потерял) (?:(\d+) )?позици(?:ю|и|й)", s):
        return _ACTION[m[1]] + " " + units(m[2] or "1", "place")
    if m := re.fullmatch(r"(?:(Лучший|Худший) — )?(?:(минута|две минуты|\d+ минуты?) )?(\d+), ((?:ноль ){0,2}\d+)", s):
        label = {"Лучший": "Best lap, ", "Худший": "Slowest lap, ", None: ""}[m[1]]
        minutes = m[2] and m[2].split()[0]
        prefix = units(_NUM.get(minutes, "1" if minutes == "минута" else minutes), "minute") + " " if minutes else ""
        return label + prefix + m[3] + " point " + " ".join(m[4].replace("ноль ", "0"))
    if m := re.fullmatch(r"Время (\d+) (?:и (\d)|ровно)", s):
        return "Time " + (m[1] + " point " + m[2] if m[2] else m[1])
    # Standalone lap deltas are integer tenths, including values above nine.
    # Compound times such as "2 и 5 десятых" already have whole seconds.
    if m := re.fullmatch(r"(.+?) (\d+) десятых(?: секунды)?", s):
        if m[1] in _ACTION:
            whole, fraction = divmod(int(m[2]), 10)
            value = f"{whole} point {fraction}" if fraction else whole
            return _ACTION[m[1]] + " " + units(value, "second")
    s = re.sub(r"(?<!\d)(?:(\d+) и )?(одну|одна|две|три|четыре|пять|шесть|семь|восемь|девять|[1-9]) десят(?:ую|ая|ых)",
               lambda m: (m[1] or "0") + " point " + _NUM.get(m[2], m[2]), s)
    if m := re.fullmatch(r"(.+?) (двадцать одну|двадцать две|одну|две|\d+(?: point \d)?)(?: (милли)?секунд[ауы]?)?", s):
        if m[1] in _ACTION:
            return _ACTION[m[1]] + " " + units(_NUM.get(m[2], m[2]), "millisecond" if m[3] else "second")
    if m := re.fullmatch(r"(Запас на|Планируй замену шин примерно через|Проверь шины через) (\d+) круг(?:а|ов)?", s):
        return {"Запас на": "Fuel for ", "Проверь шины через": "Check tires in ",
                "Планируй замену шин примерно через": "Change tires in about "}[m[1]] + units(m[2], "lap")
    if m := re.fullmatch(r"(\d+|две) минут[аы]? (.+)", s):
        return units(_NUM.get(m[1], m[1]), "minute") + " " + m[2] + " seconds"
    if m := re.fullmatch(r"(.+?) (\d+(?: point \d)?)(?: градусов)?", s):
        fmt = {
               "Медиана круга в секундах": "Median lap in seconds, {}",
               "На прошлом круге выигрыш в секундах": "Last lap faster by {} seconds",
               "На прошлом круге отставание в секундах": "Last lap behind your best by {} seconds",
               "Выигрыш на участке в секундах": "You gained {} seconds in that section",
               "Потеря на участке в секундах": "You lost {} seconds in that section",
               "Время участка в секундах": "Section time in seconds, {}",
               "Эталонная скорость входа": "Reference entry speed, {}",
               "Газ позже эталона, разница в метрах": "Throttle {} meters later than reference",
               "Газ раньше эталона, разница в метрах": "Throttle {} meters earlier than reference",
               "Торможение позже эталона, разница в метрах": "Braking {} meters later than reference",
               "Торможение раньше эталона, разница в метрах": "Braking {} meters earlier than reference",
               "Три проезда через поворот": "Three passes through turn {}",
               "Осталось проездов": "Passes left, {}",
               "После трёх проездов выигрыш в секундах": "After three passes you gained {} seconds",
               "После трёх проездов потеря в секундах": "After three passes you lost {} seconds",
               "Расход за круг в процентах бака": "Fuel use per lap, {} percent",
               "Запас в кругах примерно": "About {} laps left", "Прошлый круг в секундах": "Last lap, {} seconds",
               "Лучший круг в секундах": "Best lap, {} seconds", "Отставание в секундах": "{} seconds behind",
               "Выигрыш в секундах": "{} seconds ahead", "Максимум на шинах": "Peak tire temperature {} degrees"}
        if m[1] in fmt:
            return fmt[m[1]].format(m[2])
    if m := re.fullmatch(r"До (.+?) (литр\w*|процент\w* бака), добавить (.+)", s):
        return f"Fill to {m[1]} " + ("liters" if m[2].startswith("литр") else "percent") + ", add " + m[3]
    if m := re.fullmatch(r"(?:(.+?) )?(\d+(?: point \d)?|меньше одной десятой) (литр\w*|процент\w*)(?: бака)?( на круг)?", s):
        prefix = {None: "", "За круг примерно": "Per lap, about ", "За круг около": "Per lap, about ",
                  "Добавили": "Added ", "В баке": "Fuel level ", "Добавить": "Add ", "Долить": "Add ",
                  "Заправить до": "Fill to ", "Заправь до отметки": "Fill to ", "Цель на круг": "Target per lap ",
                  "Экономь": "Save ", "С резервом не хватает": "Short of reserve by "}
        n = "less than one tenth" if m[2].startswith("меньше") else m[2]
        value = units(n, "liter") if m[3].startswith("литр") else n + " percent"
        if m[1] in prefix:
            return prefix[m[1]] + value + (" per lap" if m[4] else "")
    if re.fullmatch(r"\d+ point \d", s):
        return s
    raise ValueError("Unsupported English radio phrase")


def translate(text):
    parts = re.split(r"([.!?]\s*)", text)
    parts[::2] = [sentence(s.strip()) for s in parts[::2]]
    return "".join(parts)
