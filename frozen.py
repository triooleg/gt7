"""Distinguish new GT7 packet numbers from actual movement after a pause."""

from math import isfinite


class FrozenGuard:
    """Called after the receiver has rejected duplicate and late packets."""

    def __init__(self):
        self.since = None
        self.moving = False

    def hold(self, f, previous, now, last, stale, servicing=False):
        """Treat a moving car stuck at identical XYZ as paused, never as a pit."""
        if (f.get("state") != "running" or previous.get("state") not in ("running", "pause")
                or servicing or f.get("pitActive") or previous.get("pitActive")
                or f.get("finished") or previous.get("finished")
                or not f.get("car") or f["car"] != previous.get("car")
                or f.get("total") != previous.get("total") or not f.get("lap")
                or f["lap"] < 1 or f["lap"] != previous.get("lap")
                or 0 < (f.get("total") or 0) < f["lap"]
                or not (0 < (f["seq"] - previous["seq"]) % 2**32 < 2**31)):
            self.since = None
            self.moving = False
            return False

        pos, old = f.get("pos"), previous.get("pos")
        speed = f.get("speed")
        if (not isinstance(pos, (tuple, list)) or len(pos) != 3
                or not isinstance(old, (tuple, list)) or len(old) != 3
                or not isinstance(speed, (int, float)) or not isfinite(speed) or speed < 30):
            self.since = None
            self.moving = False
            return False

        # A single simulation tick can leak through on resume, then freeze again.
        # Require a second displacement only after pausing at speed. On a real
        # straight, XYZ changes at every tick even if all controls stay constant.
        paused = previous["state"] == "pause"
        if pos != old:
            self.since = None
            self.moving = paused and not self.moving
            return self.moving

        self.moving = False
        if paused or now - last > stale:
            return True
        if self.since is None:
            self.since = last
        return now - self.since >= .18
