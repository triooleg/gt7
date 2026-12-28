"""Conservative callouts for changes of GT7's ambiguous grid-position field."""

from math import isfinite


def grid_pair(position, cars):
    # Reject missing, inconsistent and sentinel values as a pair. The ceiling
    # is a sanity check for the two int16 channels, not a GT7 grid-size rule.
    if type(position) is int and type(cars) is int and 1 <= position <= cars <= 64:
        return position, cars
    return None, None


class PositionTracker:
    """Learn a silent baseline; never publish a static grid slot as a live rank."""

    def __init__(self):
        self.reset()

    def reset(self):
        self._session = self._rank = self._candidate = None
        self._seq = self._lap = self._last = self._since = None

    def update(self, f, now):
        position, cars = grid_pair(f.get("gridPosition"), f.get("totalCars"))
        lap, total, seq = f.get("lap"), f.get("total"), f.get("seq")
        speed = f.get("speed")
        if (
            f.get("state") != "running" or f.get("finished") or not f.get("sid")
            or position is None or cars < 2
            or type(lap) is not int or type(total) is not int or not 1 <= lap <= total
            or type(seq) is not int or not 0 <= seq < 2**32
            or type(speed) not in (int, float) or not 15 <= speed < 1500
            or not isfinite(now)
        ):
            self.reset()
            return None

        session = (f["sid"], f.get("car"), total, cars)
        if (
            session != self._session
            or not 0 < now - self._last <= 0.25
            or (seq - self._seq) % 2**32 != 1
            or lap - self._lap not in (0, 1)
        ):
            self.reset()
        self._session, self._lap, self._seq, self._last = session, lap, seq, now
        if self._candidate != position:
            self._candidate, self._since = position, now
            return None
        if self._rank == position or now - self._since < 0.8:
            return None

        previous, self._rank = self._rank, position
        # A sudden jump across several ranks can be a timing-table refresh.
        # Rebase silently without attributing it to an overtake or a pit stop.
        if previous is None or abs(previous - position) != 1:
            return None
        delta = previous - position
        action = "Выиграли" if delta > 0 else "Потеряли"
        text = f"{action} позицию. Место {position}."
        if lap == total:
            if position == 1:
                text = "Лидируем. Без риска до финиша."
            elif delta < 0:
                text = f"Место {position}. Приоритет выходу."
        return dict(
            text=text, position=position, delta=delta
        )
