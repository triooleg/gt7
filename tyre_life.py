"""Relative braking performance, not tyre wear or compound telemetry."""

from collections import defaultdict
from math import dist, isfinite, floor, hypot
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


def _condition(laps=0, zones=0):
    return dict(laps=laps, zones=zones, front=None, rear=None, confidence="low",
                paceLossMs=None, remaining=None, replace=False)


class _AxleTrend:
    """Relative performance index. Slip by itself cannot identify tyre wear."""

    def __init__(self):
        self.base = None
        self.history = []
        self.laps = 0
        self.condition = _condition()
        self.start(True)

    def start(self, partial):
        self.skip = partial
        self.origin = self.end = self.prev = None
        self.buffer = []
        self.samples = []
        self.level = None
        self.pace_ok = True

    def observe(self, f):
        if self.skip:
            return
        pos, t, s, speed = (f.get(k) for k in ("pos", "t", "s", "speed"))
        fuel, tank = f.get("fuel"), f.get("capacity")
        seq = f.get("seq")
        if not (_vector(pos, 3) and _valid(t) and _valid(s) and _valid(speed)):
            self.buffer.clear()
            if self.origin is not None:
                self.pace_ok = False
            return
        if self.origin is None:
            if t > .5 or s > 10 or t < 0 or s < 0:
                self.skip = True
                return
            self.origin = tuple(pos)
            if _valid(tank) and _valid(fuel) and 0 <= fuel <= tank and tank > 0:
                self.level = fuel/tank
        if self.prev:
            pt, ps, pn, pf = self.prev
            if _valid(fuel) and _valid(pf) and fuel > pf+.05:
                self.skip = True
                return
            # Exclude just the affected window. The next braking point can
            # still match even when the recording missed a packet elsewhere.
            if (not 0 < t-pt <= .18 or not 0 <= s-ps <= 5+(t-pt)*speed/2
                    or type(seq) is int and type(pn) is int and (seq-pn) % 2**32 != 1):
                self.buffer.clear()
                if not 0 <= t-pt <= .35 or s < ps:
                    self.pace_ok = False
        self.prev = (t, s, seq, fuel)
        self.end = tuple(pos)
        wheels, brake, gas = f.get("wheelKmh"), f.get("brake"), f.get("gas")
        if (f.get("offTrack") or f.get("trafficConfirmed") or f.get("gear") == "R"
                or f.get("state", "running") != "running" or f.get("projectionOK") is False):
            self.buffer.clear()
            self.pace_ok = False
            return
        if (not 35 <= speed <= 500 or not _vector(wheels, 4)
                or not _valid(brake) or not _valid(gas) or not 0 <= brake <= 100
                or not 0 <= gas <= 100 or min(wheels) < .65*speed or max(wheels) > 1.35*speed):
            self.buffer.clear()
            return
        # Average left and right to reduce the effect of differing turn radii.
        slip = [50*(wheels[i]+wheels[i+1])/speed-100 for i in (0, 2)]
        self.buffer.append((t, pos, speed, brake, gas, *slip))
        if len(self.buffer) >= 64:
            self.buffer.clear()
        elif t-self.buffer[0][0] >= .35:
            self._sample(s)
            self.buffer.clear()

    def _sample(self, s):
        rows = self.buffer
        if len(rows) < 4 or len(self.samples) >= 1024:
            return
        a, b, c = rows[0], rows[len(rows)//2], rows[-1]
        dx, dz = c[1][0]-a[1][0], c[1][2]-a[1][2]
        length = hypot(dx, dz)
        if length < 3 or abs(length-b[2]*(c[0]-a[0])/3.6) > length*.2:
            return
        turn = ((b[1][0]-a[1][0])*dz-(b[1][2]-a[1][2])*dx)*4/length**2
        brake, gas, front, rear = (median(r[k] for r in rows) for k in range(3, 7))
        accel = (c[2]-a[2])/(3.6*(c[0]-a[0]))
        if brake >= 55 and gas < 5 and accel < -3:
            kind, performance = "brake", -accel
            front, rear = -front, -rear
        elif gas >= 65 and brake < 5 and accel > 1:
            kind, performance = "drive", accel
        elif abs(turn) >= .05 and brake < 20:
            kind, performance = "bend", b[2]
            front, rear = abs(front), abs(rear)
        else:
            return
        self.samples.append((s, b[1], (dx/length, dz/length), turn, b[2], brake, gas,
                             kind, performance, front, rear))

    def _matches(self):
        # A spatial grid avoids a full trace scan on every frame. Each 100 m
        # region contributes once per phase, independent of time spent there.
        grid = self.base[0]
        scores = defaultdict(list)
        for _, pos, heading, turn, speed, brake, gas, phase, perf, front, rear in self.samples:
            x, z = floor(pos[0]/16), floor(pos[2]/16)
            nearby = (v for i in range(x-1, x+2) for j in range(z-1, z+2)
                      for v in grid.get((i, j, phase), ()))
            ref = min(nearby, key=lambda v: dist(v[1], pos), default=None)
            if not ref or dist(ref[1], pos) > 15 or dist(ref[2], heading) > .2:
                continue
            if (abs(ref[3]-turn) > .08 or abs(speed/ref[4]-1) > .12
                    or abs(brake-ref[5]) > 10 or abs(gas-ref[6]) > 12):
                continue
            # Both physical performance and excess slip must deteriorate.
            # Bound the index by the smaller change to reject pedal noise.
            drop = max(0., min(20., 100*(1-perf/ref[8])))
            scores[phase, int(ref[0]//100)].append(
                (min(drop, max(0., front-ref[9])), min(drop, max(0., rear-ref[10]))))
        return scores

    def finish(self, lap):
        self.condition = _condition(self.laps)
        if self.skip or not self.prev or len(self.samples) < 3 or self.level is None:
            return
        t, s = self.prev[:2]
        if s < 500 or t < 15 or dist(self.origin, self.end) > 45:
            return
        if self.base is None:
            if not self.pace_ok or len({int(v[0]//100) for v in self.samples}) < 3:
                return
            grid = defaultdict(list)
            for sample in self.samples:
                x, _, z = sample[1]
                grid[floor(x/16), floor(z/16), sample[7]].append(sample)
            self.base = grid, self.level, t, s
            self.laps = 1
            self.condition = _condition(1)
            return
        _, level, duration, length = self.base
        if abs(self.level-level) > MAX_TANK_DIFFERENCE or abs(s/length-1) > .025 or abs(t/duration-1) > .08:
            return
        scores = self._matches()
        zones = len({i for _, i in scores})
        if zones < 3:
            return
        self.laps += 1
        # Keep each phase independent: long straights must not drown out
        # reduced grip in braking zones, or vice versa.
        phases = {kind for kind, _ in scores}
        losses = [max((median(median(p[k] for p in values)
                              for (kind, _), values in scores.items() if kind == phase)
                       for phase in phases if sum(kind == phase for kind, _ in scores) >= 3),
                      default=None) for k in (0, 1)]
        pace = round((t-duration)*1000) if self.pace_ok else None
        self.condition = dict(_condition(self.laps, zones), paceLossMs=max(0, pace) if pace is not None else None)
        if None in losses:
            return
        if self.history and lap-self.history[-1][0] > 2:
            self.history.clear()
        self.history = (self.history+[(lap, *(round(x, 3) for x in losses), pace)])[-5:]
        for k, key in enumerate(("front", "rear"), 1):
            # A single bad lap must not drag a two-lap estimate into a warning.
            recent = [h[k] for h in self.history[-3:]]
            estimate = min(recent) if len(recent) == 2 else median(recent)
            self.condition[key] = round(100-estimate, 1)
        if len(self.history) < 2:
            return
        self.condition["confidence"] = "medium"
        if (len(self.history) < 3 or self.history[-2][0] != lap-1
                or any(h[3] is None for h in self.history[-3:])):
            return
        self.condition["confidence"] = "high"
        for k in (1, 2):
            y = [h[k] for h in self.history]
            # A persistently poor set can plateau: absence of a slope rules
            # out extrapolation, not an independent service recommendation.
            if min(y[-2:]) >= 8 and min(h[3] for h in self.history[-2:]) >= duration*1000*PACE_LOSS_PCT/100:
                self.condition["replace"] = True
            x = [h[0] for h in self.history]
            slope = median((y[j]-y[i])/(x[j]-x[i]) for j in range(len(y)) for i in range(j))
            if (slope < .4 or y[-1] < 4 or any(b < a-.5 for a, b in zip(y, y[1:]))
                    or any(abs(y[-1]-p-slope*(lap-i)) > 1.5 for i,p in zip(x,y))):
                continue
            remaining = max(0., (10-y[-1])/slope)
            if remaining <= 10 and (self.condition["remaining"] is None or remaining < self.condition["remaining"]):
                self.condition["remaining"] = round(remaining, 1)


class TyreLife:
    """Estimate laps until comparable braking deceleration falls by 10%."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.pace_times = []
        self.brake_index = None
        self.brake_baseline = None
        self.axles = _AxleTrend()
        self.comparable = []
        self.trend = {}
        self.sid = self.lap = self.ref = self.car = None
        self.count = 0
        self.history = []
        self.result = dict(laps=0, loss=None, remaining=None)
        self.assessment = dict(reason="insufficient")
        self.evidence = []

    def service(self, f):
        """Discard the pit lap but retain a baseline for a confirmed fuel-only stop."""
        self.pace_times = []
        self.brake_index = None
        self.brake_baseline = None
        self.axles = _AxleTrend()
        self.comparable = []
        self.trend = {}
        self.sid = f["sid"]
        self._start(f["lap"], True)
        self.result = dict(laps=self.count, loss=None, remaining=None)
        self.assessment = dict(reason="insufficient")
        self.evidence.clear()

    def _start(self, lap, partial):
        self.axles.start(partial)
        self.lap, self.bad = lap, partial
        self.time = self.distance = self.fuel = None
        self.zones, self.window = [], []
        self.used = False

    @property
    def condition(self):
        return self.axles.condition

    def update(self, f):
        sid, lap = f.get("sid"), f.get("lap")
        if not sid or type(lap) is not int or lap < 1 or f.get("finished"):
            self.reset()
            return self.result
        car = f.get("car")
        if (sid != self.sid or lap < self.lap or lap > self.lap + 1
                or self.car is not None and car is not None and self.car != car):
            self.reset()
            self.sid = sid
            self._start(lap, True)  # May be mid-lap on connection or service.
        elif lap != self.lap:
            if (not self.bad and self.axles.pace_ok and not self.axles.skip
                    and self.distance is not None and self.distance >= 500 and self.time >= 15
                    and dist(self.origin, self.end) <= 45):
                # Prefer the official time only if it belongs to this crossing.
                last = f.get("last")
                seconds = last/1000 if _valid(last) and abs(last/1000-self.time) < .35 else self.time
                self.pace_times = (self.pace_times + [seconds])[-5:]
            else:
                self.pace_times = []
            self.axles.finish(self.lap)
            self._finish()
            self._start(lap, False)
        if car is not None:
            self.car = car
        if f.get("pitActive"):
            self.reset()
            return self.result
        if (f.get("tech") or {}).get("noFull") or (f.get("c") or {}).get("surface","TTTT") != "TTTT":
            # Keep the rest of this lap usable. Never compare grass/traction cuts to asphalt.
            self.axles.buffer.clear()
            self.window.clear()
            return self.result
        self.axles.observe(f)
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

    def _trend(self, zones, pace):
        # Secondary corroboration only. Never substitutes a tread percentage or triggers a pit call.
        values = []
        free = list(self.zones)
        for pos, speed, brake, slip, decel, _, direction in zones:
            matches = [p for p in free if dist(pos,p[0]) <= 32 and abs(p[1]/speed-1) <= .1
                       and abs(p[2]-brake) <= 7 and abs(p[3]-slip) <= .05
                       and sum(a*b for a,b in zip(p[6],direction)) > 0]
            if matches:
                match = min(matches,key=lambda p:dist(pos,p[0]))
                free.remove(match)
                values.append(100*(1-match[4]/decel))
        self.trend = dict(zones=len(values), state="learning")
        if len(values)<2 or max(values)-min(values)>10 or abs(median(values))>18:
            return
        if self.comparable and self.comparable[-1][0]+1 != self.lap:
            self.comparable.clear()
        self.comparable = (self.comparable+[(self.lap,median(values),pace)])[-3:]
        if len(self.comparable)<2:
            return
        loss = median(v for _,v,_ in self.comparable)
        slower = min(v for _,_,v in self.comparable) > .01
        self.trend.update(loss=round(loss,1), state="check" if slower and
                          min(v for _,v,_ in self.comparable)>=5 else "measured")

    def _finish(self):
        self.trend = {}
        self.brake_index = None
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
            self.brake_baseline = 100.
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
        self._trend(zones, self.time/duration-1)
        unused = list(self.zones)
        losses = []
        distances = []
        flat = []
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
                if all(abs(v[1]) <= .03*hypot(v[0],v[2]) for v in (direction,heading)):
                    flat.append(100*base/measured)
        if len(losses) < 3 or len(losses) < len(zones)*.6:
            return
        loss = median(losses)
        if abs(loss) > 20 or sum(abs(n-loss) <= 5 for n in losses) < max(3, .6*len(losses)):
            return
        self.count += 1
        self.history = (self.history + [(self.lap, loss)])[-6:]
        self.result["laps"] = self.count
        self._compare(distances, 100*(self.time/duration-1))
        if len(flat) >= 2 and "brake_pct" in self.assessment:
            if self.brake_baseline is None:
                # Service keeps the original trend for fuel-only stops, while the
                # separate index needs a new baseline on the first complete lap.
                self.brake_baseline = median(flat)
                flat = []
            if flat:
                self._brake_index(flat)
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

    def _brake_index(self, flat):
        flat = [100*v/self.brake_baseline for v in flat]
        centre = median(flat)
        scatter = median(abs(v-centre) for v in flat)
        self.brake_index = dict(index=round(centre,1), zones=len(flat), lap=self.lap,
                                mad=round(scatter,1), confidence="experimental")
