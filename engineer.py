"""Session-local race engineer. All timing is monotonic, in seconds."""

from bisect import bisect_left
from collections import deque
from dataclasses import dataclass
from math import dist, ceil, atan2
from statistics import median
from uuid import uuid4
from gt7_extended import Technique
from race_position import PositionTracker, grid_pair
from strategy import economy_budget, grip_horizon, pit_window, crossing, target_speed, line_tip


# Minimum stable period for a changed pit window or the end of a refill.
FUEL_CONFIRM_SECONDS = .75
LAP_CLOSURE_METRES = 20


def plural(n, one, few, many):
    if 11 <= n % 100 <= 14:
        return many
    return one if n % 10 == 1 else few if n % 10 in (2, 3, 4) else many


def spoken_time(ms):
    """Short racing callout, with explicit leading zeroes in the fraction."""
    minutes, rest = divmod(ms, 60000)
    seconds, fraction = divmod(rest, 1000)
    if not minutes:
        prefix = ""
    elif minutes == 1:
        prefix = "минута "
    elif minutes == 2:
        prefix = "две минуты "
    elif minutes in (3, 4):
        prefix = f"{minutes} минуты "
    else:
        prefix = f"{minutes} минут "
    zeroes = "ноль " * (3 - len(str(fraction)))
    return f"{prefix}{seconds}, {zeroes}{fraction}"


@dataclass
class LapResult:
    sid: str
    lid: str
    lap: int
    valid: bool
    stamp: float
    previous: int
    fallback: int | None
    finished: bool
    opening_ms: int | None = None


def fuel_plan(fuel, rate, laps, reserve=1):
    if not rate or rate <= 0 or laps <= 0:
        return None
    target = rate * laps + reserve
    return dict(
        range=round(max(0, fuel - reserve) / rate, 2),
        target=round(target, 2),
        add=round(max(0, target - fuel), 2),
    )


def stable(points, key, limit, duration):
    start = None
    for p in points:
        if p[key] <= limit:
            start = None
        elif start is None:
            start = p
        elif p["t"] - start["t"] >= duration:
            return start["s"]


def features(points):
    if len(points) < 5:
        return None
    slow = min(points, key=lambda p: p["speed"])
    out = [p for p in points if p["t"] >= slow["t"]]
    full = stable(out, "gas", 95, 0.2)
    entry = next((q for q in points if q["s"] >= points[0]["s"] + 35), points[0])
    return dict(
        lateral=points[0].get("offset", 0),
        turn_speed=entry["speed"],
        brake=stable(points, "brake", 10, 0.1),
        gas=stable(out, "gas", 10, 0.15),
        drive=stable(out, "gas", 60, 0.2),
        full=full,
        entry=points[0]["speed"],
        minimum=slow["speed"],
        exit=points[-1]["speed"],
        duration=points[-1]["t"] - points[0]["t"],
        lift=any(
            p["gas"] < 40
            for p in out
            if p["t"] > slow["t"] + 0.3 and p["s"] > (full or float("inf"))
        ),
    )


def advice(ref, history):
    if len(history) < 3:
        return
    group = history[-3:]
    if (
        not all(x["duration"] > ref["duration"] for x in group)
        or median(x["duration"] for x in group) - ref["duration"] < 0.15
    ):
        return

    def diff(key, direction, threshold):
        return ref[key] is not None and all(
            x[key] is not None and direction * (x[key] - ref[key]) > threshold
            for x in group
        )

    if diff("brake", 1, 5) and diff("minimum", -1, 2) and diff("exit", -1, 2):
        return "Тормози чуть раньше"
    if diff("brake", -1, 5) and all(x["exit"] <= ref["exit"] for x in group):
        return "Попробуй тормозить чуть позже"
    if all(x["lift"] for x in group) and diff("exit", -1, 2):
        return "Добавляй газ плавнее"
    if diff("gas", 1, 5) and diff("exit", -1, 2):
        return "Начинай добавлять газ чуть раньше"
    if diff("minimum", -1, 4) and diff("exit", -1, 2):
        return "Попробуй плавнее отпускать тормоз"


class Engineer:
    def __init__(self, emit, save, profile=None):
        self.emit, self.save = emit, save
        self.profile = profile or {}
        self.sid = None
        self.now = 0.
        self.prev = None
        self.technique = Technique()
        self.reference = []
        self.zones = []
        self.times = []
        self.candidate = None
        self.pit = None
        self.plan_version = 0
        self.grip_stop = None
        self.lap_length = self.threat = self.refuelling = None
        self.last_hint = 0
        self.lap_tip = None
        self.burn = deque(maxlen=5)
        self.last_burn_lap = self.economy = None
        self.constant_fuel = False
        self.constant_reported = False
        self.grid = None
        self.grid_done = False
        self.line_samples = deque(maxlen=16)
        self.last_stats = None
        self.positions = PositionTracker()
        self.last_voice = -100
        self.plan = None
        self.reason = ""
        self.last_active = 0
        self.finish_key = None
        self.finish_info = None
        self.paused_at = None
        self.confirm = None
        # Separate confirmed GT7 times from local estimates used for strategy.
        self.best_ms = self.worst_ms = None

    def say(self, text, priority=1, ttl=5, *, service=False, kind=None):
        if self.now - self.last_voice < (12 if priority == 1 else 5) and priority < 3:
            return False
        if self.frame["brake"] > 20 and priority < 3:
            return False
        self.last_voice = self.now
        event = dict(id=uuid4().hex, sid=self.sid, text=text, priority=priority,
                     ttl=ttl, serviceNotice=service)
        if kind:
            event.update(kind=kind, lap=self.lap)
        self.emit(event)
        return True

    def finish(self, reason):
        if self.sid:
            self.save("end", (self.sid, self.lid, reason))
        self.__init__(
            self.emit,
            self.save,
            {k: v for k, v in self.profile.items() if k not in ("litres", "line")},
        )

    def start_lap(self, f, partial):
        self.pit = None
        self.lid = uuid4().hex
        self.lap = f["lap"]
        self.straight_fuel_sent = False
        self.start = self.now
        self.partial = partial
        self.reason = "partial" if partial else ""
        self.points = []
        self.s = 0
        self.idx = 0
        self.announced = False
        self.fuel0 = f["fuel"]
        self.tank = f["capacity"]
        self.grip_stop = None
        self.prepare_fuel(f)
        self.done = set()
        self.warned = set()
        self.save("lap", (self.lid, self.sid, self.lap))

    def prepare_fuel(self, f):
        """Take a new forecast at the line or after service, in gauge units."""
        self.plan = self.pit = self.threat = self.refuelling = None
        self.fuel_reported = False
        self.plan_version += 1
        source = "service" if self.reason in ("pit", "refuel") else "line"
        self.plan = self._forecast(f, 0., source)
        # Compute once at the line. The phone can change the chosen stint
        # independently without changing the engineer's original forecast.
        self.economy = None
        if self.plan:
            p = self.plan
            distance = p.get("in_laps") if p.get("fill") else p.get("remaining")
            self.economy = dict(samples=len(self.burn), rate=p["rate"], best=min(self.burn),
                                actual=self.burn[-1], lastLap=self.last_burn_lap,
                                pace=median(self.times[-5:]) if self.times else None,
                                reserve=p["reserve"], capacity=f["capacity"],
                                line=economy_budget(f["fuel"], p["reserve"], distance, self.burn)
                                     if source == "line" else None)
        if self.plan and self.plan["pit_lap"]:
            self.pit = self.plan

    def tyre_update(self, f, condition):
        # Stint finishes the preceding lap immediately after feed(). Only
        # activate a new recommendation on this exact crossing, not mid-lap.
        horizon = (grip_horizon(condition, self.sid, self.lap, "dry")
                   if not self.reason and not f.get("pitActive") and self.plan
                   and f["total"] > self.lap and len(self.burn) >= 3 else None)
        if self.grip_stop:
            old, set_id, fallback, economy = self.grip_stop
            if old == horizon and condition["setId"] == set_id:
                return
            self.grip_stop = None
            if not self.plan or not self.plan.get("tyreCheck"):
                return
            # A changed set or surface invalidates the previous advice.
            # Restore the line estimate if there is no reliable position.
            progress = self._progress(f)
            restored = self._forecast(f, *progress) if progress else fallback
            self.plan_version += 1
            self.plan = dict(restored, version=self.plan_version) if restored else None
            self.pit = self.plan if self.plan and self.plan["pit_lap"] else None
            self.economy, self.threat = economy, None
            return
        if horizon and f["t"] == 0 and self.plan["status"] == "pit":
            self.grip_stop = horizon, condition["setId"], self.plan, self.economy
            self.prepare_fuel(f)
            if not self.plan.get("tyreCheck"):
                self.grip_stop = None

    def _forecast(self, f, fraction, source):
        if not self.burn:
            return None
        capacity = f["capacity"]
        remaining = f["total"] - self.lap + 1 if f["total"] >= self.lap else None
        reserve = (self.profile.get("reserve", 1) if self.profile.get("litres") is True
                   else capacity * .01)
        p = pit_window(remaining, f["fuel"], median(self.burn), capacity, reserve,
                       self.profile, lap=self.lap, fraction=fraction,
                       source=source, stamp=self.now, version=self.plan_version,
                       grip=self.grip_stop[0] if self.grip_stop and not self.reason else None)
        if p:
            p.update(samples=len(self.burn), lap=self.lap, sid=self.sid, seq=f.get("seq"))
        return p

    def _progress(self, f):
        if self.reason:
            return None
        ref = self.reference
        match = f.get("match")
        if match is not None and len(ref) >= 2 and ref[0]["s"] <= match <= ref[-1]["s"]:
            i = min(len(ref)-1, max(1, bisect_left(ref, match, key=lambda p: p["s"])))
            a, b = ref[i-1], ref[i]
            if all(p.get("fuel") is not None for p in (ref[0], a, b, ref[-1])):
                start, end = ref[0]["fuel"], ref[-1]["fuel"]
                if (start > end and start >= a["fuel"] >= b["fuel"] >= end
                        and b["s"] > a["s"]):
                    u = (match-a["s"])/(b["s"]-a["s"])
                    level = a["fuel"] + u*(b["fuel"]-a["fuel"])
                    return (start-level)/(start-end), "profile"
        if self.lap_length and f.get("s") is not None and 0 <= f["s"] <= self.lap_length:
            return f["s"]/self.lap_length, "distance"

    def _revise(self, f):
        p = self.plan
        progress = self._progress(f)
        # Without progress, even reaching the line immediately must leave
        # enough fuel for all full laps to the chosen stop (or finish).
        if not progress:
            end = p["pit_lap"] or f["total"]
            if not end or f["fuel"] >= (end-self.lap)*p["rate"] + p["reserve"]:
                self.threat = None
                return
            progress = 1., "threat"
        new = self._forecast(f, *progress)
        if not new:
            return
        if (new["status"], new["pit_lap"]) != (p["status"], p["pit_lap"]):
            # Do not alternate advice on oscillations around the reserve.
            if self.fuel_reported and p["pit_lap"] and (
                    not new["pit_lap"] or new["pit_lap"] > p["pit_lap"]):
                self.threat = None
                return
            if not self.threat or self.threat[:2] != (new["status"], new["pit_lap"]):
                self.threat = (new["status"], new["pit_lap"], self.now)
                return
            if self.now-self.threat[2] < FUEL_CONFIRM_SECONDS:
                return
            self.plan_version += 1
            new["version"] = self.plan_version
            self.fuel_reported = False
        self.threat = None
        self.plan = new
        self.pit = new if new["pit_lap"] else None

    def range_call(self, fuel):
        p = self.plan
        if not p or not p["rate"] or self.refuelling:
            return ""
        n = int(max(0, fuel-p["reserve"])/p["rate"])
        if n > 1000:
            return ""
        return (f" Запас на {n} {plural(n, 'круг', 'круга', 'кругов')}."
                if n else " Запас меньше круга.")

    def fuel_update(self, f):
        fuel, capacity = f["fuel"], f["capacity"]
        if not 0 <= fuel <= capacity or capacity <= 0 or capacity != self.tank:
            self.plan = self.pit = None
            self.burn.clear()
            self.economy = None
            self.fuel_reported = True
            return
        if self.reason == "refuel" and (self.refuelling or not self.plan
                                        or self.plan["source"] not in ("service", "threat")):
            if not self.refuelling or self.refuelling[0] < fuel:
                self.refuelling = (fuel, self.now)
            self.plan = self.pit = None
            if self.now-self.refuelling[1] < FUEL_CONFIRM_SECONDS:
                return
            self.prepare_fuel(f)
        if self.plan:
            self._revise(f)
        p = self.plan
        if p:
            p["range"] = round(max(0, fuel-p["reserve"]) / p["rate"], 2)
        if self.threat or self.fuel_reported or f["t"] < 12 or f["speed"] < 25 or f["brake"] > 5:
            return
        explain_static = self.constant_fuel and not self.constant_reported
        if not p and not explain_static and (not f["total"] or self.lap > 1) and fuel > .15 * capacity:
            return
        if self.now - self.last_voice < 8:
            return
        self.fuel_reported = True
        percent = int(100 * fuel / capacity)
        text = f"Топливо. {percent} {plural(percent, 'процент', 'процента', 'процентов')}."
        urgent = False
        if p:
            text += self.range_call(fuel)
            early = p["pit_lap"] == self.lap + 2 and p["deficit"] and p["fill"]
            if early:
                text += " До финиша с резервом не хватит. Планируй заправку через два круга."
            if not early and not p["urgent"] and (len(self.burn) == 1 or self.lap % 3 == 0):
                tenths = round(p["percent_per_lap"] * 10)
                n, fraction = divmod(tenths, 10)
                if fraction:
                    decimal = {1: "одна десятая", 2: "две десятых"}.get(fraction, f"{fraction} десятых")
                    whole = f"{n} и " if n else ""
                    text += f" За круг примерно {whole}{decimal} процента."
                elif n:
                    text += f" За круг около {n} {plural(n, 'процент', 'процента', 'процентов')}."
            urgent = p["urgent"]
            if p["status"] == "finish":
                text += " По расчёту до финиша хватит."
            else:
                imminent = p["pit_lap"] in (self.lap, self.lap+1)
                if p["deficit"] and not imminent and not early:
                    if self.profile.get("litres") is True:
                        text += f" До финиша с резервом не хватает литров: {ceil(p['deficit'])}."
                    else:
                        amount = ceil(p["add_pct"])
                        text += f" С резервом не хватает {amount} {plural(amount, 'процента', 'процентов', 'процентов')} бака."
                if p["status"] == "save":
                    text += " Экономь топливо."
                elif p["pit_lap"] == self.lap:
                    text += " В боксы на этом круге."
                    if p["reason"] == "short":
                        text += " Экономь топливо."
                    if self.profile.get("litres") is True and p["fill"] > 0:
                        text += f" Заправь до отметки {ceil(p['target'])} литров."
                elif p["pit_lap"] == self.lap + 1:
                    text += " Боксы на следующем круге."
                if p["reason"] == "multiple":
                    text += " Потребуется несколько остановок."
                if p.get("warning"):
                    text += " " + p["warning"] + "."
        elif explain_static:
            text += " За круг уровень не изменился."
            self.constant_reported = True
        elif percent <= 15:
            text += " Проверь запас топлива."
        self.last_voice = self.now
        self.emit(dict(id=uuid4().hex, sid=self.sid, lap=self.lap, kind="fuel",
                       planVersion=p["version"] if p else None,
                       text=text, priority=3 if urgent else 2, ttl=20 if urgent else 100, percent=percent))

    def report_lap(self, lap, ms, include_finish=False):
        if lap.finished and self.finish_info and self.finish_info["finishLid"] == lap.lid:
            self.finish_info["finishMs"] = ms
        result = None
        # GT7 can start timing before a standing start is visible in telemetry.
        # Only widen the tolerance if GT7 independently confirms its best time.
        comparable = lap.valid or (
            lap.opening_ms is not None and (
                abs(lap.opening_ms - ms) <= 250 or (
                    self.frame.get("total", 0) > 0 and self.frame.get("best") == ms
                    and 0 <= ms - lap.opening_ms <= 6000
                )
            )
        )
        if comparable:
            if self.best_ms is None:
                self.best_ms = self.worst_ms = ms
            elif ms < self.best_ms:
                self.best_ms, result = ms, "best"
            elif ms > self.worst_ms:
                self.worst_ms, result = ms, "worst"
        text = ("Финиш. " if include_finish else "") + f"Круг {lap.lap}. {spoken_time(ms)}."
        if result:
            text += " Это твой лучший круг." if result == "best" else " Это твой худший круг."
        if self.best_ms and self.best_ms != ms:
            text += f" Лучший — {spoken_time(self.best_ms)}."
        if lap.finished and self.worst_ms and self.worst_ms not in (ms, self.best_ms):
            text += f" Худший — {spoken_time(self.worst_ms)}."
        self.last_voice = self.now
        self.emit(dict(
            id=uuid4().hex, kind="lap_result", sid=lap.sid, lap=lap.lap, lid=lap.lid,
            last_ms=ms, best_ms=self.best_ms, worst_ms=self.worst_ms, result=result, finished=lap.finished,
            comparable=comparable, text=text, priority=3 if lap.finished else 2, ttl=30 if lap.finished else 300,
        ))

    def confirm_lap(self, f):
        pending = self.confirm
        if not pending:
            return
        last = f.get("last") or 0
        if self.now - pending.stamp > 2:
            # A repeated time is plausible only for a matching lap duration.
            if pending.fallback and last == pending.fallback:
                self.report_lap(pending, last)
        elif last > 0 and last != pending.previous:
            self.save("confirm", (last, pending.lid))
            if pending.valid and self.times:
                self.times[-1] = last / 1000
            self.report_lap(pending, last)
        else:
            return
        self.confirm = None

    def close_lap(self, f):
        if not self.reason and self.technique.lid == self.lid and self.technique.off:
            self.reason = "surface"
        duration = self.now - self.start
        valid = not self.reason and self.s > 100 and duration > 5
        last = None
        previous = self.prev.get("last") or 0
        self.confirm = None
        if f["lap"] == self.lap + 1:
            # At the finish GT7 can still be echoing the previous lap. An
            # approximate match (up to a second) is not proof of a new time.
            tolerance = 1 if f.get("finished") else 1000
            if (f.get("last") or 0) > 0 and (
                f["last"] != previous or abs(f["last"] - duration * 1000) < tolerance
            ):
                last = f["last"]
            lap = LapResult(
                self.sid, self.lid, self.lap, valid, self.now,
                previous, last, bool(f.get("finished")),
                round(duration * 1000) if self.lap == 1 and self.reason == "partial"
                and self.s > 100 and duration > 5 else None,
            )
            if last is None or last == previous:
                self.confirm = lap
            else:
                self.report_lap(lap, last, include_finish=lap.finished)
        self.save(
            "close",
            (
                last,
                round(duration * 1000),
                self.reason or ("candidate" if valid else "short"),
                self.lid,
            ),
        )
        used = self.fuel0 - f["fuel"]
        self.constant_fuel = False
        if self.tank != f["capacity"] or not 0 <= f["fuel"] <= self.tank:
            self.burn.clear()
        elif (valid or (
            self.reason == "partial" and self.lap == 1 and self.s > 100
            and duration > 5 and abs((f.get("last") or 0) - duration * 1000) <= 250
        )) and 0 <= self.fuel0 <= self.tank:
            if used >= max(0.005, self.tank * .0001):
                self.burn.append(used)
                self.last_burn_lap = self.lap
                self.constant_reported = False
            elif used <= 0:
                self.burn.clear()
                self.constant_fuel = used == 0
        if not valid:
            return
        if self.points and dist(self.points[0]["pos"], f["pos"]) < LAP_CLOSURE_METRES:
            self.lap_length = self.s + dist(self.prev["pos"], f["pos"])
        self.times.append(last / 1000 if last else duration)
        self.candidate = (self.lid, self.points)
        self.lap_tip = None
        if not self.reference and self.profile.get("confirmed"):
            self.choose_reference(self.points)
        elif self.reference:
            for z in self.zones:
                result = features(
                    [p for p in self.points if z["a"] <= p.get("match", -1) <= z["b"]]
                )
                if result and result["duration"] > 0.5 * z["target"]["duration"]:
                    if z["entry_s"] is not None:
                        matched = [p for p in self.points if "match" in p]
                        result["turn_speed"] = min(
                            matched, key=lambda p: abs(p["match"] - z["entry_s"])
                        )["speed"]
                    z["history"].append(result)
                    z["history"] = z["history"][-12:]
                    z["tip"] = advice(z["target"], z["history"])
                    if z["tip"] and self.profile.get("line"):
                        z["tip"] = (
                            line_tip([x["lateral"] for x in z["history"][-3:]], True)
                            or z["tip"]
                        )

    def choose_reference(self, points):
        self.reference = points
        self.zones = []
        self.idx = 0
        self.build_zones()
        if getattr(self, "s", 0) > 20:
            self.idx = min(
                range(len(points)), key=lambda i: abs(points[i]["s"] - self.s)
            )

    def build_zones(self):
        last = -500
        for i, p in enumerate(self.reference):
            if p["brake"] < 15 or p["s"] - last < 200:
                continue
            zone = [q for q in self.reference if p["s"] - 35 <= q["s"] <= p["s"] + 160]
            target = features(zone)
            if (
                not target
                or target["brake"] is None
                or target["entry"] - target["minimum"] < 18
            ):
                continue
            # A turn-in is the first sustained change of heading after braking.
            entry = None
            for k in range(5, len(zone) - 6):
                if zone[k]["s"] < p["s"]:
                    continue
                a, b, c = [zone[j]["pos"] for j in (k - 5, k, k + 5)]
                x, z = b[0] - a[0], b[2] - a[2]
                u, v = c[0] - b[0], c[2] - b[2]
                if abs(atan2(x * v - z * u, x * u + z * v)) > 0.12:
                    entry = zone[k]["s"]
                    target["turn_speed"] = zone[k]["speed"]
                    break
            self.zones.append(
                dict(
                    tip=None,
                    entry_s=entry,
                    a=zone[0]["s"],
                    b=zone[-1]["s"],
                    target=target,
                    history=[],
                    mark=p["s"],
                )
            )
            last = p["s"]

    def match(self, p):
        ref = self.reference
        if not ref or self.partial:
            return
        i = self.idx
        lo = max(0, i - 3)
        hi = min(len(ref), i + 26)
        j = min(range(lo, hi), key=lambda k: dist(ref[k]["pos"], p["pos"]))
        q = ref[j]
        if dist(q["pos"], p["pos"]) > 10 or abs(q["s"] - p["s"]) > max(
            30, p["s"] * 0.05
        ):
            return
        if len(self.points) > 2 and j >= 2:
            a, b = self.points[-3]["pos"], ref[j - 2]["pos"]
            if (
                sum((x - u) * (y - v) for x, u, y, v in zip(p["pos"], a, q["pos"], b))
                < 0
            ):
                return
        self.idx = j
        _, s, delta, offset = min(
            crossing((ref[k], ref[k + 1], p), p["s"])
            for k in (j - 1, j)
            if 0 <= k < len(ref) - 1
        )
        p.update(match=s, delta=delta, offset=offset)
        if abs(offset) <= 5 and .3 * ref[-1]["s"] <= s < ref[-1]["s"] and not p.get("pitActive"):
            p["projectedMs"] = round(ref[-1]["t"] * 1000) + delta
        return s

    def coach(self, p, s):
        for n, z in enumerate(self.zones, 1):
            if n in self.done:
                continue
            seconds = (z["mark"] - s) / max(1, p["speed"] / 3.6)
            if (
                n not in self.warned
                and 7 < seconds < 9
                and self.profile.get("calibrated")
                and p["speed"] > 40
            ):
                tip = z["tip"]
                if not tip:
                    best = sorted(
                        [z["target"]] + z["history"], key=lambda x: x["duration"]
                    )[:3]
                    v = target_speed([x["turn_speed"] for x in best])
                    tip = (
                        f"Вход {v}"
                        if v and z["entry_s"] is not None
                        else f"На эталоне перед торможением {round(z['target']['entry'])}"
                    )
                if self.say(f"Зона {n}. {tip}", 2, 1.8, kind="coach_tip"):
                    self.warned.add(n)
            elif 10 < s - z["b"] < 45:
                self.done.add(n)
                result = features(
                    [x for x in self.points if z["a"] <= x.get("match", -1) <= z["b"]]
                )
                if result and p["brake"] < 5 and p["gas"] > 40:
                    baseline = (
                        median(x["duration"] for x in z["history"][-3:])
                        if z["history"]
                        else z["target"]["duration"]
                    )
                    d = round((result["duration"] - baseline) * 10)
                    tip = z["tip"]
                    if tip and not self.profile.get("calibrated"):
                        self.say(f"Зона {n}. В следующий раз. {tip}", 2, kind="coach_tip")
                    elif (
                        z["entry_s"] is not None
                        and not self.profile.get("calibrated")
                        and n % 2 == 1
                    ):
                        v = round(z["target"]["turn_speed"])
                        self.say(f"Зона {n}. На эталоне вход около {v}", kind="coach_tip")
                    elif d and abs(d) < 50:
                        self.say(
                            f"Зона {n}. "
                            + ("Потеря " if d > 0 else "Выигрыш ")
                            + f"{abs(d)} дес. секунды".replace("дес.", "десятых"),
                            kind="coach_tip",
                        )

    def start_grid(self, f):
        if self.grid_done or self.lap != 1 or f["t"] > 5:
            return
        if type(f.get("total")) is not int or f["total"] < 1:
            self.grid = None
            return
        place, cars = grid_pair(f.get("gridPosition"), f.get("totalCars"))
        seq = f.get("seq")
        if not place or cars < 2 or type(seq) is not int or not 0 <= seq < 2**32:
            self.grid = None
            return
        # A start slot can be sampled at a lower rate than a change of rank.
        if (not self.grid or self.grid[:2] != (place, cars)
                or not 0 < self.now-self.grid[3] <= .25
                or not 1 <= (seq-self.grid[4]) % 2**32 <= 15):
            self.grid = (place, cars, self.now, self.now, seq)
            return
        self.grid = (place, cars, self.grid[2], self.now, seq)
        if self.now-self.grid[2] < .35:
            return
        self.grid_done = True
        self.last_voice = self.now
        self.emit(dict(id=uuid4().hex, sid=self.sid, kind="grid", lap=1, priority=2, ttl=15,
                       position=place, delta=0, totalCars=cars,
                       text=f"Стартовая позиция {place} из {cars}."))

    def straight(self, f):
        # Compare headings over several metres, not noisy frame-to-frame yaw.
        q = self.line_samples
        if f["brake"] > 2 or f["gas"] < 80 or f["speed"] < 80:
            q.clear()
            return False
        x, _, z = f["pos"]
        if q and (self.now-q[-1][0] > .35 or q[-1][3] != self.lid):
            q.clear()
        if not q or self.now-q[-1][0] >= .16:
            q.append((self.now, x, z, self.lid))
        if self.now-q[0][0] < 2:
            return False
        dx, dz = x-q[0][1], z-q[0][2]
        length = (dx*dx+dz*dz)**.5
        if length < 45:
            return False
        prev = q[0]
        for point in list(q)[1:]:
            u, v = point[1]-prev[1], point[2]-prev[2]
            dot = u*dx+v*dz
            if dot <= 0 or abs(u*dz-v*dx) > .09*dot:
                return False
            prev = point
        return True

    def straight_report(self, f):
        if self.last_stats is None:
            self.last_stats = self.now
        if not f["straight"] or self.now-self.last_stats < 35 or self.now-self.last_voice < 10:
            return
        parts = []
        if f.get("delta") is not None:
            d = round(f["delta"]/100)
            parts.append("Темп эталона" if not d else
                         ("Проигрываем " if d > 0 else "Выигрываем ") + f"{abs(d)} десятых секунды")
        # One fallback for clients using a custom strategy instead of the default plan.
        with_fuel = (not self.straight_fuel_sent and not self.refuelling
                     and f.get("capacity", 0) > 0 and 0 <= f["fuel"] <= f["capacity"])
        if with_fuel:
            self.straight_fuel_sent = True
            parts.append(f"Остаток в процентах: {round(100*f['fuel']/f['capacity'])}")
            reach = self.range_call(f["fuel"])
            if reach:
                parts.append(reach.strip(" ."))
        # Fuel remains useful on the next straight. A speed or pace
        # snapshot must never wait there long enough to become misleading.
        metrics = {}
        if not parts:
            metrics.update(speed=f["speed"], gear=f["gear"])
            parts.append(f"Скорость {round(f['speed'])}. Передача {f['gear']}")
        if with_fuel:
            metrics.update(percent=round(100*f["fuel"]/f["capacity"]))
        if "percent" in metrics and len(parts) == 1:
            parts.insert(0, f"Круг {self.lap}")
        self.last_stats = self.last_voice = self.now
        self.emit(dict(id=uuid4().hex, sid=self.sid, kind="straight", lap=self.lap,
                       priority=1, ttl=35 if "percent" in metrics and f.get("delta") is None else 5,
                       text=". ".join(parts), **metrics))

    def finish_transition(self, f, now):
        # GT7 may drop the driving flag on the only N+1 packet before the menu.
        return bool(self.sid and self.prev and f["state"] == "unconfirmed"
                    and self.prev["car"] == f["car"] and self.lap > 0
                    and self.prev["total"] == self.lap and f["total"] in (0, self.lap)
                    and f["lap"] == self.lap + 1 and 0 <= now - self.last_active <= .5)

    def feed(self, f, now):
        self.now = now
        self.frame = f
        if f["state"] != "running" or f["lap"] < 1:
            self.positions.reset()
            self.grid = None
        if self.finish_key == (f["car"], f["lap"]) and f["state"] in (
            "running",
            "pause", "unconfirmed",
        ):
            f["finished"] = True
            if f["state"] != "pause":
                self.confirm_lap(f)
            if self.finish_info:
                f.update(self.finish_info)
            return
        if self.finish_key:
            self.confirm = None
            self.best_ms = self.worst_ms = None
            self.finish_info = None
        self.finish_key = None
        # Some finish packets already reset total. Require the exact next
        # counter and a fresh N/N observation from this car in that case.
        final_step = (self.sid and self.prev["car"] == f["car"] and
                      self.lap + 1 == f["lap"] and 0 <= now - self.last_active <= .5)
        reset_total = (not f["total"] and final_step and self.prev["total"] == self.lap)
        if self.finish_transition(f, now) or (
                f["state"] == "running" and (0 < f["total"] < f["lap"] or reset_total)):
            f["finished"] = True
            if self.sid and self.prev["car"] == f["car"] and (self.lap == f["total"] or reset_total):
                # Keep a read-only link for the dashboard after the active
                # recorder is gone. Never make a new active lap for cooldown.
                info = dict(finishSid=self.sid, finishLid=self.lid,
                            finishLap=self.lap, finishMs=None)
                self.close_lap(f)
                if self.confirm or f["lap"] != self.lap + 1:
                    self.say("Финиш. Гонка завершена", 3)
                else:
                    info["finishMs"] = f["last"]
                self.save("finished", (self.sid,))
                # A late official result can arrive after the recorder closes.
                pending, best, worst = self.confirm, self.best_ms, self.worst_ms
                self.sid = None
                self.finish("finished")
                self.confirm, self.best_ms, self.worst_ms = pending, best, worst
                self.finish_info = info
                f.update(info)
            elif self.sid:
                self.finish("outside")
            self.finish_key = (f["car"], f["lap"])
            return
        if f["state"] == "pause":
            if self.sid:
                if self.paused_at is None:
                    self.paused_at = now
                self.reason = "pause"
                self.last_active = now
            return
        if self.paused_at is not None:
            self.start += now - self.paused_at
            self.paused_at = None
        if f["state"] != "running" or f["lap"] < 1:
            if self.sid and (
                f["lap"] < 1 or f["state"] == "menu" or now - self.last_active > 120
            ):
                self.finish("outside")
            return
        if self.sid and (
            self.prev["car"] != f["car"]
            or f["lap"] < self.lap
            or now - self.last_active > 120
        ):
            self.finish("restart")
            self.now = now
            self.frame = f
        if not self.sid:
            self.sid = uuid4().hex
            self.save("session", (self.sid, f["car"], self.profile.get("name", "")))
            self.start_lap(f, True)
        elif now - self.last_active > 0.5:
            self.reason = "gap"
        self.last_active = now
        if self.lap != f["lap"]:
            skip = f["lap"] != self.lap + 1
            if skip:
                self.reason = "skip"
            self.close_lap(f)
            self.start_lap(f, skip)
            self.prev = None
        self.confirm_lap(f)
        if self.prev:
            step = dist(self.prev["pos"], f["pos"])
            if step > max(12, f["speed"] / 3.6 * (now - self.prev["mono"]) * 2 + 4):
                self.reason = "jump"
            else:
                self.s += step
            if f["fuel"] - self.prev["fuel"] > 0.02:
                self.reason = "refuel"
                self.refuelling = (f["fuel"], self.now)
        f.update(
            t=round(now - self.start, 4),
            s=round(self.s, 3),
            mono=now,
            lid=self.lid,
            sid=self.sid,
        )
        if f.get("c"):
            self.technique.update(f, self.partial)
        self.prev = f
        if f.get("pitActive"):
            self.reason = "pit"
            self.positions.update(f, now)
            self.grid = None
            self.plan = self.pit = None
            self.save("frame", f)
            return
        self.start_grid(f)
        f["straight"] = self.straight(f)
        change = self.positions.update(f, now)
        if change:
            self.emit(dict(id=uuid4().hex, sid=self.sid, kind="position", lap=self.lap,
                           priority=2, ttl=30, totalCars=f["totalCars"], **change))
        if (not self.points or self.s - self.points[-1]["s"] >= 1.8) and len(
            self.points
        ) < 20000:
            s = self.match(f) if not self.reason else None
            self.points.append(f)
            if s is not None and not self.reason:
                self.coach(f, s)
        elif "delta" in self.points[-1] and not self.reason:
            f["delta"] = self.points[-1]["delta"]
            if "match" in self.points[-1]:
                f["match"] = self.points[-1]["match"]
        self.fuel_update(f)
        if not self.announced and (not self.grid or self.lap != 1 or f["t"] >= .5) and f["speed"] > 15 and f["brake"] < 10:
            text = f"Круг {self.lap}" + (f" из {f['total']}" if f["total"] else "")
            # Pace alone is not tyre evidence. Stint schedules a separate,
            # cancelable service report in a clear straight when confirmed.
            self.announced = self.say(text, 2)
        self.straight_report(f)
        self.save("frame", f)
