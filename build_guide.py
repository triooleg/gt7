"""Build a private, pre-rendered guide from three explicitly selected laps."""

import argparse, json, sqlite3, wave, io
from pathlib import Path
from sample_codec import samples as sample_rows
from math import dist
from statistics import median
from engineer import Engineer, stable
from speech import Speech


def make_guide(laps, name):
    ref = laps[0]
    points = []
    for p in ref:
        if not points or p["s"] - points[-1]["s"] >= 1.8:
            points.append(p)
    e = Engineer(None, None)
    e.choose_reference(points)

    def at(s):
        return min(ref, key=lambda p: abs(p["s"] - s))

    def align(lap, anchor):
        q = min(
            (p for p in lap if abs(p["s"] - anchor["s"]) < 65),
            key=lambda p: dist(p["pos"], anchor["pos"]),
        )
        if dist(q["pos"], anchor["pos"]) > 9:
            raise ValueError("Geometry mismatch")
        return q

    if len(laps) != 3 or any(p["car"] != ref[0]["car"] for lap in laps for p in lap):
        raise ValueError("Incompatible laps")
    for lap in laps:
        for p in points[::30]:
            align(lap, p)
    zones = []
    lines = {
        "check": "Связь",
        "same": "Темп эталона",
        "plus": "Участок быстрее",
        "minus": "Участок медленнее",
    }
    lines.update(
        tipgaslate="Попробуй чуть раньше добавлять газ",
        tiplate="Попробуй тормозить чуть раньше",
        tipearly="Попробуй тормозить чуть позже",
        early="Торможение раньше эталона",
        late="Торможение позже эталона",
        gaslate="Газ открыт позже эталона",
        gasearly="Газ открыт раньше эталона",
    )
    for i, z in enumerate(e.zones, 1):
        if not z["entry_s"]:
            continue
        center = at(z["entry_s"])
        entry = [align(lap, center) for lap in laps]
        speeds = [round(q["speed"]) for q in entry]
        v = round(median(speeds)) if max(speeds) - min(speeds) <= 5 else None
        a, b = at(z["a"]), at(z["b"] + 35)
        brake = at(z["mark"])
        gas = stable(
            [p for p in ref if center["s"] <= p["s"] <= b["s"]], "gas", 60, 0.2
        )
        lines["in" + str(i)] = (
            f"Зона {i}. Вход {v}." if v else f"Зона {i}. На лучшем вход {speeds[0]}."
        )
        zones.append(
            dict(
                n=i,
                start=round(a["t"], 3),
                end=round(b["t"], 3),
                brake=brake["t"],
                entry=center["t"],
                gasT=at(gas)["t"] if gas else None,
                exit=b["speed"],
                minimum=z["target"]["minimum"],
                v=v,
                speeds=speeds,
                gas=round(gas - center["s"]) if gas else None,
            )
        )
    return dict(
        name=name,
        car=ref[0]["car"],
        zones=zones,
        lines=lines,
        duration=ref[-1]["t"],
        path=[[round(x, 2) for x in p["pos"]] + [round(p["t"], 3)] for p in points],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("session")
    parser.add_argument("laps", type=int, nargs=3)
    parser.add_argument("--name", required=True)
    parser.add_argument("--data", type=Path, default=Path("/data"))
    args = parser.parse_args()
    with sqlite3.connect(f"file:{args.data}/homecat.sqlite?mode=ro", uri=True) as db:
        laps = []
        for n in args.laps:
            lid, ms = db.execute(
                "SELECT id,ms FROM laps WHERE sid=? AND lap=? AND reason='candidate' AND ms>0",
                (args.session, n),
            ).fetchone()
            laps.append(
                (
                    ms,
                    n,
                    [
                        json.loads(x[0])
                        for x in sample_rows(db,
                            "select data from samples where lid=? order by id", (lid,)
                        )
                    ],
                )
            )
    laps.sort()
    guide = make_guide([l[2] for l in laps], args.name)
    guide["times"] = [[n, ms] for ms, n, _ in laps]
    out = args.data / "coach"
    out.mkdir(exist_ok=True)
    voice = Speech()
    for key, text in guide["lines"].items():
        audio = voice.wav(text)
        with wave.open(io.BytesIO(audio)) as w:
            print(text, round(w.getnframes() / w.getframerate(), 2))
        (out / f"cue-{key}.wav").write_bytes(audio)
    print(guide["zones"])
    (out / "tmp.json").write_text(
        json.dumps(guide, ensure_ascii=False, separators=(",", ":")), encoding="utf8"
    )
    (out / "tmp.json").replace(out / "guide.json")
