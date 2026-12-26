"""Distance-aligned traces. Existing laps without metadata need a geometry match."""
from bisect import bisect_left
from math import dist, isfinite

import history
import track_names


def identity(points):
    name = track_names.identify([point["pos"] for point in points[::10]])
    if not name:
        return {}
    # Track catalogue matches gate, travel direction and layout bounds.
    return dict(track=name, config=name, direction=next(("X+" if sign>0 else "X−" for title, _, sign, _ in track_names._circuits() if title==name),None))


def _trace(lap):
    samples = lap["samples"]
    length = samples[-1]["s"]
    if length < 100 or not lap["ms"]:
        raise ValueError
    axis = [p["s"]/length for p in samples]
    if any(not isfinite(x) or x < 0 or x > y for x, y in zip(axis, axis[1:])):
        raise ValueError
    if (not samples[-1]["t"] or any(not isfinite(p["t"]) for p in samples)
            or any(a["t"]>=b["t"] for a,b in zip(samples,samples[1:]))):
        raise ValueError
    scale = lap["ms"] / samples[-1]["t"]
    breaks = [axis[i] for i, (a,b) in enumerate(zip(samples,samples[1:]))
              if (b["seq"]-a["seq"]) % 2**32 != 1 or b["t"]-a["t"] > .25]
    previous = 0.

    def point(fraction):
        nonlocal previous
        gap = bisect_left(breaks,previous) < bisect_left(breaks,fraction)
        previous = fraction
        if gap or not 0 <= fraction <= 1:
            return None
        i = max(1, bisect_left(axis, fraction))
        a, b = samples[i-1:i+1]
        if ((b["seq"]-a["seq"]) % 2**32 != 1 or b["t"]-a["t"] > .25 or
                (fraction < axis[0] and samples[0]["s"] > 2)):
            return None
        k = max(0, (fraction-axis[i-1]) / (axis[i]-axis[i-1] or 1))

        def mix(x, y):
            return None if x is None or y is None else round(x+(y-x)*k, 3)
        p = {key: mix(a.get(key), b.get(key)) for key in ("speed","gas","brake")}
        gear = str((a if k < .5 else b).get("gear"))
        p["gear"] = int(gear) if gear in ("1","2","3","4","5","6","7","8","9","10") else None
        p.update(x=mix(a["pos"][0], b["pos"][0]), z=mix(a["pos"][2], b["pos"][2]),
                 ms=lap["ms"] if fraction==1 else round(mix(a["t"], b["t"])*scale))
        return p
    return length, point


def compare(a, b):
    partial = not a["valid"] and a.get("reason")=="partial" and a.get("source") in (None,"live")
    if (not a["valid"] and not partial) or not b["valid"] or a["car"] != b["car"]:
        raise ValueError
    if not history.compatible(a, b):
        if (a.get("config") and b.get("config")) or (a.get("direction") and b.get("direction")
                                                    and a["direction"] != b["direction"]):
            raise ValueError
        for lap in (a, b):
            lap.update(identity(lap["samples"]))
        if not history.compatible(a, b):
            raise ValueError
    lb, right = _trace(b)
    offset = 0
    if partial:
        # Anchor a partial trace at the start or finish gate. Never stretch
        # an incomplete recording over the full reference length.
        x, y = a["samples"], b["samples"]
        la, left = _trace(dict(a,ms=x[-1]["t"]*1000))
        if la > lb*1.04:
            raise ValueError
        if dist(x[0]["pos"],y[0]["pos"]) > 15:
            if dist(x[-1]["pos"],y[-1]["pos"]) > 15:
                raise ValueError
            offset = lb-la
    else:
        la, left = _trace(a)
    if not partial and abs(la/lb-1) > .04:
        raise ValueError
    rows = []
    anchor_ms = None
    steps = min(2400, round(lb/2))
    for i in range(steps+1):
        x = left((lb*i/steps-offset)/la if partial else i/steps)
        y = right(i/steps)
        if x and y and dist((x["x"], x["z"]), (y["x"], y["z"])) > 70:
            raise ValueError
        delta = x["ms"]-y["ms"] if x and y else None
        if partial and delta is not None:
            if anchor_ms is None:
                anchor_ms = delta
            delta -= anchor_ms
        previous = rows[-1]["delta_ms"] if rows else 0
        change = delta-previous if delta is not None and previous is not None else None
        rows.append(dict(s=round(lb*i/steps, 2), a=x, b=y, delta_ms=delta, local_ms=change))
    warnings = ["Дистанция приведена к длине круга Б."]
    if partial:
        warnings = ["Неполный круг. Серые участки не сравниваются."]
    if a.get("weather") != b.get("weather"):
        warnings.append("Разные условия покрытия")
    if any(a.get(k) != b.get(k) for k in ("front", "rear")):
        warnings.append("Разные шины")
    report = a.get("report") or {}
    zones = [dict(n=r["n"], start_m=r["start_m"],end_m=r["end_m"],
                  source=r.get("source"), advice=r.get("advice"))
             for r in report.get("rows",[]) if r.get("kind")=="corner" and not r.get("reason")]
    return dict(points=rows, warnings=warnings, zones=zones, reference=report.get("reference"))
