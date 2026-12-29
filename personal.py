"""Versioned SUGO radio pack, measured from the owner's chosen lap."""

from pathlib import Path
from sample_codec import samples as sample_rows
import json, sqlite3, wave, io, math, array, os
from speech import Speech, installed, cue_name

LID = "9f3f911bb9e24817ac3682a9caeb8916"
VERSION = "sugo107376"
# Segmentation windows specific to this verified lap, not generic track geometry.
# scan start, turn-in station, end of braking scan, end of acceleration scan, end of split
WINDOWS = [
    (2, 5.905, 5.65, 9, 12.5),
    (19, 21.84, 22.6, 28, 30),
    (36, 37.65, 38.2, 41.7, 40.9),
    (41.5, 42.55, 42.9, 49, 48),
    (59, 63.36, 64.35, 70, 69),
    (85, 86.25, 86.8, 90, 92),
]


def first(points, test, span):
    a = None
    for p in points:
        if not test(p):
            a = None
        elif a is None:
            a = p
        elif p["t"] - a["t"] >= span:
            return a
    return None


def entry_line(side, speed):
    return f"{side} {speed}"


def common_lines():
    lines = dict(
        brake="Тормози",
        soft="Притормози",
        release="Отпускай тормоз",
        short="Отпускай",
        quick="Газ",
        gas="Плавно газ",
        full="Полный газ",
        gain="Выиграл больше девяти секунд",
        loss="Проиграл больше девяти секунд",
        same="В темпе",
        lift="Сбрось газ",
    )
    for n, w in enumerate(
        [
            "",
            "одну десятую",
            "две десятых",
            "три десятых",
            "четыре десятых",
            "пять десятых",
            "шесть десятых",
            "семь десятых",
            "восемь десятых",
            "девять десятых",
        ]
    ):
        if n:
            lines["win" + str(n)] = "Выиграл " + w
            lines["lost" + str(n)] = "Проиграл " + w
    return lines


def profile(data):
    if (
        data[0]["lid"] != LID
        or data[0]["car"] != 3659
        or any(q["seq"] != p["seq"] + 1 for p, q in zip(data, data[1:]))
        or abs(data[-1]["s"] - 3551) > 2
    ):
        raise ValueError("Wrong or incomplete reference")

    def at(t):
        return min(data, key=lambda p: abs(p["t"] - t))

    def segment(a, b):
        return [p for p in data if a <= p["t"] <= b]

    lines = common_lines()
    zones = []
    for n, (start, entry, limit, end, out) in enumerate(WINDOWS, 1):
        braking = segment(start, limit)
        brake = first(braking, lambda p: p["brake"] > 10, 0.10)
        assert brake
        peak = max(braking, key=lambda p: p["brake"])
        release = first(
            segment(peak["t"], limit + 0.25),
            lambda p: p["brake"] < peak["brake"] * 0.8,
            0.12,
        )
        gas = first(
            segment(max(entry - 0.5, brake["t"] + 0.3), end),
            lambda p: p["gas"] > 10 and p["brake"] < 15,
            0.15,
        )
        full = first(segment(gas["t"], end), lambda p: p["gas"] >= 95, 0.35)
        if not full:
            raise ValueError(n)
        # Switchback on the final approach includes a lift before light braking.
        triggers = [
            ("soft" if n == 6 else "brake", brake),
            ("release", release),
            ("gas", gas),
            ("full", full),
        ]
        a, b, c = (at(entry + x)["pos"] for x in (-0.45, 0, 0.45))
        cross = (b[0] - a[0]) * (c[2] - b[2]) - (b[2] - a[2]) * (c[0] - b[0])
        side = "Правый" if cross > 0 else "Левый"
        v = round(at(entry)["speed"])
        lines["in" + str(n)] = entry_line(side, v)
        marks = [
            dict(key=k, t=p["t"], s=round(p["s"], 2), v=p["speed"])
            for k, p in triggers
            if p
        ]
        zones.append(
            dict(
                n=n,
                side=side,
                v=v,
                entry=entry,
                start=brake["t"] - 0.7,
                end=out,
                marks=marks,
            )
        )
    path = []
    for p in data:
        if not path or p["s"] - path[-1][4] >= 1.4:
            path.append([round(x, 3) for x in p["pos"]] + [p["t"], p["s"], p["speed"]])
    return dict(
        version=VERSION,
        reference=LID,
        name="SUGO · Prius",
        car=3659,
        times=[[4, 107376]],
        duration=data[-1]["t"],
        length=data[-1]["s"],
        path=path,
        zones=zones,
        lines=lines,
    )


def trim(wav):
    with wave.open(io.BytesIO(wav)) as f:
        assert f.getsampwidth() == 2 and f.getnchannels() == 1
        rate = f.getframerate()
        x = array.array("h", f.readframes(f.getnframes()))
    audible = [i for i, a in enumerate(x) if abs(a) > 180]
    y = x[max(0, audible[0] - int(0.018 * rate)) : audible[-1] + int(0.028 * rate)]
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes(y.tobytes())
    return out.getvalue(), len(y) / rate


if __name__ == "__main__":
    base = Path(os.getenv("DATA", "/data"))
    with sqlite3.connect(f"file:{base}/homecat.sqlite?mode=ro", uri=True) as db:
        assert db.execute(
            "select ms,reason from laps where id=?", (LID,)
        ).fetchone() == (107376, "candidate")
        g = profile(
            [
                json.loads(row[0])
                for row in sample_rows(db,
                    "select data from samples where lid=? order by id", (LID,)
                )
            ]
        )
    out = base / VERSION
    out.mkdir(exist_ok=True)
    import sys
    for name in sys.argv[1:] or installed():
        voice = Speech(name)
        voice.scale = 0.78
        folder = out if name == "denis" else out / name
        folder.mkdir(exist_ok=True)
        for k, text in g["lines"].items():
            wav, seconds = trim(voice.wav(text))
            target = folder / cue_name(name, k)
            tmp = target.with_suffix(".tmp")
            tmp.write_bytes(wav)
            tmp.replace(target)
            print(name, k, text, round(seconds, 3), flush=True)
        voice.wav.cache_clear()
        voice.close()
        del voice
    target = out / "guide.json"
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(g, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    tmp.replace(target)
