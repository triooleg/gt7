"""Offline GT7 car IDs. Data provenance and licenses are in CARS_NOTICE.md."""

import json
from pathlib import Path


def _read(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        # A missing optional catalogue must not interrupt telemetry or speech.
        return {}
    if not isinstance(data, dict):
        return {}
    return {k: v.strip() for k, v in data.items() if isinstance(v, str) and v.strip()}


_NAMES = _read(Path(__file__).with_name("cars.json"))


def identify(car: int | str) -> str | None:
    """Resolve an integer telemetry ID or its decimal string from a JSON key."""
    if type(car) is int and 0 < car <= 0xFFFFFFFF:
        return _NAMES.get(str(car))
    if isinstance(car, str) and car.isascii() and car.isdecimal():
        return _NAMES.get(car)
    return None
