import json
import unittest
from pathlib import Path
from unittest.mock import Mock

from car_names import _read, identify


class CarNamesTests(unittest.TestCase):
    def test_confirmed_cars(self):
        self.assertEqual(identify(3258), "Mitsubishi Lancer Evolution Final Gr.4")
        self.assertEqual(identify(3659), "Toyota Prius Z Plug-in Hybrid '23")
        self.assertEqual(identify("3659"), identify(3659))
        self.assertEqual(identify(1040), "Ford GT LM Race Car Spec II")
        self.assertEqual(identify(3660), "Yangwang U9 Xtreme '26")

    def test_unknown(self):
        for value in (None, True, 0, -1, 999999, 3258.5, "3258.0", "?", [], {}):
            self.assertIsNone(identify(value))

    def test_missing_or_invalid_file(self):
        path = Mock()
        for content in ("[1]", "{", '{"3258": null}'):
            path.read_text.return_value = content
            self.assertEqual(_read(path), {})
        path.read_text.side_effect = FileNotFoundError()
        self.assertEqual(_read(path), {})

    def test_catalogue(self):
        pairs = json.loads(Path(__file__).with_name("cars.json").read_text(encoding="utf-8"),
                           object_pairs_hook=list)
        self.assertEqual(len(pairs), len(dict(pairs)))
        self.assertGreaterEqual(len(pairs), 597)
        for key, value in pairs:
            self.assertTrue(value and value.isprintable())
            self.assertEqual(identify(int(key)), value)


if __name__ == "__main__":
    unittest.main()
