"""Optional telemetry v1. Units and sources travel once per stream generation."""
import math
from shift_analysis import ShiftAnalysis

SCHEMA = 1
# channel: (unit, source, lower, upper, vector length)
FIELDS = {
    "deliveryDelay": ("ms", "derived", 0, 60000, 0),
    "suggestedGear": ("gear", "udp", 1, 10, 0),
    "rpmLow": ("rpm", "udp", 1, 100000, 0),
    "rpmHigh": ("rpm", "udp", 1, 100000, 0),
    "boost": ("relative", "udp", -1, 20, 0),
    "oilPressure": ("raw", "udp", 0, 1000, 0),
    "clutch": ("fraction", "udp", 0, 1, 0),
    "engagement": ("fraction", "udp", 0, 1, 0),
    "transRpm": ("rpm", "udp", -100000, 100000, 0),
    "gearRatios": ("ratio", "udp", 0, 100, 8),
    "velocity": ("m/s", "udp", -500, 500, 3),
    "rotation": ("raw", "udp", -10, 10, 3),
    "orientation": ("raw", "udp", -10, 10, 0),
    "angularVelocity": ("rad/s", "udp", -100, 100, 3),
    "bodyHeight": ("m", "udp", -10, 10, 0),
    "roadPlane": ("raw", "udp", -2, 2, 3),
    "roadDistance": ("raw", "udp", -100000, 100000, 0),
    "suspension": ("m", "udp", -5, 5, 4),
    "wheelOmega": ("rad/s", "udp", -20000, 20000, 4),
    "wheelRadius": ("m", "udp", .05, 1.5, 4),
    **{name: ("bit", "udp", 0, 1, 0) for name in (
        "turbo", "limiter", "handbrake", "lights", "highBeam", "lowBeam", "asmBit", "tcsBit")},
    "shiftGap": ("ms", "derived", 0, 1500, 0),
    "shiftAcceleration": ("m/s²", "derived", -100, 100, 2),
}


def capabilities():
    return dict(version=SCHEMA, channels={
        key: dict(unit=unit, source=source, length=size)
        for key, (unit, source, _, _, size) in FIELDS.items()
    })


def normalize(raw):
    if not isinstance(raw, dict) or raw.get("v") != SCHEMA:
        return None
    out = {"v": SCHEMA}
    for key in raw.keys() & FIELDS.keys():
        _, _, lo, hi, size = FIELDS[key]
        item = raw[key]
        value = item.get("value") if isinstance(item, dict) else item
        numbers = value if size and isinstance(value, list) else [value]
        valid = len(numbers) == (size or 1) and all(
            type(n) in (int, float) and lo <= n <= hi and math.isfinite(n) for n in numbers)
        if key == "suggestedGear" or FIELDS[key][0] == "bit":
            valid = valid and type(value) is int
        if not valid:
            out[key] = dict(value=None, quality="unavailable" if value is None else "invalid",
                            reason="absent" if value is None else "range")
        else:
            quality = item.get("quality") if isinstance(item, dict) else None
            out[key] = dict(value=value, quality="valid" if quality == "valid" else "unverified")
    low, high = (out.get(k, {}).get("value") for k in ("rpmLow", "rpmHigh"))
    if low and high and low > high:
        for k in ("rpmLow", "rpmHigh"):
            out[k] = dict(value=None, quality="invalid", reason="order")
    return out if len(out) > 1 else None


def present(ext, age):
    if not ext or age <= 180:
        return ext
    return {"v": SCHEMA, **{k: dict(value=None, quality="stale", reason="age")
                            for k in ext if k in FIELDS}}


def packet_time(previous, last, frame, received):
    """Bound short Android delivery bursts by GT7 A cadence. Never invent samples."""
    if (not previous or previous["state"] != "running" or frame["state"] != "running"
            or previous["car"] != frame["car"] or frame["lap"] < previous["lap"]
            or not 0 < received - last <= 1.2):
        return received
    steps = (frame["seq"] - previous["seq"]) & 0xffffffff
    if not 1 <= steps <= 30:
        return received
    return min(received, last + steps / 59.94)


class PacketClock:
    burst_since = None

    def advance(self, previous, last, frame, now):
        stamp = packet_time(previous, last, frame, now)
        if now - stamp <= .04:
            self.burst_since = None
        elif self.burst_since is None:
            self.burst_since = now
        elif now - self.burst_since > .1:
            # No catch-up burst: the source itself may have stalled.
            stamp = now
            self.burst_since = None
        return stamp
