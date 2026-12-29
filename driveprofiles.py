"""On-demand, local-only car observations. No work on the UDP receive path."""
from collections import defaultdict
from contextlib import closing
import json
from math import hypot
from statistics import median
import sqlite3
from sample_codec import samples as sample_rows

from stint import COMPOUNDS

VERSION = 1
FIELDS = ("car","config","direction","front","rear","surface","fuel_x","wear_x","setup","gearbox","engine")


def key(values):
    if not isinstance(values, dict):
        raise ValueError
    data = {}
    for name in FIELDS:
        v = values.get(name)
        if name in ("fuel_x", "wear_x"):
            if v is not None:
                if type(v) not in (int,float) or not .001 <= v <= 100:
                    raise ValueError
                v = float(v)
        elif name == "car":
            if type(v) is not int or v <= 0:
                raise ValueError
        elif not isinstance(v,str) or not 1 <= len(v.strip()) <= 96:
            raise ValueError
        else:
            v = v.strip()
        data[name]=v
    if any(data[k] not in COMPOUNDS or data[k]=="unknown" for k in ("front","rear")):
        raise ValueError
    if data["surface"] not in ("dry","damp","wet","heavy"):
        raise ValueError
    return json.dumps(data,ensure_ascii=False,separators=(",",":"))


def usable(f):
    speed=f.get("speed")
    wheels=f.get("wheelKmh") or []
    return (not any(f.get(k) for k in ("pitActive","offTrack","pitLimiter","slip")) and
            f.get("state","running")=="running" and str(f.get("gear")) in {str(g) for g in range(1,11)} and
            f.get("gas",0)>=98 and f.get("brake") == 0 and (speed or 0)>35 and
            (f.get("rpm") or 0)>0 and len(f.get("pos") or [])==3 and len(wheels)==4 and
            all(v is not None and abs(v-speed)<=.05*speed for v in wheels))


def curve(frames):
    # One observation per speed bin per lap. Three independent laps are
    # required even when one straight produces hundreds of frames.
    bins=defaultdict(lambda:defaultdict(list))
    i=0
    while i<len(frames):
        a=frames[i]
        if not usable(a):
            i+=1
            continue
        j=i+1
        while j<len(frames) and frames[j]["t"]-a["t"]<.35:
            j+=1
        if j>=len(frames):
            break
        c=frames[j]
        dt=c["t"]-a["t"]
        segment=frames[i:j+1]
        if not .34<=dt<=.45 or any(not usable(f) or f["gear"]!=a["gear"] for f in segment) or any(
                not 0<y["t"]-x["t"]<=.12 for x,y in zip(segment,segment[1:])):
            i+=1
            continue
        b=frames[(i+j)//2]
        x,y,z=a["pos"]
        u,v,w=b["pos"]
        r,s,t=c["pos"]
        span=hypot(r-x,t-z)
        acceleration=(c["speed"]-a["speed"])/dt/3.6
        if (span>2 and abs(s-y)/span<.018 and abs((u-x)*(t-z)-(w-z)*(r-x))/span<.12 and
                .1<acceleration<20 and c["rpm"]>a["rpm"]):
            bins[str(b["gear"])][str(round(b["speed"]/5)*5)].append((acceleration,b["rpm"]))
        i+=max(1,(j-i)//4)
    return {g:{k:[round(median(x),3) for x in zip(*data)] for k,data in row.items()}
            for g,row in bins.items()}


def crossings(runs):
    bins=defaultdict(lambda:defaultdict(list))
    for run in runs:
        for gear,row in run.items():
            for speed,pair in row.items():
                bins[int(gear)][int(speed)].append(pair)
    curves={g:{v:tuple(median(k) for k in zip(*pairs)) for v,pairs in values.items() if len(pairs)>=3}
            for g,values in bins.items()}
    points={}
    for g,lower in curves.items():
        upper=curves.get(g+1,{})
        shared=sorted(lower.keys() & upper.keys())
        for u,v in zip(shared,shared[1:]):
            start=lower[u][0]-upper[u][0]
            end=lower[v][0]-upper[v][0]
            if v-u==5 and start>0>=end:
                weight=start/(start-end)
                rpm=lower[u][1]+weight*(lower[v][1]-lower[u][1])
                points[str(g)]=dict(speed=round(u+5*weight,1),rpm=round(rpm),
                                    count=min(len(bins[h][k]) for h in (g,g+1) for k in (u,v)))
                break
    return points


def stat(rows,field,sid):
    data=[r[field] for r in rows if r[field] is not None]
    recent=[r[field] for r in rows if r["sid"]==sid and r[field] is not None][:5]
    prior=[r[field] for r in rows if r["sid"]!=sid and r[field] is not None]
    if not data:
        return dict(count=0,median=None,mad=None,source=None)
    fresh=len(recent)>=3 and (not prior or all(x>median(prior)*1.03 for x in recent[:3]) or
                            all(x<median(prior)*.97 for x in recent[:3]))
    if fresh:
        data=recent
    centre=median(data)
    return dict(count=len(data),median=centre,mad=median(abs(x-centre) for x in data),
                source="live" if fresh else "profile")


def observation(db,lid,sid,profile,age,stint):
    row=db.execute("""SELECT s.car,m.config,m.direction,m.front,m.rear,m.weather,m.source,m.kind
        FROM laps l JOIN sessions s ON s.id=l.sid LEFT JOIN lap_meta m ON m.lid=l.id
        WHERE l.id=? AND l.sid=? AND l.ms>0 AND l.reason='candidate'""",(lid,sid)).fetchone()
    if not row or row['source'] not in (None,'live') or row['kind'] in ('demo','replay'):
        raise ValueError
    for field in ("car","config","direction","front","rear","weather"):
        if row[field] not in (None,"","unknown") and profile["surface" if field=="weather" else field]!=row[field]:
            raise ValueError
    if any(x is not None and (type(x) is not int or not 0<=x<=10000) for x in (age,stint)):
        raise ValueError
    frames=[json.loads(r[0]) for r in sample_rows(db,
        "SELECT data FROM samples WHERE lid=? ORDER BY id LIMIT 72001",(lid,))]
    if not 2<=len(frames)<=72000 or any(
            f.get("pitActive") or f.get("offTrack") or f.get("gear")=="R" or
            f.get("state","running")!="running" or f.get("surface",profile["surface"])!=profile["surface"]
            for f in frames):
        raise ValueError
    if any(not 0<b["t"]-a["t"]<=1.5 for a,b in zip(frames,frames[1:])):
        raise ValueError
    first,last=frames[0],frames[-1]
    cap=first.get("capacity")
    rate=None
    if cap and cap>0 and all(f.get("capacity")==cap and isinstance(f.get("fuel"),(int,float)) and
                             0<=f["fuel"]<=cap for f in frames):
        if any(b["fuel"]-a["fuel"]>.05 for a,b in zip(frames,frames[1:])):
            raise ValueError
        if first["fuel"]>last["fuel"]:
            rate=100*(first["fuel"]-last["fuel"])/cap
    rpm=defaultdict(list)
    for a,b in zip(frames,frames[1:]):
        if (usable(a) and b.get('gear')==str(int(a['gear'])+1)
                and 0<b['t']-a['t']<.12):
            rpm[str(a['gear'])].append(a['rpm'])
    return json.dumps(dict(rate=rate,curve=curve(frames),age=age,stint=stint,
                           rpm={g:median(v) for g,v in rpm.items()}),allow_nan=False)


def economy(points,rows):
    # Demand both lower consumption and a quantified pace trade-off. Do
    # not turn a slower lap with unknown consumption into a shift target.
    for gear,point in points.items():
        usable_rows=[r for r in rows if r.get('rpm',{}).get(gear) and r.get("rate")]
        early=[r for r in usable_rows if .8*point['rpm']<=r['rpm'][gear]<=.96*point['rpm']]
        normal=[r for r in usable_rows if .98*point['rpm']<=r['rpm'][gear]<=1.02*point['rpm']]
        if len(early)>=3 and len(normal)>=3:
            saved=median(r['rate'] for r in normal)-median(r['rate'] for r in early)
            cost=median(r['pace'] for r in early)-median(r['pace'] for r in normal)
            if saved>.01:
                point['eco']=dict(rpm=round(median(r['rpm'][gear] for r in early)),
                                  saved=round(saved,3),cost=round(cost,3))
    return points


def calculate(path,body):
    sid=body["sid"]
    name=key(body["key"])
    profile=json.loads(name)
    action=body["action"]
    lid=body.get("lid")
    with closing(sqlite3.connect(path,timeout=2)) as db,db:
        db.row_factory=sqlite3.Row
        if not db.execute("SELECT 1 FROM sessions WHERE id=? AND car=?",(sid,profile["car"])).fetchone():
            raise ValueError
        if action=="add":
            data=observation(db,lid,sid,profile,body.get("age"),body.get("stint"))
            db.execute("""INSERT INTO drive_sources(profile,lid,version,data) VALUES(?,?,?,?)
                       ON CONFLICT(lid) DO UPDATE SET profile=excluded.profile,
                       version=excluded.version,data=excluded.data,excluded=0""",(name,lid,VERSION,data))
        elif action in ("exclude","include"):
            db.execute("UPDATE drive_sources SET excluded=? WHERE profile=? AND lid=?",
                       (int(action=="exclude"),name,lid))
        elif action=="delete":
            db.execute("DELETE FROM drive_sources WHERE profile=?",(name,))
        elif action!="read":
            raise ValueError
        candidates=[dict(r) for r in db.execute("""SELECT l.id lid,l.lap,m.config,m.direction,m.front,m.rear,
            m.weather FROM laps l LEFT JOIN lap_meta m ON m.lid=l.id WHERE l.sid=? AND l.reason='candidate'
            AND l.ms>0 ORDER BY l.rowid DESC LIMIT 100""",(sid,))]
        rows=[]
        runs=[]
        for r in db.execute("""SELECT l.id lid,l.sid,l.lap,l.ms/1000. pace,coalesce(m.started,s.started) started,
            d.data,d.excluded FROM drive_sources d JOIN laps l ON l.id=d.lid JOIN sessions s ON s.id=l.sid
            LEFT JOIN lap_meta m ON m.lid=l.id WHERE d.profile=? AND d.version=? AND l.reason='candidate'
            AND l.ms>0 ORDER BY l.rowid DESC LIMIT 200""",(name,VERSION)):
            row=dict(r)
            info=json.loads(row.pop("data"))
            sample=info.pop("curve")
            if not row["excluded"]:
                runs.append(sample)
            rows.append(dict(row,**info))
        good=[r for r in rows if not r["excluded"]]
        return dict(key=profile,version=VERSION,sources=rows,candidates=candidates,
                    pace=stat(good,"pace",sid),rate=stat(good,"rate",sid),shifts=economy(crossings(runs),good))
