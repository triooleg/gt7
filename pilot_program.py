"""Reconstruct three-pass targets from comparable history, including across restarts."""
from pilot_profile import benchmark, middle, profile, scores


def plan(skills, completed):
    """Assign the largest current deficit first. Rebuild the queue at graduation."""
    available = [k for k, value in skills.items() if value is not None and k not in completed]
    ranked = sorted(available, key=skills.get)
    return [dict(skill=key, baseline=skills[key],
                 target=min(100, skills[key]+max(1, round((100-skills[key])/4))))
            for key in ranked]


def program(laps):
    if len(laps) < 3:
        return None
    completed = []
    start = 3
    while start <= len(laps):
        baseline = laps[start-3:start]
        ref = benchmark(baseline)
        skills = profile(baseline, ref)['skills']
        queue = plan(skills, completed)
        if not queue:
            completed.clear()
            queue = plan(skills, completed)
        if not queue:
            return None
        skill = queue[0]['skill']
        target = queue[0]['target']
        done = 0
        ceiling = round(ref['typical_ms']*1.01)
        for index, row in enumerate(laps[start:], start):
            # Faster, repeatable laps are allowed to move the pace forward.
            center = min(ref['typical_ms'], middle(laps[index-2:index+1], 'ms'))
            grade = scores(row, dict(ref, typical_ms=center))[skill]
            done = done + 1 if grade is not None and grade >= target and row['ms'] <= ceiling else 0
            if done == 3:
                break
        if done < 3:
            # Refresh the preview with recent evidence without moving the
            # goalposts of an exercise that is already in progress.
            preview = plan(profile(laps[-3:])['skills'], completed+[skill])
            return dict(**queue[0], unit='%', lower=False, passes=3, done=done,
                        max_ms=ceiling, completed=completed, next=preview[:2])
        completed.append(skill)
        start = index + 1
