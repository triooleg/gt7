import math
import unittest
import pilot_metrics as pm


def loop(n=1200):
    return [dict(seq=i, t=i/60, state="running", lap=2, car=1, gear="3",
                 brake=0, gas=100, speed=108, sid="a", lid="b",
                 pos=[95*math.cos(i*math.tau/n), 0, 95*math.sin(i*math.tau/n)])
            for i in range(n)]


class Metrics(unittest.TestCase):
    def test_stream_matches_list_and_rejects_wrong_identity(self):
        frames = loop()
        row = dict(sid="a", lid="b", car=1, lap=2, ms=20000)
        self.assertEqual(pm.analyze(iter(frames), recorded=row), pm.analyze(frames))
        for bad in (dict(lid="other"),dict(ms=30000),dict(car=2)):
            self.assertIsNone(pm.analyze(iter(frames), recorded={**row, **bad}))
        def invalid():
            yield dict(frames[0], pitActive=True)
            self.fail("read beyond rejected frame")
        self.assertIsNone(pm.analyze(invalid(), recorded=row))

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

    def test_exit(self):
        a = loop()
        for i in range(20, 60):
            a[i].update(gas=0, brake=80)
        for f in a[60:90]:
            f.update(gas=50)
        m = pm.analyze(a)
        self.assertEqual((m["accel_ms"],m["exit_kmh"]), (500,108))
        self.assertIsNone(m["slip_ms"])
        for i, f in enumerate(a):
            f.update(pos=[i*.5,0,0], wheelKmh=[108,108,122,122])
        self.assertGreater(pm._traction(a)["slip_ms"], 3000)

    def test_potential(self):
        a = dict(pm.analyze(loop()),ms=20000,lid="a")
        b = dict(a,ms=20100,lid="b")
        self.assertIsNone(pm.potential([a]))
        self.assertIsNone(pm.potential([a,dict(b,car=4)]))
        trace = [list(p) for p in a["trace"]]
        for p in trace:
            p[0] -= min(p[0],1200-p[0])*.02
        b["trace"] = trace
        result = pm.potential([a,b])
        self.assertEqual(sum(s["loss_ms"] for s in result["segments"]),100)
        self.assertGreater(result["gain_ms"],0)
        self.assertEqual(result["potential_ms"]+result["gain_ms"],20000)
        for p in trace:
            p[2] += 100
        self.assertIsNone(pm.potential([a,b]))

    def test_corner_alignment(self):
        a = dict(pm.analyze(loop(900)),ms=15000,lid='a')
        b = dict(pm.analyze(loop(900)),ms=15100,lid='b')
        c = dict(b, car=2)
        d = dict(b, trace=[(i,s,x+800,y,z,v,br,gas) for i,s,x,y,z,v,br,gas in b['trace']])
        pm.corner_times([a,b,c,d])
        self.assertEqual(a['corner_ms'], 15000)
        self.assertEqual(b['corner_ms'], 15100)
        self.assertNotIn('corner_ms', c)
        self.assertNotIn('corner_ms', d)

    def test_small_gap(self):
        a = loop()
        a[80]["t"] = a[79]["t"]
        del a[30]
        self.assertIsNotNone(pm.analyze(a))
        del a[50:54]
        self.assertIsNone(pm.analyze(a))
