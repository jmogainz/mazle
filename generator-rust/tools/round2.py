"""Join native search logs, Node parity and independent short-path counts."""
import argparse
import csv
import json
from pathlib import Path
import re
import sys

from audit import metrics
from rivals import inspect


def rows(file, log, wasm):
    text = log.read_text()
    for row in json.loads(file.read_text()):
        seed = re.escape(row['seed'])
        timing = re.findall(rf'^{seed} ([0-9.]+) ms batch 0$', text, re.M)
        waves = re.findall(rf'\[{seed}\] search wave (\d+)/3 qualified=(true|false) ranking=(\d+)', text)
        assert len(timing) == 1 and waves and len(waves) == int(waves[-1][0])
        passes = int(waves[-1][1] == 'true')
        assert passes or len(waves) == 3
        best = max(int(v) for i, ok, v in waves if ok == waves[-1][1])
        data = inspect(row)
        if passes:
            assert data['disjoint'] >= 40 and data['lookalikes'] >= 5
            assert min(data['openings'], data['finishes']) >= 2
        assert data['crossings'] >= 3 and (data['reversals'] or data['repeats'])
        stats = metrics(row['puzzle'])
        data.update(forward_wins=round(stats['forwardBeam%'] * .32),
                    reverse_wins=round(stats['reverseBeam%'] * .32),
                    two_ended_wins=round(stats['twoEnded%'] * .32),
                    easiest=stats['bestPolicy'])
        data['wins_of_112'] = sum(data[key] for key in
            ('forward_wins', 'reverse_wins', 'two_ended_wins', 'hunt_wins_of_16'))
        yield dict(seed=row['seed'], native_ms=timing[0],
                   wasm_node_ms=wasm[row['seed']] if wasm else '',
                   waves=len(waves), qualified=passes, ranking=best, **{
                       k: v for k, v in data.items() if k != 'seed'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('pack', 'pack_log', 'parity_log', 'evaluation', 'evaluation_log'):
        parser.add_argument(arg, type=Path)
    parser.add_argument('--challenge', type=Path, help='write the selected twelve including solutions')
    parser.add_argument('--extra-parity', type=Path, help='timings from checking additional challenge seeds')
    args = parser.parse_args()
    text = args.parity_log.read_text()
    wasm = dict(re.findall(r'^(\S+) ([0-9.]+) ms$', text, re.M))
    assert f'All {len(wasm)} puzzles match.' in text
    pack = list(rows(args.pack, args.pack_log, wasm))
    assert len(pack) == len(wasm)
    records = pack + list(rows(args.evaluation, args.evaluation_log, None))
    # Deliberate playtest selection AFTER generation. Keep both complete
    # consecutive series in the CSV for unbiased generator comparisons.
    selected = sorted(records, key=lambda r: (r['wins_of_112'], -r['qualified'],
                                             -r['easiest'], -r['lookalikes'], r['seed']))[:12]
    ids = [r['seed'] for r in selected]
    if args.challenge:
        puzzles = {r['seed']: r for f in (args.pack, args.evaluation)
                   for r in json.loads(f.read_text())}
        args.challenge.write_text(json.dumps([puzzles[k] for k in ids],
                                             separators=(',', ':')) + '\n')
    extra = {}
    if args.extra_parity:
        text = args.extra_parity.read_text()
        extra = dict(re.findall(r'^(\S+) ([0-9.]+) ms$', text, re.M))
        assert f'All {len(extra)} puzzles match.' in text and set(extra) == set(ids) - set(wasm)
    for r in records:
        seed = r['seed']
        r['challenge'] = ids.index(seed) + 1 if seed in ids else ''
        if seed in extra:
            r['wasm_node_ms'] = extra[seed]
    writer = csv.DictWriter(sys.stdout, fieldnames=records[0], lineterminator='\n')
    writer.writeheader()
    writer.writerows(records)


if __name__ == '__main__':
    main()
