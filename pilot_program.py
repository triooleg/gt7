"""Reconstruct three-pass targets from comparable history, including across restarts."""
from pilot_profile import benchmark, profile, scores


def program(laps):
    if len(laps) < 3:
        return None
    completed = []
    start = 3
    while start <= len(laps):
        baseline = laps[start-3:start]
        ref = benchmark(baseline)
        skills = profile(baseline, ref)['skills']
        available = [k for k in skills if skills[k] is not None]
        if not available:
            return None
        skill = min(available, key=lambda k: (k in completed, skills[k]))
        initial = skills[skill]
        # Improve by a quarter of the gap, or maintain the benchmark.
        target = min(100, initial + max(1, round((100-initial)/4)))
        done = 0
        for index, row in enumerate(laps[start:], start):
            grade = scores(row, ref)[skill]
            if grade is None:
                continue
            done = done + 1 if grade >= target else 0
            if done == 3:
                break
        if done < 3:
            return dict(skill=skill, baseline=initial, target=target, unit='%', lower=False,
                        passes=3, done=done, completed=completed)
        completed.append(skill)
        start = index + 1
        if all(k in completed for k in available):
            completed.clear()
