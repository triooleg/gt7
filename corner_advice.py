"""Rank observations after a lap. Never move live pedal cues or reaction times."""

from contextlib import closing
from itertools import islice, takewhile
import json
from math import isfinite
from pathlib import Path
import sqlite3
from statistics import median


LINES = {
    "apex": "Сохраняй скорость в апексе.",
    "early_lift": "Сверь точку сброса газа.",
    "brake_earlier": "Начни тормозить чуть раньше.",
    "brake_later": "Попробуй тормозить чуть позже.",
    "gas_earlier": "Начни разгон чуть раньше.",
    "gas_smooth": "Открывай газ плавнее.",
    "release_smooth": "Отпускай тормоз плавнее.",
    "exit_focus": "Сохрани скорость на выходе.",
    "release_earlier": "Начни отпускать тормоз чуть раньше.",
    "line_entry_left": "На входе держись левее.",
    "line_entry_right": "На входе держись правее.",
    "line_exit_left": "На выходе чуть левее.",
    "line_exit_right": "На выходе чуть правее.",
    "line_left": "В апексе чуть левее.",
    "line_right": "В апексе чуть правее.",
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
              "brake_m", "gas_m", "release_rate", "rise_rate", "taper_m", "release_m")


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


def _deltas(row):
    """Signed observations only. Missing telemetry isn't a zero difference."""
    actual, ref = row.get("actual") or {}, row.get("ref") or {}
    return {key: round(actual[key] - ref[key], 2)
            for key in ("brake_m", "gas_m", "entry_kmh", "min_kmh", "exit_kmh",
                        "apex_ms", "offset_m")
            if _number(actual.get(key)) and _number(ref.get(key))}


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
    elif (brake is not None and abs(brake) <= POINT_M and worse
          and slow is not None and slow < -SPEED_KMH
          and (pad["taper_m"] or 0) > POINT_M and (pad["release_m"] or 0) > POINT_M
          and a.get("slip") is not True and not a.get("lift")):
        causes.append("release_earlier")
    # engineer.advice treats another lift as a possible sign of unstable
    # acceleration. Do not tell the driver to get on the gas earlier then.
    lifted = a.get("lift") is True or ((a.get("pad") or {}).get("lifts") or 0) > 0
    if (gas is not None and gas > POINT_M and worse
            and a.get("slip") is not True and not lifted):
        causes.append("gas_earlier")
    rushed = pad["rise_ms"] is not None and pad["rise_ms"] < -PEDAL_DIFF_MS and worse
    if unstable or (a.get("slip") is True and (a.get("lift") is True or rushed)):
        causes.append("gas_smooth")
    # Match strategy.line_tip and optimal._trace: positive is right of reference.
    # Never guess free asphalt from GPS or suggest moving in traffic.
    if (not causes and worse and row.get("kind") == "corner"
            and not a.get("slip") and not lifted and row.get("quality", 0) >= .8):
        choices = []
        for field, phase in (("entry_line_m", "entry_"), ("line_m", ""), ("exit_line_m", "exit_")):
            if not all(isinstance(x.get(field), list) and len(x[field]) == 3
                       and all(_number(v) for v in x[field]) for x in (a, r)):
                continue
            offsets = [x-y for x, y in zip(a[field], r[field])]
            if max(map(abs, offsets)) > 3:
                return None
            if min(offsets) > 1.2:
                choices.append(phase+"left")
            elif max(offsets) < -1.2:
                choices.append(phase+"right")
        # Prioritise the earliest confirmed deviation. Never combine opposite corrections.
        if choices and len({c.split("_")[-1] for c in choices}) == 1:
            return "line_"+choices[0]
    return causes[0] if len(causes) == 1 else None


def _passes(history, row):
    """Newest first. Ignore straight segments and rejected or duplicate laps."""
    latest = history[-1]
    seen = set()
    for report in reversed(history):
        if (report.get("sid") != latest.get("sid") and not report.get("_verified_memory")):
            break
        if any(report.get(k) != latest.get(k)
               for k in ("car", "trackId", "reference", "config", "mode", "input", "surface", "tyres")):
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
        # Never train away a deliberate local sacrifice on a winning run.
        if "chain_first" in row and (match.get("chain_first") != row["chain_first"]
                or match.get("chain_last") != row["chain_last"]
                or not _number(match.get("chain_loss_ms")) or match["chain_loss_ms"] < MIN_LOSS_MS):
            break
        if any(match.get(k) != row.get(k) for k in ("source", "kind", "start_m", "end_m")):
            break
        if _number(match.get("loss_ms")) and match.get("actual") and match.get("ref"):
            yield match, min(match.get("quality", 1), report.get("quality", 1))


def _exits(history):
    """A straight may span the boundary of two ideal sections. Stop at a bend."""
    results = {}
    for report in history:
        if not _usable(report):
            continue
        rows = report["rows"]
        for i, row in enumerate(rows):
            if (row.get("kind") != "corner" or not _usable(row)
                    or not all(_number(row.get(k)) for k in ("end_m", "ms", "loss_ms"))):
                continue
            end, elapsed, loss = row["end_m"], row["ms"], row["loss_ms"]
            for following in rows[i+1:]:
                if following.get("kind") != "straight":
                    break
                if (not _usable(following) or following.get("start_m") != end
                        or not all(_number(following.get(k)) for k in ("end_m", "ms", "loss_ms"))
                        or following["end_m"] <= end or following["ms"] <= 0):
                    end = None
                    break
                elapsed += following["ms"]
                loss += following["loss_ms"]
                end = following["end_m"]
            if end is not None and end > row["end_m"]:
                results[id(row)] = (elapsed, loss, end)
    return results


def _combined(rows, exits):
    pairs = [exits.get(id(r)) for r in rows]
    if all(pairs) and len({p[2] for p in pairs}) == 1:
        return [p[1] for p in pairs]


def _goal(history, row, exits):
    passes = list(islice(_passes(history, row), WINDOW))
    if not passes or passes[0][0] is not row:
        return
    signals = [_signal(r) for r, _ in passes]
    code = signals[0]
    recent = [r for r, _ in passes[:PASSES]]
    combined = _combined(recent, exits)
    if not code and combined and len(recent) == PASSES:
        # A small corner gain can precede a much larger straight loss.
        # Do not infer a specific action from speed alone.
        if (not any(signals[:PASSES]) and min(combined) > 0
                and median(combined) >= MIN_LOSS_MS
                and all(_deltas(r).get("exit_kmh", 0) < -SPEED_KMH for r in recent)):
            row["confirmations"] = PASSES
            return median(combined)*min(q for _, q in passes[:PASSES]), "exit_focus", None
    if not code:
        return
    row["confirmations"] = sum(1 for _ in takewhile(lambda s: s == code, signals))
    if row["confirmations"] < PASSES:
        return
    loss = median(combined or [r["loss_ms"] for r in recent])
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


def _practice(history, exits):
    """Compare only matching sections, including the following exit interval."""
    latest = history[-1]
    best, score = None, 0
    if not _usable(latest):
        return None
    for row in latest["rows"]:
        if row.get("kind") != "corner" or not row.get("n"):
            continue
        rows = [r for r, _ in islice(_passes(history, row), WINDOW)
                if _number(r.get("ms")) and r["ms"] > 0]
        if len(rows) < PASSES or rows[0] is not row:
            continue
        loss = median(r["loss_ms"] for r in rows)
        spread = median(abs(r["loss_ms"]-loss) for r in rows)
        combined = _combined(rows[:PASSES], exits)
        pairs = [exits[id(r)][0] for r in rows[:PASSES]] if combined else []
        center = median(combined) if combined else loss
        variation = median(abs(x-center) for x in combined) if combined else spread
        stats = row["practice_stats"] = dict(median_ms=loss, spread_ms=spread,
            before_ms=median(r["ms"] for r in rows), pair_ms=median(pairs) if len(pairs)>=PASSES else None,
            metric_loss_ms=center, metric_spread_ms=variation,
            count=len(rows))
        code = "exit_focus" if row.get("code") == "exit_focus" else _practice_signal(row)
        if not code or (code != "exit_focus" and any(_practice_signal(r) != code for r in rows[:PASSES])):
            continue
        if (code in ("brake_later", "gas_earlier", "release_earlier") or code.startswith("line_")) and row.get("code") != code:
            continue
        robust = center - variation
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


def _training_plan(history):
    """One comparable exercise, scored on the median of three fresh attempts."""
    latest = history[-1]
    if not _usable(latest):
        return dict(reason="invalid", attempts=PASSES, count=0)
    goal = latest.get("practice")
    if goal:
        pair = goal["pair_ms"] is not None
        baseline = goal["pair_ms"] if pair else goal["before_ms"]
        loss, spread = goal["metric_loss_ms"], goal["metric_spread_ms"]
        # Aim for half the repeatable loss. Never prescribe an improvement
        # beyond the reference, nor a measurable gain from a noisy sample.
        if (loss - spread >= MIN_LOSS_MS and baseline > loss
                and (goal["code"] not in ("brake_later", "gas_earlier", "apex", "early_lift")
                     or latest.get("surface") == "dry")):
            return dict(n=goal["n"], code=goal["code"], advice=goal["advice"],
                        attempts=PASSES, metric="pair_ms" if pair else "ms",
                        baseline_ms=round(baseline), target_ms=round(baseline - (loss - spread)/2),
                        loss_ms=round(loss), count=goal["count"], reason=None)
    count = max((sum(1 for r, _ in islice(_passes(history, row), WINDOW)
                     if _number(r.get("ms")) and r["ms"] > 0)
                 for row in latest["rows"] if row.get("kind") == "corner" and _usable(row)), default=0)
    return dict(reason="insufficient" if count < PASSES else "inconsistent",
                attempts=PASSES, count=count)


def advise(history):
    """Annotate only the newest report. Return up to two rows in voice order."""
    if not history:
        return []
    latest = history[-1]
    exits = _exits(history)
    ranked = []
    for row in latest["rows"]:
        for key in ("code", "advice", "target_m", "delta", "practice_stats", "pair_ms", "pair_loss_ms"):
            row.pop(key, None)
        row["confirmations"] = 0
        if row.get("n"):
            row["pad_diff"] = _pad_diff(row)
        if not row.get("n") or not _usable(latest) or not _usable(row):
            continue
        row["delta"] = _deltas(row)
        if id(row) in exits:
            row["pair_ms"], row["pair_loss_ms"], _ = exits[id(row)]
        goal = _goal(history, row, exits)
        if goal:
            score, code, target = goal
            if (code == "release_earlier" or code.startswith("line_")) and latest.get("surface") != "dry":
                continue
            ranked.append((score, row, code, target))
    selected = []
    for _, row, code, target in sorted(ranked, key=lambda item: -item[0])[:2]:
        row.update(code=code, advice=LINES[code])
        if target is not None:
            row["target_m"] = target
            row["advice"] += f" Ориентир по эталону — {target} м от старта."
        selected.append(row)
    latest["practice"] = _practice(history, exits)
    latest["training_plan"] = _training_plan(history)
    return selected


def _recall(db_path, history):
    """Read only preceding recorded laps. Never write back or change their session."""
    newest = history[-1]
    fields = ("car", "trackId", "reference", "config", "mode", "input", "surface", "tyres")
    if not _usable(newest) or not all(newest.get(k) for k in fields):
        return []
    if newest["input"] == "unknown" or newest["surface"] == "unknown":
        return []
    seen = {r.get("lid") for r in history}
    if len(seen) >= WINDOW:
        return []
    previous = []
    with closing(sqlite3.connect(Path(db_path).resolve().as_uri()+"?mode=ro", uri=True, timeout=.3)) as db:
        # Compare the full reference fingerprint below as well. This prevents
        # mixing two optimal section sets with the same personal best.
        rows = db.execute("""
            SELECT l.id,l.sid,r.data FROM laps active
            JOIN lap_meta a ON a.lid=active.id JOIN laps l ON l.rowid<active.rowid
            JOIN sessions s ON s.id=l.sid JOIN lap_meta m ON m.lid=l.id
            JOIN lap_reviews r ON r.lid=l.id
            WHERE active.id=? AND active.sid=? AND l.reason='candidate' AND l.ms>0
              AND s.car=? AND m.config IS a.config AND m.direction IS a.direction
              AND m.track IS a.track AND m.reference=? AND m.input=? AND m.weather=?
            ORDER BY l.rowid DESC LIMIT 32
        """, (newest["lid"], newest["sid"], newest["car"], newest["reference"],
              newest["input"], newest["surface"]))
        for lid, sid, data in rows:
            if lid in seen:
                continue
            try:
                old = json.loads(data)
            except (TypeError, ValueError):
                continue
            if (not isinstance(old, dict) or old.get("lid") != lid or old.get("sid") != sid
                    or not _usable(old) or not isinstance(old.get("rows"), list)
                    or not all(isinstance(row, dict) for row in old["rows"])):
                continue
            # JSON arrays become lists, whereas live stints use a tuple.
            if list(newest["tyres"]) != old.get("tyres"):
                continue
            old["tyres"] = newest["tyres"]
            # Legacy records lack car/trackId. Their immutable config already
            # covers car, reference, geometry and optimal sector sources.
            old.setdefault("car", newest["car"])
            old.setdefault("trackId", newest["trackId"])
            if any(old.get(k) != newest.get(k) for k in fields):
                continue
            old["_verified_memory"] = True
            previous.append(old)
            if len(previous)+len(seen) >= WINDOW:
                break
    return previous[::-1]


def advise_with_memory(db_path, history):
    """Run off the telemetry thread. An unavailable archive cannot block live coaching."""
    if not history:
        return []
    latest = history[-1]
    latest["memory_count"] = 0
    try:
        previous = _recall(db_path, history)
        if previous:
            selected = advise(previous + history)
            latest["memory_count"] = len(previous)
            return selected
    except (sqlite3.Error, OSError, KeyError, ValueError, TypeError, AttributeError):
        pass
    return advise(history)
