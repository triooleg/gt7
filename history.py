"""Read-only history, with no trajectory reads on the summary path."""

import csv
import io
import json
import sqlite3
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from sample_codec import samples as sample_rows
from math import sqrt
from statistics import mean, median
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

UTC = timezone.utc
JOIN = (" FROM laps l JOIN sessions s ON s.id=l.sid "
        "LEFT JOIN lap_meta m ON m.lid=l.id ")
WHEN = "coalesce(m.started,s.started)"
ORDER = " ORDER BY julianday(" + WHEN + ") DESC,l.rowid DESC"
FIELDS = {
    "sid": "l.sid", "car": "s.car", "track": "m.track", "config": "m.config",
    "direction": "m.direction", "input": "m.input", "weather": "m.weather", "kind": "m.kind",
}
VALID = ("l.reason='candidate' AND l.ms>0 AND l.lap>0 "
         "AND coalesce(m.source,'live')='live' AND coalesce(m.kind,'') NOT IN ('demo','replay')")
COLUMNS = ("l.id AS lid,l.sid,l.lap,l.ms,l.reason,l.estimate,s.car," + WHEN + " AS started,"
           "m.started IS NULL AS legacy,m.track,m.config,m.direction,m.input,m.front,m.rear,"
           "m.weather,m.kind,m.stint,m.version,m.source,m.reference,(" + VALID + ") AS valid")


def _connect(path):
    db = sqlite3.connect(Path(path).resolve().as_uri()+"?mode=ro", uri=True, timeout=1)
    db.row_factory = sqlite3.Row
    db.execute("BEGIN")
    return db


def _timezone(q):
    name = q.get("tz")
    if name and name not in ("UTC", "Etc/UTC"):
        try:
            return ZoneInfo(name)
        except ZoneInfoNotFoundError:
            if "offset" not in q:
                raise ValueError("Неизвестный часовой пояс") from None
    offset = int(q.get("offset", 0))
    if abs(offset) > 840:
        raise ValueError("Смещение UTC вне диапазона")
    return timezone(timedelta(minutes=offset)) if not name or name not in ("UTC", "Etc/UTC") else UTC


def _filter(q, tz):
    conditions, args = [], []
    for key, col in FIELDS.items():
        val = q.get(key)
        if val is not None and val != "":
            conditions.append(col+"=?")
            args.append(val)
    if q.get("compound"):
        conditions.append("(m.front=? OR m.rear=?)")
        args.extend([q["compound"]]*2)
    period = q.get("period") or "all"
    if period not in ("all","day","7","30"):
        raise ValueError("Период")
    start = date.fromisoformat(q["from"]) if q.get("from") else None
    end = date.fromisoformat(q["to"]) if q.get("to") else None
    if period != "all":
        end = end or start or datetime.now(tz).date()
        start = end - timedelta(days=0 if period=="day" else int(period)-1)
    if start and end and start > end:
        raise ValueError("Начало позже конца")
    for value, operator in ((start, ">="), (end, "<")):
        if value:
            local = datetime.combine(value, datetime.min.time(), tz)
            if operator == "<":
                local += timedelta(days=1)
            conditions.append(f"julianday({WHEN}){operator}julianday(?)")
            args.append(local.astimezone(UTC).isoformat())
    if q.get("all") != "1":
        conditions.append(VALID)
    return " WHERE " + (" AND ".join(conditions) or "1"), args


def _item(row, tz):
    item = dict(row)
    item["valid"] = bool(item["valid"])
    item["time_source"] = "session" if item.pop("legacy") else "lap"
    item["day"] = None
    if item["started"]:
        stamp = datetime.fromisoformat(item["started"].replace("Z","+00:00"))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=UTC)
        item["started"] = stamp.astimezone(UTC).isoformat().replace("+00:00","Z")
        item["day"] = stamp.astimezone(tz).date().isoformat()
    return item


def compatible(a,b):
    """Do not infer layout or direction merely from track or profile names."""
    return (all(a.get(k) not in (None,"","unknown") and a[k] == b.get(k)
                for k in ("car","config","direction"))
            and (not a.get("track") or not b.get("track") or a["track"] == b["track"]))


def _zone(n, entries):
    """Exact median after SQL coalesces equal measurements into weighted runs."""
    count = sum(weight for _,_,weight in entries)
    middle = [(count-1)//2,count//2]
    seen, pair = 0, []
    for value, _, weight in sorted(entries):
        pair.extend(value for rank in middle if seen <= rank < seen+weight)
        seen += weight
        if len(pair)==2:
            break
    return dict(n=n, median_ms=sum(pair)/2, count=count,
                errors=sum(errors*weight for _,errors,weight in entries))


def _stats(db, where, args, latest):
    valid = where if where.endswith(VALID) else where + " AND " + VALID
    # SQLite's single min() returns the corresponding bare column on the
    # same input row. Keep integer sums until the final population deviation.
    count, best, lid, total, squares = db.execute(
        "SELECT count(*),min(l.ms),l.id,sum(l.ms),sum(l.ms*l.ms)" + JOIN + valid,args
    ).fetchone()
    if len(latest) < min(count,5):
        latest = [r[0] for r in db.execute("SELECT l.ms"+JOIN+valid+ORDER+" LIMIT 5",args)]
    info = dict(count=count, best_ms=best, best_lid=lid, ideal_ms=None,
                avg5_ms=mean(latest) if latest else None, avg5_count=len(latest),
                std_ms=sqrt(max(0,count*squares-total*total))/count if count>1 else None, sectors=[], zones=[],
                errors_per_lap=None, comparable=0)
    if not count:
        return info
    # Keep only comparable complete splits, never mix layouts or different
    # boundaries. If multiple groups remain, the caller must narrow filters.
    groups = set()
    refs = set()
    zones = defaultdict(list)
    winners = []
    count = 0
    sql = ("SELECT s.car,m.config,m.direction,min(l.id),l.ms,r.summary,count(*)" + JOIN
           + "JOIN lap_reviews r ON r.lid=l.id " + valid +
           " AND m.config NOT IN ('','unknown') AND m.direction NOT IN ('','unknown')"
           " GROUP BY s.car,m.config,m.direction,l.ms,r.summary")
    for car, config, direction, lid, ms, raw, weight in db.execute(sql,args):
        identity, reference, splits = json.loads(raw)
        if not splits or any(type(p[3]) is not int or p[3] < 0 for p in splits):
            continue
        if abs(sum(p[3] for p in splits)-ms) > 10:
            continue
        groups.add((car,config,direction,tuple(tuple(p[:3]) for p in splits)))
        if len(groups)>1:
            return info
        refs.add((identity,reference))
        count += weight
        for i,(zone,start,end,duration,loss,error) in enumerate(splits):
            if i == len(winners):
                winners.append(dict(n=i+1, ms=duration, lid=lid))
            elif duration < winners[i]["ms"]:
                winners[i].update(ms=duration, lid=lid)
            if zone is not None and type(loss) in (int,float):
                zones[zone].append((loss,error,weight))
    if winners:
        info.update(sectors=winners, ideal_ms=sum(p["ms"] for p in winners), comparable=count)
    if zones and len(refs)==1:
        summaries = [_zone(n,values) for n,values in sorted(zones.items())]
        info.update(zones=summaries, errors_per_lap=sum(s["errors"] for s in summaries)/count)
    return info


def _choices(db):
    values = {k:set() for k in (*FIELDS, "compound")}
    for row in db.execute("SELECT DISTINCT "+",".join(FIELDS.values())+",m.front,m.rear"+JOIN):
        for key,val in zip((*FIELDS, "compound","compound"),row):
            if val is not None and val != "":
                values[key].add(val)
    return {key:sorted(v,key=str) for key,v in values.items()}


def _recent(db, query):
    """Last compatible sessions, counting an error at most once per session."""
    size = int(query["trend"])
    if size not in (3, 5, 10):
        raise ValueError
    anchor = db.execute("SELECT "+COLUMNS+JOIN+"WHERE l.id=? AND l.sid=? AND "+VALID,
                        (query.get("anchor"), query.get("sid"))).fetchone()
    if not anchor:
        raise KeyError
    anchor = dict(anchor)
    if not compatible(anchor, anchor):
        raise ValueError
    # SQL fragments are fixed, values always bound. Do not read samples or events.
    fields = ("s.car","m.config","m.direction","m.weather","m.front","m.rear","m.input")
    filters = " AND ".join(f+" IS ?" for f in fields)
    args = [anchor[k.split(".")[1]] for k in fields]
    where = " WHERE "+VALID+" AND "+filters
    sessions = list(db.execute("SELECT l.sid,min(l.ms),avg(l.ms),count(*)"+JOIN+where+
        " GROUP BY l.sid ORDER BY max(julianday("+WHEN+")) DESC,max(l.rowid) DESC LIMIT ?",[*args,size]))
    runs = [dict(best_ms=best,avg_ms=round(avg),count=n) for _,best,avg,n in sessions]
    base = db.execute("SELECT summary FROM lap_reviews WHERE lid=?", (query["anchor"],)).fetchone()
    if not base:
        return dict(runs=runs,errors=[])
    config,ref,rows = json.loads(base[0])
    bounds = [p[:3] for p in rows]
    if not config or not ref or not bounds:
        return dict(runs=runs,errors=[])
    failures = defaultdict(lambda:defaultdict(list))
    sql = ("SELECT l.sid,r.summary"+JOIN+"JOIN lap_reviews r ON r.lid=l.id"+where+
           " AND l.sid IN ("+",".join("?" for _ in sessions)+")")
    for sid, raw in db.execute(sql, [*args, *(r[0] for r in sessions)]):
        version, reference, splits = json.loads(raw)
        if config != version or ref != reference or bounds != [p[:3] for p in splits]:
            continue
        for zone, _, _, _, loss, error in splits:
            if zone and error and type(loss) is int and loss > 0:
                failures[zone][sid].append(loss)
    errors = [dict(n=n,count=len(values),median_ms=median(median(v) for v in values.values()))
              for n, values in failures.items() if len(values)>=2]
    return dict(runs=runs,errors=sorted(errors,key=lambda v:(-v["count"],-v["median_ms"],v["n"]))[:3])


def page(db_path, query):
    if "trend" in query:
        with closing(_connect(db_path)) as db:
            return _recent(db,query)
    number, limit = int(query.get("page",1)), int(query.get("limit",25))
    if not 1 <= number <= 10_000_000 or not 1 <= limit <= 100:
        raise ValueError("Номер или размер страницы")
    tz = _timezone(query)
    where,args = _filter(query,tz)
    with closing(_connect(db_path)) as db:
        sql = "SELECT "+COLUMNS+JOIN+where+ORDER+" LIMIT ? OFFSET ?"
        items = [_item(r,tz) for r in db.execute(sql, [*args,limit,(number-1)*limit])]
        latest = [r["ms"] for r in items if r["valid"]][:5] if number == 1 else []
        stats = _stats(db,where,args,latest)
        total = (db.execute("SELECT count(*)"+JOIN+where,args).fetchone()[0]
                 if query.get("all")=="1" else stats["count"])
        return dict(page=number, limit=limit, total=total, items=items, stats=stats,
                    choices=_choices(db))


def detail(db_path, lid):
    with closing(_connect(db_path)) as db:
        row = db.execute("SELECT "+COLUMNS+",m.settings,r.data AS report"+JOIN+
                         "LEFT JOIN lap_reviews r ON r.lid=l.id WHERE l.id=?", (lid,)).fetchone()
        if not row:
            raise KeyError(lid)
        item = _item(row, UTC)
        for field in ("settings","report"):
            item[field] = json.loads(item[field]) if item[field] else None
        item["samples"] = [json.loads(r[0]) for r in sample_rows(db,
            "SELECT data FROM samples WHERE lid=? ORDER BY id",(lid,))]
        item["events"] = []
        frames = {f.get("seq") for f in item["samples"] if f.get("seq") is not None}
        sources = set()
        for raw, created in db.execute("SELECT data,created FROM events WHERE sid=? ORDER BY rowid",
                                       (item["sid"],)):
            event = json.loads(raw)
            if event.get("lid"):
                matches = event["lid"] == lid
            elif event.get("lap") is not None:
                matches = event["lap"] == item["lap"]
            else:
                matches = event.get("seq") in frames or event.get("source_id") in sources
            if matches:
                if event.get("id"):
                    sources.add(event["id"])
                item["events"].append(dict(event, created=created.replace(" ","T")+"Z"))
        return item


def export_csv(db_path, query):
    tz = _timezone(query)
    where,args = _filter(query,tz)
    buf = io.StringIO(newline="")
    writer = csv.writer(buf)
    fields = ("lid","sid","started","day","car","track","config","direction","lap","ms",
              "valid","reason","input","front","rear","weather","kind","stint","version","source")
    writer.writerow(fields)
    with closing(_connect(db_path)) as db:
        for row in db.execute("SELECT "+COLUMNS+JOIN+where+ORDER,args):
            item = _item(row,tz)
            writer.writerow("'"+x if isinstance(x,str) and x.lstrip().startswith(("=","-","+","@"))
                            else x for x in (item[k] for k in fields))
    return buf.getvalue()
