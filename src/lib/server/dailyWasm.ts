import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { PuzzleData } from '@/game/types';
import { generateParallel, initSync, runSearchJob } from '@/wasm/generator/mazle_generator';

/** Run the browser worker's search jobs in stream order, yielding between CPU-bound jobs. */
async function dispatch(jobs: Uint8Array[]): Promise<Uint8Array[]> {
  const results: Uint8Array[] = [];
  for (const job of jobs) {
    await setImmediate();
    results.push(runSearchJob(job));
  }
  return results;
}

/** Use the same WASM binary, batch zero and search coordinator as browser daily generation. */
export async function generateDailyWasm(seed: string): Promise<PuzzleData> {
  const binary = await readFile(join(process.cwd(), 'src/wasm/generator/mazle_generator_bg.wasm'));
  initSync({ module: binary });
  return generateParallel(seed, 0, dispatch);
}
