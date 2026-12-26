"""Bounded tyre-age forecast. Inputs contain no lap IDs or raw telemetry."""
from collections import defaultdict
from math import isfinite, sqrt
from statistics import median


def _inside(value, low, high):
    return type(value) in (int, float) and low <= value <= high and isfinite(value)


def _fit(groups):
    # Pair ages only within one stint. A different fuel load or driver
    # starting pace must not appear as a change per lap.
    slopes = []
    for rows in groups:
        slopes.extend((b-a)/(j-i) for i,a in rows for j,b in rows if j>i)
    slope = median(slopes)
    intercept = median(pace-age*slope for rows in groups for age,pace in rows)
    return intercept, slope


class PaceCost:
    def __init__(self, history, compound, weather, rate, age):
        self.validation = self.fit = None
        self.by_age = defaultdict(list)
        self.rate = rate
        self.compound = compound
        if (not isinstance(history, dict) or not rate or age is None or compound == 'unknown'
                or history.get('compound') != compound or history.get('weather') != weather):
            return
        rows = history.get('rows')
        if not isinstance(rows, list) or not 6 <= len(rows) <= 48:
            return
        groups = defaultdict(dict)
        seen = set()
        for row in rows:
            if not isinstance(row, list) or len(row) != 4:
                return
            stint, lap, pace, burn = row
            if (type(stint) is not int or not 0 <= stint < 48 or type(lap) is not int
                    or not 0 <= lap <= 10000 or not _inside(pace, 5, 7200)
                    or (stint, lap) in seen):
                return
            seen.add((stint, lap))
            if burn is not None and not _inside(burn, .0001, 10000):
                return
            if burn is not None:
                self.by_age[lap].append((pace, burn))
            if burn is None or abs(burn-rate) <= rate*.05:
                groups[stint][lap] = pace
        legs = [sorted(rows.items()) for _,rows in sorted(groups.items()) if len(rows) >= 3]
        if len(legs) < 2:
            return
        train, test = legs[:-1], legs[-1]
        self.low = min(i for leg in train for i,_ in leg)
        self.high = max(i for leg in train for i,_ in leg)
        if test[0][0] < self.low or test[-1][0] > self.high:
            return
        intercept, slope = _fit(train)
        constant = median(v for leg in train for _,v in leg)
        def rmse(a, b):
            return sqrt(sum((v-a-i*b)**2 for i,v in test)/len(test))
        baseline, error = rmse(constant, 0), rmse(intercept, slope)
        self.validation = dict(baseline=baseline, error=error, held=len(test), stints=len(legs))
        if error > baseline+1e-8:
            return
        # Refit only after the blind chronological check has passed.
        self.fit = _fit(legs)
        a,b = self.fit
        self.uncertainty = max(error, median(abs(v-a-i*b) for leg in legs for i,v in leg))
        self.minimum = min(a+b*self.low, a+b*self.high)
        if self.minimum < 5 or max(a+b*self.low, a+b*self.high) > 7200:
            self.fit = None

    def projection(self, age, first, fraction, finish, actions):
        """Cumulative running time, indexed by completed laps, excluding service."""
        if not self.fit or finish-first > self.high+len(actions)*(self.high+1):
            return
        changes = {s["lap"]:s["compound"] for s in actions if s["compound"]}
        a,b = self.fit
        totals = [0.]
        for lap in range(first, finish+1):
            if not self.low <= age <= self.high:
                return
            totals.append(totals[-1]+(a+b*age)*(1-fraction if lap == first else 1))
            if lap in changes:
                if changes[lap] != self.compound:
                    return
                age = 0
            else:
                age += 1
        return totals

    def saving_price(self, target):
        # Equal age and compound only. These are observed differences,
        # not a guaranteed causal benefit or a new automatic pit decision.
        if not self.fit or not 0 < target < self.rate:
            return None
        diffs = []
        for values in self.by_age.values():
            normal = [p for p,r in values if abs(r-self.rate) <= .05*self.rate and r > target]
            economy = [p for p,r in values if .95*target <= r <= target+1e-6]
            if normal and economy:
                diffs.append(median(economy)-median(normal))
        if len(diffs) < 3 or median(diffs) < 0:
            return None
        cost = median(diffs)
        return cost, median(abs(v-cost) for v in diffs)


def compare(plans):
    for p in plans:
        x = p['costs']
        if not x['interval']:
            continue
        a,b = x['interval']
        for other in plans:
            if other is p or p['scenario'] != other['scenario'] or p['laps'] != other['laps']:
                continue
            interval = other['costs']['interval']
            if interval and max(a, interval[0]) <= min(b, interval[1])+1e-6:
                x['close'] = True
                break
