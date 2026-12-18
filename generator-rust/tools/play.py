"""A local first-life planning test for exported boards. No network or saves."""
import argparse
import csv
import json
from pathlib import Path
import random
import sys
import time

from audit import check, step

HERE = Path(__file__).resolve().parent
KEYS = {'w': -15, 's': 15, 'a': -1, 'd': 1}
SYMBOLS = ('. ', '##', 'S ', 'G ', '  ', 'v ', '^ ', '< ', '> ', '@ ')
COLORS = (179, 236, 220, 71, 153, 250, 250, 250, 250, 207)


def render(board, pos):
    def square(tile):
        if sys.stdout.isatty():
            return f"\033[30;48;5;{COLORS[tile]}m{SYMBOLS[tile]}\033[0m"
        return SYMBOLS[tile]
    print('\n'.join(''.join(square(9 if i == pos else board[i])
                            for i in range(y, y+15)) for y in range(0, 225, 15)))


def play(row):
    tiles, _, path = check(row['puzzle'])
    pos = path[0]
    moves = 0
    trace = []
    start = time.monotonic()
    while moves < 10 and pos != path[-1]:
        render(tiles, pos)
        keys = input(f"{10-moves} left > ").strip().lower().replace(" ", "")
        if keys == "q":
            raise SystemExit
        if any(k not in KEYS for k in keys):
            print("Use W A S D, one move or a sequence.")
            continue
        submitted = round(time.monotonic() - start, 2)
        for k in keys:
            new = next(step(tiles, pos, KEYS[k]), pos)
            if new != pos:
                moves += 1
                pos = new
                trace.append((k, submitted))
            if moves == 10 or pos == path[-1]:
                break
    elapsed = time.monotonic() - start
    render(tiles, pos)
    won = pos == path[-1] and moves == 10
    print(f"{'Solved' if won else 'Life lost'} in {elapsed:.1f}s")
    # Report the first divergence only once the session is over.
    # Grouped keys have a shared submission time.
    return {"seed": row["seed"], "won": won, "seconds": round(elapsed, 2),
            "first_wrong": next((i for i, (key, _) in enumerate(trace, 1)
                                 if path[i] not in step(tiles, path[i-1], KEYS[key])), None),
            "valid_inputs": trace}


def load(path):
    with path.open() as stream:
        return json.load(stream)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--challenge', action='store_true', help='selected twelve from round two')
    parser.add_argument('--round2', action='store_true', help='play the new round-two pack')
    parser.add_argument('--start', type=int, default=1, help='first board number')
    parser.add_argument('--mix', action='store_true', help='mix in equally many controls, fixed order')
    parser.add_argument('--target', action='store_true', help='only boards that met all search preferences')
    args = parser.parse_args()
    root = HERE.parents[1]
    name = 'ASTRA_ROUND2' if args.round2 else 'ASTRA'
    if args.challenge and (args.round2 or args.target):
        parser.error('--challenge is a standalone set, use it without --round2 or --target')
    pack = load(root / ('ASTRA_ROUND2_CHALLENGE.json' if args.challenge else f'{name}_PLAYTEST.json'))
    if args.target:
        with (root / f'{name}_TIMINGS.csv').open() as stream:
            qualified = {r['seed'] for r in csv.DictReader(stream)
                         if (r['qualified'] == '1' if args.round2
                             else int(r['best_search_score'] or 0) >= 25_000)}
        pack = [row for row in pack if row['seed'] in qualified]
    if args.mix:
        new = args.round2 or args.challenge
        shuffle = random.Random(7351 if new else 4037)
        controls = load(root / 'ASTRA_PLAYTEST.json' if new else HERE / 'full-filter.json')
        pack += shuffle.sample(controls, len(pack))
        shuffle.shuffle(pack)
    if not 1 <= args.start <= len(pack):
        parser.error("start outside pack")
    print("First life only. W A S D to move. Q to stop. Type a move or a sequence, then Enter.")
    print("@ player   S start   G goal   ## wall   . ground   blank ice   arrows permit entry")
    print("The clock starts on reveal. Blocked moves are free. Finish in exactly ten.")
    results = []
    try:
        for i in range(args.start-1, len(pack)):
            if input(f"Board {i+1}/{len(pack)}   Enter to reveal or Q to stop > ").lower() == 'q':
                break
            results.append(play(pack[i]))
    except (KeyboardInterrupt, EOFError):
        print()
    finally:
        if results:
            print(json.dumps(results))


if __name__ == "__main__":
    main()
