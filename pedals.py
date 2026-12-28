"""PAD-01. Interpolated pedal actions on one uninterrupted projected zone."""

from math import isfinite
from statistics import median


ACTIVE = 10.0  # percent of full travel
HOLD_SECONDS = .10
TRACE_POINTS = 80
MAX_FRAME_SECONDS = .075  # supports both 20 and 60 Hz


def _smooth(values):
    return [values[0], *(median(values[i-1:i+2]) for i in range(1, len(values)-1)),
            values[-1]]


def _cross(a, b, threshold):
    return (threshold-a)/(b-a)


def _intervals(times, values, threshold=ACTIVE):
    """Continuous intervals above the threshold. No extrapolation beyond samples."""
    start = times[0] if values[0] > threshold else None
    for i, (a, b) in enumerate(zip(values, values[1:])):
        if (a > threshold) == (b > threshold):
            continue
        t = times[i] + (times[i+1]-times[i])*_cross(a, b, threshold)
        if b > threshold:
            start = t
        else:
            yield start, t
            start = None
    if start is not None:
        yield start, times[-1]


def _transition(times, values, start, end, falling=False):
    """Return duration and signed rate of a complete 60-point transition."""
    first = None
    for i, (a, b) in enumerate(zip(values, values[1:])):
        if times[i+1] < start or times[i] > end:
            continue
        if falling:
            a, b = 100-a, 100-b
        if b < 20:
            first = None
        if a <= 20 < b:
            first = times[i] + (times[i+1]-times[i])*_cross(a, b, 20)
        if first is not None and a < 80 <= b:
            last = times[i] + (times[i+1]-times[i])*_cross(a, b, 80)
            if start <= first < last <= end:
                return round((last-first)*1000), round((-60 if falling else 60)/(last-first), 1), first
    return None, None, None


def _station(times, positions, t):
    if t is None or t == times[0]:
        return None
    for i, end in enumerate(times[1:]):
        if end >= t:
            u = (t-times[i])/(end-times[i])
            return round(positions[i] + u*(positions[i+1]-positions[i]), 2)


def _trace(positions, gas, brake):
    """Retain endpoints and the strongest pedal movement in each time bucket."""
    n = len(positions)
    indices = range(n)
    if n > TRACE_POINTS:
        indices = [0]
        for j in range(TRACE_POINTS-2):
            lo = 1 + j*(n-2)//(TRACE_POINTS-2)
            hi = 1 + (j+1)*(n-2)//(TRACE_POINTS-2)
            indices.append(max(range(lo, hi), key=lambda i:
                               abs(gas[i]-gas[i-1])+abs(brake[i]-brake[i-1])))
        indices.append(n-1)
    return [[round(positions[i], 2), round(gas[i], 1), round(brake[i], 1)] for i in indices]


def measure(points):
    """Use actual frame times in seconds and reference-line stations in metres."""
    if len(points) < 3 or any(p.get("gap") for p in points):
        return None
    times, positions, gas, brake = ([p.get(k) for p in points] for k in ("t", "s", "gas", "brake"))
    if (any(type(v) not in (int, float) or not isfinite(v) for v in times+positions+gas+brake)
            or any(not 0 <= v <= 100 for v in gas+brake)
            or any(b < a for a, b in zip(positions, positions[1:]))):
        return None
    steps = [b-a for a, b in zip(times, times[1:])]
    if min(steps) <= 0 or max(steps) > min(MAX_FRAME_SECONDS, median(steps)*1.75):
        return None
    gas, brake = _smooth(gas), _smooth(brake)
    braking = list(_intervals(times, brake))
    throttle = list(_intervals(times, gas))
    overlap = sum(max(0., min(b, d)-max(a, c)) for a, b in braking for c, d in throttle
                  if c < b and d > a)
    start, release = next(((a, b) for a, b in braking if b-a >= HOLD_SECONDS), (None, None))
    onset = next((a for a, b in throttle if b-a >= HOLD_SECONDS and a > times[0]
                  and (start is None or a >= start)), None)
    release_ms = release_rate = rise_ms = rise_rate = delay_ms = taper = None
    if start is not None:
        # The 80→20% taper must belong to the first braking action.
        release_ms, release_rate, taper = _transition(times, brake, start, release, True)
    if onset is not None:
        # A partial touch is an action for delay, but a subsequent full ramp
        # can still supply the first uninterrupted 20–80% measurement.
        rise_ms, rise_rate, _ = _transition(times, gas, onset, times[-1])
        if release is not None and release < times[-1] and onset > times[0]:
            delay_ms = round((onset-release)*1000)

    # A second drop is counted only after the driver has reopened the throttle.
    lifts = 0
    armed = False
    since = None
    for t, g in zip(times, gas):
        if onset is None or t < onset:
            continue
        if (g < 40 if armed else g >= 60):
            if since is None:
                since = t
            elif t-since >= HOLD_SECONDS-1e-8:
                lifts += int(armed)
                armed, since = not armed, None
        else:
            since = None
    # Observe a real transition before braking, not a low initial throttle.
    lift = next((b for a, b in _intervals(times, gas, 60)
                 if b-a >= HOLD_SECONDS and start is not None and b < start), None)
    return dict(lift_m=_station(times, positions, lift), release_ms=release_ms, rise_ms=rise_ms, release_rate=release_rate,
                taper_m=_station(times, positions, taper),
                release_m=_station(times, positions, release) if release != times[-1] else None,
                rise_rate=rise_rate, lifts=lifts, overlap_ms=round(overlap*1000),
                delay_ms=delay_ms, brake_m=_station(times, positions, start),
                gas_m=_station(times, positions, onset), trace=_trace(positions, gas, brake))
