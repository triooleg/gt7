"""Pre-render local commands without modifying the reference or existing WAV files."""
import json
import os
import re
from pathlib import Path

from adaptive import WEATHER, common_lines, render, turn_lines
from speech import UK_NAMES, Speech, installed, cue_name
from radio import LINES


def pack_lines(folder):
    guide = folder / "guide.json"
    lines = common_lines() | WEATHER
    if guide.exists():
        profile = json.loads(guide.read_text(encoding="utf8"))
        lines.update(profile["lines"])
        lines.update(turn_lines(profile))
    return lines


def prepare(folder, names=None, output=None):
    base = pack_lines(folder)
    for name in installed() if names is None else names:
        voice = Speech(name)
        voice.scale = .78
        root = output or folder
        dest = root if name == "denis" else root / name
        lines = base.copy()
        if name in UK_NAMES:
            # Include the turns, split times and advice already used on this server.
            for path in sorted((folder / name).glob("cue-*.wav")):
                key = path.stem[4:]
                if key in LINES:
                    lines[key] = LINES[key]
                elif re.fullmatch(r"[rl]\d{2,3}", key) and 20 <= int(key[1:]) <= 450:
                    lines[key] = ("Правый " if key[0] == "r" else "Левый ") + key[1:]
        for key, text in lines.items():
            if not re.fullmatch("[a-zA-Z0-9]+", key):
                raise ValueError("Invalid cue")
            if name in UK_NAMES:
                voice.scale = .8 if key in ("brake", "gas", "short", "soft", "release", "full", "quick", "lift") else .87
            render(voice, text, dest / cue_name(name, key))
        voice.wav.cache_clear()
        voice.close()
        print(name, len(lines), flush=True)


if __name__ == "__main__":
    prepare(Path(os.environ.get("DATA", "/data")) / "sugo107376")
