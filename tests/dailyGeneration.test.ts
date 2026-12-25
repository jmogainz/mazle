import assert from 'node:assert/strict';
import test from 'node:test';
import type { PuzzleData } from '../src/game/types';
import { fillDailyCache } from '../src/lib/server/dailyGeneration';
import { generateDailyWasm } from '../src/lib/server/dailyWasm';
import { generateIce } from '../src/wasm/generator/mazle_generator';

const now = new Date('2026-03-08T04:30:00Z');
const puzzle: PuzzleData = {
  width: 2, height: 1, start: { x: 0, y: 0 }, goal: { x: 1, y: 0 }, tiles: [[2, 3]], optimalMoves: 1,
};

test('fills only missing NY dates across daylight saving time and skips repeat runs', async () => {
  const keys = new Set(['puzzle:2026-03-07']);
  const seeds: string[] = [];
  const redis: Parameters<typeof fillDailyCache>[0] = {
    exists: async key => Number(keys.has(key)),
    set: async (key, value, options) => {
      assert.deepEqual(options, { nx: true });
      assert.equal(value, puzzle);
      keys.add(key);
      return 'OK' as const;
    },
  };
  const generate = async (seed: string) => {
    seeds.push(seed);
    return puzzle;
  };
  assert.equal((await fillDailyCache(redis, generate, now)).success, true);
  const repeat = await fillDailyCache(redis, generate, now);
  assert.deepEqual(seeds, ['2026-03-08', '2026-03-09']);
  assert.deepEqual(repeat.results.map(r => r.status), ['exists', 'exists', 'exists']);
});

test('preserves a racing browser write and continues after a failed search', async () => {
  const report = await fillDailyCache({
    exists: async () => 0,
    set: async (key, _, options) => {
      assert.deepEqual(options, { nx: true });
      return key === 'puzzle:2026-03-07' ? null : 'OK' as const;
    },
  }, async seed => {
    if (seed === '2026-03-08') throw new Error('simulated search failure');
    return puzzle;
  }, now);
  assert.equal(report.success, false);
  assert.deepEqual(report.results.map(r => r.status), ['exists', 'generation_failed', 'generated']);
});

test('cron search matches the browser single-worker fallback for the same daily seed', async () => {
  const seed = '2026-12-27';
  const generated = await generateDailyWasm(seed);
  assert.equal(generated.optimalMoves, 10);
  assert.deepEqual(generated, generateIce(seed));
});
