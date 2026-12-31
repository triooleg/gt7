"""Personal and automatically learned guides. All geometry belongs to the local driver."""
from pathlib import Path
from sample_codec import samples as sample_rows
import json
import math
import sqlite3

from personal import trim, common_lines, entry_line

WEATHER = {
    "rainsoon": "По твоей оценке скоро дождь. Проверь радар.",
    "raincheck": "Время по радару вышло. Проверь влажность трассы.",
    "dry": "Сухо. Используй разрешённые сухие шины.",
    "damp": "Сыро. Готовь промежуточные шины.",
    "wet": "Мокро. Рекомендую промежуточные шины.",
    "heavy": "Много воды. Рекомендую дождевые шины.",
}

SHIFTS = (-6, -3, 3)


def starter():
    return dict(version="starter", car=None, reference="starter", name="Обучение",
                path=[], zones=[], lines=common_lines(), times=[[0, 0]])


def variant(zone, shift=0):
    speed = int(zone["v"]) + shift
    side = zone["side"]
    key = ("r" if side == "Правый" else "l") + str(speed)
    return key, entry_line(side, speed)


def read_guide(path):
    # Keep the recorded geometry and lap intact, including on existing installations.
    guide = json.loads(path.read_text(encoding="utf8"))
    # Existing profiles contain spoken text alongside the geometry.
    for key, text in common_lines().items():
        if key in guide["lines"] and (key.startswith("lost") or key in ("gain", "loss")):
            guide["lines"][key] = text
    for zone in guide["zones"]:
        key = "in" + str(zone["n"])
        if key in guide["lines"]:
            guide["lines"][key] = variant(zone)[1]
    return guide


def turn_lines(guide, shifts=SHIFTS):
    return dict(variant(z, delta) for z in guide["zones"] for delta in shifts
                if 20 <= z["v"] + delta <= 450)


def render(voice, text, path):
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        wav, _ = trim(voice.wav(text))
        tmp = path.with_suffix(".part")
        tmp.write_bytes(wav)
        tmp.replace(path)


# Distances in metres. Keep projection thresholds aligned with web/coach.js.
MAX_OFFSET = 9
OTHER_BRANCH = 12
AMBIGUITY = .5
NOISE = .15
MIN_ALIGNMENT = .4
MIN_TRACE = 25


def matches(guide, trace):
    """Project onto the 3D polyline and check direction, including at the seam."""
    path = [p[:3] for p in guide["path"]]
    if len(trace) < 4 or len(path) < 2:
        return False
    segments = []
    length = 0
    for a, b in zip(path, path[1:]):
        size = math.dist(a, b)
        if size:
            unit = tuple((y-x)/size for x, y in zip(a, b))
            segments.append((a, unit, size, length))
            length += size
    seam = math.dist(path[0], path[-1])
    loop = length + seam if seam <= MAX_OFFSET else 0

    def delta(s):
        return s - round(s/loop)*loop if loop else s

    previous = None
    progress = 0
    for pos in trace:
        candidates = []
        for a, unit, size, start in segments:
            if math.dist(a, pos) > size + MAX_OFFSET + AMBIGUITY:
                continue
            offset = [x-y for x, y in zip(pos, a)]
            along = max(0, min(size, sum(x*y for x, y in zip(offset, unit))))
            distance = math.dist(offset, [along*x for x in unit])
            candidates.append((distance, start+along, unit))
        if not candidates:
            return False
        distance, s, tangent = min(candidates)
        if distance > MAX_OFFSET or any(
                d <= distance + AMBIGUITY and abs(delta(other-s)) > OTHER_BRANCH
                for d, other, _ in candidates):
            return False
        if previous:
            last, origin, direction = previous
            step = delta(s-last)
            motion = math.dist(pos, origin)
            dot = sum((x-y)*v for x, y, v in zip(pos, origin, direction))
            if step < -NOISE or dot < -NOISE or step > 2.2*motion + NOISE:
                return False
            if motion > NOISE and dot < MIN_ALIGNMENT*motion:
                return False
            progress += step
        previous = s, pos, tangent
    return progress >= MIN_TRACE


def _learned(g, track, base):
    g["trackId"] = track
    g["lines"] = {k: v for k, v in base["lines"].items() if not k.startswith("in")}
    for z in g["zones"]:
        g["lines"]["in"+str(z["n"])] = variant(z)[1]
    return g


def faster_lap(db_path, profile, sid, lid, surface):
    """Only promote a completed, timed lap from this race. Keep prior reports immutable."""
    from contextlib import closing
    from learn_track import make_guide
    import history
    if profile["version"] != "learned1" or profile["reference"] == lid:
        return profile
    with closing(sqlite3.connect(Path(db_path).resolve().as_uri()+"?mode=ro", uri=True)) as db:
        row = db.execute("SELECT l.ms,m.config,m.direction,m.weather,old.direction " + history.JOIN +
                         " LEFT JOIN lap_meta old ON old.lid=? WHERE l.id=? AND l.sid=? "
                         "AND s.car=? AND " + history.VALID,
                         (profile["reference"], lid, sid, profile["car"])).fetchone()
        if not row:
            return profile
        ms, layout, direction, weather, previous_direction = row
        track = profile.get("trackId") or profile["reference"]
        if (ms >= profile["times"][0][1] or layout and layout != track
                or direction and previous_direction and direction != previous_direction
                or surface in ("dry", "damp", "wet", "heavy") and weather in ("dry", "damp", "wet", "heavy")
                and surface != weather):
            return profile
        rows = [json.loads(x[0]) for x in sample_rows(db,
            "SELECT data FROM samples WHERE lid=? ORDER BY id", (lid,))]
    if not rows or rows[0].get("sid") != sid:
        return profile
    g = make_guide(rows, ms, lid)
    if not g or g["car"] != profile["car"]:
        return profile
    # An uncatalogued layout has no stable identifier except the original
    # profile. Check the direction at the line and the rest of its geometry.
    if not layout:
        path = g["path"]
        if (abs(g["length"]-profile["length"]) > .04*profile["length"]
                or not matches(profile, [p[:3] for p in path[:40]])
                or any(not any(math.dist(p[:3], q[:3]) < 14 for q in profile["path"])
                       for p in path[::max(1,len(path)//48)])):
            return profile
    return _learned(g, track, profile)


def choose(db_path, base, car, trace, rejoin=False, fastest=False, start_trace=None):
    from learn_track import make_guide
    from track_names import identify
    if type(car) is not int or car <= 0 or not trace:
        return None
    if start_trace is None and not rejoin:
        start_trace = trace
    live_track = identify(start_trace) if start_trace else None
    pinned = (car == base["car"] and matches(base, trace)
              and (not live_track or not base.get("trackId") or base["trackId"] == live_track))
    if pinned and not fastest:
        return base
    from contextlib import closing
    with closing(sqlite3.connect(Path(db_path).resolve().as_uri()+"?mode=ro", uri=True)) as db:
        # Older databases have no lap_meta. Never substitute a different car
        # just because it has already traversed the same start/finish line.
        meta = {row[1] for row in db.execute("PRAGMA table_info(lap_meta)")}
        layout = "m.config" if "config" in meta else "NULL"
        join = "LEFT JOIN lap_meta m ON m.lid=l.id" if "config" in meta else ""
        laps = db.execute(f"""SELECT l.id,l.ms,{layout} FROM laps l JOIN sessions s ON l.sid=s.id
                           {join} WHERE s.car=? AND l.reason='candidate' AND l.ms>0 ORDER BY l.ms""", (car,))
        best = None
        for lid, ms, config in laps:
            if pinned and ms >= base["times"][0][1]:
                break
            if config and live_track and config != live_track:
                continue
            if best and (not config or config == best["trackId"]):
                continue
            first = next(sample_rows(db, "SELECT data FROM samples WHERE lid=? ORDER BY id LIMIT 1", (lid,)), None)
            if not first:
                continue
            if not rejoin and math.dist(json.loads(first[0])["pos"], trace[0]) > 45:
                continue
            if rejoin and not any(math.dist(json.loads(p[0])["pos"], trace[0]) < 14
                                  for p in sample_rows(db,
                                      "SELECT data FROM samples WHERE lid=? AND id%10=0 ORDER BY id",
                                      (lid,))):
                continue
            rows = [json.loads(x[0]) for x in sample_rows(db,
                "SELECT data FROM samples WHERE lid=? ORDER BY id", (lid,))]
            g = make_guide(rows, ms, lid)
            if g and g["car"] == car and matches(g, trace):
                # A common straight can fit two layouts. Wait until the trace
                # separates them instead of selecting the shorter circuit.
                track = config or identify([p[:3] for p in g["path"]])
                if live_track and track and track != live_track:
                    continue
                if best and track != best["trackId"]:
                    return None
                _learned(g, track or live_track or lid, base)
                if live_track or not track:
                    return g
                best = g
    return best or (base if pinned else None)


if __name__ == "__main__":
    from speech import installed, Speech, cue_name
    import os
    folder = Path(os.getenv("DATA", "/data")) / "sugo107376"
    g = json.loads((folder / "guide.json").read_text(encoding="utf8"))
    for name in installed():
        voice = Speech(name)
        voice.scale = .78
        target = folder if name == "denis" else folder / name
        for key, text in (turn_lines(g) | WEATHER).items():
            render(voice, text, target / cue_name(name, key))
        print(name, len(turn_lines(g)), flush=True)
        voice.wav.cache_clear()
        voice.close()
        del voice
