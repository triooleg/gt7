"""Spatial turn IDs for the dashboard. Never change a driving profile or its cue IDs."""
from bisect import bisect_left
from math import atan2, degrees, dist, isfinite


def stations(path):
    axis = [0.]
    for a, b in zip(path, path[1:]):
        axis.append(axis[-1] + dist(a, b))
    return axis


def layout(path):
    """Locate bends on a single fixed XZ trace, regardless of pedal technique."""
    s = stations(path)
    if s[-1] < 250 or len(path) < 20:
        return []
    reach = min(50, s[-1] / 18)
    peaks = []
    for i, (x, z) in enumerate(path):
        if s[i] < reach or s[-1]-s[i] < reach:
            continue
        a, b = path[bisect_left(s, s[i]-reach)]
        c, d = path[bisect_left(s, s[i]+reach)]
        angle = degrees(atan2((x-a)*(d-z)-(z-b)*(c-x), (x-a)*(c-x)+(z-b)*(d-z)))
        if abs(angle) >= 22:
            peaks.append((angle, i))
    turns = []
    for angle, i in sorted(peaks, key=lambda k: -abs(k[0])):
        if all(abs(s[i]-s[j]) >= reach*(3.2 if angle*v > 0 else 1.25) for v,j in turns):
            turns.append((angle, i))
        if len(turns) == 64:
            break
    turns.sort(key=lambda k:k[1])
    zones = []
    for n, (angle, i) in enumerate(turns):
        left = (s[turns[n-1][1]]+s[i])*.5 if n else 0
        right = (s[turns[n+1][1]]+s[i])*.5 if n+1<len(turns) else s[-1]
        lo = bisect_left(s, max(left, s[i]-220))
        hi = bisect_left(s, min(right, s[i]+125))
        if lo < i < hi:
            zones.append(dict(n=len(zones)+1,side="right" if angle>0 else "left",
                              start_m=round(s[lo],2),end_m=round(s[hi],2),apex_m=round(s[i],2),
                              path=path[lo:hi+1]))
    return zones


def _cross(path, axis, point, tangent, expected):
    """Interpolate crossing of a transverse gate, not a percentage of lap time."""
    dx, dz = tangent
    for j in range(max(1,bisect_left(axis,expected-90)), min(len(path),bisect_left(axis,expected+90)+1)):
        x,z = path[j-1]
        u,v = path[j]
        a = (x-point[0])*dx+(z-point[1])*dz
        b = (u-point[0])*dx+(v-point[1])*dz
        if a <= 0 < b:
            t = -a/(b-a)
            if dist((x+t*(u-x),z+t*(v-z)),point) <= 14:
                return j-1+t
    return None


def _pedals(rows, a, b, axis, lo, hi):
    """Measure transitions, not levels inherited from the preceding sector."""
    def crossing(k, field, threshold):
        v, w = rows[k-1][field], rows[k][field]
        return k-1+(threshold-v)/(w-v)

    def metres(x):
        if x is None:
            return None
        def at(u):
            k = min(int(u),len(axis)-2)
            return axis[k]+(u-k)*(axis[k+1]-axis[k])
        return round(lo+(hi-lo)*(at(x)-at(a))/(at(b)-at(a)))

    brake = coast = gas = None
    # A corner may begin with the brake already held. Its release still
    # matters for the exit, but a new braking point must be a rising edge.
    braking = rows[0][1] >= 15
    slowed = braking or rows[0][3] < 35
    for k in range(1,len(rows)):
        prev, now = rows[k-1], rows[k]
        if prev[1] < 15 <= now[1]:
            x = crossing(k,1,15)
            if x < b:
                if not braking and brake is None and x >= a:
                    brake = x
                braking = slowed = True
                gas = None
        if now[1] < 8:
            braking = False
        if prev[3] >= 35 > now[3]:
            x = crossing(k,3,35)
            if x < b:
                slowed = True
                if coast is None and x >= a:
                    coast = x
        if slowed and not braking and prev[3] < 35 <= now[3]:
            x = crossing(k,3,35)
            if (a <= x < b and gas is None and (brake is None or x > brake)
                    and k+1 < len(rows) and rows[k+1][3] >= 35 and rows[k+1][1] < 10):
                gas = x
    return dict(brake_m=metres(brake),gas_m=metres(gas),
                lift_m=metres(coast) if brake is None and rows[0][1]<15 else None)


def measure(zones, trace, readings, length):
    """Read only the selected car's samples. Missing or ambiguous gates stay grey."""
    if not trace or len(trace)!=len(readings) or not length:
        return {}
    axis = stations(trace)
    if abs(axis[-1]-length) > .06*length:
        return {}
    result = {}
    def time_at(x):
        i = min(int(x),len(trace)-2)
        return readings[i][2]+(x-i)*(readings[i+1][2]-readings[i][2])
    for z in zones:
        p = z["path"]
        lo,hi = z["start_m"], z["end_m"]
        a = _cross(trace,axis,p[0],(p[1][0]-p[0][0],p[1][1]-p[0][1]),lo*axis[-1]/length)
        b = _cross(trace,axis,p[-1],(p[-1][0]-p[-2][0],p[-1][1]-p[-2][1]),hi*axis[-1]/length)
        if a is None or b is None or b-a < 2:
            continue
        i,j = int(a),int(b)+1
        rows = readings[i:j+1]
        if (not all(all(type(x) in (int,float) and isfinite(x) for x in r[:4]) for r in rows)
                or any(not 0 < v[2]-u[2] < 1.2 for u,v in zip(rows,rows[1:]))
                or abs((axis[j]-axis[i])-(hi-lo)) > max(45,(hi-lo)*.3)):
            continue
        if axis[j] <= axis[i]:
            continue
        metrics = dict(entry_kmh=rows[0][0], min_kmh=min(r[0] for r in rows),
                       exit_kmh=rows[-1][0],entry_gear=rows[0][4],
                       **_pedals(rows,a-i,b-i,axis[i:j+1],lo,hi))
        result[z["n"]] = (round((time_at(b)-time_at(a))*1000),metrics)
    return result
