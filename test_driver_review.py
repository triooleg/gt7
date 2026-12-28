import json
import unittest

from driver_review import session_program


def sample(n, losses=(200,), **edits):
    corners = [dict(kind="corner", n=i, start_m=i*150, end_m=i*150+100,
                    source="ref", quality=.9, loss_ms=loss,
                    actual={"min_kmh": 95}, ref={"min_kmh": 100})
               for i, loss in enumerate(losses, 1)]
    data = dict(lid=str(n), sid="s", reference="ref", car=10, config="test",
                surface="dry", mode="speed", quality=.9, rows=corners)
    data.update(edits)
    return dict(lap=n, reason="candidate", ms=90000-n*200, data=json.dumps(data))


class DriverReviewTests(unittest.TestCase):
    def test_official_pace(self):
        rows = [dict(sample(7), reason="pit"), dict(sample(6), ms=None, estimate=84000),
                dict(sample(5), data=None), sample(4), sample(4), sample(2),
                dict(sample(1), reason="partial")]
        self.assertEqual(session_program(rows), dict(count=3, best_ms=89000, median_ms=89200,
                         spread_ms=600, change_ms=-600, compared=0, goals=[]))
        self.assertIsNone(session_program([])["best_ms"])
        self.assertIsNone(session_program([dict(sample(2), data="{")])["change_ms"])

    def test_three_repeated_losses(self):
        rows = [sample(n, (200, n*100, 149, 400, 180, -100)) for n in (4, 3, 2)]
        goals = session_program(rows)["goals"]
        self.assertEqual([r["n"] for r in goals], [4, 2, 1])
        self.assertEqual(goals[1], dict(n=2, loss_ms=300, target_ms=225, count=3))
        self.assertFalse(session_program(rows[:2])["goals"])

    def test_incompatible_or_duplicate(self):
        for edits in (dict(surface="wet"), dict(quality=.4), dict(reason="gap"),
                      dict(car=11), dict(lid="4"), dict(reference="alt"),
                      dict(config="alt"), dict(trackId="other"), dict(mode="stable"),
                      dict(input="wheel"), dict(tyres="hard"), dict(lap=2)):
            with self.subTest(edits=edits):
                rows = [sample(4), sample(3, **edits), sample(2)]
                self.assertFalse(session_program(rows)["goals"])

    def test_legacy_session_join(self):
        rows = [dict(sample(n), id=str(n), sid="s", session_car=10) for n in (4, 3, 2)]
        for row in rows:
            data = json.loads(row["data"])
            del data["car"]
            row["data"] = json.dumps(data)
        self.assertEqual(session_program(rows)["compared"], 3)
        self.assertEqual(session_program(rows)["goals"][0]["n"], 1)
        for edits in (dict(session_car=None), dict(session_car=11), dict(sid="other"),
                      dict(id="other"), dict(session_car=11, data=sample(3)["data"])):
            self.assertFalse(session_program([rows[0], dict(rows[1], **edits), rows[2]])["goals"])

    def test_chain_priority(self):
        for diff in (-100, 500):
            rows = [sample(n, (200, 300)) for n in (4, 3, 2)]
            for row in rows:
                data = json.loads(row["data"])
                for turn in data["rows"]:
                    turn.update(chain_first=1, chain_last=2, chain_loss_ms=diff)
                row["data"] = json.dumps(data)
            goals = session_program(rows)["goals"]
            self.assertEqual([g["n"] for g in goals], [2] if diff > 0 else [])
