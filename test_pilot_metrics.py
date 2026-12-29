import math
import unittest
import pilot_metrics as pm


def loop(n=1200):
    return [dict(seq=i, t=i/60, state="running", lap=2, car=1, gear="3",
                 brake=0, gas=100, speed=108, sid="a", lid="b",
                 pos=[95*math.cos(i*math.tau/n), 0, 95*math.sin(i*math.tau/n)])
            for i in range(n)]


class Metrics(unittest.TestCase):
    def test_quality(self):
        for bad in ({"state":"pause"}, {"seq":99}, {"seq":102}, {"finished":True},
                    {"car":2}, {"lap":3}, {"sid":"new"}, {"pitActive":True},
                    {"brake":None}, {"gas":math.nan}, {"speed":-1}):
            a = loop()
            a[100].update(bad)
            self.assertIsNone(pm.analyze(a))
        self.assertIsNone(pm.analyze(loop()[:700]))

    def test_pedals(self):
        a = loop()
        for i in range(100, 200):
            a[i].update(gas=0, brake=100 if i<120 or 130<=i<170 else 0)
        for f in a[400:420]:
            f["gas"] = 0
        m = pm.analyze(a)
        self.assertEqual((m["coast_ms"],m["rebrakes"],m["relifts"]), (833,1,1))
        self.assertLess(m["smooth_pct"], pm._release(list(range(100,0,-2))))
        self.assertIsNone(pm.analyze(loop())["smooth_pct"])
