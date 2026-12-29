"""One short, supported observation after the session, outside the driving queue."""
_ADVICE = {
    "line": ("Сравни траекторию с эталоном", "Порівняй траєкторію з еталоном", "Compare your line with the reference"),
    "brake": ("Сравни отпускание тормоза", "Порівняй відпускання гальма", "Compare your brake release"),
    "gas": ("Проверь момент начала разгона", "Перевір момент початку розгону", "Check when you start accelerating"),
    "full": ("Сравни переход на полный газ", "Порівняй перехід на повний газ", "Compare when you reach full throttle"),
    "pace": ("Проверь темп", "Перевір темп", "Check your pace"),
    "repeat": ("Повтори чистый круг", "Повтори чисте коло", "Repeat a clean lap"),
}


def phrase(report, lang):
    i = {"ru": 0, "uk": 1, "en": 2}[lang]
    if report.get("count", 0) < 3:
        return None
    for row in report.get("recommendations", []):
        code, n = row.get("code"), row.get("n")
        if code not in _ADVICE or row.get("history", 0) < 2:
            continue
        target = ""
        if isinstance(n, int) and n > 0:
            target = (" на участке ", " на ділянці ", " in section ")[i] + str(n)
        return (("Задача на следующую тренировку. ", "Завдання на наступне тренування. ",
                 "Next practice goal. ")[i] + _ADVICE[code][i] + target + ".")
    if "record" in report.get("achievements", []):
        return ("Новый личный рекорд на этой машине и трассе.",
                "Новий особистий рекорд на цьому авто й трасі.",
                "New personal best for this car and track.")[i]
    return None
