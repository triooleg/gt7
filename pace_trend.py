"""Estimate sustained lap-time loss within one uninterrupted clean stint."""
from collections import deque
from statistics import median


def pace_loss(times):
    """Return seconds lost across the latest 4–5 laps, or None if inconclusive.

    The caller resets the window on invalid laps and changes of stint. A trend
    describes the pilot's pace, not a measurement of tyre wear.
    """
    laps = list(deque(times, maxlen=5))
    if len(laps) < 4 or any(type(t) not in (int, float) or not 5 < t <= 7200 for t in laps):
        return None
    pace = median(laps)
    steps = [b - a for a, b in zip(laps, laps[1:])]
    # Require three distinct slowdowns. A single jump followed by a plateau
    # is common in traffic. Allow a small fluctuation in a five-lap window.
    noise = max(.03, .0004 * pace)
    if sum(d > noise for d in steps) < 3 or min(steps) < -2 * noise:
        return None
    slope = median((laps[j] - laps[i]) / (j - i)
                   for j in range(1, len(laps)) for i in range(j))
    if max(steps) > min(2.5 * slope, .015 * pace):
        return None
    # Use the median slope rather than a potentially noisy first or last lap.
    loss = slope * len(steps)
    if min(loss, laps[-1] - laps[0]) < max(.35, .0035 * pace):
        return None
    return round(loss, 3)
