import unittest

from vision import Fusion


def candidate(kind, value, **kwargs):
    return dict(type=kind, value=value, quality=1., **kwargs)


class VisionTest(unittest.TestCase):
    def setUp(self):
        self.fusion = Fusion()
        self.context = dict(sid="s1", profile="p1", state="running", synced=True)

    def observe(self, t, *items, age=0., **override):
        frame = dict(source="synthetic", sid="s1", profile="p1", visible=True,
                     captured=t, candidates=list(items))
        frame.update(override)
        events = self.fusion.update(frame, self.context, t+age)
        for e in events:
            self.assertFalse(e["voice"])
            if not e["accepted"]:
                self.assertIsNone(e["value"])
                self.assertTrue(e["reason"])
        return events

    def gap(self, t, target="car2", relation="behind", lap_delta=0, **override):
        return self.observe(t, candidate("gap", 1.1-.06*t, target=target,
                            relation=relation, lap_delta=lap_delta), **override)[0]

    def test_closing(self):
        for t in range(5):
            self.assertIsNone(self.gap(t)["closing_s"])
        self.assertEqual(self.gap(5)["closing_s"], .3)
        self.assertIsNone(self.gap(6, target="car3")["closing_s"])

    def test_discontinuity(self):
        for reason in ("pitActive", "targetPit", "overtake", "hidden", "laps",
                       "identity", "leader", "stale", "missing", "clock"):
            self.setUp()
            for t in range(5):
                self.gap(t)
            if reason == "missing":
                self.assertEqual(self.fusion.update(None, self.context, 5), [])
            elif reason == "clock":
                self.assertEqual(self.gap(4)["reason"], "clock")
            else:
                self.context[reason] = True
                e = self.gap(5, target=None if reason=="identity" else "car2",
                             lap_delta=int(reason=="laps"), visible=reason!="hidden",
                             age=1.1 if reason=="stale" else 0.,
                             relation="leader" if reason=="leader" else "behind")
                self.assertIsNone(e.get("closing_s"), reason)
                del self.context[reason]
            self.assertIsNone(self.gap(6.2).get("closing_s"), reason)

    def test_position(self):
        self.context["gridPosition"] = 10
        events = [self.observe(t, candidate("position", n))[0]
                  for t,n in enumerate([3,3,2,2,2])]
        self.assertEqual([e.get("changed") for e in events], [None,False,None,True,False])
        self.context["confirmedPosition"] = 5
        self.assertEqual(self.observe(5,candidate("position",2))[0]["reason"], "conflict")

    def test_leader(self):
        item = candidate("leader_pit", True, target="car3")
        self.assertFalse(self.observe(0,item)[0]["accepted"])
        item["status_visible"] = True
        self.assertEqual([self.observe(t,item)[0]["accepted"] for t in range(1,4)],
                         [False,False,True])
        self.observe(4)
        self.assertFalse(self.observe(5,item)[0]["accepted"])

    def test_gates(self):
        item = candidate("tcs", 2)
        for args in (dict(source="video"),dict(source=None),dict(profile="p2"),
                     dict(sid="other"),dict(age=-.1),dict(visible=False)):
            self.assertFalse(self.observe(1,item,**args)[0]["accepted"])
        self.context["synced"] = False
        self.assertFalse(self.observe(2,item)[0]["accepted"])
        self.context["synced"] = True
        self.context["manual"] = {"tcs":3}
        self.assertEqual(self.observe(3,item)[0]["reason"],"conflict")
        self.assertFalse(self.observe(4,item,item)[0]["accepted"])
        self.assertEqual(self.observe(5),[])

    def test_invalid(self):
        for item in [candidate("tyre",float("nan"),target="FL"),candidate("bias",6),
                     candidate("fuel_map",True),candidate("rain",80),
                     candidate("radar",False,target="left",overlap=True),
                     candidate("position",3,text="invalid"),dict(candidate("tcs",2),quality=.94)]:
            self.assertFalse(Fusion().update(dict(source="synthetic", sid="s1",
                profile="p1", visible=True, captured=1, candidates=[item]),
                self.context,1)[0]["accepted"])

    def test_environment(self):
        items = [candidate("tyre",75,target="FL"),candidate("radar",True,target="right"),
                 candidate("rain",12,scale_km=5,radar_time=2)]
        tyre,radar,rain = self.observe(2,*items)
        self.assertTrue(all(e["accepted"] for e in (tyre,radar,rain)))
        self.assertEqual(tyre["measurement"],"image_fill")
        self.assertIsNone(radar["overlap"])
        _,radar,rain = self.observe(3,*items,age=.3)
        self.assertEqual((radar["reason"],rain["reason"]),("stale","radar_time"))
