"""Read-only driving metrics from complete GT7 A laps. No live pedal control."""
from math import atan2, dist, isfinite, radians
from statistics import median


def _valid(fs, collect=None):
    # A history cursor can stop as soon as a frame disqualifies the lap.
    if fs is None:
        return False
    key = ("sid", "lid", "lap", "car")
    head = None
    missing = 0
    prev = None
    for count, f in enumerate(fs, 1):
        if head is None:
            head = f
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
            if (not 1 <= step <= 3 or not 0 <= t-prev["t"] <= .6
                    or dist(prev["pos"], f["pos"]) > step*v/216 + 1):
                return False
        prev = f
        if collect is not None:
            collect.append(f)
    return (head is not None and missing <= count*.01 and 0 <= head["t"] < .1 and prev["t"] >= 10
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


def analyze(frames, *, recorded=None):
    """Call only with laps already accepted by the history quality filter."""
    if recorded is not None:
        saved = []
        if not _valid(frames, saved):
            return None
        frames = saved
        first = frames[0]
        if (abs(len(frames)-recorded['ms']*.06) > max(30, len(frames)*.015)
                or any(first.get(k) != recorded[k] for k in ('sid','lid','lap','car'))):
            return None
    elif not _valid(frames):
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


def _splits(trace):
    """Keep combinations intact by splitting only during sustained acceleration."""
    marks = [0]
    length = trace[-1][1]
    spacing = max(250, length/12)
    for i in range(4, len(trace)-5):
        s = trace[i][1]
        if s-trace[marks[-1]][1] < spacing or length-s < spacing*.65:
            continue
        if all(p[7] >= 90 and p[6] <= 3 for p in trace[i-4:i+5]):
            marks.append(i)
    return marks+[len(trace)-1]


def _match(ref, lap, marks, strict=None):
    """Interpolate local XYZ crossings; never match the far side of a hairpin."""
    trace = lap["trace"]
    scale = trace[-1][1]/ref[-1][1]
    if not .985 <= scale <= 1.025:
        return None
    cursor = 0
    aligned = []
    for i in sorted(set(marks) | set(range(0, len(ref), 12))):
        p = ref[i]
        target = p[1]*scale
        while cursor < len(trace)-2 and trace[cursor+1][1] < target-40:
            cursor += 1
        j = cursor
        nearest = None
        while j+1 < len(trace) and trace[j][1] <= target+40:
            a, b = trace[j], trace[j+1]
            j += 1
            dx, dy, dz = (b[k]-a[k] for k in (2,3,4))
            norm = dx*dx+dy*dy+dz*dz
            if not norm:
                continue
            u = ((p[2]-a[2])*dx+(p[3]-a[3])*dy+(p[4]-a[4])*dz)/norm
            u = max(0., min(1., u))
            err = dist(p[2:5], (a[2]+u*dx,a[3]+u*dy,a[4]+u*dz))
            if nearest is None or err < nearest[0]:
                nearest = (err, a[0]+u*(b[0]-a[0]), a[5]+u*(b[5]-a[5]), a[1]+u*(b[1]-a[1]))
        if nearest is None or nearest[0] > 14:
            return None
        if i not in marks:
            continue
        err, frame, speed, s = nearest
        if i in (0,len(ref)-1):
            frame, s, _, _, _, speed, _, _ = trace[0 if not i else -1]
        elif err > 8 and (strict is None or i in strict):
            return None
        if aligned and (frame <= aligned[-1][0] or s <= aligned[-1][2]):
            return None
        aligned.append((frame,speed,s))
    return aligned


def corner_times(laps):
    """Use identical spatial gates for the whole review, including earlier runs."""
    if not laps or not laps[0].get('trace'):
        return
    ref = laps[0]['trace']
    gates = []
    # Half-second chords suppress single-frame steering and GPS jitter.
    for i in range(5, len(ref)-5):
        a, b, c = ref[i-5], ref[i], ref[i+5]
        x, z = b[2]-a[2], b[4]-a[4]
        u, v = c[2]-b[2], c[4]-b[4]
        if min(x*x+z*z, u*u+v*v) < 9:
            continue
        if abs(atan2(x*v-z*u, x*u+z*v)) < radians(10):
            continue
        if gates and i-5 <= gates[-1]:
            gates[-1] = i+5
        else:
            gates.extend([i-5, i+5])
    if not gates or ref[-1][1] < 100:
        return
    for row in laps:
        if row.get('car') != laps[0].get('car') or not row.get('trace'):
            continue
        trace = row['trace']
        match = ([(ref[i][0],) for i in gates] if trace is ref else _match(ref, row, gates))
        if match and trace[-1][0] > 0:
            frames = sum(b[0]-a[0] for a, b in zip(match[::2], match[1::2]))
            row['corner_ms'] = round(frames*row['ms']/trace[-1][0])


def potential(laps):
    """Observed compatible segments only. Caller groups car, course and conditions."""
    rows = [r for r in laps if r.get("trace") and type(r.get("ms")) is int and
            r["ms"] > 0 and abs((r["trace"][-1][0]+1)/60-r["ms"]/1000) <= .6]
    if not rows:
        return None
    latest = rows[-1]
    rows = [r for r in rows if r.get("car") == latest.get("car")]
    best = min(rows, key=lambda r:r["ms"])
    ref = best["trace"]
    if ref[-1][1] < 100:
        return None
    marks = _splits(ref)
    aligned = []
    for r in rows:
        match = ([(ref[i][0],ref[i][5],ref[i][1]) for i in marks]
                 if r is best else _match(ref,r,marks))
        if match is None:
            if r is latest:
                return None
            continue
        times = [round(frame*r["ms"]/r["trace"][-1][0]) for frame, _, _ in match]
        aligned.append((r, match, times))
    if len(aligned) < 2:
        return None
    segments = []
    for n, (left,right) in enumerate(zip(marks,marks[1:]),1):
        span = ref[right][1]-ref[left][1]
        eligible = []
        for r, match, times in aligned:
            elapsed = times[n]-times[n-1]
            if r is best:
                baseline = elapsed
            if r is latest:
                current = elapsed
                exit_speed = match[n][1]
            if (r is best or (match[n][2]-match[n-1][2] >= .985*span and
                    abs(match[n-1][1]-ref[left][5]) <= 6 and
                    match[n][1] >= ref[right][5]-4)):
                eligible.append(elapsed)
        points = [[round(p[2],1),round(p[4],1)] for p in ref[left:right:max(1,(right-left)//40)]+[ref[right]]]
        segments.append(dict(n=n,points=points,best_ms=min(eligible),loss_ms=current-baseline,
                             exit_kmh=round(exit_speed,1),ref_exit_kmh=round(ref[right][5],1)))
    ms = sum(x["best_ms"] for x in segments)
    return dict(best_ms=best["ms"],potential_ms=ms,gain_ms=best["ms"]-ms,segments=segments)
