"""Track-independent pit detection for GT7 A packets (no pit or compound field)."""

from math import isfinite
from statistics import median
from collections import deque
import os
from uuid import uuid4


def _number(x):
    return type(x) in (int, float) and isfinite(x)


def _temps(values):
    if (isinstance(values, (tuple, list)) and len(values) == 4
            and all(_number(t) and 10 < t < 200 for t in values)):
        return tuple(values)
    return None


class PitDisplay:
    """Read-only view of confirmed service and comparable GT7 lap times."""

    def __init__(self):
        self.sid = self.uid = self.stop_ms = None
        self.times = {}
        self.pace = self.loss = None

    def result(self, event):
        sid, lap, ms = event.get("sid"), event.get("lap"), event.get("last_ms")
        if (not sid or not event.get("comparable") or type(lap) is not int or lap <= 1
                or type(ms) is not int or not 5000 <= ms <= 1800000):
            return
        if sid != self.sid:
            self.sid = sid
            self.times.clear()
        if lap in self.times:
            return
        self.times[lap] = ms
        # Match the pace radio's median and compare three consecutive laps
        # against the preceding baseline. Do not count pit and out laps as a trend.
        values = list(self.times.values())
        self.pace = round(median(values)) if len(values) >= 3 else None
        self.loss = None
        if len(values) >= 6 and lap - list(self.times)[-6] == 5:
            self.loss = round(median(values[-3:]) - median(values[:-3]))

    def active(self, detector, engine, frame, now):
        if self.uid != detector.uid:
            self.uid, self.stop_ms = detector.uid, None
        if detector.still is not None and detector.speed < 2:
            self.stop_ms = max(0, round((now - detector.still) * 1000))
        capacity, level = detector.capacity, frame.get("fuel")
        if (not capacity or frame.get("capacity") != capacity or not _number(level)
                or not 0 <= level <= capacity or not frame.get("car")):
            level = None
        # Engineer deliberately clears the driving strategy while in the pits.
        # Project the current tank independently, without issuing a new call.
        reach = None
        if level is not None and engine.burn and engine.tank == capacity:
            rate = median(engine.burn)
            reserve = (engine.profile.get("reserve", 1) if engine.profile.get("litres") is True
                       else capacity * .01)
            if rate > 0 and _number(reserve) and 0 <= reserve <= capacity:
                reach = round(max(0, level - reserve) / rate, 2)
        return dict(elapsedMs=max(0, round((now - detector.entry) * 1000)), stopMs=self.stop_ms,
                    entryLevel=detector.base, level=level, rangeLaps=reach,
                    paceMs=self.pace if self.sid == engine.sid else None,
                    paceLossMs=self.loss if self.sid == engine.sid else None)


class PitStop:
    """Track a limiter transition and service, independently of recorder sessions."""

    def __init__(self):
        self.extended = os.getenv("GT7_EXT") == "1"
        self.reset()

    def reset(self):
        self.last = self.key = self.lap = self.speed = None
        self.moving = False
        self._clear()

    def _clear(self):
        self.entry = self.limit = self.still = self.exit = self.uid = None
        self.before = self.base = self.peak = self.capacity = None
        self.changed = self.stopped = False
        self.reset_count = self.fill_count = 0
        self.flow_points = deque(maxlen=36)
        self.flow = None

    def _observe_flow(self, now, level):
        """Estimate in native tank units per second, never infer litres."""
        rows = self.flow_points
        if level is None or not self.capacity:
            rows.clear()
            return
        if rows:
            dt, gain = now-rows[-1][0], level-rows[-1][1]
            if dt <= 0 or dt > .5 or gain < -.001 or gain > .35*self.capacity*dt + .01:
                rows.clear()
            elif dt < .15:
                return
        rows.append((now, level))
        if len(rows) >= 7:
            a = list(rows)[-7:]
            slopes = [(v-u)/(t-s) for (s,u),(t,v) in zip(a,a[1:])]
            rate = median(slopes)
            if (rate > .0005*self.capacity and
                    all(abs(x-rate) <= .2*rate for x in slopes)):
                self.flow = round(rate, 5)


    def _begin(self, now, lap, fuel, capacity, temps, limit=None):
        self.entry, self.entry_lap, self.limit = now, lap, limit
        self.base = self.peak = fuel
        self.capacity, self.before = capacity, temps

    def _result(self, done=False, measured=True):
        if self.uid is None:
            return None
        result = dict(id=self.uid, active=not done, done=done, lap=self.entry_lap,
                      capacity=self.capacity, finalLevel=self.peak if done and measured else None,
                      added=None if self.base is None or not measured else round(self.peak - self.base, 3),
                      tyres="likely" if self.changed else "unknown")
        if self.extended and done and measured and self.base is not None:
            result.update(entryLevel=self.base, measuredFlow=self.flow)
        return result

    def _service(self, fuel, temps):
        if fuel is not None and self.base is not None:
            # Require consecutive samples and ignore a one-frame tank spike.
            if fuel > self.peak + .001:
                if self.fill_count:
                    self.peak = max(self.peak, min(fuel, self.previous_fuel))
                self.fill_count += 1
                self.previous_fuel = fuel
            else:
                self.fill_count = 0
        if (temps and self.before and max(temps) - min(temps) < 1.5
                and all(old - new > 3 for old, new in zip(self.before, temps))):
            self.reset_count += 1
            self.changed |= self.reset_count >= 2
        else:
            self.reset_count = 0

    def update(self, f, now):
        state, lap, speed = f.get("state"), f.get("lap"), f.get("speed")
        total, car = f.get("total", 0), f.get("car")
        if self.last is not None and not 0 <= now - self.last <= 1.5:
            self.reset()
        # Loading frames can briefly carry zeroed channels at either pit gate.
        if state in ("menu", "unconfirmed") and (
            not car or type(lap) is not int or lap < 1 or not _number(speed)
            or (not total and self.key and self.key[1])
        ):
            return self._result()
        if (state not in ("running", "unconfirmed", "menu") or not car
                or type(lap) is not int or lap < 1 or (total and lap > total)
                or f.get("finished") or not _number(speed) or speed < 0):
            self.reset()
            return None
        if self.key is not None and (
            self.key != (car, total) or lap - self.lap not in (0, 1)
        ):
            self.reset()
        dt = now - self.last if self.last is not None else 0
        previous = self.speed
        self.last, self.speed, self.key, self.lap = now, speed, (car, total), lap
        if self.entry is not None and (now - self.entry > 120 or lap > self.entry_lap + 1):
            self._clear()
            self.moving = False
        if self.entry is None and state == "running" and speed > 40:
            self.moving = True
        if not self.moving:
            return None
        capacity, fuel = f.get("capacity"), f.get("fuel")
        if not _number(capacity) or capacity <= 0:
            capacity = None
        if not capacity or not _number(fuel) or not 0 <= fuel <= capacity:
            fuel = None
        temps = _temps(f.get("tyres"))
        if self.entry is None:
            # GT7 hands over to the limiter abruptly. Ordinary braking to a
            # corner speed and a roadside stop alone are insufficient.
            if (previous is not None and dt <= .25 and previous - speed >= 24
                    and 40 <= speed <= 85):
                self._begin(now, lap, fuel, capacity, temps, speed)
            elif speed < 2:
                self._begin(now, lap, fuel, capacity, temps)
            else:
                return None
        if capacity != self.capacity:
            fuel = None
        if self.still is None:
            if speed < 2:
                self.still = now
                if fuel is not None:
                    self.base = self.peak = fuel
                self.before = temps or self.before
            elif self.uid is None:
                if abs(speed - self.limit) > 2:
                    self._clear()
                elif now - self.entry >= 1:
                    self.uid = uuid4().hex
            elif speed > self.limit + 6 or now - self.entry > 45:
                self._clear()
            return self._result()

        if speed < 2 and now - self.still >= 1:
            self.stopped = True
        if not self.stopped and speed >= 2:
            self._clear()
            return None
        if self.extended and speed < 2:
            self._observe_flow(now, fuel)
        self._service(fuel, temps)
        filled = self.base is not None and self.peak - self.base >= .05
        if self.stopped and not self.uid and (self.changed or filled):
            self.uid = uuid4().hex
        # A stationary car with no service evidence is not a pit stop.
        if self.limit is None and speed > 10 and not self.uid:
            self._clear()
            return None
        leaving = state == "running" and speed > (self.limit + 6 if self.limit else 10)
        if not leaving:
            self.exit = None
        elif self.exit is None:
            self.exit = now
        elif now - self.exit >= .15:
            result = self._result(done=True, measured=fuel is not None)
            self._clear()
            self.moving = False
            return result
        return self._result()
