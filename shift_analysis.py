"""Bounded diagnostic estimates only. Never enqueue a shift voice command."""
from collections import OrderedDict, deque
from statistics import median


class ShiftAnalysis:
    def __init__(self):
        self.profiles = OrderedDict()
        self.window = deque(maxlen=100)
        self.context = None

    def update(self, frame, now):
        ext = frame.get("ext", {})
        def read(k):
            return ext.get(k, {}).get("value")

        ratios, velocity, clutch = map(read, ("gearRatios", "velocity", "engagement"))
        gear, speed = frame.get("gear"), frame.get("speed", 0)
        wheels = frame.get("wheelKmh") or []
        pos = frame.get("pos")
        if (not frame.get("sid") or not frame.get("car") or frame.get("state") != "running"
                or frame.get("brake", 0) > 0 or frame.get("gas", 0) < 90 or speed < 40
                or any(frame.get(k) for k in ("offTrack", "pitActive", "finished", "coachActive"))
                or read("tcsBit") or read("asmBit") or read("handbrake")
                or not ratios or not velocity or not pos or clutch is None
                or abs(velocity[1]) > speed / 3.6 * .04
                or len(wheels) != 4 or any(v is None or abs(v-speed) > speed*.07 for v in wheels)
                or gear not in tuple("12345678") or not ratios[int(gear)-1]):
            self.window.clear()
            return
        key = (frame["sid"], frame["car"], tuple(ratios), read("rpmHigh"), read("rpmLow"))
        w = self.window
        if key != self.context or (w and not 0 < now-w[-1][0] <= .06):
            w.clear()
        self.context = key
        w.append((now, speed/3.6, int(gear), clutch, pos))
        if len(w) < 7 or w[-1][0] - w[0][0] < .32:
            return
        # Require a measured disengagement and re-engagement, not just a gear digit.
        cuts = [i for i, row in enumerate(w) if row[3] < .9]
        if not cuts or cuts[0] < 2 or cuts[-1] >= len(w)-2:
            return
        start, end = cuts[0], cuts[-1]+1
        if now-w[end][0] < .15 or w[start][0]-w[0][0] < .15:
            return
        before = max(i for i in range(start) if w[start][0]-w[i][0] >= .15)
        source = w[before][2]
        if (int(gear) != source+1 or any(row[2] not in (source, source+1) for row in w)
                or len(cuts) != end-start):
            w.clear()
            return
        gap = round((w[end][0]-w[start][0])*1000)
        acc = [(w[j][1]-w[i][1])/(w[j][0]-w[i][0]) for i, j in
               ((before, start-1), (end, len(w)-1))]
        x, _, z = w[start][4]
        area = key + (source, round(x/50), round(z/50), round(w[start][1]/5))
        w.clear()
        if not 0 < gap <= 1500 or not all(0 < a < 100 for a in acc):
            return
        profile = self.profiles.setdefault(area, deque(maxlen=15))
        profile.append((gap, *acc))
        self.profiles.move_to_end(area)
        if len(self.profiles) > 128:
            self.profiles.popitem(last=False)
        if len(profile) >= 3:
            timing, a, b = map(median, zip(*profile))
            ext["shiftGap"] = dict(value=timing, quality="unverified")
            ext["shiftAcceleration"] = dict(value=[round(a, 2), round(b, 2)], quality="unverified")
