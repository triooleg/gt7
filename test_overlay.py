import unittest
import overlay


def lap(direction="X+"):
    return dict(valid=True, car=1, config="one", direction=direction, ms=10000,
                samples=[dict(seq=i, pos=[2*i,0,0], s=2*i, speed=72, t=i/10,
                              gas=50, brake=0) for i in range(101)])


class Compare(unittest.TestCase):
    def test_identical(self):
        points = overlay.compare(lap(), lap())["points"]
        self.assertEqual(len(points), 101)
        self.assertTrue(all(p["delta_ms"] == 0 for p in points))

    def test_reverse(self):
        with self.assertRaises(ValueError):
            overlay.compare(lap(), lap("X-"))

    def test_gap(self):
        a = lap()
        del a["samples"][40:48]
        self.assertIsNone(overlay.compare(a, lap())["points"][44]["delta_ms"])

    def test_local_loss_and_discrete_gear(self):
        a,b=lap(),lap()
        a["ms"]+=237
        for i,p in enumerate(a["samples"]):
            p.update(gear="3" if i<45 else "4",pos=[abs(i-50),0,0])
            b["samples"][i]["pos"]=p["pos"]
        rows=overlay.compare(a,b)["points"]
        self.assertEqual(sum(p["local_ms"] for p in rows),237)
        self.assertEqual((rows[45]["a"]["gear"],rows[45]["b"]["gear"]),(4,None))
        del a["samples"][38:45]
        rows=overlay.compare(a,b)["points"]
        self.assertTrue(any(r["local_ms"] is None for r in rows))
        self.assertEqual(rows[48]["a"]["gear"],4)

    def test_partial_coverage(self):
        a,b=lap(),lap()
        a.update(valid=False,reason='partial',ms=None)
        a["samples"]=a["samples"][:61]
        result=overlay.compare(a,b)
        self.assertEqual(result["points"][15]["local_ms"],0)
        self.assertIsNone(result["points"][70]["local_ms"])
        self.assertTrue(any("Неполный" in warning for warning in result["warnings"]))
        a["samples"][0]["pos"]=[600,0,0]
        with self.assertRaises(ValueError):
            overlay.compare(a,b)

    def test_sparse_frame_is_still_a_gap(self):
        a,b=lap(),lap()
        for p in a["samples"][39:]:p["seq"]+=1
        for p in a["samples"]:p["s"]*=.6
        for p in b["samples"]:p["s"]*=.6
        self.assertTrue(any(p["local_ms"] is None for p in overlay.compare(a,b)["points"]))
