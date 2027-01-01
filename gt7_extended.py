"""Read the 72-byte extension of GT7 Type C. No dependencies on the UDP transport."""
from math import isfinite, tan, degrees
from struct import Struct

TAIL = Struct("<5f4B6f4sI3f4s")
LIMITS = (("steer", 3.2), ("rate", 150), ("lat", 150), ("vertical", 250),
          ("longitudinal", 150), ("left", 1.7), ("right", 1.7), ("base", 8),
          ("propulsion", 1e6), ("torque", 10))


def parse_tail(tail):
    if len(tail) != TAIL.size:
        return {}
    parts = TAIL.unpack(tail)
    data = {}
    for (key, limit), n in zip(LIMITS, parts[:5] + parts[17:20] + parts[13:15]):
        if isfinite(n) and abs(n) <= limit and (key != "base" or n >= .7):
            data[key] = round(n, 6)
    data.update(gasRaw=round(parts[5]*100/255, 1), brakeOut=round(parts[6]*100/255, 1),
                config=parts[7], aux=parts[8])
    if all(isfinite(x) and abs(x) < 1e7 for x in parts[9:13]):
        data["drive"] = [round(x, 6) for x in parts[9:13]]
    surface = "".join(chr(x) if x in b"TCGDSs" else "?" for x in parts[15])
    if surface != "????":
        data["surface"] = surface
    if 0 < parts[16] <= 86400000:
        data["lapMs"] = parts[16]
    category = parts[20]
    if category[:2] == b"GR" and category[2] in b"1234BNX" and not category[3]:
        data["category"] = category[:3].decode("ascii")
    return data


class Technique:
    """Per-session bounded measurements, independent of the voice scheduler."""
    def __init__(self):
        self.lid = None
        self.session = None

    def begin(self, f):
        key = f["sid"],f["car"]
        if self.session != key:
            self.gears, self.shift_points, self.session = {}, {}, key
        self.lid = f["lid"]
        self.clock = self.prev = None
        self.count = self.good = 0
        self.sustained = {}
        self.seconds = {}
        self.locations = {}
        self.off = False
        self.tarmac = 0
        self.peak = 0

    def event(self, key, active, dt, distance, minimum=.12):
        span = self.sustained.get(key, 0) + dt if active else 0
        self.sustained[key] = span
        if span < minimum:
            return False
        self.seconds[key] = self.seconds.get(key, 0) + (span if span-dt < minimum else dt)
        self.locations.setdefault(key, round(distance))
        return True

    def sync(self, c, f, now):
        # Only trust a rising clock aligned with this lap. Never move event deadlines.
        f.pop("gameMs", None)
        stamp = c.get("lapMs")
        prior, self.clock = self.clock, (stamp, now)
        if not stamp or not prior or not prior[0] or not (
                0 < stamp-prior[0] <= 200 and
                abs(stamp-prior[0]-1000*(now-prior[1])) < 90):
            self.good = 0
            return
        self.good += 1
        if self.good >= 5 and (self.partial or abs(stamp-1000*f["t"]) < 200):
            f["gameMs"] = stamp

    def update(self, f, partial=False):
        if self.lid != f["lid"]:
            self.begin(f)
            self.partial = partial
        c, now = f["c"], f["mono"]
        self.sync(c, f, now)
        dt = now-self.prev if self.prev is not None else 0
        self.prev = now
        if not 0 < dt <= .12 or f.get("pitActive") or f["speed"] < 20:
            self.sustained.clear()
            return
        self.count += 1
        s = f["s"]
        surface = c.get("surface", "")
        loose = sum(k in "GDSs" for k in surface)
        danger = self.event("loose", loose >= 2, dt, s)
        if danger:
            f["offTrack"] = True
        self.event("kerb", "C" in surface, dt, s)
        if surface == "TTTT":
            self.tarmac += dt
        # Loose ground alone is not evidence of leaving a dirt or snow course.
        # Keep traction warnings independent of reference eligibility.
        outside = loose >= 3 and ("G" in surface or self.tarmac >= 1)
        if self.event("outside", outside, dt, s, .35):
            self.off = True
        # Only count plausible modulation, not empty replay channels.
        cut = f["brake"] - c.get("brakeOut", 0)
        self.event("abs", f["brake"] >= 50 and 8 <= cut and c.get("brakeOut", 0) > 5,
                   dt, s, .08)
        reduced = (f["flags"] & 0x800 and c.get("gasRaw", 0) >= 40
                   and c["gasRaw"]-f["gas"] >= 8)
        limited = self.event("tcs", reduced, dt, s, .08)
        f["tech"] = dict(noFull=danger or limited)
        # Indicative bicycle model, only for sustained, settled cornering on tarmac.
        if all(k in c for k in ("left", "right", "base", "yaw", "lat", "rate")):
            angle = (c["left"]+c["right"])/2
            settled = (surface == "TTTT" and 40 <= f["speed"] <= 260 and
                       1.6 <= c["base"] <= 4.5 and abs(c["rate"]) < 1.5 and
                       3 < abs(c["lat"]) < 30 and .015 < abs(angle) < .45 and
                       c["left"]*c["right"] > 0 and f["brake"] < 30)
            expected = abs(tan(angle))*f["speed"]/3.6/max(.7, c["base"])
            yaw = abs(c["yaw"])
            if settled:
                self.peak = max(self.peak, abs(c["lat"]))
                f["tech"]["angle"] = round(degrees(angle), 1)
            for key, detected in (("under", yaw < .62*expected), ("over", yaw > 1.38*expected)):
                if self.event(key, settled and detected and abs(yaw-expected)>.10, dt, s, .35):
                    f["tech"]["balance"] = key
        self.shift(f, c, surface)
        f["tech"]["review"] = dict(
            peak=round(self.peak/9.80665, 2), off=self.off,
            events={k:[round(v,2), self.locations[k]] for k,v in self.seconds.items()},
            **({"shift": self.shift_points.copy()} if self.shift_points else {}))

    def shift(self, f, c, surface):
        # Compare tractive force at equal road speed across adjacent measured gears.
        gear, rpm = f["gear"], f["rpm"]
        torque = c.get("torque", 0)
        if (gear not in tuple("12345678") or surface != "TTTT" or f["gas"] < 97 or
                f["brake"] > 1 or f["flags"] & 0x800 or not 1200 < rpm < 24000 or
                not .05 < torque < 3 or abs(c.get("lat", 100)) > 3 or f["speed"] < 50):
            return
        ratio = rpm/f["speed"]
        curve = self.gears.setdefault(gear, {})
        key = round(f["speed"]/5)
        n, old_rpm, force = curve.get(key, (0, rpm, torque*ratio))
        if abs(rpm/old_rpm-1) > .085:
            return
        curve[key] = min(n+1,100), (n*old_rpm+rpm)/(n+1), (n*force+torque*ratio)/(n+1)
        if self.count % 5:
            return
        for low in (int(gear)-1, int(gear)):
            a,b = self.gears.get(str(low), {}), self.gears.get(str(low+1), {})
            for i in (key-1,key):
                if not all(j in g and g[j][0]>=4 for g in (a,b) for j in (i,i+1)):
                    continue
                if a[i][2] >= b[i][2] and a[i+1][2] < b[i+1][2] and a[i][1]>b[i][1]:
                    self.shift_points[str(low)] = round(a[i+1][1]/50)*50
