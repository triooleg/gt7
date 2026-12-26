"""Straight-line longitudinal slip estimate, FL/FR/RL/RR. No drive-axle inference."""

from collections import deque
from math import atan2, dist, isfinite
from statistics import median


MIN_KMH = 30
STRAIGHT_SECONDS = .4
MAX_HEADING_RAD = .012
MAX_GAP_SECONDS = .16
FILTER_SECONDS = .12
HOLD_SECONDS = .30
# Diagnostic candidates only. In two local straight-line traces normal heavy
# throttle p95 was below +2%, heavy braking p05 above -13% across all wheels.
SPIN_PCT = 6
LOCK_PCT = -15
PEDAL_PCT = 30


def _number(value):
    return type(value) in (int, float) and isfinite(value)


class Grip:
    def __init__(self):
        self.key = None
        self.path = deque(maxlen=64)
        self.samples = [deque(maxlen=16) for _ in range(4)]
        self.pending = [None]*4

    def reset(self):
        self.path.clear()
        self._clear_wheels()

    def _clear_wheels(self):
        for samples in self.samples:
            samples.clear()
        self.pending = [None]*4

    def _straight(self, f, pit, now):
        v, pos = f.get("speed"), f.get("pos")
        if pit:
            return "pit"
        if (f.get("state") != "running" or f.get("finished") or f.get("offTrack")
                or f.get("projectionOK") is False or f.get("stale")
                or not _number(now) or not isinstance(pos, (list, tuple))
                or len(pos) != 3 or not all(map(_number, pos))):
            return "quality"
        if not _number(v) or not MIN_KMH < v < 600:
            return "speed"
        if str(f.get("gear")) not in ("1","2","3","4","5","6","7","8","9","10"):
            return "direction"
        if self.path:
            then, last = self.path[-1]
            dt = now - then
            step = dist(last, pos)
            if not 0 < dt <= MAX_GAP_SECONDS or not .55 <= step*3.6/(v*dt) <= 1.45:
                return "quality"
        self.path.append((now, tuple(pos)))
        while len(self.path) > 2 and now - self.path[1][0] >= STRAIGHT_SECONDS:
            self.path.popleft()
        if len(self.path) < 4 or now-self.path[0][0] < STRAIGHT_SECONDS - 1e-6:
            return "missing"
        # Compare headings over two halves of the same physical time window.
        a, b = self.path[0][1], self.path[len(self.path)//2][1]
        x, z = b[0]-a[0], b[2]-a[2]
        u, w = pos[0]-b[0], pos[2]-b[2]
        if x*u+z*w <= 0:
            return "direction"
        if abs(atan2(x*w-z*u, x*u+z*w)) > MAX_HEADING_RAD:
            return "turn"
        return "straight"

    def _wheel(self, i, speed, wheel, gas, brake, now):
        samples = self.samples[i]
        if not _number(wheel) or not 0 <= wheel <= 2.5*speed:
            samples.clear()
            self.pending[i] = None
            return None, "unknown"
        samples.append((now, 100*(wheel-speed)/speed))
        while now-samples[0][0] > FILTER_SECONDS:
            samples.popleft()
        if len(samples) < 2:
            return None, "unknown"
        value = median(v for _, v in samples)
        flag = "normal"
        if _number(gas) and _number(brake):
            if gas >= PEDAL_PCT and brake <= 5 and value >= SPIN_PCT:
                flag = "spin"
            if brake >= PEDAL_PCT and gas <= 5 and value <= LOCK_PCT:
                flag = "lock"
        if not self.pending[i] or self.pending[i][0] != flag:
            self.pending[i] = flag, now
        if now - self.pending[i][1] < HOLD_SECONDS:
            flag = "normal"
        return round(value, 1), flag

    def update(self, f, service=None, stint=None):
        stint = stint or {}
        key = (f.get("sid"), f.get("car"), stint.get("setId"), stint.get("surface"))
        if self.key != key:
            self.reset()
            self.key = key
        now = f.get("mono", f.get("t"))
        pit = f.get("pitActive") or (service and service.get("active"))
        reason = self._straight(f, pit, now)
        slip, flags = [None]*4, ["unknown"]*4
        if reason == "straight":
            wheels = f.get("wheelKmh")
            for i in range(4):
                w = wheels[i] if isinstance(wheels, (list, tuple)) and len(wheels) == 4 else None
                slip[i], flags[i] = self._wheel(i, f["speed"], w, f.get("gas"), f.get("brake"), now)
            if not any(value is not None for value in slip):
                reason = "missing"
        elif reason in ("missing", "turn"):
            self._clear_wheels()
        else:
            self.reset()
        confirm = bool(stint.get("confirm"))
        report = dict(trend="unknown", reason="insufficient", observations=stint.get("laps", 0),
                      brake_pct=None, pace_pct=None, recheck=None, replace=False)
        if pit or confirm:
            report["reason"] = "pit" if pit else "service"
        elif stint.get("assessment"):
            report.update(stint["assessment"])
        return dict(report, slip=slip, flags=flags, slipReason=reason, confirm=confirm,
                    source="estimate", unit="%", state="experimental", age_ms=0,
                    sid=f.get("sid"), lap=f.get("lap"), seq=f.get("seq"))
