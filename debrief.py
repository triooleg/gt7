"""A brake hold requests one read-only review of this session."""
import asyncio
import json
from math import isfinite

from discord_control import save
import corners
from corner_advice import LINES, _deltas, _usable
from ukrainian import _form, translate


def details(report, uk):
    def say(ru, ua):
        return ua if uk else ru
    result = []
    if isinstance(report, dict) and _usable(report) and isinstance(report.get("rows"), list):
        for row in report["rows"]:
            if not isinstance(row, dict) or row.get("kind") != "corner" or not _usable(row):
                continue
            n, loss = row.get("n"), row.get("loss_ms")
            if (type(n) is not int or not 1 <= n <= 100 or type(loss) not in (int, float)
                    or not isfinite(loss) or any(not isinstance(row.get(k), dict) or not row[k]
                                                 for k in ("actual", "ref"))):
                continue
            diff = round(abs(loss))
            if not diff:
                text = say("Ровно с эталоном.", "Нарівні з еталоном.")
            else:
                verb = say("Проиграл", "Програв") if loss > 0 else say("Выиграл", "Виграв")
                forms = ("мілісекунду", "мілісекунди", "мілісекунд") if uk else ("миллисекунду", "миллисекунды", "миллисекунд")
                text = f"{verb} {diff} {_form(diff, *forms)}."
            actual, reference = row["actual"], row["ref"]
            entry, target = actual.get("entry_kmh"), reference.get("entry_kmh")
            if all(type(v) in (int, float) and 0 < v < 600 for v in (entry, target)):
                text += " "+say("Скорость на входе", "Швидкість на вході")+f" {round(entry)}, "+say("эталон", "еталон")+f" {round(target)}."
            advice = LINES.get(row["code"]) if isinstance(row.get("code"), str) else None
            if advice:
                text += " "+(translate(advice) if uk else advice)
            else:
                # On-demand comparisons from corners.review have raw measurements
                # but no derived deltas until the normal advice pipeline runs.
                deltas = row.get("delta") if isinstance(row.get("delta"), dict) else _deltas(row)
                for key, label in (("brake_m", say("Торможение", "Гальмування")),
                                   ("gas_m", say("Газ", "Газ"))):
                    delta = deltas.get(key)
                    if type(delta) in (float, int) and 2 <= abs(delta) <= 200:
                        when = say("раньше", "раніше") if delta < 0 else say("позже", "пізніше")
                        value = round(abs(delta))
                        metres = _form(value, "метр", say("метра", "метри"), say("метров", "метрів"))
                        text += f" {label} на {value} {metres} {when}."
            result.append(f"Поворот {n}. {text}")
    if result:
        result[0] = say("Разбор круга. ", "Розбір кола. ")+result[0]
        return result
    return []


def lines(report, needed, uk):
    def say(ru, ua):
        return ua if uk else ru
    result = details(report, uk)
    if result:
        return result
    if needed == 2:
        return [say("Недостаточно данных. Проедь ещё два чистых круга.",
                    "Недостатньо даних. Проїдь ще два чисті кола.")]
    if needed == "projection":
        return [say("Недостаточно данных. Не удалось сопоставить повороты. Проедь ещё один чистый круг.",
                    "Недостатньо даних. Не вдалося зіставити повороти. Проїдь ще одне чисте коло.")]
    return [say("Недостаточно данных для сравнения. Проедь ещё один чистый круг.",
                "Недостатньо даних для порівняння. Проїдь ще одне чисте коло.")]


def latest(db, sid, car, guide):
    db.barrier()
    rows = db.rows("""SELECT l.id,r.data FROM laps l JOIN sessions s ON s.id=l.sid
        LEFT JOIN lap_reviews r ON l.id=r.lid
        WHERE l.sid=? AND s.car=? AND l.reason='candidate' AND l.ms>0
        ORDER BY l.rowid DESC LIMIT 8""", (sid, car))
    for row in rows:
        if row["data"]:
            try:
                report = json.loads(row["data"])
            except (ValueError, TypeError):
                report = None
            if (isinstance(report, dict) and report.get("sid") == sid and report.get("car", car) == car
                    and report.get("lid") == row["id"] and report.get("reference") != row["id"]
                    and (not guide or report.get("trackId") == (guide.get("trackId") or guide["reference"]))
                    and details(report, False)):
                return report, 0
        if guide and row["id"] != guide["reference"]:
            report = corners.review(db.path, row["id"], guide)
            if details(report, False):
                return report, 0
    if guide and any(row["id"] != guide["reference"] for row in rows):
        return None, "projection"
    return None, 1 if guide or rows else 2


class BrakeHold:
    choices = (0, 5, 10, 15, 20, 30, 45, 60)

    def __init__(self, root=None):
        self.seconds = 10
        self.settings = asyncio.Lock()
        if root is not None:
            self.path = root / "brake-hold.json"
            if self.path.exists():
                try:
                    seconds = json.loads(self.path.read_text("ascii"))
                    if type(seconds) is int and seconds in self.choices:
                        self.seconds = seconds
                except (OSError, ValueError):
                    pass
        self.key = self.token = self.last = self.review = None
        self.lock = asyncio.Lock()

    async def configure(self, seconds):
        if type(seconds) is not int or seconds not in self.choices:
            raise ValueError("hold")
        async with self.settings:
            if self.seconds != seconds:
                await asyncio.to_thread(save, self.path, seconds)
                self.seconds = seconds
                self.key = self.token = self.review = None

    def update(self, f, now):
        if not self.seconds:
            return
        key = f.get("sid"), f.get("lid"), f.get("car")
        if (not all(key) or f.get("state") != "running" or f.get("pitActive") or f.get("finished")
                or f.get("speed", 99) > .5 or f.get("gas", 0) > 2 or (not self.token and f.get("brake", 0) < 5)):
            self.key = self.token = self.review = None
            return
        if self.key != key or now-self.last > .25:
            if f.get("brake", 0) < 5:
                self.key = self.token = self.review = None
                return
            self.key, self.since, self.token, self.review = key, now, None, None
        self.last = now
        if not self.token and now-self.since >= self.seconds:
            self.token = str(f["seq"])

    async def read(self, race, token, uk):
        async with self.lock:
            if token != self.token or not token:
                return []
            if self.review is None:
                sid, lid, car = self.key
                binding = race.exercises.binding
                guide = binding[3] if binding and binding[:2] == (sid, lid) and binding[2][0] == car else None
                result = await asyncio.to_thread(latest, race.db, sid, car, guide)
                if token != self.token:
                    return []
                self.review = result
            return lines(*self.review, uk)
