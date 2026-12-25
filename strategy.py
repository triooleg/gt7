from statistics import median
from math import dist


def target_speed(speeds):
    if len(speeds) < 3 or max(speeds) - min(speeds) > 5:
        return None
    return round(median(speeds))


def line_tip(offsets, verified):
    if not verified or len(offsets) < 3:
        return None
    if min(offsets) > 1.2:
        return "На входе держись левее"
    if max(offsets) < -1.2:
        return "На входе держись правее"


def tyre_tip(remaining, pace):
    if (
        remaining
        and len(remaining) == 4
        and all(0 <= v <= 100 for v in remaining)
        and min(remaining) <= 20
    ):
        wheel = ("Передняя левая", "Передняя правая", "Задняя левая", "Задняя правая")[
            remaining.index(min(remaining))
        ]
        return f"{wheel}. Остаток в процентах: {round(min(remaining))}"
    if len(pace) >= 6 and median(pace[-3:]) - median(pace[-6:-3]) > 0.6:
        return "Темп упал. Проверь шины"


def pit_window(laps, fuel, rate, capacity, reserve, profile):
    """One-stop forecast, at lap start. Stops counted at end of lap k."""
    if not rate or not 0 < fuel <= capacity or laps <= 1:
        return None
    accessible = int(max(0, fuel - reserve) / rate)
    if not accessible:
        return dict(warning="Проверь запас до боксов")
    if accessible >= laps and not profile.get("mandatory"):
        return None
    options = []
    for k in range(1, min(laps - 1, accessible) + 1):
        goal = (laps - k) * rate + reserve
        if goal > capacity:
            continue
        add = max(0, goal - (fuel - k * rate))
        # No lap time estimate unless explicitly supplied.
        times = profile.get("scenarios", {})
        score = times.get(str(k))
        options.append((score, k, add, goal))
    if not options:
        return dict(warning="Потребуется несколько остановок")
    ranked = all(o[0] is not None for o in options)
    best = min(options) if ranked else options[-1]
    if (
        ranked
        and len(options) > 1
        and sorted(options)[1][0] - best[0] <= profile.get("uncertainty", 1)
    ):
        return dict(warning="Несколько вариантов остановки близки по времени")
    score, k, add, goal = best
    return dict(in_laps=k, add=round(add, 2), target=round(goal, 2), ranked=ranked)


def crossing(reference, s):
    # Bounded 3D projection with fractional time and along-track position.
    a, b, p = reference
    v = [x - y for x, y in zip(b["pos"], a["pos"])]
    w = [x - y for x, y in zip(p["pos"], a["pos"])]
    u = min(1, max(0, sum(x * y for x, y in zip(w, v)) / (sum(x * x for x in v) or 1)))
    t = a["t"] + u * (b["t"] - a["t"])
    pos = [x + u * y for x, y in zip(a["pos"], v)]
    offset = (v[0] * w[2] - v[2] * w[0]) / max(0.01, (v[0] ** 2 + v[2] ** 2) ** 0.5)
    return (
        dist(pos, p["pos"]),
        a["s"] + u * (b["s"] - a["s"]),
        round((p["t"] - t) * 1000),
        offset,
    )
