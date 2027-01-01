"""Compact views of *stored* lap reports. Only explicit post-race requests may reconstruct a comparison."""
from bisect import bisect_left
from contextlib import closing
import json
import os
from statistics import median
from math import dist, isfinite

import history
import sample_codec
import turn_layout

METRICS = ("entry_kmh", "min_kmh", "exit_kmh", "entry_gear", "brake_m", "gas_m")
PAGE = 64


def _numeric(v):
    return type(v) in (int, float) and isfinite(v)


def _shape(db, lid, readings=None):
    # Read at most ~600 positions, including both sides of the timing gate.
    start, end, count = db.execute(
        "SELECT min(id),max(id),count(*) FROM samples WHERE lid=?", (lid,)).fetchone()
    if not 20 <= count <= 108010:
        return []
    read = sample_codec.reader(db)
    path = []
    seq = None
    step = max(1, (end-start)//600)
    for row_id, number, blob in db.execute(
            "SELECT id,seq,data FROM samples WHERE lid=? AND ((id-?)%?=0 OR id=?) ORDER BY id",
            (lid, start, step, end)):
        if seq is not None and not 0 < (number-seq) % (2**32) <= 12*step:
            return []
        seq = number
        frame = json.loads(read(blob, lid, row_id))
        if frame.get("lid", lid) != lid or frame.get("state", "running") != "running":
            return []
        x, _, z = frame["pos"]
        if not all(_numeric(k) for k in (x,z)):
            return []
        path.append([round(x, 2),round(z, 2)])
        if readings is not None:
            readings.append((frame.get("speed"), frame.get("brake"), frame.get("t"),
                             frame.get("gas"), frame.get("gear")))
    if len(path) < 20 or dist(path[0],path[-1]) > 25:
        return []
    return path


def _outline(db, track, direction=None):
    if not track or track == "unknown":
        return []
    query = ("SELECT l.id,m.direction" + history.JOIN + " WHERE m.config=? AND (" + history.VALID +
             " OR (l.reason='partial' AND l.lap=1 AND m.source='live' AND coalesce(m.kind,'') NOT IN ('demo','replay')))" +
             " AND m.direction IS NOT NULL AND m.direction NOT IN ('','unknown')")
    args = [track]
    if direction:
        query += " AND m.direction=?"
        args.append(direction)
    elif len(db.execute("SELECT DISTINCT direction FROM ("+query+") LIMIT 2",args).fetchall()) != 1:
        return []
    # Freeze the first usable trace across sessions, cars and reference changes.
    for row in db.execute(query+" ORDER BY l.rowid LIMIT 8", args):
        try:
            path = _shape(db,row[0])
            if path:
                return path
        except (TypeError, ValueError, KeyError, AttributeError, OverflowError):
            continue
    return []


def _braking_zones(path, readings):
    """Approximate braking runs on the selected trace, independent of coaching."""
    if not path or not all(_numeric(r[0]) and _numeric(r[1]) for r in readings):
        return []
    zones = []
    i = 0
    while i < len(path)-2 and len(zones) < 32:
        start = i
        i += 1
        if readings[start][1] < 15:
            continue
        while i < len(path) and readings[i][1] >= 8:
            i += 1
        end = min(len(path)-1, i+2)
        speeds = [r[0] for r in readings[start:end+1]]
        if i-start >= 2 and speeds[0]-min(speeds) >= 12:
            zones.append(dict(n=len(zones)+1,path=path[start:end+1],
                              braking=round(speeds[0]),minimum=round(min(speeds))))
    return zones


def _session_outline(db, rows):
    """A closed trace from this session only. Never use it as a reference."""
    attempts = 0
    for lap in rows:
        if (lap["reason"] not in ("candidate", "surface", "partial")
                or lap["reason"] == "partial" and lap["lap"] != 1
                or lap["source"] not in (None, "live") or lap["kind"] in ("demo", "replay")
                or lap["lap"] < 1 or not (lap["ms"] or lap["estimate"])):
            continue
        attempts += 1
        try:
            readings = []
            path = _shape(db, lap["lid"], readings)
            # A rolling start may be marked partial despite crossing the same gate.
            # Reject stationary traces and jumps even if their endpoints match.
            steps = [dist(a, b) for a, b in zip(path, path[1:])]
            if sum(steps) >= 250 and max(steps) < 100:
                return path, _braking_zones(path, readings)
        except (TypeError, ValueError, KeyError, AttributeError, OverflowError, IndexError):
            pass
        if attempts >= 3:
            break
    return [], []


def track_map(path, track):
    # The shared layout has deliberately no telemetry, time, reference, or car ID.
    with closing(history._connect(path)) as db:
        shape = _outline(db,track)
        turns = turn_layout.layout(shape)
        return dict(trackId=track, path=shape, **({"turns":turns} if turns else {}))


def _fixed(db, shape, turns, item):
    if not turns or item.get("reason") not in ("candidate", "partial", "surface"):
        return
    length = _curve(shape)[-1]
    def measure(lid):
        samples = []
        try:
            trace = _shape(db, lid, samples)
            return turn_layout.measure(turns, trace, samples, length)
        except (ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError):
            return {}
    actual = measure(item["id"])
    # _report already validated all reference IDs, car and configuration.
    refs = {}
    fixed = []
    for zone in turns:
        n = zone["n"]
        ms, a = actual.get(n,(None,{}))
        source = item.get("reference") if item.get("rows") else None
        if item.get("ideal"):
            # A composite switches source laps between sectors. Do not invent
            # a time when the new gates straddle two different source laps.
            contributors = {lid for start,end,lid in item.get("sections",())
                            if start < zone["end_m"] and end > zone["start_m"]}
            source = next(iter(contributors)) if len(contributors)==1 else None
        if source and source not in refs and len(refs)<6:
            refs[source] = actual if source==item["id"] else measure(source)
        base, b = refs.get(source,{}).get(n,(None,{}))
        uncertain = any(r.get("loss_ms") is None and r["start_m"] < zone["end_m"]
                        and r["end_m"] > zone["start_m"] for r in item.get("rows",[]))
        loss = ms-base if ms and base and not uncertain else None
        fixed.append(dict(n=n,actual=a,ref=b if loss is not None else {},
                          ms=ms,ref_ms=base if loss is not None else None,loss_ms=loss))
    item["fixed"] = fixed


def _curve(path):
    stations = [0.]
    for a,b in zip(path,path[1:]):
        stations.append(stations[-1]+dist(a,b))
    return stations


def _segment(path, stations, lo, hi):
    if not path or not all(_numeric(x) for x in (lo,hi)) or not 0 <= lo < hi <= stations[-1]*1.05:
        return []
    start = max(0,bisect_left(stations,lo)-1)
    stop = min(len(path),bisect_left(stations,hi)+1)
    return path[start:stop:max(1,(stop-start)//30)]


def _compact(row, path, stations, sides):
    lo,hi = row["start_m"],row["end_m"]
    segment = _segment(path,stations,lo,hi)
    reason = row.get("reason")
    quality = row.get("quality")
    ok = (not reason and _numeric(quality) and .6 <= quality <= 1
          and all(_numeric(row.get(k)) for k in ("ms","ref_ms","loss_ms"))
          and row["ms"] - row["ref_ms"] == row["loss_ms"])
    def metrics(key):
        values = row.get(key) or {}
        return {k:values[k] for k in METRICS if ok and _numeric(values.get(k))}
    phases = row.get("phases")
    if (not ok or not isinstance(phases,dict) or set(phases) != {"entry","middle","exit","remainder"}
            or not all(map(_numeric,phases.values())) or sum(phases.values()) != row["loss_ms"]):
        phases = None
    return dict(n=row["n"],kind="corner",side=sides.get(row["n"]),phases=phases,
                start_m=lo,end_m=hi,path=segment,quality=quality if ok else 0,
                reason=None if ok else reason or "uncertain",
                ms=row["ms"] if ok else None, ref_ms=row["ref_ms"] if ok else None,
                loss_ms=row["loss_ms"] if ok else None,actual=metrics("actual"),ref=metrics("ref"))


def _report(db, lap, shape, stations, profiles, cached, report=None):
    if not lap["valid"] or not history.compatible(lap,lap):
        return {}
    if report is None:
        raw = db.execute("SELECT data FROM lap_reviews WHERE lid=? AND length(data)<=2000000",
                         (lap["lid"],)).fetchone()
        if not raw:
            return {}
        report = json.loads(raw[0])
    if (report.get("reason") or report.get("lid") != lap["lid"] or report.get("sid") != lap["sid"]
            or report.get("actual_ms") != lap["ms"] or report.get("car") != lap["car"]
            or report.get("trackId") != lap["config"] or not report.get("rows")):
        return {}
    ref = report["reference"]
    sources = {r["source"] for r in report["rows"]}
    if len(sources) > 100:
        return {}
    for key in sources | {ref}:
        if key not in cached:
            item = db.execute("SELECT "+history.COLUMNS+history.JOIN+" WHERE l.id=? AND "+
                              history.VALID,(key,)).fetchone()
            cached[key] = dict(item) if item else {}
        if not history.compatible(lap,cached[key]):
            return {}
    base = cached[ref]
    ideal = sources != {ref}
    if not ideal and report["total_ms"] != base["ms"]:
        return {}
    sides = {}
    for g in profiles:
        if (g.get("car")==lap["car"] and g.get("reference")==ref
                and g.get("trackId",lap["config"]) == lap["config"]):
            sides = {z["n"]:{"Левый":"left","Правый":"right"}.get(z.get("side"))
                     for z in g.get("zones",[])}
            break
    rows = [_compact(r,shape,stations,sides) for r in report["rows"] if r["kind"]=="corner"]
    sections = [(r["start_m"],r["end_m"],r["source"]) for r in report["rows"]] if ideal else []
    return dict(rows=rows, reference=ref, ref_ms=report["total_ms"],ideal=ideal,sections=sections,
                ref_lap=base["lap"] if not ideal and base["sid"] == lap["sid"] else None)


def lap_forecast(times):
    """Empirical rolling forecast. No confidence claim or extrapolated lap gain."""
    if len(times) < 6:
        return None
    errors = sorted(abs(value-median(times[i-3:i])) for i,value in enumerate(times) if i>=3)
    span = round(errors[int(.9*(len(errors)-1))])
    centre = round(median(times[-3:]))
    return dict(ms=centre, errorMs=span, samples=len(errors), source="rollingMedian")


def _session_shape(db, sid):
    # Page boundaries and a rolling start must not change the anchor.
    anchor = db.execute("SELECT m.config,m.direction"+history.JOIN+
        " WHERE l.sid=? AND (("+history.VALID+") OR (l.lap=1 AND l.reason='partial' AND m.source='live'))"
        " AND m.config NOT IN ('','unknown') AND m.direction NOT IN ('','unknown')"
        " ORDER BY l.rowid LIMIT 1",(sid,)).fetchone()
    if anchor:
        shape = _outline(db,anchor[0],anchor[1])
        if shape:
            return anchor[0],shape
    first = db.execute("SELECT "+history.COLUMNS+history.JOIN+
                       " WHERE l.sid=? AND l.reason IN ('partial','candidate','surface') "
                       "ORDER BY l.rowid LIMIT 4",(sid,)).fetchall()
    return (anchor[0] if anchor else None), _session_outline(db, first)[0]


def session(path, sid, profiles=(), before=None):
    with closing(history._connect(path)) as db:
        s = db.execute("SELECT car FROM sessions WHERE id=?",(sid,)).fetchone()
        if not s:
            return None
        rows = [dict(r) for r in db.execute(
            "SELECT "+history.COLUMNS+history.JOIN+" WHERE l.sid=? AND l.reason!='open' "
            "AND l.lap<? ORDER BY l.lap DESC LIMIT ?",(sid,before or 2147483647,PAGE+1))]
        more = len(rows)>PAGE
        rows = rows[:PAGE]
        anchor = next((r for r in rows if r["valid"] and history.compatible(r,r)),None)
        track,shape = _session_shape(db,sid)
        stations = _curve(shape)
        cached, laps = {}, []
        for r in reversed(rows):
            item = dict(id=r["lid"],lap=r["lap"],ms=r["ms"],reason=r["reason"],rows=[],
                        reference=None,ref_ms=None,ref_lap=None,ideal=False)
            # A single compressed block normally covers the last moment before crossing.
            read = sample_codec.reader(db)
            try:
                for row_id, blob in db.execute(
                        "SELECT id,data FROM samples WHERE lid=? ORDER BY id DESC LIMIT 12", (r["lid"],)):
                    frame = json.loads(read(blob, r["lid"], row_id))
                    summary = (frame.get("tech") or {}).get("review")
                    if isinstance(summary,dict):
                        item["tech"] = summary
                        break
                    if not frame.get("c"):
                        break
            except (ValueError, TypeError, AttributeError, IndexError, KeyError):
                pass
            if anchor and history.compatible(r,anchor):
                try:
                    item.update(_report(db,r,shape,stations,profiles,cached))
                except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
                    pass  # A corrupt or old report must not hide the other laps.
            laps.append(item)
        best = db.execute("SELECT MIN(ms) FROM laps WHERE sid=? AND reason='candidate' AND ms>0",(sid,)).fetchone()[0]
        extra = {}
        if os.getenv("GT7_EXT") == "1" and anchor and not before:
            extra["lapForecast"] = lap_forecast([r["ms"] for r in reversed(rows)
                if r["valid"] and r["reason"] == "candidate" and r["ms"] and history.compatible(r,anchor)])
        turns = turn_layout.layout(shape)
        if turns:
            extra["turns"] = turns
            if laps:
                _fixed(db,shape,turns,laps[-1])
        elif rows and not laps[-1]["rows"]:
            trace, zones = _session_outline(db, rows[:1])
            if zones:
                laps[-1]["brakingZones"] = zones
            shape = shape or trace
        if not shape:
            shape, _ = _session_outline(db, rows[1:])
        return dict(sid=sid,car=s[0],trackId=track,path=shape,laps=laps,best_ms=best,**extra,
                    before=laps[0]["lap"] if more else None)


def review_or_trace(path, sid, lid):
    with closing(history._connect(path)) as db:
        lap = db.execute("SELECT "+history.COLUMNS+history.JOIN+
                         " WHERE l.sid=? AND l.id=? AND s.ended IS NOT NULL", (sid,lid)).fetchone()
        if lap:
            _,shape = _session_shape(db,sid)
            turns = turn_layout.layout(shape)
            # Keep the reference of a valid stored report. Reconstruct only
            # when no comparable report was recorded during the session.
            result = _report(db,dict(lap),shape,_curve(shape),[],{})
            if result.get("rows"):
                result["id"] = lid
            else:
                result = archived(path, sid, lid)
            if turns:
                item = result or dict(id=lid)
                item["reason"] = lap["reason"]
                _fixed(db, shape, turns, item)
                return item
            if result:
                return result
            trace, zones = _session_outline(db, [lap])
            if zones:
                return dict(id=lid, brakingZones=zones, trace=trace)
    return None


def archived(path, sid, lid):
    """One historical comparison, only after the race. Never persist it as coaching evidence."""
    import corners
    import learn_track
    import pilot_history
    with closing(history._connect(path)) as db:
        if not db.execute("SELECT 1 FROM sessions WHERE id=? AND ended IS NOT NULL", (sid,)).fetchone():
            return None
        candidates = pilot_history.candidates(db, sid)
        lap = next((x for x in candidates if x["lid"] == lid), None)
        if not lap or not history.compatible(lap, lap):
            return None
        raw = db.execute("SELECT data FROM lap_reviews WHERE lid=?", (lid,)).fetchone()
        target = None
        if raw:
            old = json.loads(raw[0])
            if (old.get("sid") != sid or old.get("lid") != lid
                    or old.get("car") != lap["car"] or old.get("trackId") != lap["config"]
                    or not old.get("reference")):
                return None
            # A pinned reference may belong to another run. For a fresh review
            # only use compatible laps here, never rewrite the pinned report.
            if any(x["lid"] == old["reference"] and x["lid"] != lid
                   and pilot_history.matches(lap, x) for x in candidates):
                target = old["reference"]
        pool = [x for x in candidates if x["lid"] != lid and pilot_history.matches(lap, x)
                and (not target or x["lid"] == target)]
        if not pool:
            return None
        ref = min(pool, key=lambda x: (x["ms"], x["lap"]))
        frames = sample_codec.samples(db, "SELECT data FROM samples WHERE lid=? ORDER BY id LIMIT 108010", (ref["lid"],))
        guide = learn_track.make_guide((json.loads(row[0]) for row in frames), ref["ms"], ref["lid"])
        if not guide or guide["car"] != lap["car"]:
            return None
        guide["trackId"] = lap["config"]
        report = corners.review(path, lid, guide)
        if report.get("reason") or not report.get("rows"):
            return None
        report.update(sid=sid, car=lap["car"], trackId=lap["config"])
        shape = _outline(db, lap["config"], lap["direction"])
        result = _report(db, lap, shape, _curve(shape), [guide], {}, report)
        return dict(result, id=lid, retrospective=True) if result.get("rows") else None
