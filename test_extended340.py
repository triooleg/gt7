import unittest
from unittest.mock import Mock
from gt7_extended import TAIL, parse_tail
from adapter import Decoder
from test_formats import sample


def tail():
    return TAIL.pack(.3, 1, 10, -2, 3, 255, 204, 4, 1, 1, 2, 3, 4, -1, .8,
                     b"TCGs", 3456, .11, .12, 2.5, b"GR3\0")


class Extended(unittest.TestCase):
    def test_mapping(self):
        c = parse_tail(tail())
        self.assertEqual([c[k] for k in ("left", "right", "base", "brakeOut", "lapMs",
                                        "surface", "category", "propulsion", "torque")],
                         [.11, .12, 2.5, 80, 3456, "TCGs", "GR3", -1, .8])
        self.assertEqual(parse_tail(tail()[:-1]), {})
        self.assertNotIn("steer", parse_tail(bytes.fromhex("0000c07f")+tail()[4:]))
        self.assertNotIn("surface", parse_tail(bytes(72)))

    def test_auto(self):
        d = Decoder("Auto")
        self.assertEqual(d.heartbeat, b"C")
        d._crypto = Mock()
        for i in range(10):
            raw = b"0S7G"+sample(i)[4:]+tail()
            d._crypto.decrypt.return_value = raw
            f = d.decode(bytes(368), i/60)
            self.assertEqual(f["speed"], 90)
            self.assertEqual(f["c"]["lapMs"], 3456)
        self.assertEqual(d.status()["status"], "ready")
        d.tick(1.1)
        self.assertEqual(d.heartbeat, b"A")
        d = Decoder("Auto")
        d.tick(0)
        d.tick(2.01)
        self.assertEqual(d.heartbeat, b"A")


class Techniques(unittest.TestCase):
    def setUp(self):
        from gt7_extended import Technique
        self.t = Technique()
        self.f = dict(c=parse_tail(tail()), sid="s",lid="a",car=1, gear="3",rpm=5000,
                      speed=90, gas=65, brake=100, flags=2048, s=450)
        self.i = 0

    def frames(self,n):
        for _ in range(n):
            self.i += 1
            self.f.update(t=self.i/60,mono=self.i/60)
            self.f['c']['lapMs'] = round(self.i*1000/60)
            self.t.update(self.f)
        return self.f["tech"]

    def test_time_modulation_and_terrain(self):
        self.f["c"]["surface"]="TTTT"
        out=self.frames(14)
        self.assertEqual(self.f["gameMs"],233)
        self.assertTrue(out["noFull"])
        self.assertEqual(set(out["review"]["events"]),{"abs","tcs"})
        self.f.update(flags=0,brake=0,gas=100)
        self.assertFalse(self.frames(2)["noFull"])
        self.f["c"]["surface"]="GGGT"
        self.assertTrue(self.frames(26)["review"]["off"])
        self.f.update(lid="b")
        self.assertFalse(self.frames(3)["review"]["off"])
        self.assertNotIn("outside",self.f["tech"]["review"]["events"])

    def test_loose_course_is_not_an_excursion(self):
        for terrain in ("DDDD", "ssss", "SSSS"):
            self.f.update(lid=terrain)
            self.f["c"]["surface"] = terrain
            out = self.frames(125)
            self.assertTrue(out["noFull"])
            self.assertFalse(out["review"]["off"])
        self.f["c"]["surface"] = "TTTT"
        self.frames(75)
        self.f["c"]["surface"] = "DDDD"
        self.assertTrue(self.frames(30)["review"]["off"])

    def test_clock_rejects_freeze(self):
        self.frames(10)
        c = self.f["c"]
        g = dict(c=c, t=.2)
        self.t.sync(c,g,.2)
        self.assertNotIn("gameMs",g)

    def test_corners_and_shift(self):
        self.f.update(brake=0,flags=0)
        self.f["c"].update(yaw=.12,rate=.05,surface="TTTT")
        self.assertEqual(self.frames(28)["balance"],"under")
        self.f["c"]["yaw"]=2
        self.assertEqual(self.frames(28)["balance"],"over")
        self.f["c"]["lat"]=0
        for gear,ratio,values in (("3",60,(.95,.55)),("4",48,(.9,.95))):
            for v,q in zip((100,105),values):
                self.f.update(speed=v,rpm=v*ratio,gear=gear,gas=100)
                self.f["c"]["torque"]=q
                self.frames(15)
        self.assertEqual(self.t.shift_points,{"3":6300})

    def test_brake_trend(self):
        from tyre_life import TyreLife
        a=TyreLife()
        def zones(decel):
            return [((x,0,0),100,90,.05,decel,[],(1,0,0)) for x in (0,100)]
        a.zones=zones(9)
        for lap in (2,3):
            a.lap=lap
            a._trend(zones(10),.02)
        self.assertEqual(a.trend,dict(zones=2,state="check",loss=10.0))
        self.assertIsNone(a.result["remaining"])
