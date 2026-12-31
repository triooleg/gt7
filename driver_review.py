"""Read-only session summary. Never use estimated times as official results."""

from itertools import islice
import json
import os
from statistics import median

from corner_advice import MIN_LOSS_MS, PASSES, _number, _passes, _usable, _goal, _exits


def _report(row):
    try:
        data = json.loads(row.get("data"))
    except (TypeError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    # Older reviews lack car. Only the joined session can supply that identity.
    if "session_car" in row:
        car = row["session_car"]
        if (type(car) is not int or car <= 0 or data.get("sid") != row.get("sid")
                or data.get("car", car) != car):
            return None
        data["car"] = car
    if (data.get("lap", row["lap"]) != row["lap"]
            or data.get("lid") != row.get("id", data.get("lid"))
            or not all(data.get(k) for k in ("lid", "sid", "car", "reference", "config"))
            or not isinstance(data.get("rows"), list)):
        return None
    # Keep the newest condition boundary even if its telemetry is unusable.
    data["lap"] = row["lap"]
    data["rows"] = [item for item in data["rows"] if isinstance(item, dict)]
    return data


def _goals(history):
    ranked = []
    for row in history[-1]["rows"]:
        n = row.get("n")
        if row.get("kind") != "corner" or type(n) is not int or n < 1:
            continue
        # Share the live coach's segment, reference and chain checks. An
        # intentional sacrifice in a faster combination is not a target.
        recent = [r for r, _ in islice(_passes(history, row), PASSES)]
        if len(recent) < PASSES or recent[0] is not row:
            continue
        losses = [r["loss_ms"] for r in recent]
        loss = round(median(losses))
        if min(losses) <= 0 or loss < MIN_LOSS_MS:
            continue
        first, last = row.get("chain_first", n), row.get("chain_last", n)
        if type(first) is not int or type(last) is not int or not first <= n <= last:
            continue
        ranked.append((loss, n, first, last))
    chosen = []
    for loss, n, first, last in sorted(ranked, key=lambda r: (-r[0], r[1])):
        if any(first <= target["n"] <= last for target in chosen):
            continue
        # A training objective, not a prediction of recoverable time.
        chosen.append(dict(n=n, loss_ms=loss, target_ms=round(loss * .75), count=PASSES))
        if len(chosen) == 3:
            break
    return chosen


def comparable(rows):
    """Official pace for the session, goals only for the latest comparable stint."""
    times, history, lids = {}, [], set()
    boundary = None
    collecting = True
    for row in rows:  # newest first
        lap, ms = row.get("lap"), row.get("ms")
        if (row.get("reason") != "candidate" or type(lap) is not int or lap < 1
                or type(ms) is not int or ms <= 0 or lap in times):
            continue
        times[lap] = ms
        if not collecting:
            continue
        report = _report(row)
        if report is None:
            collecting = False
            continue
        key = tuple(report.get(k) for k in (
            "sid", "car", "trackId", "reference", "config", "mode", "input", "surface", "tyres"))
        if boundary is not None and key != boundary:
            collecting = False
            continue
        boundary = key
        lid = report["lid"]
        if not isinstance(lid, str) or lid in lids or not _usable(report):
            continue
        if not any(r.get("kind") == "corner" and _usable(r) and _number(r.get("loss_ms"))
                   and r.get("actual") and r.get("ref") for r in report["rows"]):
            continue
        lids.add(lid)
        history.append(report)

    pace = [times[n] for n in sorted(times)]
    history.reverse()
    return pace, history


def _local_review(history, goals, pace):
    """Cite only actual matched passes. Reuse the coach's conservative action filter."""
    zones = []
    exits = _exits(history) if goals else {}
    laps = {id(r): h["lap"] for h in history for r in h["rows"]}
    for goal in goals:
        row = next(r for r in history[-1]["rows"] if r.get("n") == goal["n"])
        recent = list(islice(_passes(history, row), PASSES))
        if len(recent) != PASSES or recent[0][0] is not row:
            continue
        evidence = [dict(lap=laps[id(r)], loss_ms=r["loss_ms"]) for r, _ in recent]
        try:
            action = _goal(history, row, exits)
        except (TypeError, AttributeError, KeyError, ValueError, OverflowError):
            # Older or incomplete pedal observations cannot support an instruction.
            action = None
        zones.append(dict(zone=goal["n"], median_loss_ms=goal["loss_ms"],
                          evidence=evidence, repeated_action=action[1] if action else None))
    focus = next((z for z in zones if z["repeated_action"]), zones[0] if zones else None)
    exercise = None
    if focus:
        goal = next(g for g in goals if g["n"] == focus["zone"])
        exercise = dict(zone=focus["zone"], lap=focus["evidence"][0]["lap"],
                        action=focus["repeated_action"] or "compare_zone",
                        next_clean_passes=PASSES, max_median_loss_ms=goal["target_ms"])
    center = median(pace) if len(pace) > 1 else None
    mad = round(median(abs(t - center) for t in pace)) if center is not None else None
    return dict(median_absolute_deviation_ms=mad, zones=zones, exercise=exercise)


def session_program(rows):
    pace, history = comparable(rows)
    result = dict(count=len(pace), best_ms=min(pace, default=None),
                median_ms=round(median(pace)) if pace else None,
                spread_ms=max(pace)-min(pace) if len(pace) >= 2 else None,
                change_ms=pace[-1]-pace[0] if len(pace) >= 2 else None,
                compared=len(history), goals=_goals(history) if len(history) >= PASSES else [])
    if os.getenv("GT7_EXT") == "1":
        result["local_review"] = _local_review(history, result["goals"], pace)
    return result
