import asyncio, math, time


def sample(i):
    lap = i // 1800 + 1
    a = math.tau * (i % 1800) / 1800
    slow = max(0, math.cos(a * 2))
    return dict(
        seq=i,
        lap=lap,
        total=12,
        car=0,
        state="running",
        speed=round(170 - 80 * slow, 1),
        pos=[180 * math.cos(a), 0, 140 * math.sin(a)],
        rpm=round(7200 - 2300 * slow),
        gas=0 if math.sin(2 * a) < 0 and slow > 0.05 else 90,
        brake=70 if math.sin(2 * a) < 0 and slow > 0.05 else 0,
        gear="3" if slow > 0.5 else "5",
        last=30000 if lap > 1 else 0,
        fuel=max(0, 50 - i / 600),
        capacity=70,
        tyres=[76, 77, 78, 79],
    )


async def simulate(race):
    i = 0
    start = time.monotonic()
    while True:
        race.receive(sample(i), time.monotonic())
        i += 1
        await asyncio.sleep(max(0, start + i / 60 - time.monotonic()))
