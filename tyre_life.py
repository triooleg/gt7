"""Relative braking performance, not tyre wear or compound telemetry."""

from math import dist, isfinite
from statistics import median


def _valid(x):
    return type(x) in (int, float) and isfinite(x)


def _vector(v, n):
    return isinstance(v, (list, tuple)) and len(v) == n and all(map(_valid, v))


class TyreLife:
    """Estimate laps until comparable braking deceleration falls by 10%."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.sid = self.lap = self.ref = None
        self.count = 0
        self.history = []
        self.result = dict(laps=0, loss=None, remaining=None)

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
        if (not all(map(_valid, (t, s, speed, brake, gas))) or not _vector(pos, 3)
                or not 12 <= speed <= 600 or not 0 <= brake <= 100 or not 0 <= gas <= 100
                or (self.time is None and (s > 10 or t > .5))
                or (self.time is not None and (not 0 <= t-self.time <= .35
                    or not 0 <= s-self.distance <= 8 + (t-self.time)*speed/2))
                or (_valid(fuel) and _valid(self.fuel) and fuel > self.fuel + .05)):
            self.bad = True
            return self.result
        if self.time is None:
            self.origin = tuple(pos)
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
        self.window.append((t, tuple(pos), speed, brake, slip))
        start, xyz, initial, _, _ = self.window[0]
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
            self.zones.append((xyz, initial, pressure, slip, decel))

    def _finish(self):
        self.result = dict(laps=self.count, loss=None, remaining=None)
        if (self.bad or len(self.zones) < 3 or self.distance < 500
                or self.time < 15 or dist(self.origin, self.end) > 45):
            return
        if self.ref is None:
            self.ref = self.zones, self.time, self.distance
            self.count = 1
            self.history = [(self.lap, 0.)]
            self.result["laps"] = 1
            return
        zones, duration, length = self.ref
        if abs(self.distance/length - 1) > .025 or abs(self.time/duration - 1) > .07:
            return
        unused = list(self.zones)
        losses = []
        for xyz, speed, brake, slip, decel in zones:
            if not unused:
                break
            match = min(unused, key=lambda z: dist(xyz, z[0]))
            point, v, pressure, rolling, a = match
            if (dist(xyz, point) > 22 or abs(v/speed-1) > .08
                    or abs(pressure-brake) > 4 or abs(rolling-slip) > .035):
                continue
            unused.remove(match)
            losses.append(100*(1-a/decel))
        if len(losses) < 3 or len(losses) < len(zones)*.6:
            return
        loss = median(losses)
        if abs(loss) > 20 or sum(abs(n-loss) <= 5 for n in losses) < max(3, .6*len(losses)):
            return
        self.count += 1
        self.history = (self.history + [(self.lap, loss)])[-6:]
        self.result["laps"] = self.count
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
