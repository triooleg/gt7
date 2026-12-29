"""Persistent opt-in training. Scoring never changes the live pedal profile."""
import asyncio
from copy import deepcopy
import json
import logging
from statistics import median
from time import time_ns

from aiohttp import web
import car_names
import corners
from corner_advice import _number, _usable
from discord_control import save
from driver_review import comparable, _goals
from learn_track import make_guide
from ukrainian import _form


def source_rows(db, sid):
    return db.rows("""SELECT l.id,l.sid,l.lap,l.reason,l.ms,r.data,s.car AS session_car
        FROM laps l JOIN sessions s ON s.id=l.sid LEFT JOIN lap_reviews r ON r.lid=l.id
        WHERE l.sid=? AND s.ended IS NOT NULL AND l.reason='candidate'
        ORDER BY l.rowid DESC LIMIT 50""", (sid,))


def seed(rows):
    _, history = comparable(rows)
    if not history:
        return None
    report = history[-1]
    if (not report.get("trackId") or type(report["trackId"]) not in (str, int)
            or any(k not in report for k in ("mode", "input", "surface", "tyres"))):
        return None
    plan = {k: report[k] for k in ("sid", "car", "trackId", "reference", "mode", "input", "surface", "tyres")}
    goals = _goals(history)
    for goal in goals:
        row = next(r for r in report["rows"] if r.get("kind") == "corner" and r.get("n") == goal["n"])
        if (any(not _number(row.get(k)) for k in ("start_m", "end_m", "ref_ms"))
                or row["start_m"] >= row["end_m"] or row["ref_ms"] <= 0):
            return None
        # Freeze the original ideal segment, even if a later lap improves the guide.
        goal.update(start_m=row["start_m"], end_m=row["end_m"], ref_ms=row["ref_ms"],
                    attempts=[], best_ms=None, median_ms=None, count=0)
    return dict(plan, carName=car_names.identify(plan["car"]), status="active", index=0, completed=0, goals=goals, last_lid=None)


def pair(plan):
    return plan["car"], plan["trackId"]


def _valid_saved_plan(p):
    """An incomplete record must not stop startup or hide other drivers' progress."""
    if (not isinstance(p, dict) or type(p.get("revision")) is not int
            or type(p.get("car")) is not int or type(p.get("trackId")) not in (str, int)
            or not p.get("sid") or not p.get("reference") or "last_lid" not in p
            or any(k not in p for k in ("mode", "input", "surface", "tyres"))
            or p.get("status") not in ("active", "paused", "done")
            or not isinstance(p.get("goals"), list) or not p["goals"]
            or type(p.get("index")) is not int or not 0 <= p["index"] <= len(p["goals"])
            or p["index"] != p.get("completed")
            or (p["status"] == "done") != (p["index"] == len(p["goals"]))):
        return False
    for goal in p["goals"]:
        if (not isinstance(goal, dict) or not isinstance(goal.get("attempts"), list)
                or any(not _number(goal.get(k)) for k in
                       ("n", "loss_ms", "target_ms", "start_m", "end_m", "ref_ms", "count"))
                or not all(_number(v) for v in goal["attempts"])
                or len(goal["attempts"]) != min(3, goal["count"])
                or "best_ms" not in goal or (goal["best_ms"] is not None and not _number(goal["best_ms"]))
                or (goal["count"] >= 3 and not _number(goal.get("median_ms")))):
            return False
    return True


def score(plan, report):
    if plan["status"] != "active" or not plan["goals"] or not _usable(report) or not report.get("lid"):
        return False
    if any(report.get(k, plan[k]) != plan[k] for k in ("car", "trackId", "mode", "input", "surface", "tyres")):
        return False
    if plan["last_lid"] == report["lid"] or report.get("reference") != plan["reference"]:
        return False
    goal = plan["goals"][plan["index"]]
    row = next((r for r in report["rows"] if r.get("kind") == "corner" and r.get("n") == goal["n"]), None)
    if not row or not _usable(row) or not _number(row.get("ms")) or row["ms"] <= 0:
        return False
    if any(not _number(row.get(k)) or abs(row[k]-goal[k]) > .01 for k in ("start_m", "end_m")):
        return False
    loss = row["ms"]-goal["ref_ms"]
    plan["last_lid"] = report["lid"]
    goal["attempts"] = (goal["attempts"]+[loss])[-3:]
    goal["count"] += 1
    if len(goal["attempts"]) == 3:
        value = median(goal["attempts"])
        goal["median_ms"] = value
        goal["best_ms"] = value if goal["best_ms"] is None else min(value, goal["best_ms"])
        if value <= goal["target_ms"]:
            plan["index"] += 1
            plan["completed"] = plan["index"]
            if plan["index"] == len(plan["goals"]):
                plan["status"] = "done"
    return True


def measure(db, lid, guide, plan):
    db.barrier()
    if plan["reference"] != guide["reference"]:
        rows = db.rows("SELECT ms FROM laps WHERE id=? AND reason='candidate'", (plan["reference"],))
        if not rows:
            return None
        trace = db.rows("SELECT id,lid,data FROM samples WHERE lid=? ORDER BY id", (plan["reference"],))
        guide = make_guide([json.loads(f["data"]) for f in trace], rows[0]["ms"], plan["reference"])
        if not guide or guide.get("car") != plan["car"]:
            return None
    return corners.review(db.path, lid, guide)


def phrase(plan, uk=False):
    def say(ru, ua):
        return ua if uk else ru
    def ms(value, nominative=False):
        forms = ("мілісекунду", "мілісекунди", "мілісекунд") if uk else ("миллисекунду", "миллисекунды", "миллисекунд")
        if nominative:
            forms = (say("миллисекунда", "мілісекунда"), *forms[1:])
        return f"{value} {_form(value, *forms)}."
    if plan["status"] == "done":
        return say("План выполнен. Заданий пройдено", "План виконано. Завдань пройдено")+f' {plan["completed"]}.'
    goal = plan["goals"][plan["index"]]
    turn = f'Поворот {goal["n"]}.'
    if not goal["attempts"]:
        if plan["index"]:
            return say("Цель достигнута. Дальше", "Мету досягнуто. Далі")+" "+turn
        return turn+" "+say("Цель — отыграть", "Мета — відіграти")+" "+ms(goal["loss_ms"]-goal["target_ms"])
    gain = goal["loss_ms"]-goal["attempts"][-1]
    if goal["count"] >= 3:
        left = goal["median_ms"]-goal["target_ms"]
        return turn+" "+say("До цели", "До мети")+" "+ms(left, True)
    if not gain:
        return turn+" "+say("Без изменений.", "Без змін.")
    verb = say("Выиграл", "Виграв") if gain > 0 else say("Проиграл", "Програв")
    return turn+f" {verb} "+ms(abs(gain))


class Exercises:
    def __init__(self, root):
        self.path = root / "exercise-plans.json"
        self.lock = asyncio.Lock()
        self.tasks = set()
        self.binding = self.pending = None
        self.selected = None
        self.plans = {}
        if self.path.exists():
            try:
                saved = json.loads(self.path.read_text("ascii"))
                for record in saved:
                    if _valid_saved_plan(record):
                        self.plans[pair(record)] = record
                    else:
                        logging.warning("Skipping an incomplete training plan")
            except (ValueError, TypeError, OSError, KeyError):
                logging.exception("Cannot load training plans")
        if self.plans:
            self.selected = max(self.plans, key=lambda k: self.plans[k]["revision"])

    async def commit(self, plan):
        plan["revision"] = time_ns()//1000
        updated = {**self.plans, pair(plan): plan}
        await asyncio.to_thread(save, self.path, list(updated.values()))
        self.plans, self.selected = updated, pair(plan)

    async def change(self, db, sid, action):
        async with self.lock:
            src = await asyncio.to_thread(source_rows, db, sid)
            draft = seed(src)
            old = next((p for p in self.plans.values() if p["sid"] == sid), None)
            if draft:
                old = self.plans.get(pair(draft), old)
            if action == "get":
                return old or {}
            if action in ("start", "restart"):
                if not draft or not draft["goals"] or action == "start" and old:
                    raise web.HTTPConflict()
            elif action in ("pause", "resume"):
                if not old or old["status"] != ("active" if action == "pause" else "paused"):
                    raise web.HTTPConflict()
                draft = dict(old, status="paused" if action == "pause" else "active")
            else:
                raise web.HTTPBadRequest()
            await self.commit(draft)
            return draft

    def bind(self, sid, lid, guide, mode, control, surface, tyres):
        key = guide["car"], guide.get("trackId") or guide["reference"]
        self.binding = (sid, lid, key, guide, mode, control, surface, list(tyres))

    def current(self, engine):
        if not self.plans:
            return None
        b = self.binding
        linked = bool(b and engine.sid and b[0] == engine.sid and b[1] == engine.lid)
        plan = self.plans.get(b[2]) if linked else None
        if not plan:
            selected = self.plans[self.selected]
            return dict(selected, waiting="track" if linked or not engine.sid else "coach")
        waiting = ""
        if list(b[4:]) != [plan[k] for k in ("mode", "input", "surface", "tyres")]:
            waiting = "conditions"
        elif any(g["n"] not in {z["n"] for z in b[3]["zones"]} for g in plan["goals"]):
            waiting = "reference"
        return dict(plan, waiting=waiting)

    def finish(self, race, lid, ms):
        self.pending = None
        if not self.plans or not self.binding or self.binding[1] != lid:
            return
        p = self.current(race.engine)
        if not p or p["waiting"] or p["status"] != "active" or lid == p["last_lid"]:
            return
        self.pending = lid, self.binding[3], p, race.engine.sid
        if ms:
            self.confirm(race.db, lid)

    def confirm(self, db, lid):
        if not self.pending or self.pending[0] != lid:
            return
        task = asyncio.create_task(self.grade(db, *self.pending))
        self.pending = None
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def grade(self, db, lid, guide, plan, sid):
        try:
            report = await asyncio.to_thread(measure, db, lid, guide, plan)
            async with self.lock:
                live = self.plans.get(pair(plan))
                if report and live and live["revision"] == plan["revision"]:
                    updated = deepcopy(live)
                    if score(updated, report):
                        if updated["status"] == "done":
                            updated["completedSid"] = sid
                        await self.commit(updated)
        except Exception:
            logging.exception("Training lap scoring failed")
