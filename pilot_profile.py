"""Personal benchmarks for comparable recordings. No timing or radio side effects."""
from statistics import median

FIELDS = ('coast_ms', 'smooth_pct', 'rebrakes', 'relifts', 'slip_ms', 'lock_ms', 'accel_ms', 'exit_kmh')


def middle(items, key):
    values = [x[key] for x in items if x.get(key) is not None]
    return round(median(values), 1) if values else None


def benchmark(laps):
    # Keep the reference at the pace of the fastest third. Coasting, lift
    # and throttle ramp time alone are not necessarily lost time.
    quick = sorted(laps, key=lambda row: row['ms'])[:max(1, (len(laps)+2)//3)]
    return {k: middle(quick, k) for k in (*FIELDS, 'ms')}


def scores(lap, ref):
    def deficit(field, tolerance, sign=1):
        x, base = lap.get(field), ref.get(field)
        if x is None or base is None:
            return None
        return min(100, max(0, round((x-base)*sign*100/tolerance)))

    def score(*losses):
        known = [n for n in losses if n is not None]
        return 100-round(sum(known)/len(known)) if known else None

    return dict(consistency=score(deficit('ms', ref['ms']*.06)),
                braking=score(deficit('smooth_pct', 40, -1), deficit('rebrakes', 4)),
                coasting=score(deficit('coast_ms', ref['ms']*.04)),
                traction=score(deficit('slip_ms', ref['ms']*.025)),
                exits=score(deficit('exit_kmh', 20, -1), deficit('relifts', 4)))


def profile(laps, ref=None):
    values = {k: middle(laps, k) for k in FIELDS}
    reference = ref or benchmark(laps)
    rows = [scores(lap, reference) for lap in laps]
    skills = {k: round(median(valid)) if len(valid := [r[k] for r in rows if r[k] is not None]) >= 3
              else None for k in rows[0]}
    choices = [k for k in skills if skills[k] is not None]
    focus = min(choices, key=skills.get) if choices else None
    return dict(count=len(laps), best_ms=min(r['ms'] for r in laps),
                median_ms=middle(laps, 'ms'), metrics=values, skills=skills, focus=focus)
