"""Session-local race engineer. All timing is monotonic, in seconds."""

from collections import deque
from math import dist, ceil, atan2
from statistics import median
from uuid import uuid4
from strategy import pit_window, tyre_tip, crossing, target_speed, line_tip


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
        self.prev = None
        self.reference = []
        self.zones = []
        self.times = []
        self.candidate = None
        self.pit = None
        self.pit_spoken = False
        self.last_hint = 0
        self.lap_tip = None
        self.burn = deque(maxlen=5)
        self.last_voice = -100
        self.plan = None
        self.reason = ""
        self.last_active = 0
        self.finish_key = None
        self.paused_at = None
        self.confirm = None

    def say(self, text, priority=1, ttl=5):
        if self.now - self.last_voice < (12 if priority == 1 else 5) and priority < 3:
            return False
        if self.frame["brake"] > 20 and priority < 3:
            return False
        self.last_voice = self.now
        self.emit(
            dict(id=uuid4().hex, sid=self.sid, text=text, priority=priority, ttl=ttl)
        )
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
        self.pit_spoken = False
        self.pit = None
        self.lid = uuid4().hex
        self.lap = f["lap"]
        self.start = self.now
        self.partial = partial
        self.reason = "partial" if partial else ""
        self.points = []
        self.s = 0
        self.idx = 0
        self.announced = False
        self.fuel0 = f["fuel"]
        self.done = set()
        self.warned = set()
        self.save("lap", (self.lid, self.sid, self.lap))

    def close_lap(self, f):
        duration = self.now - self.start
        valid = not self.reason and self.s > 100 and duration > 5
        last = None
        previous = self.prev["last"]
        if f["lap"] == self.lap + 1:
            if f["last"] > 0 and (
                f["last"] != previous or abs(f["last"] - duration * 1000) < 1000
            ):
                last = f["last"]
            self.confirm = (
                (self.lid, previous, self.now)
                if last is None or last == previous
                else None
            )
        self.save(
            "close",
            (
                last,
                round(duration * 1000),
                self.reason or ("candidate" if valid else "short"),
                self.lid,
            ),
        )
        if not valid:
            return
        self.times.append(last / 1000 if last else duration)
        self.candidate = (self.lid, self.points)
        self.lap_tip = None
        used = self.fuel0 - f["fuel"]
        if 0 < used <= f["capacity"]:
            self.burn.append(used)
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
                if self.say(f"Зона {n}. {tip}", 2, 1.8):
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
                        self.say(f"Зона {n}. В следующий раз. {tip}", 2)
                    elif (
                        z["entry_s"] is not None
                        and not self.profile.get("calibrated")
                        and n % 2 == 1
                    ):
                        v = round(z["target"]["turn_speed"])
                        self.say(f"Зона {n}. На эталоне вход около {v}")
                    elif d and abs(d) < 50:
                        self.say(
                            f"Зона {n}. "
                            + ("Потеря " if d > 0 else "Выигрыш ")
                            + f"{abs(d)} дес. секунды".replace("дес.", "десятых")
                        )

    def feed(self, f, now):
        self.now = now
        self.frame = f
        if self.finish_key == (f["car"], f["lap"]) and f["state"] in (
            "running",
            "pause",
        ):
            f["finished"] = True
            return
        self.finish_key = None
        if f["state"] == "running" and 0 < f["total"] < f["lap"]:
            f["finished"] = True
            if self.sid and self.lap == f["total"] and self.prev["car"] == f["car"]:
                self.close_lap(f)
                self.say("Финиш. Гонка завершена", 3)
                self.save("finished", (self.sid,))
                self.sid = None
                self.finish("finished")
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
        if self.confirm:
            lid, old, stamp = self.confirm
            if now - stamp > 2:
                self.confirm = None
            elif f["last"] > 0 and f["last"] != old:
                self.save("confirm", (f["last"], lid))
                self.confirm = None
        if self.prev:
            step = dist(self.prev["pos"], f["pos"])
            if step > max(12, f["speed"] / 3.6 * (now - self.prev["mono"]) * 2 + 4):
                self.reason = "jump"
            else:
                self.s += step
            if f["fuel"] - self.prev["fuel"] > 0.02:
                self.reason = "refuel"
        f.update(
            t=round(now - self.start, 4),
            s=round(self.s, 3),
            mono=now,
            lid=self.lid,
            sid=self.sid,
        )
        self.prev = f
        if (not self.points or self.s - self.points[-1]["s"] >= 1.8) and len(
            self.points
        ) < 20000:
            s = self.match(f) if not self.reason else None
            self.points.append(f)
            if s is not None and not self.reason:
                self.coach(f, s)
        elif "delta" in self.points[-1] and not self.reason:
            f["delta"] = self.points[-1]["delta"]
        if not self.announced and f["speed"] > 15 and f["brake"] < 10:
            text = f"Круг {self.lap}" + (f" из {f['total']}" if f["total"] else "")
            if (
                len(self.burn) >= 3
                and f["total"] >= self.lap
                and self.profile.get("litres")
            ):
                self.plan = fuel_plan(
                    f["fuel"],
                    median(self.burn),
                    f["total"] - self.lap + 1,
                    self.profile.get("reserve", 1),
                )
                if self.plan["add"] > 0:
                    text += f". До финиша не хватает литров: {ceil(self.plan['add'])}"
                    if self.plan["range"] < 2:
                        text += ". В боксы на этом круге"
                self.pit = pit_window(
                    f["total"] - self.lap + 1,
                    f["fuel"],
                    median(self.burn),
                    f["capacity"],
                    self.profile.get("reserve", 1),
                    self.profile,
                )
                if self.pit:
                    if "warning" in self.pit:
                        text += ". " + self.pit["warning"]
                    elif self.pit["in_laps"] == 2:
                        text += ". Боксы на следующем круге"
                    elif self.pit["in_laps"] == 1 and self.plan["range"] >= 2:
                        text += ". Боксы на этом круге"
            tyre = tyre_tip(None, self.times)
            if tyre and not self.pit:
                text += ". " + tyre
            self.announced = self.say(text, 2)
        if (
            self.pit
            and self.pit.get("in_laps") == 1
            and not self.pit_spoken
            and self.reason == "refuel"
        ):
            self.pit_spoken = self.say(
                f"Заправь до отметки {ceil(self.pit['target'])} литров", 3
            )
        if now - self.last_voice >= 25 and f["speed"] > 60 and f["gas"] > 85:
            if "delta" in f:
                d = round(f["delta"] / 100)
                self.say(
                    "Темп эталона"
                    if not d
                    else ("Проигрываем " if d > 0 else "Выигрываем ")
                    + f"{abs(d)} десятых секунды"
                )
            else:
                self.say(
                    f"Круг {self.lap}. Скорость {round(f['speed'])}. Передача {f['gear']}"
                )
        self.save("frame", f)
