"""Check a pack independently of Rust. Only uses the Python standard library."""
import collections
import heapq
import json
import random
import statistics
import sys

DIR = (-15, 15, -1, 1)
ENTRY = {5: 15, 6: -15, 7: -1, 8: 1}


def idx(p):
    assert 0 < p["x"] < 14 and 0 < p["y"] < 14
    return 15 * p["y"] + p["x"]


def step(tiles, p, d, relaxed=False):
    """All destinations of one move. Relaxation also permits braking early."""
    q = p
    while True:
        t = tiles[q + d]
        if t == 1 or ENTRY.get(t, d) != d:
            if q != p and not relaxed:
                yield q
            return
        q += d
        if relaxed or t != 4:
            yield q
        if t != 4:
            return


def graph(tiles, relaxed=False):
    return {i: [v for d in DIR for v in step(tiles, i, d, relaxed)]
            for i, t in enumerate(tiles) if t != 1}


def reverse(edges, domain):
    back = {p: [] for p in domain}
    for p in domain:
        for q in edges[p]:
            if q in back:
                back[q].append(p)
    return back


def bfs(edges, start, terminal=None):
    dist = {start: 0}
    ways = collections.Counter({start: 1})
    queue = [start]
    for p in queue:
        if p == terminal:
            continue
        for q in edges[p]:
            if q not in dist:
                dist[q] = dist[p] + 1
                queue.append(q)
            if dist[q] == dist[p] + 1:
                ways[q] += ways[p]
    return dist, ways


def check(puzzle):
    rows = puzzle["tiles"]
    assert puzzle["width"] == puzzle["height"] == len(rows) == 15
    assert all(len(r) == 15 for r in rows)
    tiles = sum(rows, [])
    assert all(t in range(9) for t in tiles)
    assert all(t == 1 for i, t in enumerate(tiles) if i % 15 in (0, 14) or i // 15 in (0, 14))
    s, g = idx(puzzle["start"]), idx(puzzle["goal"])
    assert tiles[s] == 2 and tiles[g] == 3 and tiles.count(2) == tiles.count(3) == 1
    edges = graph(tiles)
    f, ways = bfs(edges, s)
    assert f[g] == puzzle["optimalMoves"] == 10 and ways[g] == 1
    assert f.keys() <= bfs(reverse(edges, edges), g)[0].keys()
    path = list(map(idx, puzzle["solutionPath"]))
    assert len(path) == 11 and path[0] == s and path[-1] == g
    assert all(q in edges[p] for p, q in zip(path, path[1:]))
    return tiles, edges, path


def distance(a, b):
    return abs(a // 15 - b // 15) + abs(a % 15 - b % 15)


def probes(edges, source, target, lower, exact, mode, rng):
    """Depth-first plan trials before finding the unique ten. Count expansions.
    Assume perfect recall of the cheapest visit, free recognition of the final
    two moves, and an optimistic bound on moves allowing arbitrary ice stops.
    """
    best = {}

    def visit(p, depth):
        if depth + lower[p] > 10 or depth >= best.get(p, 11):
            return False, 0
        if exact[p] <= 2:
            return depth + exact[p] == 10, 0
        best[p] = depth
        work = 1
        for q in order[p]:
            win, cost = visit(q, depth + 1)
            work += cost
            if win:
                return True, work
        return False, work

    def key(p, q):
        weight = {"near": distance(q, target), "far": -distance(q, target),
                  "long": -distance(p, q), "short": distance(p, q),
                  "brake": lower[q], "random": 0}[mode]
        return weight, rng.random()

    order = {p: sorted(edges[p], key=lambda q: key(p, q)) for p in exact}
    success, cost = visit(source, 0)
    assert success
    return cost


def alternatives(edges, start, lower, exact):
    """Count surviving prefixes, allowing free finish recognition at two.
    No duplicate states on a plan or direct shortcuts from any ancestor.
    Different plans can still merge. Full search without global recall.
    """
    def count(p, remaining, excluded):
        if lower[p] > remaining or exact[p] <= 2:
            return 0
        blocked = excluded.union(edges[p], [p])
        return 1 + sum(count(q, remaining-1, blocked) for q in edges[p] if q not in excluded)
    return count(start, 10, set())


def beam(edges, start, target, lower, exact, rng, width=5):
    """Plan a layer at a time. Rank by the best attainable next move,
    with optimistic braking, distance and a small random tie break."""
    frontier = [start]
    seen = {start}
    for depth in range(1, 9):
        choices = {q for p in frontier for q in edges[p]
                   if q not in seen and depth + lower[q] <= 10}
        if any(depth + exact[q] == 10 and exact[q] <= 2 for q in choices):
            return True
        choices = sorted(q for q in choices if exact[q] > 2)
        if not choices:
            break

        def key(p):
            options = [4*lower[q] + distance(q, target) for q in edges[p] if q not in seen]
            return (min(options, default=100) + lower[p] + rng.random() * 4)

        frontier = sorted(choices, key=key)[:width]
        seen.update(frontier)
    return False


def meet(edges, back, s, g, rng):
    """Alternate from both ends. Retain five stops at each depth, favoring
    short gaps and alignment to the opposite frontier. No braking heuristic.
    """
    fronts = [[s], [g]]
    seen = [{s}, {g}]
    for i in range(10):
        side = i % 2
        other = fronts[1-side]
        graph_dir = (edges, back)[side]
        options = {q for p in fronts[side] for q in graph_dir[p] if q not in seen[side]}
        if options.intersection(other):
            return True
        if not options:
            return False

        def key(p):
            gap = min(distance(p, q) + 3 * (p//15 != q//15 and p%15 != q%15) for q in other)
            return gap + rng.random() * 3

        fronts[side] = sorted(sorted(options), key=key)[:5]
        seen[side].update(fronts[side])
    return False


def astar(edges, start, target, lower, exact):
    """Perfect memory and global best-first ordering. Use the two-step
    endgame table for free and never expand a known over-budget state.
    """
    queue = [(0, 0, 0, start)]
    best = {start: 0}
    work = 0
    while queue:
        total, h, _, p = heapq.heappop(queue)
        depth = total - h
        if depth != best[p]:
            continue
        if exact[p] <= 2:
            assert depth + exact[p] == 10
            return work
        work += 1
        for q in edges[p]:
            bound = exact[q] if exact[q] <= 2 else max(3, lower[q])
            if depth + 1 + bound <= 10 and depth + 1 < best.get(q, 11):
                best[q] = depth + 1
                heapq.heappush(queue, (depth + 1 + bound, bound, distance(q, target), q))
    raise AssertionError('no solution')


def guess_odds(edges, path, lower, exact):
    """Reciprocal of winning probability with uniform choices among
    locally plausible actions, a two-step endgame, and no backtracking."""
    excluded = set()
    denominator = 1
    for depth, p in enumerate(path[:-2]):
        if exact[p] <= 2:
            break
        candidates = [q for q in edges[p] if q not in excluded
                      and lower[q] + depth + 1 <= 10
                      and (exact[q] > 2 or exact[q] + depth + 1 == 10)]
        assert path[depth+1] in candidates
        denominator *= len(candidates)
        excluded.update([p, *edges[p]])
    return denominator


def metrics(puzzle):
    tiles, edges, path = check(puzzle)
    s, g = path[0], path[-1]
    f, _ = bfs(edges, s, g)
    back = reverse(edges, f)
    r, ways = bfs(back, g)
    # A player who knows every reachable stopping square gets to ignore all others.
    cuts = [sum(f[p] < k for p in f) + sum(r[p] < 10-k for p in r) for k in range(11)]
    out = dict(stops=len(f), start4=sum(x <= 4 for x in f.values()),
               goal4=sum(x <= 4 for x in r.values()), split=min(cuts),
               oneOff=sum(f[p] + r[p] == 11 for p in f),
               elevenRoutes=sum(ways[q] for p, q0 in zip(path,path[1:])
                                for q in edges[p] if q != q0 and r[q] == r[p]),
               openings=sum(r[p] <= 10 for p in edges[s]),
               finishes=len({(p > g, p//15 == g//15) for p in back[g] if f[p] <= 10}),
               span=sum(distance(a, b) for a, b in zip(path, path[1:])),
               walls=tiles.count(1)-56, ground=tiles.count(0), ledges=sum(t >= 5 for t in tiles))
    easy = graph(tiles, True)
    rng = random.Random(307)
    scores = []
    global_cost = []
    duel = random.Random(1303)
    out['twoEnded%'] = sum(meet(edges, back, s, g, duel) for _ in range(32)) * 100 / 32
    for graph_dir, source, target, lb, dist, name in [
            (edges, s, g, bfs(reverse(easy, easy), g)[0], r, 'forward'),
            (back, g, s, bfs(easy, s)[0], f, 'reverse')]:
        global_cost.append(astar(graph_dir, source, target, lb, dist))
        if name == 'forward':
            out['guessOdds'] = guess_odds(edges, path, lb, dist)
        samples = []
        for mode in ('near', 'far', 'short', 'long', 'brake', 'random'):
            trials = [probes(graph_dir, source, target, lb, dist, mode, rng) for _ in range(8)]
            samples.extend(trials)
            scores.append(statistics.median(trials))
        out[name] = statistics.median(samples)
        out[name+'Plans'] = alternatives(graph_dir, source, lb, dist)
        beams = random.Random(713)
        out[name+'Beam%'] = 100 * sum(beam(graph_dir, source, target, lb, dist, beams)
                                      for _ in range(32)) / 32
    out['bestAstar'] = min(global_cost)
    out['bestPolicy'] = min(scores)
    out['medianPolicy'] = statistics.median(scores)
    return out


def audit(filename):
    with open(filename) as stream:
        pack = json.load(stream)
    assert pack and len({x["seed"] for x in pack}) == len(pack)
    assert len({str(x["puzzle"]["tiles"]) for x in pack}) == len(pack)
    results = [metrics(x["puzzle"]) for x in pack]
    print(filename, len(results), "verified")
    print("metric             min    median       max      mean")
    for k in results[0]:
        v = [row[k] for row in results]
        print(f"{k:15} {min(v):7.2f} {statistics.median(v):9.2f} {max(v):9.2f} {statistics.mean(v):9.2f}")


if __name__ == '__main__':
    for filename in sys.argv[1:]:
        audit(filename)
