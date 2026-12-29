"""Bounded on-demand review of completed runs. Never called by the receiver."""
from contextlib import closing
import json
from statistics import median

import history
import pilot_metrics
import pilot_duel
import car_names
from pilot_profile import profile
from sample_codec import samples

CONDITIONS = ('track', 'config', 'direction', 'weather', 'front', 'rear', 'input')
LIMIT = 12


def candidates(db, sid):
    return [dict(r) for r in db.execute(
        "SELECT " + history.COLUMNS + history.JOIN +
        " WHERE l.sid=? AND " + history.VALID + " ORDER BY l.rowid DESC", (sid,))]


def load(db, rows, limit=LIMIT):
    laps = []
    for row in rows[:limit*2]:
        if len(laps) >= limit:
            break
        if not 10000 <= row['ms'] <= 1800000:
            continue
        try:
            frames = [json.loads(data) for data, in samples(
                db, "SELECT data FROM samples WHERE lid=? ORDER BY id LIMIT 108010", (row['lid'],))]
            if not frames or abs(len(frames)-row['ms']*.06) > max(30, len(frames)*.015):
                continue
            item = pilot_metrics.analyze(frames)
        except (ValueError, TypeError, ArithmeticError, KeyError, IndexError):
            continue
        if (item and item['car'] == row['car'] and frames[0].get('sid') == row['sid']
                and frames[0].get('lid') == row['lid'] and frames[0].get('lap') == row['lap']):
            laps.append(dict(item, ms=row['ms'], lid=row['lid'], lap=row['lap']))
    return laps[::-1]


def matches(a, b):
    return history.compatible(a, b) and all(a[k] == b[k] for k in CONDITIONS)


def compare(db, sid, anchor):
    if not history.compatible(anchor, anchor):
        return [], [], None
    params = [sid, anchor['car']] + [anchor[k] for k in CONDITIONS]
    # Only look backwards, even when reviewing a race from months ago.
    results = db.execute(
        "SELECT l.sid,min(l.ms) AS best, s.started AS started" + history.JOIN +
        " WHERE s.rowid < (SELECT rowid FROM sessions WHERE id=?) AND s.car=? AND " +
        " AND ".join("m."+k+" IS ?" for k in CONDITIONS) + " AND " + history.VALID +
        " GROUP BY s.rowid ORDER BY s.rowid DESC", params).fetchall()
    if not results:
        return [], [], None
    old, timeline = [], []
    # The chart reads lap metadata only. Cap extra telemetry reads at six
    # accepted laps total, even for drivers with hundreds of sessions.
    for run in results[:LIMIT-1]:
        group = [r for r in candidates(db, run['sid']) if matches(anchor, r)][:LIMIT]
        if not group:
            continue
        times = [r['ms'] for r in group]
        timeline.append(dict(count=len(times), best_ms=min(times), median_ms=round(median(times)),
                             day=(run['started'] or '')[:10]))
        if len(old) < LIMIT:
            old.extend(group[:LIMIT-len(old)])
    return timeline[::-1], old, min(r['best'] for r in results)


def _garage(db):
    # Metadata only. Incomplete layouts are never combined across sessions.
    rows = db.execute("SELECT s.car,m.track,m.config,m.direction,l.sid,l.ms" + history.JOIN +
                      " WHERE " + history.VALID + " AND l.ms BETWEEN 10000 AND 1800000"
                      " ORDER BY s.rowid DESC,l.rowid DESC")
    groups = {}
    for row in rows:
        key = tuple(row[k] for k in ('car', 'track', 'config', 'direction'))
        if not history.compatible(dict(row),dict(row)):
            key += (row['sid'],)
        group = groups.setdefault(key, ([],set()))
        group[0].append(row['ms'])
        group[1].add(row['sid'])
    return [dict(car=key[0],carName=car_names.identify(key[0]),track=key[1],config=key[2],
                 direction=key[3],count=len(times),sessions=len(ids),
                 best_ms=min(times),median_ms=round(median(times)))
            for key,(times,ids) in groups.items()]


def garage(path):
    with closing(history._connect(path)) as db:
        return _garage(db)


def _same(a,b):
    if history.compatible(a,a):
        return matches(a,b)
    return (a['sid']==b['sid'] and a['car']==b['car'] and a['stint']==b['stint']
            and all(a[k]==b[k] for k in CONDITIONS))


def duel(path,sid,a,b):
    if not a or not b or a==b:
        return None
    with closing(history._connect(path)) as db:
        rows = {r['lid']:r for r in candidates(db,sid) if r['lid'] in (a,b)}
        if len(rows)!=2 or not _same(rows[a],rows[b]):
            return None
        laps = load(db,[rows[b],rows[a]],2)
        return pilot_duel.pair(*laps) if len(laps)==2 else None


def report(path, sid, summary=False):
    with closing(history._connect(path)) as db:
        rows = candidates(db, sid)
        if not rows:
            return None
        anchor = rows[0]
        current = [r for r in rows if _same(anchor,r)]
        laps = load(db, current)
        if not laps:
            return None
        if summary and len(laps)<3:
            return None
        timeline, older, record = compare(db, sid, anchor)
        prior = load(db, older, 6) if older else []
        vehicles = [] if summary else _garage(db)
    if summary:
        # Spoken finish review needs only the repeated observations. Avoid
        # computing the chart, theoretical lap, corner times and programme.
        pb = record is not None and min(lap['ms'] for lap in laps) < record
        return dict(count=len(laps), achievements=pilot_duel.achievements(laps,pb),
                    **pilot_duel.review(laps,prior,None,summary=True))
    pilot_metrics.corner_times(prior+laps)
    result = profile(laps)
    result.update(track=anchor['track'], potential=pilot_metrics.potential(laps),
                  previous=timeline[-1] if timeline else None,
                  record=record is not None and result['best_ms'] < record,
                  lap_times=[dict(lap=r['lap'], ms=r['ms']) for r in laps],
                  timeline=timeline+[dict(count=len(laps), best_ms=result['best_ms'],
                                          median_ms=result['median_ms'], day=(anchor['started'] or '')[:10])])
    from pilot_program import program
    result['goal'] = program(prior+laps)
    result.update(pilot_duel.review(laps,prior,result['potential']))
    result.update(laps=[dict(id=r['lid'],lap=r['lap'],ms=r['ms']) for r in reversed(current)],
                  achievements=pilot_duel.achievements(laps,result['record']),garage=vehicles)
    return result
