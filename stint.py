"""One service history per live session. Compound is always driver-confirmed."""
from math import floor
from tyre_life import TyreLife


COMPOUNDS = frozenset("unknown RH RM RS IM W CH CM CS SH SM SS dirt snow road sport".split())


class Stint:
    def __init__(self):
        self.sid = self.stop = self.previous = None
        self.front = self.rear = "unknown"
        self.surface = "dry"
        self.life = TyreLife()
        self.clear()

    def clear(self):
        self.life.reset()
        self.estimate = dict(laps=0, loss=None, remaining=None)
        self.announced = None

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
            front, rear = self.previous
        if not all(isinstance(v, str) and v in COMPOUNDS for v in (front, rear)):
            return False
        if (front, rear) != (self.front, self.rear) or data.get("newSet") is True:
            self.front, self.rear = front, rear
            self.clear()
        return True

    def snapshot(self):
        return dict(sid=self.sid, stop=self.stop, front=self.front, rear=self.rear,
                    surface=self.surface, **self.estimate)

    def update(self, f, service):
        if self.sid != f["sid"]:
            self.__init__()
            self.sid = f["sid"]
        if service and service["id"] != self.stop:
            self.stop = service["id"]
            self.previous = self.front, self.rear
            self.front = self.rear = "unknown"
            self.clear()
        self.estimate = self.life.update(f)
        left = self.estimate.get("remaining")
        if left is None or (service and service["active"]):
            return
        # Announce the initial forecast and a single reminder as the window approaches.
        near = left <= 1
        if self.announced is True or self.announced is False and not near:
            return
        self.announced = near
        if near:
            return "Сцепление падает. Проверь шины. Подготовь замену на ближайшем пит-стопе."
        laps = max(1, floor(left))
        unit = "круг" if laps == 1 else "круга" if laps < 5 else "кругов"
        return f"Сцепление падает. Планируй замену шин примерно через {laps} {unit}."
