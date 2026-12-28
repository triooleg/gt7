"""Offline GT7 lap recognition from world coordinates, independent of the car.

Read the starting lines, bounds and names shipped with gt-telem 1.2.1 (GPLv3,
https://pypi.org/project/gt-telem/1.2.1/). Its detector credits Bornhall's
gt7telemetry. No track data files are downloaded or redistributed here.
SUGO landmarks were measured from the local Homecat 80 reference lap.
"""

import csv
from functools import lru_cache
from importlib.resources import files
from math import hypot, isfinite


@lru_cache(maxsize=1)
def _circuits():
    from gt_telem import TRACK_NAMES

    # name, endpoints of the timing line in XZ, sign of X travel, XZ bounds
    tracks = [("SUGO International Racing Course", (96, -223, 94, -205), 1,
               (-537, -263, 536, 265))]
    source = files("gt_telem.data").joinpath("gt7trackdetect.csv")
    with source.open("r", encoding="utf-8-sig") as stream:
        for row in csv.DictReader(stream):
            name = TRACK_NAMES.get(int(row["TRACK"]))
            if name and row["DIRECTION"] in ("PX", "NX"):
                gate = tuple(float(row[k]) for k in ("P1X", "P1Y", "P2X", "P2Y"))
                bounds = tuple(float(row[k]) for k in ("MINX", "MINY", "MAXX", "MAXY"))
                tracks.append((name, gate, 1 if row["DIRECTION"] == "PX" else -1, bounds))
    return tracks


def _start(gate, sign, start, heading):
    x, z, x2, z2 = gate
    a, b = x2 - x, z2 - z
    length = hypot(a, b)
    if length < 1:
        return False
    # Start must lie near the finite line segment, heading across it.
    dx, dz = start[0] - x, start[2] - z
    along = (dx * a + dz * b) / length
    across = (dx * b - dz * a) / length
    if not -3 <= along <= length + 3 or abs(across) > 5:
        return False
    vx, vz = heading[0] - start[0], heading[2] - start[2]
    return vx * sign > 0 and abs(vx*b - vz*a) > .94 * length * hypot(vx, vz)


def identify(positions):
    """Name a unique layout, or return None for ambiguous/insufficient data.

    Points are [x, y, z] in GT7 metres, in order from the lap timing line.
    A short start trace can only resolve a unique gate and driving direction.
    For a complete lap all four edges of the measured bounds must also agree.
    """
    if not isinstance(positions, (list, tuple)) or len(positions) < 4:
        return None
    start = positions[0]
    heading = previous = None
    distance = 0
    for p in positions:
        if (not isinstance(p, (tuple, list)) or len(p) < 3
                or not all(type(v) in (int, float) and -100000 < v < 100000
                           and isfinite(v) for v in p[:3])):
            return None
        if previous is not None:
            step = hypot(p[0] - previous[0], p[2] - previous[2])
            if step > 45:
                return None
            distance += step
            if heading is None and distance >= 30:
                heading = p
        previous = p
    if distance < 65 or hypot(heading[0] - start[0], heading[2] - start[2]) < 27:
        return None
    closed = hypot(start[0] - previous[0], start[2] - previous[2]) < 45
    if closed and distance < 400:
        return None
    x, z = zip(*((p[0], p[2]) for p in positions))
    measured = (min(x), min(z), max(x), max(z))
    names = set()
    for name, gate, sign, bounds in _circuits():
        if not _start(gate, sign, start, heading):
            continue
        if name.startswith("SUGO") and abs(start[1] - 16.85) > 3:
            continue
        # The catalogue envelope for Mount Panorama extends far beyond
        # the driveable circuit. Also accept the measured GT7 lap envelope,
        # only after verifying the timing line, direction and lap length.
        if closed and name == "Mount Panorama Motor Racing Circuit" and 6000 <= distance <= 6400:
            if all(abs(v - limit) <= 16 for v, limit in zip(measured, (-707, -1081, 622, 1075))):
                names.add(name)
                continue
        if any((abs(v - limit) if closed else (limit - v if i < 2 else v - limit)) > 16
               for i, (v, limit) in enumerate(zip(measured, bounds))):
            continue
        names.add(name)
    return next(iter(names)) if len(names) == 1 else None
