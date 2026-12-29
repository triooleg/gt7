"""Personal benchmarks for comparable recordings. No timing or radio side effects."""
from statistics import median

FIELDS = ('coast_ms', 'smooth_pct', 'rebrakes', 'relifts', 'slip_ms', 'lock_ms', 'accel_ms', 'exit_kmh', 'corner_ms')


def middle(items, key):
    values = [x[key] for x in items if x.get(key) is not None]
    return round(median(values), 1) if values else None


def benchmark(laps):
    # Keep the reference at the pace of the fastest third. Coasting, lift
    # and throttle ramp time alone are not necessarily lost time.
    quick = sorted(laps, key=lambda row: row['ms'])[:max(1, (len(laps)+2)//3)]
    ref = {k: middle(quick, k) for k in (*FIELDS, 'ms')}
    ref['typical_ms'] = middle(laps, 'ms')
    return ref


def scores(lap, ref):
    def deficit(field, tolerance, sign=1):
        x, base = lap.get(field), ref.get(field)
        if x is None or base is None:
            return None
        return min(100, max(0, round((x-base)*sign*100/tolerance)))

    def score(*losses):
        known = [n for n in losses if n is not None]
        return 100-round(sum(known)/len(known)) if known else None

    # Distinguish repeatability from being close to the fastest lap.
    deviation = abs(lap['ms']-ref.get('typical_ms', ref['ms']))
    return dict(consistency=score(min(100, round(deviation*100/(ref['ms']*.04)))),
                braking=score(deficit('smooth_pct', 40, -1), deficit('rebrakes', 4))
                if lap.get('smooth_pct') is not None and ref.get('smooth_pct') is not None else None,
                coasting=score(deficit('coast_ms', ref['ms']*.04)),
                traction=score(deficit('slip_ms', ref['ms']*.025)),
                corners=score(deficit('corner_ms', max(1, (ref.get('corner_ms') or 0)*.08))),
                exits=score(deficit('exit_kmh', 20, -1), deficit('relifts', 4))
                if lap.get('exit_kmh') is not None and ref.get('exit_kmh') is not None else None)


def profile(laps, ref=None):
    values = {k: middle(laps, k) for k in FIELDS}
    reference = ref or benchmark(laps)
    rows = [scores(lap, reference) for lap in laps]
    skills = {k: round(median(valid)) if len(valid := [r[k] for r in rows if r[k] is not None]) >= 3
              else None for k in rows[0]}
    choices = [k for k in skills if skills[k] is not None]
    focus = min(choices, key=skills.get) if choices else None
    parts = [skills[k] for k in ('consistency', 'braking', 'exits', 'corners')]
    rating = round(sum(parts)/len(parts)) if None not in parts else None
    return dict(count=len(laps), best_ms=min(r['ms'] for r in laps),
                median_ms=middle(laps, 'ms'), metrics=values, skills=skills, focus=focus,
                rating=rating)
