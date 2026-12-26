"""Pre-render local commands without modifying the reference or existing WAV files."""
import json
import os
import re
from pathlib import Path

from adaptive import WEATHER, common_lines, render, turn_lines
from speech import Speech, installed


def prepare(folder):
    guide = folder / "guide.json"
    lines = common_lines() | WEATHER
    if guide.exists():
        profile = json.loads(guide.read_text(encoding="utf8"))
        lines.update(profile["lines"])
        lines.update(turn_lines(profile))
    for name in installed():
        voice = Speech(name)
        voice.scale = .78
        dest = folder if name == "denis" else folder / name
        for key, text in lines.items():
            if not re.fullmatch("[a-zA-Z0-9]+", key):
                raise ValueError("Invalid cue")
            render(voice, text, dest / ("cue-" + key + ".wav"))
        voice.wav.cache_clear()
        voice.close()
        print(name, len(lines))


if __name__ == "__main__":
    prepare(Path(os.environ.get("DATA", "/data")) / "sugo107376")
