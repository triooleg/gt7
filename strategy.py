from statistics import median
from math import dist, floor, isfinite


def target_speed(speeds):
    if len(speeds) < 3 or max(speeds) - min(speeds) > 5:
        return None
    return round(median(speeds))


def line_tip(offsets, verified):
    if not verified or len(offsets) < 3:
        return None
    if min(offsets) > 1.2:
        return "На входе держись левее"
    if max(offsets) < -1.2:
        return "На входе держись правее"


def tyre_tip(remaining, pace):
    if (
        remaining
        and len(remaining) == 4
        and all(0 <= v <= 100 for v in remaining)
        and min(remaining) <= 20
    ):
        wheel = ("Передняя левая", "Передняя правая", "Задняя левая", "Задняя правая")[
            remaining.index(min(remaining))
        ]
        return f"{wheel}. Остаток в процентах: {round(min(remaining))}"
    if len(pace) >= 6 and median(pace[-3:]) - median(pace[-6:-3]) > 0.6:
        return "Темп упал. Проверь шины"


def economy_budget(fuel, reserve, distance, burns):
    """One stint in native gauge units. The projected balance includes the reserve."""
    if (distance is None or not all(isfinite(x) for x in (distance, fuel, reserve))
            or distance <= 0 or fuel < 0 or reserve < 0):
        return None
    usable = [b for b in burns if isfinite(b) and b > 0][-5:]
    if not usable:
        return None
    rate = median(usable)
    target = max(0., fuel - reserve) / distance
    return dict(distance=distance, target=target, saving=max(0., 1-target/rate),
                projected=fuel-rate*distance, rate=rate, best=min(usable),
                samples=len(usable), actual=usable[-1], risk=min(usable) > target+1e-6)


def grip_horizon(condition, sid, lap, surface):
    """Completed laps from this timing line until the grip check, not tread life."""
    c = condition
    if (not isinstance(c, dict) or not sid or c.get("sid") != sid
            or type(c.get("lap")) is not int or c["lap"] != lap
            or type(c.get("setId")) is not int or c["setId"] < 0
            or c.get("surface") != surface or surface != "dry"
            or c.get("confidence") != "high"
            or type(c.get("laps")) is not int or c["laps"] < 4
            or type(c.get("zones")) is not int or c["zones"] < 3):
        return None
    axes = [c.get(k) for k in ("front", "rear") if c.get(k) is not None]
    if (not axes or any(type(x) not in (int, float) or not 0 <= x <= 100 for x in axes)
            or min(axes) > 96):
        return None
    if c.get("replace") is True:
        return 1
    left = c.get("remaining")
    if type(left) in (int, float) and 0 <= left <= 10:
        return max(1, floor(left))


def pit_window(laps, fuel, rate, capacity, reserve, profile, *, lap=1, fraction=0.,
               source="line", stamp=0., version=1, grip=None):
    """Single decision in gauge units. Fraction is the share of lap burn already used."""
    if (not rate or rate <= 0 or not 0 <= fuel <= capacity or capacity <= 0
            or not 0 <= fraction <= 1 or not 0 <= reserve <= capacity):
        return None
    plan = dict(status="unknown", pit_lap=None, urgent=False, entry_fuel=None,
                deficit=None, target=None, fill=None, reason="unknown_finish",
                version=version, source=source, stamp=stamp, remaining=laps,
                balance=None, balance_pct=None, add=None, add_pct=None,
                percent_per_lap=100*rate/capacity, rate=rate, reserve=reserve,
                range=round(max(0, fuel-reserve)/rate, 2))
    if not laps or laps < 1:
        return plan
    balance = fuel - ((laps-fraction)*rate + reserve)
    if abs(balance) < 1e-9:
        balance = 0.
    deficit = max(0., -balance)
    plan.update(balance=balance, balance_pct=100*balance/capacity, deficit=deficit,
                add=deficit, add_pct=100*deficit/capacity)
    if not deficit and (not profile.get("mandatory") or laps == 1):
        plan.update(status="finish", reason="sufficient")
        return plan
    if laps == 1:
        plan.update(status="save", urgent=True, reason="last_lap")
        return plan

    accessible = int(max(0, (fuel-reserve)/rate + fraction + 1e-9))
    k = min(laps-1, max(1, accessible))
    reason = "latest" if accessible else "short"
    ranked = False
    times = profile.get("scenarios")
    if times and accessible:
        options = [(times.get(str(i)), i) for i in range(1, k+1)
                   if (laps-i)*rate + reserve <= capacity]
        if options and all(score is not None for score, _ in options):
            options.sort()
            if len(options) > 1 and options[1][0]-options[0][0] <= profile.get("uncertainty", 1):
                plan.update(status="review", reason="tie",
                            warning="Несколько вариантов остановки близки по времени")
                return plan
            k = options[0][1]
            reason, ranked = "ranked", True
    # The default engineer knows neither the event's service times nor
    # mandatory compounds. Only combine a *necessary* refuel with a check
    # when a single earlier stop still reaches the finish with the reserve.
    if (grip is not None and 1 <= grip < laps and accessible and deficit > 0
            and not times and (laps-min(k, grip))*rate+reserve <= capacity):
        k = min(k, grip)
        plan["tyreCheck"] = True
        reason = "combined"
    entry = fuel - (k-fraction)*rate
    goal = (laps-k)*rate + reserve
    if goal > capacity and accessible:
        reason = "multiple"
    target = min(capacity, max(goal, entry))
    plan.update(status="pit", pit_lap=lap+k-1, in_laps=k, urgent=k == 1,
                entry_fuel=max(0., entry), fill=target-max(0., entry),
                target=target, reason=reason, ranked=ranked)
    return plan


def crossing(reference, s):
    # Bounded 3D projection with fractional time and along-track position.
    a, b, p = reference
    v = [x - y for x, y in zip(b["pos"], a["pos"])]
    w = [x - y for x, y in zip(p["pos"], a["pos"])]
    u = min(1, max(0, sum(x * y for x, y in zip(w, v)) / (sum(x * x for x in v) or 1)))
    t = a["t"] + u * (b["t"] - a["t"])
    pos = [x + u * y for x, y in zip(a["pos"], v)]
    offset = (v[0] * w[2] - v[2] * w[0]) / max(0.01, (v[0] ** 2 + v[2] ** 2) ** 0.5)
    return (
        dist(pos, p["pos"]),
        a["s"] + u * (b["s"] - a["s"]),
        round((p["t"] - t) * 1000),
        offset,
    )
