import unittest

from finish_review import phrase


class FinishReviewTests(unittest.TestCase):
    def test_focus(self):
        data = {"count": 5, "recommendations": [
            {"code": "line", "n": 5, "history": 1},
            {"code": "brake", "n": 4, "history": 2}]}
        for lang, words in zip(("ru", "uk", "en"), ("тормоза", "гальма", "brake")):
            result = phrase(data, lang)
            self.assertIn(words, result)
            self.assertIn("4", result)
            self.assertNotIn("5", result)
        data["count"] = 2
        self.assertIsNone(phrase(data, "uk"))
        self.assertIsNone(phrase({"count": 4}, "en"))
