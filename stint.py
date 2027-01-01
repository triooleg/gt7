"""One service history per live session. Compound is always driver-confirmed."""
from math import floor
import os
from tyre_life import TyreLife
from pace_trend import pace_loss


COMPOUNDS = frozenset("unknown RH RM RS IM W CH CM CS SH SM SS dirt snow road sport".split())


class Stint:
    def __init__(self):
        self.sid = self.stop = self.previous = None
        self.front = self.rear = "unknown"
        self.set_id = 0
        self.lap = self.set_lap = self.stop_lap = None
        self.service = "initial"
        self.provisional = False
        self.surface = "dry"
        self.life = TyreLife()
        self.extended = os.getenv("GT7_EXT") == "1"
        self.revision = 0
        self.clear()

    def clear(self):
        self.revision += 1
        self.warned = set()
        self.notice_lap = self.pace_checked = None
        self.life.reset()
        self.estimate = dict(laps=0, loss=None, remaining=None)
        self.announced = None
        self.replacement_announced = False

    def select(self, data):
        if not self.sid or data.get("sid") != self.sid or data.get("stop") != self.stop:
            return False
        if "surface" in data:
            value = data["surface"]
            if value not in ("dry", "damp", "wet", "heavy"):
                return False
            if self.surface != value:
                self.surface = value
                self.clear()
            return True
        front, rear = data.get("front"), data.get("rear")
        if front == rear == "same" and self.previous:
            if self.service == "changed":
                self.clear()
            self.front, self.rear, self.set_id, self.set_lap = self.previous
            self.service = "same"
            return True
        if not all(isinstance(v, str) and v in COMPOUNDS for v in (front, rear)):
            return False
        if self.service == "unknown" and front == rear == "unknown" and not data.get("newSet"):
            return True
        if (front, rear) != (self.front, self.rear) or data.get("newSet") is True:
            if self.service == "unknown" or data.get("newSet") is True:
                self.set_id += 1
                self.set_lap = self.stop_lap if self.service == "unknown" else self.lap
                self.service = "changed"
            self.front, self.rear = front, rear
            self.clear()
        return True

    def snapshot(self):
        return dict(sid=self.sid, stop=self.stop, front=self.front, rear=self.rear,
                    setId=self.set_id, setLap=self.set_lap, service=self.service,
                    brakeTrend=self.life.trend,
                    confirm=self.service == "unknown", assessment=self.life.assessment,
                    surface=self.surface, revision=self.revision,
                    condition=dict(self.life.condition, sid=self.sid, lap=self.lap,
                                   surface=self.surface, setId=self.set_id),
                    **(dict(brakeEfficiency=self.life.brake_index) if self.extended else {}),
                    **self.estimate)

    def update(self, f, service):
        if self.sid != f["sid"]:
            self.__init__()
            self.sid = f["sid"]
            self.set_lap = 1 if f["lap"] == 1 else None
        self.lap = f["lap"]
        if service and service["id"] != self.stop:
            self.revision += 1
            self.stop = service["id"]
            self.stop_lap = self.lap
            self.previous = self.front, self.rear, self.set_id, self.set_lap
            self.front = self.rear = "unknown"
            self.service = "unknown"
            self.estimate = dict(laps=0, loss=None, remaining=None)
            self.life.service(f)
        elif service is None and self.provisional and self.service == "unknown" and self.previous:
            # A drive-through or an abandoned limiter candidate never yielded
            # a completed service. Do not leave the pilot unable to confirm.
            self.front, self.rear, self.set_id, self.set_lap = self.previous
            self.stop = self.previous = None
            self.service = "same"
        self.provisional = bool(service and service["active"])
        if f.get("pitActive") or service and service["active"]:
            self.stop_lap = self.lap
            if self.service == "changed":
                self.set_lap = self.lap
            if self.life.lap != self.lap:
                self.life.service(f)
            return
        if self.service == "unknown":
            return
        self.estimate = self.life.update(f)
        if f.get("finished") or type(self.lap) is not int or self.lap < 1:
            return
        message = self._advice(f.get("total") or 0)
        if self.pace_checked != self.lap:
            self.pace_checked = self.lap
            loss = pace_loss(self.life.pace_times)
            if (not message and loss and self.surface == "dry" and "pace" not in self.warned
                    and self.notice_lap != self.lap and not self.replacement_announced):
                self.warned.add("pace")
                if loss < .95:
                    change = f"Темп упал на {floor(loss*10+.5)} десятых секунды."
                else:
                    sec = round(loss)
                    unit = "секунду" if sec == 1 else "секунды" if sec < 5 else "секунд"
                    change = f"Темп упал примерно на {sec} {unit}."
                message = change + " Возможен износ шин."
        if message:
            self.notice_lap = self.lap
        return message

    def _advice(self, total):
        condition = self.life.condition
        trusted = (self.surface == "dry" and condition.get("confidence") == "high"
                   and condition["zones"] >= 3 and condition["laps"] >= 4)
        # Never ask for an extra stop beyond the chequered flag.
        to_finish = total-self.lap+1 if total > 0 else None
        can_stop = to_finish is None or to_finish > 1
        left = condition.get("remaining") if trusted else None
        if left is None:
            left = self.estimate.get("remaining")
        if not can_stop or to_finish and left is not None and left >= to_finish:
            left = None
        if can_stop and trusted and condition.get("replace") and not self.replacement_announced:
            self.announced = self.replacement_announced = True
            return "Сцепление падает. Планируй замену шин на ближайшем пит-стопе."
        if can_stop and self.life.assessment.get("replace") and not self.replacement_announced:
            self.replacement_announced = True
            self.announced = True
            return "Сцепление падает. Проверь шины. Подготовь замену на ближайшем пит-стопе."
        if left is None or self.announced is True or self.announced is False and left > 1:
            if not trusted or self.surface != "dry" or self.replacement_announced or self.notice_lap == self.lap:
                return
            # One short instruction at a time, once per set. The pace delta
            # is an observation, never a claim about the cause of the loss.
            cues = {"front": "Спереди меньше сцепления. Тормози раньше.",
                    "rear": "Сзади меньше сцепления. Открывай газ плавнее."}
            for key in sorted(cues, key=lambda k: condition.get(k) if condition.get(k) is not None else 101):
                text = cues[key]
                value = condition.get(key)
                if key not in self.warned and value is not None and 0 <= value <= 96:
                    self.warned.add(key)
                    return text
            pace = condition.get("paceLossMs")
            if ("pace" not in self.warned and self.warned and pace is not None
                    and 250 <= pace < 10000 and min((condition.get(k) if condition.get(k) is not None else 100)
                                                  for k in ("front", "rear")) <= 96):
                self.warned.add("pace")
                if pace >= 950:
                    sec = round(pace/1000)
                    unit = "секунду" if sec == 1 else "секунды" if sec < 5 else "секунд"
                    return f"Темп упал примерно на {sec} {unit}."
                return f"Темп упал на {floor(pace/100+.5)} десятых секунды."
            return
        # Announce the initial forecast and a single reminder as the window approaches.
        near = left <= 1
        self.announced = near
        if near:
            return "Сцепление падает. Проверь шины на ближайшем пит-стопе."
        laps = max(1, floor(left))
        unit = "круг" if laps == 1 else "круга" if laps < 5 else "кругов"
        if trusted and condition.get("remaining") is not None:
            return f"Планируй замену шин примерно через {laps} {unit}."
        return f"Сцепление падает. Проверь шины через {laps} {unit}."
