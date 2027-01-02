"""Best observed sections on the same reference line, without changing the guide."""

from bisect import bisect_left
from contextlib import closing
import json
from math import dist, isfinite
from pathlib import Path
from sample_codec import samples as sample_rows
import sqlite3

from personal import first
from grip import Grip


class ExcludedLap(ValueError):
    """A recorded condition makes a lap unsuitable for a corner comparison."""


def _boundaries(guide):
    zones = guide["zones"]
    cuts = [0.0]
    for a, b in zip(zones, zones[1:]):
        # A learned zone may have a long tail. Prefer a split between pedal
        # sequences and always keep both entry stations in their own section.
        low = max([a["entry"]] + [p["t"] for p in a["marks"]])
        high = min([b["entry"]] + [p["t"] for p in b["marks"]])
        split = (a["end"] + b["start"]) / 2
        if low < high:
            split = max(low, min(high, split))
        if not a["entry"] < split < b["entry"]:
            split = (a["entry"] + b["entry"]) / 2
        cuts.append(round(split, 6))
    cuts.append(guide["duration"])
    return cuts


def _trace(db, guide, lid, sid, lap, ms, *, details=False, partial=False):
    """Project successive XYZ samples onto neighbouring line segments only."""
    path = guide["path"]
    i = 0
    previous = None
    length = 0.0
    trace = []
    grip = Grip() if details else None
    index = 0
    recovered = None
    missing = 0.
    rows = sample_rows(db, "SELECT seq,data FROM samples WHERE lid=? ORDER BY id", (lid,))
    for seq, raw in rows:
        f = json.loads(raw)
        pos, speed, t = f["pos"], f["speed"], f["t"]
        if previous is not None and recovered is None and (t == previous["t"] or t - previous["t"] > .3):
            # Projection already uses packet index. Only relax arrival-clock
            # checks after the whole lap passes the guide's burst validator.
            from learn_track import _packet_times
            stamps = []
            for (value,) in sample_rows(db, "SELECT data FROM samples WHERE lid=? ORDER BY id", (lid,)):
                point = json.loads(value)
                stamps.append(dict(seq=point["seq"], t=point["t"],
                                   gas=point.get("gas", 0), brake=point.get("brake", 100)))
            recovered = bool(_packet_times(stamps, ms, validate_only=True))
            del stamps
        if details:
            if f.get("trafficConfirmed") is True:
                raise ExcludedLap("traffic")
            if f.get("pitActive"):
                raise ExcludedLap("pit")
            if f.get("gear") == "R":
                raise ExcludedLap("reverse")
            if previous is not None and ((seq-previous["seq"]) % 2**32 > 10
                                         or (not recovered and t-previous["t"] > .3)):
                raise ExcludedLap("gap")
        # Type C marks two wheels on a loose surface before the lap is
        # disqualified. In a diagnostic comparison mask just that section.
        loose = bool(f.get("offTrack"))
        if loose and not (details and
                          (f.get("tech") or {}).get("review", {}).get("off") is False):
            return None
        if (f["car"] != guide["car"] or f.get("state", "running") != "running"
                or f.get("pitActive") or f.get("gear") == "R"
                or f.get("trafficConfirmed") is True
                or f.get("lap") != lap or f.get("sid") != sid or f.get("lid") != lid
                or f["seq"] != seq or f.get("finished") or not 0 <= speed < 1500
                or not isfinite(t) or len(pos) != 3 or not all(map(isfinite, pos))):
            return None
        frames = 1
        if previous is None:
            if not 0 <= t <= .05 or dist(pos, path[0][:3]) > 9:
                return None
        else:
            step = dist(previous["pos"], pos)
            frames = (seq - previous["seq"]) % 2**32
            if (not 1 <= frames <= (10 if details else 1) or (not recovered and not 0 < t - previous["t"] <= .3)
                    or abs(step - frames*speed / (60 * 3.6)) > .2 + (frames-1)*.05):
                return None
            index += frames
            length += step
        previous = f
        x, y, z = pos
        while True:
            a, b = path[i], path[i + 1]
            dx, dy, dz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
            norm = dx * dx + dy * dy + dz * dz
            if not norm:
                return None
            u = ((x-a[0])*dx + (y-a[1])*dy + (z-a[2])*dz) / norm
            if u <= 1 or i == len(path) - 2:
                break
            i += 1
        u = min(1, max(0, u))
        error = dist(pos, (a[0] + dx*u, a[1] + dy*u, a[2] + dz*u))
        s = a[4] + (b[4] - a[4]) * u
        ref = a[3] + (b[3] - a[3]) * u
        # Keep the comparison on either side of a short line deviation.
        # Never use that section for advice, references or optimal splits.
        outside = error > 9
        if outside:
            if not (details and partial and trace) or error > 18:
                return None
            missing += max(step, s - trace[-1]["s"])
            if missing > min(150, guide["length"] * .05):
                return None
            trace[-1]["gap"] = True
        limit = 4 if outside else 2
        if trace and not 0 <= s - trace[-1]["s"] <= step * limit + .3:
            return None
        trace.append(dict(s=s, ref=ref, speed=speed, gas=f.get("gas"), brake=f.get("brake"),
                          distance=length, t=index / 60))
        if details:
            wheels = grip.update(f) if f.get("wheelKmh") else None
            slip = (None if not wheels or "unknown" in wheels["flags"] else "spin" in wheels["flags"])
            trace[-1].update(index=index, gear=f.get("gear"), gap=frames > 1 or outside or loose, error=error, slip=slip,
                             offset=(dx*(z-a[2])-dz*(x-a[0]))/max(.01, (dx*dx+dz*dz)**.5))
    if (len(trace) < 2 or min(abs(index+1 - ms * hz) for hz in (.06, .05994)) > 3
            or abs(previous["t"] - ms / 1000) > .4
            or dist(previous["pos"], path[-1][:3]) > 9
            or trace[0]["s"] > 3 or guide["length"] - trace[-1]["s"] > 4
            or not .99 <= length / guide["length"] <= 1.02
            or length + missing < .995 * guide["length"]):
        return None
    return trace


def _crossing(trace, times, at):
    i = bisect_left(times, at)
    if not 0 < i < len(trace):
        raise ValueError("missing crossing")
    a, b = trace[i-1], trace[i]
    fraction = (at - a["ref"]) / (b["ref"] - a["ref"])
    return i - 1 + fraction, round(a["speed"] + (b["speed"] - a["speed"]) * fraction)


def _durations(trace, times, cuts, ms):
    # A 60 Hz sequence is more stable than server packet arrival times.
    # Round cumulative crossings, retaining the official lap time exactly.
    crossings = [0] + [_crossing(trace, times, t)[0] for t in cuts[1:-1]] + [len(trace)]
    elapsed = [round(index * ms / len(trace)) for index in crossings]
    durations = []
    for j, (start, end) in enumerate(zip(crossings, crossings[1:])):
        a, b = trace[int(start)], trace[min(int(end), len(trace)-1)]
        # Reject geometry shortcuts even if the rest of the lap was longer.
        valid = b["distance"] - a["distance"] >= .985 * (b["s"] - a["s"]) - 1
        durations.append(elapsed[j+1]-elapsed[j] if valid else None)
    return durations


def _actions(trace, times, zone, start, end):
    entry = zone["entry"]
    _, speed = _crossing(trace, times, entry)
    points = trace[bisect_left(times, max(start, zone["start"] - .8)):
                   bisect_left(times, min(end, zone["end"]))]
    brake = gas = full = None
    if all(type(p[k]) in (int, float) and 0 <= p[k] <= 100
           for p in points for k in ("gas", "brake")):
        brake = first((p for p in points if p["ref"] <= entry + .5),
                      lambda p: p["brake"] > 10, .10)
        if brake:
            gas = first((p for p in points if p["ref"] >= entry - .5 and p["t"] >= brake["t"] + .3),
                        lambda p: p["gas"] > 10 and p["brake"] < 15, .15)
        if gas:
            full = first((p for p in points if p["t"] >= gas["t"]), lambda p: p["gas"] >= 95, .35)
    return dict(entry_kmh=speed, brake_m=brake and round(brake["s"], 2),
                gas_m=gas and round(gas["s"], 2), full_m=full and round(full["s"], 2))


def _groups(zones):
    """Partition at independent runs. Do not join across the timing line."""
    start = 0
    for i, (a, b) in enumerate(zip(zones, zones[1:]), 1):
        full = next((m for m in a["marks"] if m["key"] == "full"), None)
        brake = next((m for m in b["marks"] if m["key"] in ("brake", "soft")), None)
        if (full and brake and 0 <= brake["t"] - full["t"] <= 4
                and 0 <= brake["s"] - full["s"] <= 200):
            continue
        yield range(start, i)
        start = i
    if zones:
        yield range(start, len(zones))


def build(db_path, guide):
    """Return a theoretical lap from verified candidates, never a new reference."""
    zones = guide["zones"]
    cuts = _boundaries(guide)
    lap, ms = guide["times"][0]
    elapsed = [round(t * ms / guide["duration"]) for t in cuts]
    sections = []
    for i, z in enumerate(zones):
        marks = {m["key"]: m["s"] for m in z["marks"]}
        duration = elapsed[i+1] - elapsed[i]
        sections.append(dict(
            n=z["n"], start=cuts[i], end=cuts[i+1], ms=duration, reference_ms=duration,
            lap=lap, lap_ms=ms, lid=guide["reference"], entry_kmh=z["v"], brake_m=marks.get("brake", marks.get("soft")),
            gas_m=marks.get("gas"), full_m=marks.get("full"),
        ))
    groups = list(_groups(zones))
    count = 0
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=1)) as db:
        # Reject known layout conflicts before reading any samples. Older laps
        # without metadata still need to pass the full geometric trace check.
        layout = ""
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='lap_meta'").fetchone():
            layout = (
                "AND NOT EXISTS (SELECT 1 FROM lap_meta a JOIN lap_meta b ON b.lid=l.id "
                "WHERE a.lid=:ref AND (a.config<>b.config OR a.direction<>b.direction "
                "OR a.track<>b.track)) "
            )
        candidates = db.execute(
            "SELECT l.id,l.sid,l.lap,l.ms FROM laps l JOIN sessions s ON s.id=l.sid "
            "WHERE l.reason='candidate' AND l.ms>0 AND l.lap>0 AND s.car=:car "
            + layout +
            "AND (SELECT count(*) FROM samples x WHERE x.lid=l.id) BETWEEN l.ms * .05994 - 3 AND l.ms * .06 + 3 "
            "ORDER BY (l.id=:ref) DESC, l.ms, l.rowid",
            {"car": guide["car"], "ref": guide["reference"]},
        ).fetchall()
        for lid, sid, number, official in candidates:
            try:
                trace = _trace(db, guide, lid, sid, number, official)
                if not trace:
                    continue
                times = [p["ref"] for p in trace]
                durations = _durations(trace, times, cuts, official)
                if not any(durations):
                    continue
                if lid == guide["reference"]:
                    if None in durations:
                        continue
                    if official != ms or number != lap:
                        continue
                    for s, duration in zip(sections, durations):
                        s.update(ms=duration, reference_ms=duration)
                else:
                    # Minimise the sum over disjoint blocks. A slower first turn
                    # can win, but only with the exit from that very same pass.
                    updates = []
                    for group in groups:
                        if any(durations[i] is None for i in group):
                            continue
                        if sum(durations[i] - sections[i]["ms"] for i in group) >= 0:
                            continue
                        for i in group:
                            s = sections[i]
                            actions = _actions(trace, times, zones[i], s["start"], s["end"])
                            updates.append((s, durations[i], actions))
                    for s, duration, actions in updates:
                        s.update(ms=duration, lap=number, lap_ms=official, lid=lid, **actions)
                count += 1
            except (ValueError, KeyError, IndexError, TypeError, OverflowError):
                # A damaged sample must not replace even one reference section.
                continue
    total = sum(s["ms"] for s in sections)
    chains = []
    for group in groups:
        if len(group) < 2:
            continue
        actual = sum(sections[i]["ms"] for i in group)
        baseline = sum(sections[i]["reference_ms"] for i in group)
        chains.append(dict(first=sections[group[0]]["n"], last=sections[group[-1]]["n"],
                           ms=actual, reference_ms=baseline, gain_ms=baseline-actual))
    return dict(total_ms=total, gain_ms=max(0, ms-total), laps=count, sections=sections,
                chains=chains)
