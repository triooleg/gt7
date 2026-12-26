import tempfile
import unittest
from unittest.mock import patch

from capture import Recorder
from demo import sample
from replay import Replay


class SyntheticDecoder:
    def __init__(self, mode):
        self.mode = mode

    def decode(self, packet, now):
        index = int.from_bytes(packet, "little")
        if abs(now - (1000 + index/60)) > .000001:
            raise AssertionError("Replay did not pass the original virtual time")
        f = sample(index)
        if index == 6:
            f["state"] = "pause"
        if index >= 1800 and self.mode != "B":
            raise AssertionError("Incorrect packet format")
        return f


class ReplayTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.rec = Recorder(folder.name, minimum=0)
        self.rec.start()
        self.rec.record(b"wrong size", 0, result="size")
        for i in (0, 1, 1, 4, 6, 7, 1800, 1801, 3600):
            self.rec.record(i.to_bytes(4, "little"), i/60, i, actual="B" if i >= 1800 else "A")
        self.rec.stop()
        self.now = 0.

    def replay(self):
        replay = Replay(self.rec, self.rec.id, decoder=SyntheticDecoder, clock=lambda: self.now)
        self.addCleanup(replay.close)
        return replay

    def test_speed_pause_and_seek(self):
        r = self.replay()
        self.assertTrue(r.snapshot()["paused"])
        self.assertIsNone(r.tick()["f"])
        self.assertEqual(r.step()["stats"]["invalid"], 1)
        self.assertEqual(r.step()["f"]["seq"], 0)
        r.set_speed(.5)
        r.play()
        self.now += .04
        self.assertEqual(r.tick()["f"]["seq"], 1)
        r.pause()
        self.now += 1000
        self.assertEqual(r.tick()["f"]["seq"], 1)
        r.set_speed(2)
        r.play()
        self.now += .041
        self.assertEqual(r.tick()["state"], "pause")
        self.assertEqual(r.step()["f"]["seq"], 7)
        self.assertTrue(r.snapshot()["muted"])
        r.play()
        self.now += .5
        self.assertEqual(r.tick()["state"], "stale")
        self.now += 2
        self.assertEqual(r.tick()["state"], "offline")
        lap = r.seek(2)
        self.assertEqual(lap["f"]["seq"], 1800)
        self.assertTrue(lap["paused"])
        self.assertEqual(lap["stats"]["duplicates"], 1)
        self.assertEqual(lap["stats"]["missing"], 1795)
        self.assertEqual(r.seek(1)["stats"]["received"], 1)
        with self.assertRaises(ValueError):
            r.set_speed(3)
        with self.assertRaises(ValueError):
            r.seek(15)
        with patch("replay.SEEK_EVENTS", 2), self.assertRaisesRegex(ValueError, "лимит"):
            r.seek(2)

    def test_repeatable_events_no_external_side_effects(self):
        def run():
            r = self.replay()
            laps = []
            while not r.snapshot()["ended"]:
                f = r.step()["f"]
                if f:
                    laps.append(f["lap"])
            return laps, [(e.get("kind"), e.get("lap"), e.get("text")) for e in r.race.history]

        with patch("storage.Store.save", side_effect=AssertionError), \
             patch("speech.Speech.wav", side_effect=AssertionError), \
             patch("socket.socket", side_effect=AssertionError):
            laps, history = run()
            self.assertEqual((laps, history), run())
            self.assertEqual(laps, [1]*6 + [2, 2, 3])
            self.assertIn((None, None, "Круг 1 из 12"), history)
            self.assertTrue(any(kind == "lap_result" for kind, _, _ in history))

    def test_real_decoder_rejects_unexpected_length(self):
        r = Replay(self.rec, self.rec.id)
        self.addCleanup(r.close)
        r.step()
        self.assertEqual(r.step()["stats"]["invalid"], 2)

    def test_plaintext_library_parser_to_receiver(self):
        from bench_capture import packet
        from test_formats import parser

        self.rec.start()
        for i in range(20):
            self.rec.record(packet(i), 37+i/60, i)
        self.rec.stop()
        r = Replay(self.rec, self.rec.id, decoder=parser)
        self.addCleanup(r.close)
        for i in range(20):
            result = r.step()
            self.assertEqual(result["f"]["seq"], i)
            self.assertEqual(result["f"]["speed"], sample(i)["speed"])
        self.assertEqual(result["stats"]["received"], 20)
        self.assertTrue(result["ended"])
