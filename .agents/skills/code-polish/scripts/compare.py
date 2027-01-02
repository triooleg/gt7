"""Read paired positive elapsed times from CSV on stdin. No dependencies."""
import csv
import math
import statistics as stats
import sys
from collections import defaultdict


def compare(stream):
    rows = csv.DictReader(stream, strict=True)
    if rows.fieldnames != ['scenario', 'before_ms', 'after_ms']:
        raise ValueError('Expected scenario,before_ms,after_ms')
    cases = defaultdict(list)
    for row in rows:
        name = row['scenario'].strip()
        a, b = float(row['before_ms']), float(row['after_ms'])
        if (None in row or not name or a <= 0 or b <= 0
                or not all(math.isfinite(t) and t > 0 for t in (a/b, b/a))):
            raise ValueError(f'Invalid measurement on line {rows.line_num}')
        cases[name].append((a,b))
    if not cases:
        raise ValueError('No measurements')
    for name, pairs in cases.items():
        old, new = zip(*pairs)
        a, b = stats.median(old), stats.median(new)
        gains = [100*(1-y/x) for x,y in pairs]
        n = len(pairs)
        print(f'{name!r} n={n} median_ms={a:.6g} -> {b:.6g} saved_ms={a-b:.6g} '
              f'time_reduction={100*(1-b/a):+.2f}% speedup={a/b:.4g}x '
              f'paired_reduction_range=[{min(gains):+.2f}%,{max(gains):+.2f}%] '
              f'faster_pairs={sum(g>0 for g in gains)}/{n}')
        if n < 10 or min(gains) <= 0 <= max(gains):
            print('Check sample size or mixed results before claiming improvement.')


if __name__ == '__main__':
    try:
        compare(sys.stdin)
    except (ValueError, TypeError, csv.Error) as error:
        sys.exit(f'Invalid CSV: {error}')
