"""Rank observations after a lap. Never move live pedal cues or reaction times."""

from itertools import islice, takewhile
from math import isfinite
from statistics import median


LINES = {
    "apex": "Сохраняй скорость в апексе.",
    "early_lift": "Сверь точку сброса газа.",
    "brake_earlier": "Начни тормозить чуть раньше.",
    "brake_later": "Попробуй тормозить чуть позже.",
    "gas_earlier": "Начни разгон чуть раньше.",
    "gas_smooth": "Открывай газ плавнее.",
    "release_smooth": "Отпускай тормоз плавнее.",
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
# Two frame intervals at the coarsest supported comparison rate (20 Hz).
PEDAL_DIFF_MS = 100
PAD_FIELDS = ("release_ms", "rise_ms", "lifts", "overlap_ms", "delay_ms",
              "brake_m", "gas_m", "release_rate", "rise_rate")


def _number(x):
    return type(x) in (int, float) and isfinite(x)


def _usable(record):
    quality = record.get("quality", 1)
    return not record.get("reason") and _number(quality) and MIN_QUALITY <= quality <= 1


def _pad_diff(row):
    actual = (row.get("actual") or {}).get("pad") or {}
    ref = (row.get("ref") or {}).get("pad") or {}
    return {k: round(actual[k] - ref[k], 3)
            if _number(actual.get(k)) and _number(ref.get(k)) else None
            for k in PAD_FIELDS}


def _unstable(row, pad):
    """Only a reliable wheel observation can support a no-loss warning."""
    return (row["actual"].get("slip") is True and row["ref"].get("slip") is not True
            and (pad["lifts"] or 0) > 0)


def _signal(row):
    """A repeated loss or a confirmed unstable exit can support one goal."""
    a, r = row["actual"], row["ref"]
    pad = _pad_diff(row)
    unstable = _unstable(row, pad)
    if row["loss_ms"] <= 0:
        return "gas_smooth" if unstable else None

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
    if (pad["release_ms"] is not None and pad["release_ms"] < -PEDAL_DIFF_MS
            and slow is not None and slow < -SPEED_KMH and worse):
        causes.append("release_smooth")
    # engineer.advice treats another lift as a possible sign of unstable
    # acceleration. Do not tell the driver to get on the gas earlier then.
    lifted = a.get("lift") is True or ((a.get("pad") or {}).get("lifts") or 0) > 0
    if (gas is not None and gas > POINT_M and worse
            and a.get("slip") is not True and not lifted):
        causes.append("gas_earlier")
    rushed = pad["rise_ms"] is not None and pad["rise_ms"] < -PEDAL_DIFF_MS and worse
    if unstable or (a.get("slip") is True and (a.get("lift") is True or rushed)):
        causes.append("gas_smooth")
    return causes[0] if len(causes) == 1 else None


def _passes(history, row):
    """Newest first. Ignore straight segments and rejected or duplicate laps."""
    latest = history[-1]
    seen = set()
    for report in reversed(history):
        if any(report.get(k) != latest.get(k)
               for k in ("reference", "config", "mode", "sid", "input", "surface", "tyres")):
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
    if not passes or passes[0][0] is not row:
        return
    signals = [_signal(r) for r, _ in passes]
    code = signals[0]
    if not code:
        return
    row["confirmations"] = sum(1 for _ in takewhile(lambda s: s == code, signals))
    if row["confirmations"] < PASSES:
        return
    recent = [r for r, _ in passes[:PASSES]]
    loss = median(r["loss_ms"] for r in recent)
    if loss < MIN_LOSS_MS or any(r["loss_ms"] <= 0 for r in recent):
        if code != "gas_smooth" or not all(_unstable(r, _pad_diff(r)) for r in recent):
            return
    # Give the driver time to consolidate a successful correction.
    previous = recent[1]
    if previous.get("code") == code and previous["loss_ms"] - row["loss_ms"] >= IMPROVED_MS:
        return
    target = None
    if code in ("brake_earlier", "brake_later", "gas_earlier"):
        field = "gas_m" if code == "gas_earlier" else "brake_m"
        points = [r["actual"][field] for r in recent]
        refs = [r["ref"][field] for r in recent]
        if max(points) - min(points) <= STABLE_M and max(refs) - min(refs) <= STABLE_M:
            target = round(refs[0])
        elif code == "brake_later":
            return  # The margin before the apex isn't repeatable.
    quality = min(q for _, q in passes[:PASSES])
    # Instability without a time loss stays behind measurable time losses.
    score = max(0, loss) * (signals.count(code) / len(signals)) * quality
    return score, code, target


def _practice_signal(row):
    if row["loss_ms"] <= 0:
        return None
    code = _signal(row)
    if code:
        return code
    a, b = row["actual"], row["ref"]
    lift_a, lift_b = ((record.get("pad") or {}).get("lift_m") for record in (a, b))
    if _number(lift_a) and _number(lift_b) and lift_a < lift_b - POINT_M:
        return "early_lift"
    # A low minimum alone does not locate it at the apex.
    if (all(_number(record.get(key)) for record in (a, b) for key in ("min_m", "min_kmh"))
            and abs(a["min_m"]-b["min_m"]) <= POINT_M
            and a["min_kmh"] < b["min_kmh"] - SPEED_KMH):
        return "apex"


def _practice(history):
    """Compare only matching sections, including the following exit interval."""
    latest = history[-1]
    best, score = None, 0
    if not _usable(latest):
        return None
    following = {}
    for report in history:
        for left, right in zip(report["rows"], report["rows"][1:]):
            if _usable(right) and _number(right.get("ms")):
                following[id(left)] = right["ms"]
    for row in latest["rows"]:
        if row.get("kind") != "corner" or not row.get("n"):
            continue
        rows = [r for r, _ in islice(_passes(history, row), WINDOW)
                if _number(r.get("ms")) and r["ms"] > 0]
        if len(rows) < PASSES or rows[0] is not row:
            continue
        loss = median(r["loss_ms"] for r in rows)
        spread = median(abs(r["loss_ms"]-loss) for r in rows)
        pairs = [r["ms"]+following[id(r)] for r in rows if id(r) in following]
        stats = row["practice_stats"] = dict(median_ms=loss, spread_ms=spread,
            before_ms=median(r["ms"] for r in rows), pair_ms=median(pairs) if len(pairs)>=PASSES else None,
            count=len(rows))
        code = _practice_signal(row)
        if not code or any(_practice_signal(r) != code for r in rows[:PASSES]):
            continue
        if code in ("brake_later", "gas_earlier") and row.get("code") != code:
            continue
        robust = loss - spread
        if robust <= score:
            continue
        score = robust
        gear = row["ref"].get("entry_gear")
        speed = row["ref"].get("entry_kmh")
        if type(gear) is not int or not 1 <= gear <= 10 or not _number(speed) or speed <= 0:
            gear = speed = None
        best = dict(stats, n=row["n"], code=code, advice=LINES[code], gear=gear, speed=speed,
                    lid=latest.get("lid"), source=row.get("source"))
    return best


def advise(history):
    """Annotate only the newest report. Return up to two rows in voice order."""
    if not history:
        return []
    latest = history[-1]
    ranked = []
    for row in latest["rows"]:
        for key in ("code", "advice", "target_m"):
            row.pop(key, None)
        row["confirmations"] = 0
        if row.get("n"):
            row["pad_diff"] = _pad_diff(row)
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
    latest["practice"] = _practice(history)
    return selected
