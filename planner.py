"""Bounded, side-effect-free race strategy calculation, outside the UDP loop."""

from math import ceil, floor, isfinite
import os
from time import monotonic

from stint import COMPOUNDS
from pace_cost import PaceCost, compare
from strategy import grip_horizon

EPS = 1e-9
MAX_STATES = 20000
MAX_SECONDS = .12
MAX_STOPS = 100
MIN_ADD = .01  # smallest displayed increment, only for a mandatory fuel service


def _number(d, name, lo, hi, default=None, integer=False):
    value = d.get(name)
    if value is None:
        return default
    if (type(value) not in (int, float) or not lo <= value <= hi or not isfinite(value)
            or integer and type(value) is not int):
        raise ValueError(name)
    return value


def _choice(d, key, allowed, default):
    v = d.get(key, default)
    if not isinstance(v, str) or v not in allowed:
        raise ValueError(key)
    return v


def _codes(d, key):
    values = d.get(key, [])
    if (not isinstance(values, list) or len(values) > len(COMPOUNDS)
            or any(not isinstance(v, str) or v not in COMPOUNDS or v == "unknown" for v in values)):
        raise ValueError(key)
    return set(values)


class _Limit(Exception):
    pass


class _Race:
    def __init__(self, c, live):
        self.laps = _number(c, "laps", 1, 1000, integer=True)
        duration = _number(c, "duration", 1, 86400)
        if bool(self.laps) == bool(duration):
            raise ValueError("laps/duration")
        self.time = _number(live, "remaining", 0, duration or 86400,
                            _number(c, "remaining", 0, duration or 86400, duration))
        self.rule = _choice(c, "rule", ("line","extra","leader"), "line")
        self.unit = _choice(c, "unit", ("l","%"), "l")
        cap = _number(c, "capacity", .001, 10000, 100 if self.unit == "%" else None)
        self.cap = _number(live, "capacity", .001, 10000, cap)
        if not cap or self.cap != cap or self.unit == "%" and cap != 100:
            raise ValueError("capacity")
        self.fuel = _number(live, "fuel", 0, cap, _number(c, "fuel", 0, cap))
        self.reserve = _number(c, "reserve", 0, cap)
        if self.fuel is None or self.reserve is None:
            raise ValueError("fuel/reserve")
        self.lap = _number(live, "lap", 1, 1001, 1, True)
        self.frac = _number(live, "fraction", 0, 1, 0)
        self.previous = _number(live, "previous", 1, 1000, None, True)
        self.age = _number(live, "age", 0, 10000, 0)
        self.samples = _number(live, "samples", 0, 10000, 0, True)
        self.best = _number(live, "best_rate", 0, 10000)
        rate = _number(c, "rate", 0, 10000)
        factor = _number(c, "multiplier", .001, 100, 1)
        _number(c, "wear", .001, 100, 1)
        _choice(c, "weather", ("dry","damp","wet","heavy"), "dry")
        pace = _number(c, "pace", 1, 7200)
        observed = _number(live, "rate", 0, 10000)
        measured = _number(live, "pace", 1, 7200)
        self.observed = self.samples >= 3 and observed is not None
        self.rate = observed if self.observed else rate*factor if rate is not None else None
        self.pace = measured if self.samples >= 3 and measured else pace
        for data, keys in ((c, ("parallel","change","refuel","pace_model")), (live, ("passed","changed"))):
            for key in keys:
                if key in data and type(data[key]) is not bool:
                    raise ValueError(key)
        self.extended = os.getenv("GT7_EXT") == "1"
        self.flow = _number(c, "flow", .001, 1000)
        self.measured_flow = False
        self.full_pit = False
        if self.extended:
            if self.flow is None and self.unit == "l":
                self.flow = _number(live, "measuredFlow", .001, 1000)
                self.measured_flow = self.flow is not None
            self.full_pit = _choice(c, "pitCost", ("transit", "total"), "transit") == "total"
        if self.unit == "%":
            self.flow = None
        self.pit = _number(c, "pit", 0, 3600)
        self.tyres = _number(c, "tyres", 0, 3600)
        self.parallel, self.refuel = c.get("parallel",False), c.get("refuel",True)
        self.service = _choice(c, "service", ("entry","tyres","change","refuel"), "entry")
        self.change = c.get("change",False) and not live.get("changed")
        minimum = _number(c, "min_stops", 0, 99, 0, True)
        self.need = max(0, minimum-_number(live, "stops", 0, 1000, 0, True))
        self.allowed = _codes(c, "allowed")
        required = _codes(c, "required")
        front, rear = (_choice(live, k, COMPOUNDS, _choice(c, k, COMPOUNDS, "unknown"))
                       for k in ("front","rear"))
        if (self.allowed and not (required | ({front,rear}-{"unknown"})) <= self.allowed
                or self.service == "refuel" and minimum and not self.refuel
                or (self.change or minimum and self.service=="change") and len(self.allowed)==1):
            raise ValueError("rules")
        self.compound = front if front == rear else "unknown"
        condition = live.get("condition")
        self.horizon = grip_horizon(condition, live.get("sid"), self.lap,
                                    live.get("weather", c.get("weather", "dry")))
        if self.horizon:
            self.replace = condition.get("replace") is True
            self.pace_loss = _number(condition, "paceLossMs", 0, 7200000, 0) / 1000
        self.axles = {front, rear}
        self.missing = required - _codes(live, "used") - {self.compound}
        if not self.allowed and (self.change or self.service=="change"):
            self.allowed = {"RH","RM","RS"} | required
        self.allowed = sorted(self.allowed or (required | {self.compound})-{"unknown"})
        opening = _number(c, "open", 1, 1000, 1, True)
        self.close = _number(c, "close", 1, 1000, max(1,self.laps-1) if self.laps else 1000, True)
        _number(c, "pitEntry", .01, 1)
        if (opening > self.close or minimum > self.close-opening+1 or self.laps and
                (minimum >= self.laps or self.laps > 1 and self.close >= self.laps)):
            raise ValueError("window")
        self.passed = live.get("passed", False)
        self.open = max(opening, self.lap+int(self.passed))
        self.mandatory = max(self.need, len(self.missing), int(self.change))
        self.states = 0
        self.deadline = monotonic()+MAX_SECONDS
        self.model = None
        self.fastest = self.pace
        if c.get("pace_model") and self.pace:
            weather = _choice(live, "weather", ("dry","damp","wet","heavy"), c.get("weather", "dry"))
            self.model = PaceCost(live.get("history"), self.compound, weather, self.rate, live.get("age"))
            if self.model.fit:
                self.fastest = min(self.fastest, self.model.minimum)

    def check(self):
        self.states += 1
        if self.states > MAX_STATES or monotonic() > self.deadline:
            raise _Limit

    def schedules(self, first, finish, count, longest, reach):
        """Enumerate only partitions whose remaining legs can still reach the line."""
        self.check()
        if not count:
            if reach >= finish:
                yield ()
            return
        lo = max(first, finish-count*longest)
        hi = min(reach, finish-count, self.close-count+1)
        for stop in range(hi, lo-1, -1):
            for tail in self.schedules(stop+1, finish, count-1, longest, stop+longest):
                yield (stop,) + tail

    def choices(self, count, compound, missing, changes, replacements):
        self.check()
        if not count:
            if not missing and not changes and not replacements:
                yield ()
            return
        if count > max(len(missing), changes, replacements):
            for tail in self.choices(count-1, compound, missing, changes, replacements):
                yield (None,) + tail
        choices = sorted(missing)
        if changes:
            choices += [c for c in self.allowed if c not in missing and c != compound]
        elif replacements and compound not in missing:
            choices.append(compound if compound != "unknown" else next(iter(self.allowed), "unknown"))
        for tyre in dict.fromkeys(choices):
            changed = (tyre != compound if compound != "unknown" else
                       "unknown" not in self.axles and tyre not in self.axles)
            for tail in self.choices(count-1, tyre, missing-{tyre}, max(0,changes-int(changed)),
                                     max(0,replacements-1)):
                yield (tyre,) + tail

    def cost(self, stops, tyres, finish, scenario):
        fuel, age, previous = self.fuel, self.age, self.lap-1+self.frac
        actions = []
        filled = 0
        for i, (stop, tyre) in enumerate(zip(stops, tyres)):
            age += stop-previous
            fuel -= self.rate*(stop-previous)
            previous = stop
            nxt = stops[i+1] if i+1 < len(stops) else finish
            if fuel < self.reserve-EPS:
                return
            amount = max(0, self.reserve+(nxt-stop)*self.rate-fuel)
            if self.service == "refuel" and filled < self.need:
                amount = max(amount, MIN_ADD)
            if amount < EPS:
                amount = 0
            if fuel+amount > self.cap+EPS or amount and not self.refuel:
                return
            fuel += amount
            filled += int(amount > 0)
            refuel = amount/self.flow if self.flow else None if amount else 0
            change = self.tyres if tyre else 0
            cost = None
            if self.full_pit:
                cost = self.pit
            elif None not in (self.pit, change, refuel):
                cost = self.pit + (max(change, refuel) if self.parallel else change+refuel)
            actions.append(dict(lap=stop, add=round(amount,6), to=round(fuel,6),
                                compound=tyre, loss=cost, age=round(age,3)))
            if tyre:
                age = 0
        if self.service=="refuel" and filled < self.need:
            return
        known = all(a["loss"] is not None for a in actions)
        loss = sum(a["loss"] for a in actions) if known else None
        distance = finish-self.lap+1-self.frac
        projection = self.model and self.model.projection(self.age, self.lap, self.frac, finish, actions)
        def running(n):
            if projection and n >= self.lap-1:
                return projection[n-self.lap+1]
            return (n-self.lap+1-self.frac)*self.pace
        seconds = running(finish)+loss if known and self.pace else None
        if scenario != "laps" and known:
            # The clock may expire during a pit visit. Include the service in
            # the corresponding crossing and compare both sides of expiry.
            line = finish-int(scenario=="extra")
            def crossing(n):
                return running(n)+sum(a["loss"] for a in actions if a["lap"] <= n)
            if crossing(line) < self.time-EPS or crossing(line-1) >= self.time-EPS:
                return
        plan = dict(stops=actions, seconds=seconds, loss=loss, laps=finish, scenario=scenario,
                    confidence="low" if seconds is None else "observed" if self.observed else "estimate")

        if self.model:
            base = distance*self.pace
            uncertainty = distance*self.model.uncertainty if projection else None
            interval = ([seconds-uncertainty, seconds+uncertainty]
                        if projection and seconds is not None else None)
            costs = plan["costs"] = dict(model="observed" if projection else "constant",
                base=base, drift=running(finish)-base, interval=interval, close=False,
                threshold=None, saving=None, gain=None, uncertainty=uncertainty)
            # A no-stop counterfactual is comparable only when permitted and
            # the extra stop is exclusively for fuel on this same set.
            if (known and distance > 0 and not self.mandatory and len(actions) == 1
                    and actions[0]["add"] > 0 and not actions[0]["compound"]):
                target = (self.fuel-self.reserve)/distance
                def same_finish(cost):
                    if scenario == "laps":
                        return True
                    # A slower lap instead of a stop must cross expiry on
                    # the same lap, under the same line/extra rule.
                    def saved(n):
                        return running(n)+(n-self.lap+1-self.frac)*cost
                    return saved(line-1) < self.time-EPS <= saved(line)
                if same_finish(loss/distance):
                    costs["threshold"] = loss/distance
                price = self.model.saving_price(target) if projection else None
                if price and costs["threshold"] is not None:
                    cost, spread = price
                    if same_finish(cost):
                        costs.update(saving=cost*distance, gain=loss-cost*distance,
                                     uncertainty=uncertainty+spread*distance)
        return plan

    def solve(self, finish, scenario, best, window, *, check_by=None, stop_count=None):
        distance = finish-self.lap+1-self.frac
        usable = self.cap-self.reserve
        short = distance*self.rate+self.reserve-self.fuel
        if short > EPS and (not self.refuel or usable < EPS):
            return
        if self.fuel < self.reserve-EPS:
            return
        longest = floor(min(finish, usable/self.rate)+EPS) if self.rate else finish
        reach = (self.lap-1+floor(min(finish, (self.fuel-self.reserve)/self.rate)+self.frac+EPS)
                 if self.rate else finish)
        minimum = max(self.mandatory, ceil((short-EPS)/usable) if usable > EPS else 0)
        if minimum > MAX_STOPS:
            raise _Limit
        changes = max(int(self.change), self.need if self.service=="change" else 0)
        replacements = self.need if self.service=="tyres" else 0
        if check_by is not None:
            reach = min(reach, check_by)
            replacements = max(replacements, 1)
        counts = (stop_count,) if stop_count is not None else range(minimum, min(finish-self.lap, MAX_STOPS)+1)
        for count in counts:
            if scenario != "laps" and self.pit is not None:
                extra = int(scenario=="extra")
                earliest = (distance-1-extra)*self.fastest+max(0,count-extra)*self.pit
                if earliest >= self.time-EPS:
                    break
            found = False
            for stops in self.schedules(self.open, finish, count, longest, reach):
                for tyres in self.choices(count, self.compound, self.missing, changes, replacements):
                    if check_by is not None and not tyres[0]:
                        continue
                    # A grip signal cannot identify an unknown or mixed set.
                    # Preserve explicit compound obligations, otherwise ask
                    # for a change without selecting a compound arbitrarily.
                    if (check_by is not None and self.compound == "unknown"
                            and not changes and not self.missing):
                        tyres = ("unknown",) + tyres[1:]
                    plan = self.cost(stops, tyres, finish, scenario)
                    if plan is None:
                        continue
                    if check_by is not None:
                        plan["tyreCheck"] = True
                    found = True
                    if stops:
                        window.add(stops[0])
                    best.append(plan)
                    best.sort(key=lambda p: (p["seconds"] if p["seconds"] is not None else 0,
                              bool(p["stops"] and p["stops"][0]["lap"] != self.previous)))
                    del best[3:]
            if found:
                # Same mandatory services and fuel demand. Extra pit transits
                # cannot improve the sequential plan.
                return

    def combine_service(self, finish, scenario, best, window):
        """Prefer a joint visit. Never add a transit to an existing fuel schedule."""
        if not self.horizon or self.horizon >= finish-self.lap+1:
            return
        check_by = max(self.lap+int(self.passed), self.lap+self.horizon-1)
        if self.open > check_by or check_by >= finish:
            return
        stops = len(best[0]["stops"])
        if not stops and not self.replace:
            # Without a scheduled service, do not speculate on a faster new
            # compound. Require the observed loss alone to cover the visit.
            service = 0 if self.full_pit else self.tyres
            if self.pit is None or service is None or (finish-check_by)*self.pace_loss <= self.pit+service:
                return
        options, feasible = [], set()
        self.solve(finish, scenario, options, feasible, check_by=check_by, stop_count=max(1, stops))
        if options:
            best[:] = options
            window.clear()
            window.update(feasible)


def _calculate(body):
    if not isinstance(body,dict) or not isinstance(body.get("config"),dict) or not isinstance(body.get("live",{}),dict):
        raise ValueError("config/live")
    race = _Race(body["config"],body.get("live",{}))
    rate = race.rate
    result = dict(plans=[], save=None, target=None, range=None, balance=None, window=None,
                  complete=True, ranked=False, urgent=False, reason=None, rate=rate, pace=race.pace,
                  samples=race.samples, unit=race.unit, achieved=None, no_stop_allowed=not race.mandatory)
    if race.laps and race.lap > race.laps or not race.laps and race.time <= 0:
        return dict(result, reason="finished")
    if rate is None:
        return dict(result, reason="fuel", urgent=race.fuel <= 0)
    available = race.fuel-race.reserve
    reach = max(0,available)/rate if rate else None
    result.update(range=round(reach, 6) if reach is not None and isfinite(reach) else None,
                  urgent=available+EPS < (1-race.frac)*rate)
    if not race.laps and not race.pace:
        return dict(result, reason="pace")
    scenarios = ("laps",) if race.laps else ("line","extra") if race.rule=="leader" else (race.rule,)
    window, groups = set(), []
    nominal = race.laps or race.lap-1+ceil(race.time/race.pace+race.frac-EPS)
    distance = nominal-race.lap+1-race.frac+int("extra" in scenarios)
    if race.passed:
        result["urgent"] = available+EPS < min(distance, 2-race.frac)*rate
    if distance > 0:
        target = max(0.,available)/distance
        result.update(target=round(target,6), save=round(max(0.,rate-target),6),
                      balance=round(available-rate*distance,6),
                      achieved=race.best <= target+EPS if race.best is not None and race.samples >= 3 else None)
    try:
        for scenario in scenarios:
            best = []
            groups.append(best)
            feasible = set()
            end = nominal+int(scenario=="extra")
            if not race.laps and race.fastest < race.pace:
                end = race.lap-1+ceil(race.time/race.fastest+race.frac-EPS)+int(scenario=="extra")
            if end > 1000:
                raise _Limit
            for finish in range(end, (end-1 if race.laps else race.lap-1), -1):
                race.solve(finish, scenario, best, feasible)
                if best:
                    race.combine_service(finish, scenario, best, feasible)
                    window.update(feasible)
                    break
    except _Limit:
        result.update(complete=False, reason="limit")
    plans = [g[i] for i in range(3) for g in groups if i<len(g)][:3]
    if race.model:
        result["validation"] = race.model.validation
        compare(plans)
    result.update(plans=plans, window=[min(window),max(window)] if window else None,
                  ranked=bool(plans) and result["complete"] and all(p["seconds"] is not None for p in plans))
    if not result["reason"]:
        if not plans:
            result["reason"] = "rules" if race.mandatory else "fuel"
        elif not result["ranked"]:
            result["reason"] = "timing"
    if race.extended and distance > 0:
        projection = dict(required=round(rate*distance+race.reserve, 6),
                          deficit=max(0.,-result["balance"]), reserve=race.reserve,
                          savePct=round(100*max(0.,rate-target)/rate, 2) if rate else 0.,
                          rateSource="measured" if race.observed else "profile",
                          flowSource="observed" if race.measured_flow else "manual" if race.flow else None,
                          fullPit=race.full_pit)
        if plans:
            laps = [p["laps"]-race.lap+1 for p in plans]
            projection["laps"] = [min(laps), max(laps)]
        for p in plans:
            n = p["laps"] - race.lap + 1 - race.frac
            p["fuelAtFinish"] = round(race.fuel+sum(s["add"] for s in p["stops"])-n*rate, 5)
            p["stopCount"] = len(p["stops"])
            interval = p.get("costs", {}).get("interval")
            if interval is None and p["seconds"] is not None and race.samples >= 3:
                spread = _number(body.get("live",{}), "paceSpread", 0, 7200)
                if spread is not None:
                    interval = [max(0, p["seconds"]-n*spread), p["seconds"]+n*spread]
            p["timeRange"] = interval
        result["projection"] = projection
    return result


def calculate(body):
    # The solver has no mutable selection. Each tab chooses from its own result.
    result = _calculate(body)
    live = body.get("live", {})
    for plan_id, plan in zip("ABC", result["plans"]):
        plan["plan_id"] = plan_id
    result.update(lap=live.get("lap", 1), pit_window=result["window"],
                  validity="valid" if result["plans"] else "unavailable",
                  revision=_number(live, "revision", 0, 2**53-1, 0, True),
                  source_seq=_number(live, "source_seq", 0, 2**32-1, None, True))
    sid = live.get("sid")
    if sid is not None and (not isinstance(sid, str) or not 1 <= len(sid) <= 64 or not sid.isalnum()):
        raise ValueError("sid")
    result["sid"] = sid
    return result
