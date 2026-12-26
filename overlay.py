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
    scale = lap["ms"] / samples[-1]["t"]

    def point(fraction):
        i = max(1, bisect_left(axis, fraction))
        a, b = samples[i-1:i+1]
        if ((b["seq"]-a["seq"]) % 2**32 != 1 or b["t"]-a["t"] > .25 or
                (fraction < axis[0] and samples[0]["s"] > 2)):
            return None
        k = max(0, (fraction-axis[i-1]) / (axis[i]-axis[i-1] or 1))

        def mix(x, y):
            return None if x is None or y is None else round(x+(y-x)*k, 3)
        p = {key: mix(a.get(key), b.get(key)) for key in ("speed","gas","brake")}
        p.update(x=mix(a["pos"][0], b["pos"][0]), z=mix(a["pos"][2], b["pos"][2]),
                 ms=round(mix(a["t"], b["t"])*scale))
        return p
    return length, point


def compare(a, b):
    if not a["valid"] or not b["valid"] or a["car"] != b["car"]:
        raise ValueError
    if not history.compatible(a, b):
        if (a.get("config") and b.get("config")) or (a.get("direction") and b.get("direction")
                                                    and a["direction"] != b["direction"]):
            raise ValueError
        for lap in (a, b):
            lap.update(identity(lap["samples"]))
        if not history.compatible(a, b):
            raise ValueError
    la, left = _trace(a)
    lb, right = _trace(b)
    if abs(la/lb-1) > .04:
        raise ValueError
    rows = []
    steps = min(2400, round(lb/2))
    for i in range(steps+1):
        x, y = left(i/steps), right(i/steps)
        if x and y and dist((x["x"], x["z"]), (y["x"], y["z"])) > 70:
            raise ValueError
        rows.append(dict(s=round(lb*i/steps, 2), a=x, b=y,
                         delta_ms=x["ms"]-y["ms"] if x and y else None))
    warnings = ["Дистанция приведена к длине круга Б."]
    if a.get("weather") != b.get("weather"):
        warnings.append("Разные условия покрытия")
    if any(a.get(k) != b.get(k) for k in ("front", "rear")):
        warnings.append("Разные шины")
    return dict(points=rows, warnings=warnings)
