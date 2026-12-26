import unittest
from unittest.mock import patch
import speech


class Languages(unittest.TestCase):
    def test_pairs(self):
        for ru, uk in zip(("denis", "irina", "dmitri"), ("denis_uk", "irina_uk", "dmitri_uk")):
            self.assertEqual(speech.UK_PAIRS[ru], uk)
            self.assertEqual(speech.model(uk), speech.model(ru))
            self.assertIn(uk, speech.UK_NAMES)
            self.assertTrue(speech.model(ru).startswith("ru_RU-"))
            self.assertIn(uk, speech.VOICES)
        with self.assertRaises(ValueError):
            speech.Speech("uk")

    def test_missing_model(self):
        with patch("speech.Path.is_file", return_value=False):
            self.assertEqual(speech.installed(), ["denis"])

    def test_pedal_phonemes(self):
        # Ukrainian eSpeak uses symbols absent from the training speech of
        # these three voices, even when present in their shared IPA inventory.
        for ipa, rendered in (("hˈaʎmuj", "ɡɑɭʲmˈuj"), ("hˈaʎmo", "ɡɑɭʲmˈo"),
                              ("prˈaβɪj", "prˈɑvyj"), ("plˈaβno hˈaz", "pɭˈɑvno ɡˈɑz")):
            self.assertEqual("".join(speech.uk_symbols(list(ipa))), rendered)
