"""Rank observations after a lap. Never move live pedal cues or reaction times."""

from itertools import islice
from math import isfinite
from statistics import median


LINES = {
    "brake_earlier": "Начни тормозить чуть раньше.",
    "brake_later": "Попробуй тормозить чуть позже.",
    "gas_earlier": "Начни разгон чуть раньше.",
    "gas_smooth": "Открывай газ плавнее.",
}

# Same three-pass floor, loss, distance and speed thresholds as engineer.advice.
PASSES = 3
WINDOW = 5
MIN_LOSS_MS = 150
POINT_M = 5
SPEED_KMH = 2
MIN_QUALITY = .6
STABLE_M = 3
IMPROVED_MS = 50


def _number(x):
    return type(x) in (int, float) and isfinite(x)


def _usable(record):
    quality = record.get("quality", 1)
    return not record.get("reason") and _number(quality) and MIN_QUALITY <= quality <= 1


def _signal(row):
    """Keep only one unambiguous cause for a pass that actually lost time."""
    if row["loss_ms"] <= 0:
        return None
    a, r = row["actual"], row["ref"]

    def diff(key):
        x, y = a.get(key), r.get(key)
        return x - y if _number(x) and _number(y) else None

    brake, gas = diff("brake_m"), diff("gas_m")
    slow, exit_speed, apex = diff("min_kmh"), diff("exit_kmh"), diff("apex_ms")
    worse = exit_speed is not None and exit_speed < -SPEED_KMH
    causes = []
    if brake is not None and brake > POINT_M and slow is not None and slow < -SPEED_KMH and worse:
        causes.append("brake_earlier")
    if (brake is not None and brake < -POINT_M and apex is not None and apex > 0
            and exit_speed is not None and exit_speed <= 0):
        causes.append("brake_later")
    # engineer.advice treats another lift as a possible sign of unstable
    # acceleration. Do not tell the driver to get on the gas earlier then.
    if (gas is not None and gas > POINT_M and worse
            and a.get("slip") is not True and a.get("lift") is not True):
        causes.append("gas_earlier")
    if a.get("lift") is True and a.get("slip") is True:
        causes.append("gas_smooth")
    return causes[0] if len(causes) == 1 else None


def _passes(history, row):
    """Newest first. Ignore straight segments and rejected or duplicate laps."""
    latest = history[-1]
    seen = set()
    for report in reversed(history):
        if any(report.get(k) != latest.get(k) for k in ("reference", "config", "mode", "sid")):
            break
        lid = report.get("lid")
        if lid is not None:
            if lid in seen:
                continue
            seen.add(lid)
        if not _usable(report):
            continue
        match = next((r for r in report["rows"] if r.get("n") == row["n"]), None)
        if not match or not _usable(match):
            continue
        if any(match.get(k) != row.get(k) for k in ("source", "kind", "start_m", "end_m")):
            break
        if _number(match.get("loss_ms")) and match.get("actual") and match.get("ref"):
            yield match, min(match.get("quality", 1), report.get("quality", 1))


def _goal(history, row):
    passes = list(islice(_passes(history, row), WINDOW))
    if len(passes) < PASSES or passes[0][0] is not row:
        return
    signals = [_signal(r) for r, _ in passes]
    code = signals[0]
    if not code or any(s != code for s in signals[:PASSES]):
        return
    recent = [r for r, _ in passes[:PASSES]]
    loss = median(r["loss_ms"] for r in recent)
    if loss < MIN_LOSS_MS:
        return
    # Give the driver time to consolidate a successful correction.
    previous = recent[1]
    if previous.get("code") == code and previous["loss_ms"] - row["loss_ms"] >= IMPROVED_MS:
        return
    target = None
    if code != "gas_smooth":
        field = "gas_m" if code == "gas_earlier" else "brake_m"
        points = [r["actual"][field] for r in recent]
        refs = [r["ref"][field] for r in recent]
        if max(points) - min(points) <= STABLE_M and max(refs) - min(refs) <= STABLE_M:
            target = round(refs[0])
        elif code == "brake_later":
            return  # The margin before the apex isn't repeatable.
    quality = min(q for _, q in passes[:PASSES])
    score = loss * (signals.count(code) / len(signals)) * quality
    return score, code, target


def advise(history):
    """Annotate only the newest report. Return up to two rows in voice order."""
    if not history:
        return []
    latest = history[-1]
    ranked = []
    for row in latest["rows"]:
        for key in ("code", "advice", "target_m"):
            row.pop(key, None)
        if not row.get("n") or not _usable(latest) or not _usable(row):
            continue
        goal = _goal(history, row)
        if goal:
            score, code, target = goal
            ranked.append((score, row, code, target))
    selected = []
    for _, row, code, target in sorted(ranked, key=lambda item: -item[0])[:2]:
        row.update(code=code, advice=LINES[code])
        if target is not None:
            row["target_m"] = target
            row["advice"] += f" Ориентир по эталону — {target} м от старта."
        selected.append(row)
    return selected
