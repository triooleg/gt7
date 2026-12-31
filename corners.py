"""Read-only post-lap comparisons in metres along a frozen reference."""

from bisect import bisect_left, bisect_right
from contextlib import closing
from hashlib import blake2s
import json
import os
from math import atan2
from pathlib import Path
import sqlite3

from optimal import ExcludedLap, _boundaries, _trace
from personal import first
import pedals


def loss_ms(entry_delta, exit_delta):
    return exit_delta - entry_delta


def phase_losses(start, entry, minimum, end):
    """Signed deltas in ms at shared distances. The minimum is not a geometric apex."""
    return dict(entry=entry-start, middle=minimum-entry, exit=end-minimum, remainder=0)


def _at(points, keys, station, field):
    i = bisect_left(keys, station)
    if i == 0 or i == len(keys):
        return points[0 if not i else -1][field]
    a, b = points[i-1][field], points[i][field]
    return a + (b-a)*(station-keys[i-1])/(keys[i]-keys[i-1])


class _Lap:
    def __init__(self, points, ms, length):
        self.points, self.ms, self.length = points, ms, length
        self.s = [p["s"] for p in points]

    def at(self, s, field="ms"):
        if field == "ms":
            if s <= 0:
                return 0
            if s >= self.length:
                return self.ms
        return _at(self.points, self.s, s, field)

    def part(self, start, end):
        return self.points[bisect_left(self.s, start):bisect_left(self.s, end)]


def _read(db, guide, lid, *, partial=False):
    row = db.execute("SELECT l.sid,l.lap,l.ms,l.reason,s.car FROM laps l "
                     "JOIN sessions s ON l.sid=s.id WHERE l.id=?", (lid,)).fetchone()
    if not row:
        return None, "reference"
    sid, lap, ms, reason, car = row
    if car != guide["car"]:
        return None, "profile"
    if reason != "candidate" or not ms or ms < 1:
        return None, {"pit":"pit", "refuel":"pit", "gap":"gap", "pause":"gap",
                      "traffic":"traffic"}.get(reason, "partial")
    try:
        points = _trace(db, guide, lid, sid, lap, ms, details=True, partial=partial)
    except ExcludedLap as exc:
        return None, str(exc)
    if not points:
        return None, "projection"
    scale = ms/(points[-1]["index"]+1)
    for p in points:
        p["ms"] = p["index"]*scale
    return _Lap(points, ms, guide["length"]), None


def _guide_lap(guide):
    ms = guide["times"][0][1]
    points = [dict(s=p[4], speed=p[5], t=p[3], ms=p[3]*ms/guide["duration"], offset=0.)
              for p in guide["path"]]
    return _Lap(points, ms, guide["length"])


def _fast(path):
    """Group neighbouring changes of heading over 2 x 18 metres."""
    stations = [p[4] for p in path]
    groups = []
    for p in path:
        s = p[4]
        if p[5] < 95 or s < 18 or s+18 > stations[-1]:
            continue
        a = path[bisect_right(stations, s-18)-1]
        b = path[bisect_left(stations, s+18)]
        x, z, u, w = p[0]-a[0], p[2]-a[2], b[0]-p[0], b[2]-p[2]
        if abs(atan2(x*w-z*u, x*u+z*w)) < .105:
            continue
        if not groups or s-groups[-1][1] > 40:
            groups.append([s, s])
        groups[-1][1] = s
    return [(a-18, b+18) for a, b in groups if b-a >= 14]


def _metrics(run, points, entry, apex, end, apex_ms, zone=None):
    slow = min(points, key=lambda p: p["speed"])
    brake = gas = lift = slip = None
    if zone is not None:
        marks = {m["key"]: m["s"] for m in zone.get("marks", [])}
        brake, gas = marks.get("brake", marks.get("soft")), marks.get("gas")
    elif all(type(p.get(k)) in (int, float) and 0 <= p[k] <= 100
             for p in points for k in ("gas", "brake")):
        b = first((p for p in points if p["s"] <= apex), lambda p: p["brake"] > 10, .1)
        if b:
            brake = b["s"]
        g = first((p for p in points if p["s"] >= entry-15 and (not b or p["t"] >= b["t"]+.3)),
                  lambda p: p["gas"] > 10 and p["brake"] < 15, .15)
        if g:
            gas = g["s"]
            exit_points = [p for p in points if p["s"] >= gas]
            high = first(exit_points, lambda p: p["gas"] >= 60, .15)
            lift = bool(high and first((p for p in exit_points if p["s"] > high["s"]),
                                       lambda p: p["gas"] < 40, .15))
            measured = [p["slip"] for p in exit_points if p.get("slip") is not None]
            if any(measured) or len(measured) >= .6*len(exit_points):
                slip = any(measured)
    # Gears are discrete. Require a stable reading at the entry station,
    # never interpolate through neutral or the middle of a shift.
    near = [str(p.get("gear")) for p in points if abs(p["s"] - entry) <= 2]
    gear = int(near[0]) if (len(near) >= 2 and len(set(near)) == 1
                             and near[0] in {str(i) for i in range(1, 11)}) else None
    # Signed centreline offset in the reference frame, not track-edge clearance.
    # Require a consistent displacement on both sides of the estimated apex.
    def line(center):
        if ("offset" in slow and points[0]["s"] <= center-5 and points[-1]["s"] >= center+5
                and all(_p.get("offset") is not None for _p in points)):
            return [round(run.at(center+d, "offset"), 2) for d in (-5, 0, 5)]

    lateral = line(apex)
    return dict(entry_gear=gear, pad=pedals.measure(points), brake_m=None if brake is None else round(brake, 2),
                entry_kmh=round(run.at(entry, "speed"), 1),
                min_kmh=round(slow["speed"], 1), min_m=round(slow["s"], 2),
                gas_m=None if gas is None else round(gas, 2),
                exit_kmh=round(run.at(end, "speed"), 1), slip=slip, lift=lift,
                apex_ms=apex_ms, line_m=lateral,
                entry_line_m=line(entry) if apex-entry >= 12 else None,
                exit_line_m=line(end-10) if end-apex >= 22 else None, offset_m=round(run.at(apex, "offset"), 2)
                if "offset" in slow else None)


def review(db_path, lid, guide, ideal=None):
    result = dict(lid=lid, rows=[], actual_ms=None, total_ms=None, quality=0.,
                  reference=guide.get("reference"), reason="profile", loss_ms=None)
    try:
        with closing(sqlite3.connect(Path(db_path).resolve().as_uri()+"?mode=ro",
                                     uri=True, timeout=1)) as db:
            return _review(db, lid, guide, ideal, result)
    except (ValueError, KeyError, IndexError, TypeError, ZeroDivisionError, OverflowError):
        return result


def _review(db, lid, guide, ideal, result):
    path, zones = guide["path"], guide["zones"]
    if not zones or len(path) < 3:
        return result
    cuts = _boundaries(guide)
    times = [p[3] for p in path]
    length = guide["length"]

    def station(t):
        return length if t >= guide["duration"] else _at(path, times, t, 4)

    sections = ideal["sections"] if ideal is not None else None
    if sections is not None and (len(sections) != len(zones) or
            sum(p["ms"] for p in sections) != ideal["total_ms"]):
        return result
    config = (guide["version"], guide["car"], guide["reference"], path, zones,
              [(p["lid"], p["ms"]) for p in sections] if sections else None)
    result["config"] = blake2s(json.dumps(config, sort_keys=True).encode(), digest_size=12).hexdigest()
    actual, error = _read(db, guide, lid, partial=True)
    if error:
        return dict(result, reason=error)
    result["actual_ms"] = actual.ms
    reference = guide["reference"]
    base = _guide_lap(guide)
    total = ideal["total_ms"] if sections else base.ms
    fast = _fast(path)
    number = max(z["n"] for z in zones)
    rows, elapsed = [], 0
    starts = []
    source = run = None
    for i, zone in enumerate(zones):
        left, right = station(cuts[i]), station(cuts[i+1])
        starts.append(len(rows))
        part = sections[i] if sections else None
        if part and (part["start"] != cuts[i] or part["end"] != cuts[i+1] or part["n"] != zone["n"]):
            return result
        key = part["lid"] if part else reference
        if source != key:
            source = key
            run, absent = (actual, None) if key == lid else _read(db, guide, key)
            if not run and key == reference and absent == "reference":
                run = base
        if not run or run.ms != (part["lap_ms"] if part else base.ms):
            return dict(result, reason="reference")
        duration = part["ms"] if part else round(run.at(right))-round(run.at(left))
        begin = run.at(left)
        scale = duration/(run.at(right)-begin)

        def ref_ms(s):
            return elapsed + round((run.at(s)-begin)*scale)

        start, end = max(left, station(zone["start"])), min(right, station(zone["end"]))
        intervals = [(start, end, zone["n"], "corner", station(zone["entry"]))]
        for a, b in fast:
            if left <= (a+b)/2 < right and (a > end+10 or b < start-10):
                number += 1
                intervals.append((max(left, a), min(right, b), number, "fast", (a+b)/2))
        cursor = left
        pieces = []
        for a, b, n, kind, entry in sorted(intervals):
            if cursor < a:
                pieces.append((cursor, a, None, "straight", cursor))
            if a < cursor or not a <= entry < b:
                return result
            pieces.append((a, b, n, kind, entry))
            cursor = b
        if cursor < right:
            pieces.append((cursor, right, None, "straight", cursor))
        for a, b, n, kind, entry in pieces:
            points, target = actual.part(a,b), run.part(a,b)
            t0, t1 = round(actual.at(a)), round(actual.at(b))
            r0, r1 = ref_ms(a), ref_ms(b)
            reason = None
            quality = 1.
            if not points or not target or any(p.get("gap") for p in points+target):
                reason, quality = "gap", 0.
            else:
                quality = round(1-max(p.get("error",0) for p in points+target)/18, 2)
            observed, expected = {"pad": None}, {"pad": None}
            if n and not reason:
                apex = max(entry, min(target, key=lambda p: p["speed"])["s"])
                observed = _metrics(actual, points, entry, apex, b, round(actual.at(apex))-t0)
                expected = _metrics(run, target, entry, apex, b, ref_ms(apex)-r0,
                                    zone if run is base and kind=="corner" else None)
            rows.append(dict(n=n, kind=kind, ms=t1-t0, ref_ms=r1-r0, source=source,
                             start_m=round(a, 3), end_m=round(b, 3), quality=quality,
                             reason=reason, loss_ms=loss_ms(t0-r0, t1-r1),
                             actual=observed, ref=expected))
            if (os.getenv("GT7_EXT") == "1" and n and not reason and quality >= .6
                    and a < entry < apex < b):
                rows[-1]["phases"] = phase_losses(
                    t0-r0, round(actual.at(entry))-ref_ms(entry),
                    round(actual.at(apex))-ref_ms(apex), t1-r1)
                rows[-1]["minimumStation"] = round(apex, 2)
        elapsed += duration
    # Use exactly the same cuts as the optimiser, including acceleration
    # after the last apex. Keep the breakdown without counting it twice.
    starts.append(len(rows))
    if sections and ideal.get("chains"):
        result["chains"] = []
        for group in ideal["chains"]:
            a, b = group["first"], group["last"]
            block = rows[starts[a-1]:starts[b]]
            if len({r["source"] for r in block}) != 1:
                return result
            valid = all(not r["reason"] and r["quality"] >= .6 for r in block)
            measured = sum(r["ms"] for r in block) if valid else None
            diff = measured-group["ms"] if valid else None
            result["chains"].append(dict(group, actual_ms=measured, loss_ms=diff))
            for r in block:
                if r["kind"] == "corner":
                    r.update(chain_loss_ms=diff, chain_first=a, chain_last=b)
    return dict(result, rows=rows, total_ms=total, loss_ms=actual.ms-total, reason=None,
                quality=round(sum(r["quality"]*r["ms"] for r in rows)/actual.ms, 2))
