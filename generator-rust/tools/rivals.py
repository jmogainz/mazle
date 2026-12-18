"""Verify short routes in an exported pack using independent Python movement.

Print per-board counts as CSV. --show SEED reveals the solution and the
eleven-input routes matching the round-two physical signature for that board.
"""
import argparse
import csv
import json
from pathlib import Path
import random
import sys

from audit import bfs, check, distance, graph, reverse, step

KEYS = {-15: 'U', 15: 'D', -1: 'L', 1: 'R'}


def direction(p, q):
    return (1 if q > p else -1) * (1 if p // 15 == q // 15 else 15)


def profile(path):
    horizontal, vertical = set(), set()
    keys, returns = [], []
    for p, q in zip(path, path[1:]):
        d = direction(p, q)
        if keys and d == -keys[-1]:
            returns.append(q)
        keys.append(d)
        ray = horizontal if abs(d) == 1 else vertical
        ray.update(range(p + d, q, d))
    return ''.join(KEYS[d] for d in keys), horizontal & vertical, returns


def eleven(edges, path, remaining):
    # Enumerate all completions, discarding a prefix only if it cannot
    # possibly finish in time. No use of the generator's layer rule.
    def walk(prefix):
        p = prefix[-1]
        if p == path[-1]:
            if len(prefix) == 12:
                yield prefix
            else:
                assert prefix == path
            return
        for q in edges[p]:
            if len(prefix) + remaining[q] <= 11:
                yield from walk(prefix + [q])

    yield from walk([path[0]])


def hunt(tiles, edges, path, remaining):
    """A solver designed after freezing selection. It knows to seek
    self-crossings and rebounds. Keep five competing prefixes at a time.
    Allow optimistic braking to rule out impossibilities, no loops or
    direct shortcuts, free recognition at two moves. 16 tie/weight trials.
    """
    goal = path[-1]
    easy = graph(tiles, True)
    lb = bfs(reverse(easy, easy), goal)[0]
    rng = random.Random(3091)

    def trial(weight):
        front = [[path[0]]]
        for depth in range(1, 9):
            ranked = []
            for plan in front:
                forbidden = set(plan)
                for a in plan[:-1]:
                    forbidden.update(edges[a])
                for q in edges[plan[-1]]:
                    if q in forbidden or lb[q] + depth > 10:
                        continue
                    if remaining[q] <= 2:
                        if depth + remaining[q] == 10:
                            return True
                        continue
                    extended = plan + [q]
                    _, crosses, returns = profile(extended)
                    bait = 2 * min(len(crosses), 3) + 3 * bool(returns) + (tiles[q] >= 5)
                    rank = 2 * lb[q] + distance(q, goal) / 2 - weight * bait
                    ranked.append((rank + rng.random() * 5, extended))
            front = [p for _, p in sorted(ranked)[:5]]
        return False

    return sum(trial(factor) for factor in [1, 2] * 8)


def inspect(row, show=False):
    t, edges, path = check(row['puzzle'])
    start, goal = path[0], path[-1]
    remaining, _ = bfs(reverse(edges, edges), goal)
    keys, crosses, returns = profile(path)
    if show:
        print(row['seed'], 'ten', keys, 'crossings', sorted((p % 15, p // 15) for p in crosses))
    routes = list(eleven(edges, path, remaining))
    rivals = [p for p in routes if set(p[1:-1]).isdisjoint(path)]
    copies, brakes = [], set()
    for p in rivals:
        seq, points, stops = profile(p)
        if stops and len(points) >= 3:
            copies.append(seq)
            brakes.update(stops)
            if show:
                print('eleven', seq, 'stops', [(v % 15, v // 15) for v in p])
    # A general eleven may take a two-leg detour replacing one winning
    # slide. Only disjoint elevens, like the ten, cannot do that.
    for p in [path] + rivals:
        for a, b, c in zip(p, p[1:], p[2:]):
            if direction(a, b) == -direction(b, c):
                assert t[a] >= 5 and t[c] == 4 and distance(a, c) == 1
                assert c in step(t, b, direction(b, c))
    return dict(seed=row['seed'], crossings=len(crosses), reversals=len(returns),
                repeats=sum(x == y for x, y in zip(keys, keys[1:])),
                travel=sum(distance(p, q) for p, q in zip(path, path[1:])),
                eleven=len(routes), disjoint=len(rivals), lookalikes=len(copies),
                openings=len({s[0] for s in copies}), finishes=len({s[-1] for s in copies}),
                distinct_brakes=len(brakes), prefixes4=len({s[:4] for s in copies}),
                suffixes4=len({s[-4:] for s in copies}), hunt_wins_of_16=hunt(t, edges, path, remaining))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files', nargs='+', type=Path)
    parser.add_argument('--show')
    args = parser.parse_args()
    seen, writer = set(), None
    for file in args.files:
        for row in json.loads(file.read_text()):
            if args.show and row['seed'] != args.show:
                continue
            tiles = tuple(sum(row['puzzle']['tiles'], []))
            assert tiles not in seen, 'duplicate layout'
            seen.add(tiles)
            data = inspect(row, bool(args.show))
            if not args.show:
                if writer is None:
                    writer = csv.DictWriter(sys.stdout, fieldnames=data, lineterminator='\n')
                    writer.writeheader()
                writer.writerow(data)
    if not seen:
        parser.error('no matching boards')


if __name__ == '__main__':
    main()
