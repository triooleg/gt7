"""One service history per live session. Compound is always driver-confirmed."""
from math import floor
from tyre_life import TyreLife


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
        self.clear()

    def clear(self):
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
                    confirm=self.service == "unknown", assessment=self.life.assessment,
                    surface=self.surface, **self.estimate)

    def update(self, f, service):
        if self.sid != f["sid"]:
            self.__init__()
            self.sid = f["sid"]
            self.set_lap = 1 if f["lap"] == 1 else None
        self.lap = f["lap"]
        if service and service["id"] != self.stop:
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
        left = self.estimate.get("remaining")
        if self.life.assessment.get("replace") and not self.replacement_announced:
            self.replacement_announced = True
            self.announced = True
            return "Сцепление падает. Проверь шины. Подготовь замену на ближайшем пит-стопе."
        if left is None:
            return
        # Announce the initial forecast and a single reminder as the window approaches.
        near = left <= 1
        if self.announced is True or self.announced is False and not near:
            return
        self.announced = near
        if near:
            return "Сцепление падает. Проверь шины на ближайшем пит-стопе."
        laps = max(1, floor(left))
        unit = "круг" if laps == 1 else "круга" if laps < 5 else "кругов"
        return f"Сцепление падает. Проверь шины через {laps} {unit}."
