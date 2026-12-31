import unittest
from vehicle_dynamics import Dynamics, G


class TestDynamics(unittest.TestCase):
    def frame(self, seq, x=0, z=-30, surface=None, **kw):
        return dict(state="running", speed=108, car=1, seq=seq, pos=[0,0,-seq*.6],
                    ext={"velocity":{"value":[x,0,z]}, "suspension":{"value":[.2]*4},
                         "surface":{"value":surface,"quality":"valid"}}) | kw

    def test_axes_and_reset(self):
        for x,z in ((1,0),(-1,0),(0,1),(0,-1)):
            d = Dynamics()
            d.update(self.frame(1),1)
            f = self.frame(2,x*.02*G,-30-z*.02*G)
            d.update(f,1.02)
            self.assertAlmostEqual(f["dynamics"]["longG"], z, places=2)
            self.assertAlmostEqual(f["dynamics"]["rightG"], x, places=2)
            for i in (4,6):
                f = self.frame(i)
                d.update(f,i/50+1)
                self.assertNotIn("dynamics", f)

    def test_contact(self):
        d = Dynamics()
        for i in range(30):
            f = self.frame(i,surface=[1,1,2,2] if i>=28 else None)
            d.update(f,i*.02)
            if i==28:
                self.assertEqual(f["dynamics"]["surface"],[None]*4)
        self.assertEqual(f["dynamics"]["travelM"],[0.]*4)
        self.assertEqual(f["dynamics"]["surface"][3]["code"],2)
        f = self.frame(30)
        d.update(f,.6)
        self.assertEqual(f["dynamics"]["surface"],[None]*4)
