"""Personal and automatically learned guides. All geometry belongs to the local driver."""
from pathlib import Path
import json
import math
import sqlite3

from personal import trim, common_lines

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
    return key, f"{side} {speed}"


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


def matches(guide, trace):
    """Require several ordered positions on the same path, moving forward."""
    if len(trace) < 4:
        return False
    samples = trace[::max(1, len(trace)//12)]
    if math.dist(samples[0], samples[-1]) < 25:
        return False
    path = guide["path"]
    index = None
    for pos in samples:
        # The first sample may be closer to the finish than to the start.
        area = (range(len(path)) if index is None else
                (i % len(path) for i in range(index-1, index+min(90, len(path)))))
        best = min(area, key=lambda i: math.dist(pos, path[i][:3]))
        if math.dist(pos, path[best][:3]) > 9:
            return False
        index = best
    return True


def choose(db_path, base, car, trace, rejoin=False, fastest=False):
    from learn_track import make_guide
    pinned = car == base["car"] and matches(base, trace)
    if pinned and not fastest:
        return base
    if not trace:
        return None
    from contextlib import closing
    with closing(sqlite3.connect(Path(db_path).resolve().as_uri()+"?mode=ro", uri=True)) as db:
        laps = db.execute("""SELECT l.id,l.ms FROM laps l JOIN sessions s ON l.sid=s.id
                           WHERE s.car=? AND l.reason='candidate' AND l.ms>0 ORDER BY l.ms""", (car,))
        for lid, ms in laps:
            if pinned and ms >= base["times"][0][1]:
                break
            first = db.execute("SELECT data FROM samples WHERE lid=? ORDER BY id LIMIT 1", (lid,)).fetchone()
            if not first:
                continue
            if not rejoin and math.dist(json.loads(first[0])["pos"], trace[0]) > 45:
                continue
            if rejoin and not any(math.dist(json.loads(p[0])["pos"], trace[0]) < 14
                                  for p in db.execute(
                                      "SELECT data FROM samples WHERE lid=? AND id%10=0 ORDER BY id",
                                      (lid,))):
                continue
            rows = [json.loads(x[0]) for x in db.execute(
                "SELECT data FROM samples WHERE lid=? ORDER BY id", (lid,))]
            g = make_guide(rows, ms, lid)
            if g and matches(g, trace):
                g["lines"] = {k: v for k, v in base["lines"].items() if not k.startswith("in")}
                for z in g["zones"]:
                    g["lines"]["in"+str(z["n"])] = variant(z)[1]
                return g
    return base if pinned else None


if __name__ == "__main__":
    from speech import installed, Speech
    import os
    folder = Path(os.getenv("DATA", "/data")) / "sugo107376"
    g = json.loads((folder / "guide.json").read_text(encoding="utf8"))
    for name in installed():
        voice = Speech(name)
        voice.scale = .78
        target = folder if name == "denis" else folder / name
        for key, text in (turn_lines(g) | WEATHER).items():
            render(voice, text, target / f"cue-{key}.wav")
        print(name, len(turn_lines(g)), flush=True)
        voice.wav.cache_clear()
        voice.close()
        del voice
