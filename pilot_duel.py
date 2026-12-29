"""Distance-synchronised driving review. No raw sessions or identity sent to the UI."""
from math import atan2, hypot, radians
from statistics import median

from pilot_metrics import _splits, _match


def _mean(values, places=1):
    clean = [v for v in values if v is not None]
    return round(sum(clean) / len(clean), places) if clean else None


def _motion(trace, start, end, scale):
    # Assess brake overlap with a measured change of heading. GT7 A does
    # not expose steering angle. Do not infer an optimal overlap duration.
    j = start
    overlaps, ramps = [], []
    while j < end:
        if trace[j][6] < 20:
            j += 1
            continue
        onset = j
        while j < end and trace[j][6] > 3:
            j += 1
        duration = 0
        measured = False
        for k in range(onset, j):
            a,b,c = trace[max(0,k-3)], trace[k], trace[min(len(trace)-1,k+3)]
            x,z = b[2]-a[2], b[4]-a[4]
            u,v = c[2]-b[2], c[4]-b[4]
            if min(x*x+z*z, u*u+v*v) < 4:
                continue
            measured = True
            if abs(atan2(x*v-z*u, x*u+z*v)) >= radians(4):
                duration += trace[k+1][0]-b[0]
        if measured and j-onset >= 2:
            overlaps.append(round(duration*scale))
        gas = full = None
        while j < end and trace[j][6] < 20:
            row = trace[j]
            if row[6] < 5 and row[7] >= 10:
                gas = row[1] if gas is None else gas
                if row[7] >= 95:
                    full = row[1]
                    break
            j += 1
        ramps.append((trace[onset][1],gas,full))
    return _mean(overlaps,0),ramps


def _ramps(aa, bb, a0, b0, length):
    if not aa or len(aa)!=len(bb):
        return None,None
    # Same braking events only. A second attempt, missed turn or a lift
    # before full throttle cannot be compared to a different acceleration.
    offsets = [[],[]]
    for a,b in zip(aa,bb):
        if abs((a[0]-a0)-(b[0]-b0)) > 30:
            return None,None
        for i in (1,2):
            if a[i] is not None and b[i] is not None:
                delta=(b[i]-b0)-(a[i]-a0)
                if abs(delta)<=min(60,length):
                    offsets[i-1].append(delta)
    return tuple(_mean(x) for x in offsets)


def _aligned(a,b,marks):
    """Project onto nearest XYZ gates, with monotonic progress enforced by _match."""
    ref,other = a['trace'],b['trace']
    stride=max(1,(len(ref)+1779)//1780)
    keys=set(marks)
    # Skip nearly stationary intermediate points, always preserve the split gates.
    for i in range(0,len(ref),stride):
        if i and ref[i][1]-ref[i-1][1]>.5 and ref[-1][1]-ref[i][1]>.5:
            keys.add(i)
    ordered=sorted(keys)
    match=_match(ref,b,keys,strict=set(marks))
    if not match:
        return None
    points=[]
    indices={}
    cursors={}
    j=0
    for i,(frame,speed,_) in zip(ordered,match):
        while j+1<len(other)-1 and other[j+1][0]<frame:
            j+=1
        p,q=other[j],other[j+1]
        u=(frame-p[0])/(q[0]-p[0])
        x,z,br,gas=(p[k]+u*(q[k]-p[k]) for k in (2,4,6,7))
        row=ref[i]
        left,right=ref[max(0,i-2)],ref[min(i+2,len(ref)-1)]
        dx,dz=right[2]-left[2],right[4]-left[4]
        offset=(dx*(z-row[4])-dz*(x-row[2]))/max(.01,hypot(dx,dz))
        indices[i]=len(points)
        cursors[i]=j+int(u>=.5)
        points.append([round(row[1],2),round(row[2],2),round(row[4],2),round(x,2),round(z,2),
                       round(row[0]*a['ms']/ref[-1][0]),round(frame*b['ms']/other[-1][0]),
                       round(row[5],1),round(speed,1),round(row[6]),round(br),
                       round(row[7]),round(gas),round(offset,2)])
    return points,indices,cursors


def label(lap):
    return dict(id=lap['lid'],lap=lap['lap'],ms=lap['ms'])


def pair(a,b,others=(),potential=None):
    if a['car']!=b['car'] or a['lid']==b['lid'] or a['trace'][-1][1]<100:
        return None
    ref=a['trace']
    marks=_splits(ref)
    matched=_aligned(a,b,marks)
    if not matched:
        return None
    points,indices,cursors=matched
    times=[]
    for lap in others:
        if lap['lid'] in (a['lid'],b['lid']) or lap['car']!=a['car']:
            continue
        m=_match(ref,lap,marks)
        if m:
            times.append([round(frame*lap['ms']/lap['trace'][-1][0]) for frame,_,_ in m])
    segments=[]
    for n,(left,right) in enumerate(zip(marks,marks[1:]),1):
        first,last=indices[left],indices[right]
        p,q=points[first],points[last]
        ta,tb=q[5]-p[5],q[6]-p[6]
        history=[t[n]-t[n-1] for t in times]+[ta,tb]
        va,aa=_motion(ref,left,right,a['ms']/ref[-1][0])
        vb,bb=_motion(b['trace'],cursors[left],cursors[right],b['ms']/b['trace'][-1][0])
        gas,full=_ramps(aa,bb,p[0],b['trace'][cursors[left]][1],q[0]-p[0])
        gain=None
        if potential and potential['best_ms']==a['ms'] and len(potential['segments'])==len(marks)-1:
            gain=max(0,tb-potential['segments'][n-1]['best_ms'])
        segments.append(dict(n=n,first=first,last=last,loss_ms=tb-ta,
                             line_m=_mean(abs(t[13]) for t in points[first:last]),
                             trail_ms=vb,ref_trail_ms=va,gas_m=gas,full_m=full,
                             exit_kmh=q[8],ref_exit_kmh=q[7],gain_ms=gain,
                             spread_ms=max(history)-min(history) if len(history)>=3 else None))
    return dict(a=label(a),b=label(b),points=points,segments=segments)


def achievements(laps,record):
    awards=['record'] if record else []
    ms=[r['ms'] for r in laps]
    if len(ms)>=3 and max(ms[-3:])-min(ms[-3:])<=median(ms[-3:])*.005:
        awards.append('consistent')
    if len(ms)>=5:
        awards.append('clean5')
    if len(ms)>=6 and median(ms[:3])-median(ms[-3:])>=200:
        awards.append('improved')
    return awards


def _reason(segment):
    if (segment['gas_m'] or 0)>=5 and segment['exit_kmh']<=segment['ref_exit_kmh']-2:
        return 'gas'
    if (segment['full_m'] or 0)>=7 and segment['exit_kmh']<=segment['ref_exit_kmh']-2:
        return 'full'
    if segment['line_m']>=1.5:
        return 'line'
    if (segment['trail_ms'] is not None and segment['ref_trail_ms'] is not None
            and abs(segment['trail_ms']-segment['ref_trail_ms'])>=200):
        return 'brake'
    return 'pace'


def review(laps,prior,potential,summary=False):
    best=min(laps,key=lambda r:r['ms'])
    other=[r for r in laps if r is not best]
    current=pair(best,other[-1],() if summary else laps,potential) if other else None
    technique=None
    advice=[]
    if current:
        technique={k:_mean(s[k] for s in current['segments']) for k in
                   ('trail_ms','ref_trail_ms','line_m','gas_m','full_m')}
        # Require the same symptom and measured loss on repeated passes.
        # Earlier compatible sessions can provide evidence but never define
        # the active reference or replace the most recent observation.
        recent=[current]
        for r in (prior+other[:-1])[-4:][::-1]:
            older=pair(best,r)
            if older:
                recent.append(older)
            if len(recent)==3:
                break
        if len(recent)>=2:
            for group in zip(*(x['segments'] for x in recent)):
                code=_reason(group[0])
                losses=[x['loss_ms'] for x in group if _reason(x)==code and x['loss_ms']>=150]
                if group[0]['loss_ms']>=150 and len(losses)>=2:
                    advice.append(dict(code=code,n=group[0]['n'],loss_ms=round(median(losses)),
                                       history=len(losses),passes=3))
    if not advice and len(laps)>=3:
        advice.append(dict(code='repeat',n=None,loss_ms=0,history=len(laps),passes=3))
    return dict(technique=technique,pair=None if summary else current,
                recommendations=sorted(advice,key=lambda x:-x['loss_ms'])[:3])
