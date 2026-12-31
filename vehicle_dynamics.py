"""Estimate kinematics in the horizontal path frame (+forward, +right, Y up).
World X/Z velocity is in m/s. Differentiation gives kinematic acceleration,
not accelerometer specific force. No gravity subtraction or wheel-load claims.
"""
from math import hypot, dist
from collections import deque
from statistics import median

G = 9.80665


class Dynamics:
    def __init__(self):
        self.previous = None
        self.baseline = deque(maxlen=90)
        self.zone = None
        self.peak = [0., 0.]
        self.contacts = [None]*4

    def update(self, f, now, zones=()):
        ext = f.get("ext", {})
        v = ext.get("velocity", {}).get("value")
        if not v or f["state"] != "running" or f.get("pitActive") or f.get("gear") == "R":
            self.__init__()
            return
        key = (f["car"], f.get("sid"), f.get("track"), f.get("config"))
        last = self.previous
        if (not last or last[0] != key or not 0 < now-last[1] <= .1
                or (f["seq"]-last[2]) % (2**32) != 1
                or dist(f["pos"], last[4]) > 2 + (now-last[1])*max(20, f["speed"]/3.6*1.6)):
            self.__init__()
            self.previous = key, now, f["seq"], v, f["pos"]
            return
        self.previous = key, now, f["seq"], v, f["pos"]
        dt = now-last[1]
        x, z = v[0]+last[3][0], v[2]+last[3][2]
        speed = hypot(x, z)
        if speed < 6 or dt < .004:
            return
        x, z = x/speed, z/speed
        ax, az = (v[0]-last[3][0])/dt/G, (v[2]-last[3][2])/dt/G
        if hypot(ax, az) > 8:
            self.__init__()
            return
        # Right-handed world, travel toward -Z gives right along +X.
        along, right = ax*x+az*z, az*x-ax*z
        station = f.get("match")
        number = next((i for i,z in enumerate(zones,1)
                       if z["a"] <= station <= z["b"]), None) if station is not None else None
        zone = f.get("lid"), number
        if self.zone != zone:
            self.peak = [0., 0.]
            self.zone = zone
        self.peak = [max(a, abs(b)) for a,b in zip(self.peak, (along, right))]
        out = dict(zone=number, longG=round(along, 3), rightG=round(right, 3),
                   peakLongG=round(self.peak[0], 3), peakRightG=round(self.peak[1], 3),
                   quality="unverified", source="derived", surface=[None]*4)
        suspension = ext.get("suspension", {}).get("value")
        if suspension:
            if len(self.baseline) >= 20:
                delta = [round(a-median(b), 4) for a,b in zip(suspension,zip(*self.baseline))]
                out["travelM"] = delta
                out["asymmetryM"] = [round(delta[i]-delta[i+1],4) for i in (0,2)]
            if abs(right) < .12 and abs(along) < .15:
                self.baseline.append(suspension)
        else:
            self.baseline.clear()
        # Reserved for a verified four-wheel provider. Never infer surface from slip.
        channel = ext.get("surface", {})
        codes = channel.get("value") if channel.get("quality") == "valid" else None
        for i in range(4):
            code = codes[i] if isinstance(codes,list) and len(codes)==4 else None
            previous = self.contacts[i]
            if code is None or not previous or previous[0] != code:
                self.contacts[i] = (code,now,0.) if code is not None else None
            else:
                metres = previous[2]+dt*speed/2
                self.contacts[i] = (code,previous[1],metres)
                out["surface"][i] = dict(code=code,seconds=round(now-previous[1],3),metres=round(metres,2))
        f["dynamics"] = out
