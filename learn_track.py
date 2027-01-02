"""Infer a conservative pedal guide from one complete, timed GT7 lap.

No track database or audio dependencies. Coordinates and speeds describe the
driver's own lap. The estimated entry is a geometric landmark, not an optimum.
"""

from bisect import bisect_left
import json
from math import atan2, degrees, dist, isfinite


def _number(x):
    return type(x) in (float, int) and isfinite(x)


def _angle(a, b, c):
    # GT7's horizontal plane is XZ. Match personal.profile's sign convention.
    dx, dz = b[0] - a[0], b[2] - a[2]
    ux, uz = c[0] - b[0], c[2] - b[2]
    return degrees(atan2(dx * uz - dz * ux, dx * ux + dz * uz))


def _lap(rows, lap_ms, lid):
    if not rows or not isinstance(lid, str) or not lid.strip():
        return
    first = rows[0]
    car, lap = first["car"], first["lap"]
    if any(type(x) is not int or x < 1 for x in (car, lap, lap_ms)):
        return
    times, stations = [], []
    length = integrated = 0.0
    for i, row in enumerate(rows):
        if (row["lap"] != lap or row["car"] != car or row.get("lid", lid) != lid
                or row.get("sid") != first.get("sid") or row.get("finished")
                or row.get("state", "running") != "running"):
            return
        t, p, v = row["t"], row["pos"], row["speed"]
        if (not isinstance(p, (list, tuple)) or len(p) != 3
                or not all(map(_number, (*p, t, v, row["gas"], row["brake"])))
                or not 0 < v < 1500 or not 0 <= row["gas"] <= 100
                or not 0 <= row["brake"] <= 100):
            return
        if "seq" in row and type(row["seq"]) is not int:
            return
        if i:
            prev = rows[i - 1]
            dt = t - times[-1]
            if not 0 < dt <= .25:
                return
            if "seq" in prev or "seq" in row:
                step = (row["seq"] - prev["seq"]) % (1 << 32)
                if not 1 <= step <= 12:
                    return
            # Packet arrival times can bunch up. Reject jumps without using a
            # single frame's derivative as the driver's acceleration.
            segment = dist(p, prev["pos"])
            if segment <= 0 or segment > 3 + max(v, prev["speed"]) / 3.6 * dt * 1.8:
                return
            if abs(v - prev["speed"]) > 6 + 110 * dt:
                return
            length += segment
            integrated += dt * (v + prev["speed"]) / 7.2
        times.append(t)
        stations.append(length)
    if (not 0 <= times[0] <= .1 or times[-1] < 8 or length < 150
            or abs(times[-1] - lap_ms / 1000) > .5
            or abs(integrated - length) > .1 * length
            or dist(first["pos"], rows[-1]["pos"]) > min(18, .035 * length)):
        return
    # The finish line must be crossed in the same direction at both ends.
    head = rows[bisect_left(stations, 12)]["pos"]
    tail = rows[bisect_left(stations, length - 12) - 1]["pos"]
    chord = [x + y - z for x, y, z in zip(head, rows[-1]["pos"], first["pos"])]
    if abs(_angle(tail, rows[-1]["pos"], chord)) > 50:
        return
    # Test direction over travelled metres, independently of packet jitter.
    # Detect a spin or instant reversal even if the finish is near the start.
    checkpoints = [first["pos"]]
    last = 0
    for row, s in zip(rows, stations):
        if s - last < 4:
            continue
        last = s
        checkpoints.append(row["pos"])
        if len(checkpoints) >= 3 and abs(_angle(*checkpoints[-3:])) > 65:
            return
    return times, stations


def _runs(rows, start, stop, test, span):
    """Yield half-open runs of sustained pedal activity, ignoring brief taps."""
    begin = None
    for i in range(start, stop + 1):
        if i < stop and test(rows[i]):
            if begin is None:
                begin = i
        elif begin is not None:
            if rows[i - 1]["t"] - rows[begin]["t"] >= span:
                yield begin, i
            begin = None


def _braking(rows, times):
    pulses = []
    for a, b in _runs(rows, 0, len(rows), lambda p: p["brake"] > 10, .10):
        # Modulating the pedal in the same corner isn't a second corner.
        close = pulses and times[a] - times[pulses[-1][1] - 1] < .35
        no_exit = (pulses and times[a] - times[pulses[-1][1] - 1] < 4
                   and not any(q["gas"] >= 85 for q in rows[pulses[-1][1]:a]))
        if close or no_exit:
            pulses[-1] = pulses[-1][0], b
        else:
            pulses.append((a, b))
    return [(a, b) for a, b in pulses if max(p["brake"] for p in rows[a:b]) >= 25]


def _turn(rows, times, brake, gas):
    # Require persistent signed curvature rather than picking a side on noise,
    # a straight braking test, or a single errant GPS sample.
    def bend(t):
        return _angle(*(rows[bisect_left(times, t + offset)]["pos"]
                        for offset in (-.45, 0, .45)))

    for i in range(brake + 1, gas + 1):
        t = times[i]
        if t < times[brake] + .3 or rows[brake]["speed"] - rows[i]["speed"] < 6:
            continue
        angle = bend(t)
        if abs(angle) < 8:
            continue
        sign = 1 if angle > 0 else -1
        if all(4 <= sign * bend(t + d) <= 70 for d in (-.15, 0, .15, .3)):
            return i, "Правый" if sign > 0 else "Левый"


def _zones(rows, times, stations):
    pulses = _braking(rows, times)
    zones = []
    for j, (a, b) in enumerate(pulses):
        start = times[a] - .7
        if start < 1 or (zones and zones[-1]["end"] >= start):
            continue
        limit = times[pulses[j + 1][0]] - .8 if j + 1 < len(pulses) else times[-1] - .8
        stop = bisect_left(times, min(limit, times[b - 1] + 8))
        peak = max(range(a, b), key=lambda i: rows[i]["brake"])
        force = rows[peak]["brake"]
        release = next(_runs(rows, peak, stop, lambda p: p["brake"] < force * .8, .12), None)
        if not release:
            continue
        gas = next(_runs(rows, release[0] + 1, stop,
                         lambda p: p["gas"] > 10 and p["brake"] < 15, .15), None)
        if not gas or times[gas[0]] > times[b - 1] + 3:
            continue
        full = next(_runs(rows, gas[0], stop,
                          lambda p: p["gas"] >= 95 and p["brake"] < 10, .35), None)
        if not full or full[0] == gas[0]:
            continue
        turn = _turn(rows, times, a, gas[0])
        if not turn:
            continue
        entry, side = turn
        triggers = [("brake" if force >= 75 else "soft", a), ("release", release[0]),
                    ("gas", gas[0]), ("full", full[0])]
        marks = [dict(key=k, t=times[i], s=round(stations[i], 3), v=rows[i]["speed"])
                 for k, i in triggers]
        zones.append(dict(n=len(zones) + 1, side=side, v=round(rows[entry]["speed"]),
                          entry=times[entry], start=start, end=min(times[full[0]] + 2, limit),
                          marks=marks))
        if len(zones) == 32:
            break
    return zones


def _packet_times(rows, lap_ms, *, validate_only=False):
    """Recover a batched 60 Hz lap without changing recorded samples."""
    if len(rows) < 480 or type(lap_ms) is not int or lap_ms <= 0:
        return None
    first = rows[0]["seq"]
    if type(first) is not int or not 0 <= rows[0]["t"] <= .1:
        return None
    span = (rows[-1]["seq"] - first) % (1 << 32)
    if min(abs((span + 1) / hz - lap_ms / 1000) for hz in (60, 59.94)) > .1:
        return None
    period = lap_ms / 1000 / (span + 1)
    previous = previous_t = before = None
    batched = False
    catchup = 0
    timed = []
    for row in rows:
        t, seq = row["t"], row["seq"]
        if not _number(t) or type(seq) is not int:
            return None
        offset = (seq - first) % (1 << 32)
        if previous is not None:
            if not 1 <= offset - previous <= 12 or not 0 <= t - previous_t <= .5:
                return None
            # High resolution Windows clocks distinguish packets drained
            # together. Require a real burst following every long stall.
            dt = t - previous_t
            if catchup:
                if dt > .006:
                    return None
                if offset != previous + 1:
                    # A mobile receiver may drop queued packets while it
                    # catches up. Only bridge a small steady-pedal interval.
                    if (catchup == 3 or offset - previous > 5 or
                            max(before.get("brake", 100), row.get("brake", 100)) > 2 or
                            min(before.get("gas", 0), row.get("gas", 0)) < 95):
                        return None
                catchup -= 1
            if dt > .25:
                if offset != previous + 1:
                    return None
                catchup = 3
            batched |= dt == 0 or dt > .25
        if abs(t - offset * period) > .5:
            return None
        if not validate_only:
            timed.append(dict(row, t=offset * period))
        before = row
        previous, previous_t = offset, t
    if batched and not catchup:
        return True if validate_only else timed
    return None


def guide_frames(rows):
    """Retain only guide input and validation fields when reading stored telemetry."""
    fields = ("car", "lap", "lid", "sid", "state", "finished", "seq", "t", "pos", "speed", "gas", "brake")
    for (raw,) in rows:
        frame = json.loads(raw)
        yield {k: frame[k] for k in fields if k in frame}


def make_guide(rows, lap_ms, lid):
    """Return a learned1 path and ordered pedal zones, or None if unsuitable."""
    try:
        rows = list(rows)
        checked = _lap(rows, lap_ms, lid)
        if checked is None:
            recovered = _packet_times(rows, lap_ms)
            if recovered:
                rows = recovered
                checked = _lap(rows, lap_ms, lid)
        if checked is None:
            return None
        times, stations = checked
        zones = _zones(rows, times, stations)
        if not zones:
            return None
        path = []
        for row, s in zip(rows, stations):
            if not path or s - path[-1][4] >= 1.4 or row is rows[-1]:
                path.append([round(x, 3) for x in row["pos"]] +
                            [row["t"], s, row["speed"]])
        first = rows[0]
        return dict(version="learned1", name=f"Мой круг · {first['car']}",
                    car=first["car"], duration=times[-1], length=stations[-1],
                    times=[[first["lap"], lap_ms]], reference=lid, path=path,
                    zones=zones, lines={})
    except (KeyError, TypeError, ValueError, OverflowError, AttributeError):
        return None
