"""Read-only driving metrics from complete GT7 A laps. No live pedal control."""
from math import dist, isfinite
from statistics import median


def _valid(fs):
    if not fs or not isinstance(fs[0], dict):
        return False
    key = ("sid", "lid", "lap", "car")
    head = fs[0]
    prev = None
    for f in fs:
        if (not isinstance(f, dict) or f.get("state") != "running"
                or f.get("gear") == "R" or any(f.get(k) for k in
                    ("finished", "offTrack", "pitActive", "pitExit", "trafficConfirmed"))
                or any(f.get(k) != head.get(k) for k in key)
                or type(f.get("seq")) is not int or not 0 <= f["seq"] < 2**32
                or not isinstance(f.get("pos"), (list, tuple)) or len(f["pos"]) != 3):
            return False
        t, v, b, g = (f.get(k) for k in ("t", "speed", "brake", "gas"))
        if (not all(type(x) in (float, int) and isfinite(x)
                    for x in (t, v, b, g, *f["pos"]))
                or not (0 <= v < 1500 and 0 <= b <= 100 and 0 <= g <= 100)):
            return False
        if prev is not None:
            if ((f["seq"] - prev["seq"]) % 2**32 != 1 or not 0 < t-prev["t"] <= .30
                    or dist(prev["pos"], f["pos"]) > v/216 + 1):
                return False
        prev = f
    return (0 <= head["t"] < .1 and prev["t"] >= 10
            and dist(head["pos"], prev["pos"]) <= 12)


def _release(values):
    # Fraction of peak pressure released monotonically, discounted for
    # dropping most of the pressure in a single 100 ms interval.
    peak = max(values)
    if peak < 30 or len(values) < 10:
        return None
    a = values[values.index(peak):] + [0]
    variation = sum(abs(x-y) for x, y in zip(a, a[1:]))
    abrupt = max(x-a[min(i+6, len(a)-1)] for i, x in enumerate(a))/peak
    return round(100 * peak/variation * (1-max(0, abrupt-.4)))


def analyze(frames):
    """Call only with laps already accepted by the history quality filter."""
    if not _valid(frames):
        return None
    coast = free = rebrakes = relifts = 0
    releases, braking = [], []
    brake_end = gas_end = -999
    has_gas = False
    for i, f in enumerate(frames):
        b, g = f["brake"], f["gas"]
        if f["speed"] > 70 and max(b, g) < 3:
            free += 1
        else:
            if free >= 18:
                coast += free
            free = 0
        if b >= 10 or (braking and b > 3):
            if not braking and 6 <= i-brake_end <= 60:
                rebrakes += 1
            braking.append(b)
            gas_end = -999
            has_gas = False
        elif braking:
            score = _release(braking)
            if score is not None:
                releases.append(score)
            brake_end = i
            braking = []
        if g >= 30 and b <= 3:
            if not has_gas and 15 <= i-gas_end <= 75:
                relifts += 1
            has_gas = True
            brake_end = -999
        elif has_gas and g < 5:
            gas_end = i
            has_gas = False
    if free >= 18:
        coast += free
    return dict(coast_ms=round(1000*coast/60), rebrakes=rebrakes, relifts=relifts,
                smooth_pct=round(median(releases)) if releases else None)
