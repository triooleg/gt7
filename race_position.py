"""Conservative callouts for changes of GT7's ambiguous grid-position field."""

from math import isfinite


def grid_pair(position, cars):
    # Reject missing, inconsistent and sentinel values as a pair. The ceiling
    # is a sanity check for the two int16 channels, not a GT7 grid-size rule.
    if type(position) is int and type(cars) is int and 1 <= position <= cars <= 64:
        return position, cars
    return None, None


def rank_line(rank, delta):
    if not delta:
        return f"Место {rank}."
    count = abs(delta)
    action = "Выиграл" if delta > 0 else "Потерял"
    if count == 1:
        return f"{action} позицию. Место {rank}."
    word = ("позиций" if 11 <= count % 100 <= 14 else
            "позицию" if count % 10 == 1 else "позиции" if 2 <= count % 10 <= 4 else "позиций")
    return f"{action} {count} {word}. Место {rank}."


class PositionTracker:
    """Learn a silent baseline; never publish a static grid slot as a live rank."""

    def __init__(self):
        self.reset()

    def reset(self):
        self._session = self._rank = self._cars = self._candidate = None
        self._seq = self._lap = self._last = self._since = None
        self._spoken = -float("inf")
        self._changes = []
        self._pending = self._resync = False
        self._pending_delta = 0

    def update(self, f, now):
        position, cars = grid_pair(f.get("gridPosition"), f.get("totalCars"))
        lap, total, seq = f.get("lap"), f.get("total"), f.get("seq")
        speed = f.get("speed")
        if (
            f.get("state") != "running" or f.get("finished") or not f.get("sid")
            or f.get("gear") == "R"
            or position is None or cars < 2
            or type(lap) is not int or type(total) is not int or not 1 <= lap <= total
            or type(seq) is not int or not 0 <= seq < 2**32
            or type(speed) not in (int, float) or not 0 <= speed < 1500
            or type(now) not in (int, float) or not isfinite(now)
        ):
            self.reset()
            return None

        # Other drivers leaving changes the field size within the same race.
        session = (f["sid"], f.get("car"), total)
        if (
            session != self._session
            or not 0 < now - self._last <= 0.25
            or (seq - self._seq) % 2**32 != 1
            or lap - self._lap not in (0, 1)
        ):
            self.reset()
        self._session, self._lap, self._seq, self._last = session, lap, seq, now
        in_pit = f.get("pitActive") or f.get("pitExit")
        if in_pit or speed < 15:
            # A confirmed stop may have reset the baseline at standstill.
            # Report only the settled place on exit, never an overtake.
            self._resync = True
            if in_pit:
                self._pending = True
            self._candidate = None
            self._changes.clear()
            return None
        if self._cars is not None and cars != self._cars:
            self._resync = True
        if self._candidate != (position, cars):
            self._candidate, self._since = (position, cars), now
            return None
        delta = self._rank - position if self._rank is not None else 0
        uncertain = self._resync or abs(delta) > 1
        if now - self._since < (1.25 if uncertain else .8):
            return None
        self._rank, self._cars, self._resync = position, cars, False
        if uncertain:
            self._pending_delta = 0
            self._changes.clear()
        elif delta:
            self._changes = self._changes[-2:] + [(now, delta)]
        if not delta and not self._pending:
            return None
        # Coalesce rapid exchanges, but announce the final stable rank even
        # when there is no further change after the six-second radio gap.
        if not uncertain:
            self._pending_delta += delta
        if now - self._spoken < 6:
            self._pending = True
            return None
        self._pending = False
        self._spoken = now
        latest = delta
        delta, self._pending_delta = self._pending_delta, 0
        if (len(self._changes) == 3 and now - self._changes[0][0] <= 15
                and self._changes[0][1] == -self._changes[1][1] == latest):
            return dict(text=f"Позиции меняются. Место {position}.",
                        position=position, delta=delta, contested=True)
        return dict(text=rank_line(position, delta), position=position, delta=delta)
