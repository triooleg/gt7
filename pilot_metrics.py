"""Read-only driving metrics from complete GT7 A laps. No live pedal control."""
from math import dist, isfinite
from statistics import median


def _valid(fs):
    if not fs or not isinstance(fs[0], dict):
        return False
    key = ("sid", "lid", "lap", "car")
    head = fs[0]
    missing = 0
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
            step = (f["seq"] - prev["seq"]) % 2**32
            missing += step-1
            if (not 1 <= step <= 3 or missing > len(fs)*.01 or not 0 <= t-prev["t"] <= .6
                    or dist(prev["pos"], f["pos"]) > step*v/216 + 1):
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
                smooth_pct=round(median(releases)) if releases else None, **_traction(frames))


def _traction(fs):
    from grip import Grip

    grip = Grip()
    trace, delays, exits = [], [], []
    distance = 0
    start = full = None
    armed = False
    measured = spin = lock = 0
    for i, f in enumerate(fs):
        if i:
            distance += dist(fs[i-1]["pos"], f["pos"])
        # 10 Hz, using the simulator clock rather than packet arrival jitter.
        if i % 6 == 0 or i == len(fs)-1:
            trace.append((i, distance, *f["pos"], f["speed"], f["brake"], f["gas"]))
            if i % 6 == 0 and f.get("wheelKmh"):
                flags = grip.update(dict(f, mono=i/60))["flags"]
                if "unknown" not in flags:
                    measured += 1
                    spin += "spin" in flags
                    lock += "lock" in flags
        if f["brake"] >= 20:
            armed = True
            start = full = None
        if armed and f["brake"] < 5 and f["gas"] >= 10:
            start, origin, armed = i, distance, False
        if start is not None:
            if full is None and f["gas"] >= 95:
                full = i
            if distance-origin >= 100:
                exits.append(f["speed"])
                if full is not None:
                    delays.append((full-start)*1000/60)
                start = full = None
    return dict(slip_ms=spin*100 if measured else None, lock_ms=lock*100 if measured else None,
                accel_ms=round(median(delays)) if delays else None,
                exit_kmh=round(median(exits), 1) if exits else None,
                trace=trace, car=fs[0].get("car"))
