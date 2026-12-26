"""Synthetic HUD candidates only. No capture, persistence, network or audio."""

from collections import deque
from math import isfinite
import re
from statistics import median


UNITS = dict(position="place", gap="s", fuel_map="level", tcs="level", bias="step",
             tyre="%", rain="%", radar="visible", leader_pit="visible")
LIMITS = dict(position=(1,64), fuel_map=(1,6), tcs=(0,5), bias=(-5,5))
MAX_AGE = 1.
RADAR_AGE = .25
QUALITY = .95  # Candidate gate, not an accuracy claim.
MAX_INTERVAL = 1.5
TREND_SECONDS = 5.
TARGET = re.compile(r"car[1-9][0-9]{0,3}")
IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{1,64}")
FIELDS = {"type","value","quality","target","visible","relation","lap_delta",
          "scale_km","radar_time","overlap","status_visible"}


def _number(value, lo=0., hi=1e12):
    return type(value) in (float,int) and lo <= value <= hi and isfinite(value)


def _id(value, pattern=IDENTIFIER):
    return value if isinstance(value, str) and pattern.fullmatch(value) else None


class Fusion:
    """Return only observations of this frame. Never reuse a hidden menu tile."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.key = self.previous = self.last_now = self.position = self.pending = None
        self.leader = None
        self.leader_count = 0
        self.history = deque(maxlen=32)

    def _closing(self, target, now, value):
        history = self.history
        if history and (history[-1][0] != target or now-history[-1][1] > MAX_INTERVAL):
            history.clear()
        while history and now-history[0][1] > TREND_SECONDS+1e-6:
            history.popleft()
        # The display may be sampled at video rates. Do not let repeated OCR
        # reads of one interval crowd five seconds out of the buffer.
        if not history or now-history[-1][1] >= .20-1e-6:
            history.append((target,now,value))
        if len(history) < 5 or now-history[0][1] < 4.5:
            return None
        slopes = [(a-b)/(end-start) for _, start,a in history for _,end,b in history if end>start]
        approach = median(slopes)*TREND_SECONDS
        if approach >= .05 and sum(x>0 for x in slopes) >= .7*len(slopes):
            return round(approach,3)

    def update(self, frame, context, now):
        if not isinstance(frame,dict) or not isinstance(context,dict):
            self.reset()
            return []
        captured = frame.get("captured")
        sid, profile = _id(context.get("sid")), _id(context.get("profile"))
        if not sid or not profile or not _number(captured) or not _number(now):
            self.reset()
            return []
        key = sid,profile
        if self.key != key:
            self.reset()
        age = now-captured
        reason = None
        if frame.get("source") != "synthetic":
            reason = "source"
        elif (frame.get("sid"),frame.get("profile")) != key:
            reason = "profile"
        elif context.get("state") != "running" or frame.get("visible") is not True:
            reason = "hidden"
        elif context.get("synced") is not True or age < 0:
            reason = "clock"
        elif age > MAX_AGE:
            reason = "stale"
        elif self.previous is not None:
            if captured <= self.previous or now < self.last_now:
                reason = "clock"
            elif captured-self.previous > MAX_INTERVAL:
                self.reset()
        candidates = frame.get("candidates")
        if not isinstance(candidates,list) or len(candidates)>32:
            self.reset()
            return []
        if reason:
            self.reset()
        else:
            self.key, self.previous, self.last_now = key, captured, now
        events = []
        channels = set()
        duplicates = set()
        records = []
        for item in candidates:
            if not isinstance(item,dict):
                continue
            kind = item.get("type")
            if not isinstance(kind,str) or kind not in UNITS:
                continue
            target = item.get("target")
            if kind == "tyre":
                target = target if target in ("FL","FR","RL","RR") else None
            elif kind == "radar":
                target = target if target in ("left","right") else None
            elif kind in ("gap","leader_pit"):
                target = _id(target,TARGET)
            else:
                target = None
            relation = item.get("relation")
            if relation not in ("ahead","behind","leader","unknown"):
                relation = None
            channel = (kind,relation if kind=="gap" else target if kind in ("tyre","radar") else None)
            if channel in channels:
                duplicates.add(channel)
            channels.add(channel)
            records.append((item,kind,target,relation,channel))
        changed = False
        for item,kind,target,relation,channel in records:
            value, quality = item.get("value"),item.get("quality")
            event = dict(type=kind, value=None, unit=UNITS[kind], target=target, sid=sid,
                         captured=captured, age_ms=round(age*1000,2), profile=profile,
                         region=kind+":"+target if target and kind in ("tyre","radar") else kind,
                         quality=quality if _number(quality,0,1) else None, source="synthetic",
                         accepted=False, reason=reason, voice=False)
            events.append(event)
            if reason:
                continue
            if channel in duplicates:
                event["reason"] = "conflict"
            elif item.keys()-FIELDS:
                event["reason"] = "schema"
            elif item.get("visible",True) is not True:
                event["reason"] = "hidden"
            elif not _number(quality,QUALITY,1):
                event["reason"] = "quality"
            elif kind in LIMITS:
                lo,hi = LIMITS[kind]
                if type(value) is not int or not lo <= value <= hi:
                    event["reason"] = "range"
                elif kind == "position":
                    # gridPosition is not a measurement of current position.
                    independent = context.get("confirmedPosition")
                    if independent is not None and independent != value:
                        event["reason"] = "conflict"
                        self.position = self.pending = None
                    elif self.pending != value:
                        self.pending = value
                        event["reason"] = "pending"
                    else:
                        changed = self.position is not None and self.position != value
                        event["changed"] = changed
                        self.position = value
            elif kind == "gap":
                delta = item.get("lap_delta")
                if (not _number(value,0,86400) or not relation or
                        type(delta) is not int or abs(delta)>1000):
                    event["reason"] = "range"
                elif not target and relation != "unknown":
                    event["reason"] = "identity"
                else:
                    event.update(relation=relation,lap_delta=delta)
            elif kind == "tyre":
                if not target or not _number(value,0,100):
                    event["reason"] = "range"
                event["measurement"] = "image_fill"
            elif kind == "rain":
                scale, stamp = item.get("scale_km"),item.get("radar_time")
                if not _number(value,0,100) or not _number(scale,.01,1000):
                    event["reason"] = "range"
                elif not _number(stamp) or not stamp <= captured <= now <= stamp+MAX_AGE:
                    event["reason"] = "radar_time"
                else:
                    event.update(scale_km=scale,radar_time=stamp)
            elif kind == "radar":
                if age > RADAR_AGE:
                    event["reason"] = "stale"
                elif (not target or type(value) is not bool or
                      type(item.get("overlap",False)) is not bool or not value and item.get("overlap")):
                    event["reason"] = "range"
                else:
                    event["overlap"] = item.get("overlap")
            elif kind == "leader_pit":
                if not target or type(value) is not bool or item.get("status_visible") is not True:
                    event["reason"] = "identity"
                else:
                    identity = target,value
                    self.leader_count = self.leader_count+1 if self.leader==identity else 1
                    self.leader = identity
                    if self.leader_count < 3:
                        event["reason"] = "pending"
            manual = context.get("manual")
            if isinstance(manual,dict) and kind in manual and manual[kind] != value:
                event["reason"] = "conflict"
            if not event["reason"]:
                event.update(value=value,accepted=True)

        if not any(e["type"]=="leader_pit" and e["reason"] in (None,"pending") for e in events):
            self.leader_count = 0
        position = next((e for e in events if e["type"]=="position"), None)
        if not position or position["reason"] not in (None,"pending"):
            self.pending = self.position = None
        behind = next((e for e in events if e.get("relation")=="behind" and e["accepted"]), None)
        if (not behind or behind["lap_delta"] or not behind["value"] or changed
                or position and position["reason"] and (self.position is not None or position["reason"]!="pending")
                or any(context.get(k) for k in ("pitActive","overtake","targetPit"))):
            self.history.clear()
        else:
            behind["closing_s"] = self._closing(behind["target"], captured, behind["value"])
        return events
