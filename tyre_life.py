"""Relative braking performance, not tyre wear or compound telemetry."""

from math import dist, isfinite, floor
from statistics import median

INTERVAL_KMH = 10
ZONE_RADIUS_M = 22
MAX_TANK_DIFFERENCE = .15
DISTANCE_LOSS_PCT = 5
PACE_LOSS_PCT = 1.5


def _valid(x):
    return type(x) in (int, float) and isfinite(x)


def _vector(v, n):
    return isinstance(v, (list, tuple)) and len(v) == n and all(map(_valid, v))


def _braking_distance(trace, upper):
    """Interpolate cumulative distance at two fixed speed crossings."""
    high = None
    lower = upper - INTERVAL_KMH
    for (v, s), (w, t) in zip(trace, trace[1:]):
        if t <= s or w > v + .5:
            return None
        if v > w and v >= upper >= w:
            high = s + (t-s)*(v-upper)/(v-w)
        if v > w and v >= lower >= w and high is not None:
            return s + (t-s)*(v-lower)/(v-w) - high


class TyreLife:
    """Estimate laps until comparable braking deceleration falls by 10%."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.sid = self.lap = self.ref = None
        self.count = 0
        self.history = []
        self.result = dict(laps=0, loss=None, remaining=None)
        self.assessment = dict(reason="insufficient")
        self.evidence = []

    def service(self, f):
        """Discard the pit lap but retain a baseline for a confirmed fuel-only stop."""
        self.sid = f["sid"]
        self._start(f["lap"], True)
        self.result = dict(laps=self.count, loss=None, remaining=None)
        self.assessment = dict(reason="insufficient")
        self.evidence.clear()

    def _start(self, lap, partial):
        self.lap, self.bad = lap, partial
        self.time = self.distance = self.fuel = None
        self.zones, self.window = [], []
        self.used = False

    def update(self, f):
        sid, lap = f.get("sid"), f.get("lap")
        if not sid or type(lap) is not int or lap < 1 or f.get("finished"):
            self.reset()
            return self.result
        if sid != self.sid or lap < self.lap or lap > self.lap + 1:
            self.reset()
            self.sid = sid
            self._start(lap, True)  # May be mid-lap on connection or service.
        elif lap != self.lap:
            self._finish()
            self._start(lap, False)
        if f.get("pitActive"):
            self.reset()
            return self.result
        if self.bad:
            return self.result
        t, s, fuel = f.get("t"), f.get("s"), f.get("fuel")
        speed, brake, gas = f.get("speed"), f.get("brake"), f.get("gas")
        pos = f.get("pos")
        if (f.get("offTrack") or f.get("projectionOK") is False or f.get("gear") == "R"
                or not all(map(_valid, (t, s, speed, brake, gas))) or not _vector(pos, 3)
                or not 12 <= speed <= 600 or not 0 <= brake <= 100 or not 0 <= gas <= 100
                or (self.time is None and (s > 10 or t > .5))
                or (self.time is not None and (not 0 <= t-self.time <= .35
                    or not 0 <= s-self.distance <= 8 + (t-self.time)*speed/2))
                or (_valid(fuel) and _valid(self.fuel) and fuel > self.fuel + .05)):
            self.bad = True
            return self.result
        if self.time is None:
            self.origin = tuple(pos)
            capacity = f.get("capacity")
            self.level = (fuel / capacity if _valid(capacity) and capacity > 0
                          and _valid(fuel) and 0 <= fuel <= capacity else None)
        self.time, self.distance, self.fuel, self.end = t, s, fuel, pos
        if brake < 35:
            self.window.clear()
            self.used = False
        elif not self.used:
            self._sample(t, pos, speed, brake, gas, f.get("wheelKmh"))
        return self.result

    def _sample(self, t, pos, speed, brake, gas, wheels):
        if brake < 65 or gas > 5 or speed < 55:
            self.window.clear()
            return
        # One wheel can briefly unload on an apex. Require a stable majority,
        # and still reject a locked wheel, a spin or several outliers.
        if (not _vector(wheels, 4) or any(not .5 <= w/speed <= 1.25 for w in wheels)
                or sum(.76 <= w/speed <= 1.10 for w in wheels) < 3):
            self.used = True
            return
        slip = 1 - median(wheels)/speed
        self.window.append((t, tuple(pos), speed, brake, slip, self.distance))
        start, xyz, initial, _, _, _ = self.window[0]
        dt = t-start
        if dt < .45:
            return
        self.used = True  # Only one sample per independent braking zone.
        if len(self.window) < 5 or dt > .66 or len(self.zones) >= 80:
            return
        decel = (initial-speed)/(3.6*dt)
        pressure = median(p[3] for p in self.window)
        slip = median(p[4] for p in self.window)
        if 2 <= decel <= 30 and -.02 <= slip <= .15:
            trace = [(p[2], p[5]) for p in self.window]
            direction = tuple(b-a for a, b in zip(xyz, pos))
            self.zones.append((xyz, initial, pressure, slip, decel, trace, direction))

    def _compare(self, distances, pace):
        if len(distances) < 2 or self.level is None or self.reference_level is None:
            self.evidence.clear()
            return
        longer = median(distances)
        if abs(longer) > 30 or max(abs(d-longer) for d in distances) > 10:
            self.evidence.clear()
            return
        self.evidence = (self.evidence + [(longer, pace)])[-2:]
        self.assessment = dict(reason="insufficient", brake_pct=round(longer, 1),
                               pace_pct=round(pace, 1), recheck=1)
        if len(self.evidence) < 2:
            return
        braking = all(d >= DISTANCE_LOSS_PCT for d, _ in self.evidence)
        slower = all(p >= PACE_LOSS_PCT for _, p in self.evidence)
        declining = braking and slower
        self.assessment.update(trend="declining" if declining else "stable",
                               reason="declining" if declining else "pace" if slower else "stable",
                               replace=declining and self.count >= 4,
                               recheck=1 if braking or slower else 2)

    def _finish(self):
        self.result = dict(laps=self.count, loss=None, remaining=None)
        self.assessment = dict(reason="quality" if self.count else "insufficient")
        if self.history and self.lap - self.history[-1][0] > 1:
            self.evidence.clear()
        if (self.bad or len(self.zones) < 3 or self.distance < 500
                or self.time < 15 or dist(self.origin, self.end) > 45):
            return
        if self.ref is None:
            self.ref = self.zones, self.time, self.distance
            self.reference_level = self.level
            self.count = 1
            self.history = [(self.lap, 0.)]
            self.result["laps"] = 1
            return
        zones, duration, length = self.ref
        if (self.level is not None and self.reference_level is not None
                and abs(self.level-self.reference_level) > MAX_TANK_DIFFERENCE):
            return
        if abs(self.distance/length - 1) > .025 or abs(self.time/duration - 1) > .07:
            return
        unused = list(self.zones)
        losses = []
        distances = []
        for xyz, speed, brake, slip, decel, trace, direction in zones:
            if not unused:
                break
            match = min(unused, key=lambda z: dist(xyz, z[0]))
            point, v, pressure, rolling, a, samples, heading = match
            if (dist(xyz, point) > ZONE_RADIUS_M or abs(v/speed-1) > .08
                    or abs(pressure-brake) > 4 or abs(rolling-slip) > .035):
                continue
            unused.remove(match)
            losses.append(100*(1-a/decel))
            if sum(x*y for x, y in zip(direction, heading)) <= 0:
                continue
            upper = 5*floor((speed-3)/5)
            base, measured = _braking_distance(trace, upper), _braking_distance(samples, upper)
            if base and measured:
                distances.append(100*(measured/base-1))
        if len(losses) < 3 or len(losses) < len(zones)*.6:
            return
        loss = median(losses)
        if abs(loss) > 20 or sum(abs(n-loss) <= 5 for n in losses) < max(3, .6*len(losses)):
            return
        self.count += 1
        self.history = (self.history + [(self.lap, loss)])[-6:]
        self.result["laps"] = self.count
        self._compare(distances, 100*(self.time/duration-1))
        if self.count < 3:
            return
        self.result["loss"] = round(max(0., loss), 1)
        if self.count < 4 or self.history[-1][0] - self.history[0][0] > 8:
            return
        # Robust slope in actual laps, including any intervening rejected laps.
        slope = median((y-x)/(j-i) for i, x in self.history for j, y in self.history if j > i)
        intercept = median(y-slope*i for i, y in self.history)
        if (slope < .4 or loss < 2
                or any(abs(y-intercept-slope*i) > 1.5 for i, y in self.history)):
            return
        estimate = max(0., (10-loss)/slope)
        if estimate <= 10:
            self.result["remaining"] = round(estimate, 1)
