import type { Redis } from '@upstash/redis';
import { getDailySeed, getNewYorkDateString, getPuzzleNumberFromNyDateString } from '@/game/puzzleGenerator';
import type { PuzzleData } from '@/game/types';
import { addDays } from '@/lib/date';

type DailyCache = Pick<Redis, 'exists' | 'set'>;

/** Fill missing New York calendar dates, persisting each result before starting the next search. */
export async function fillDailyCache(
  redis: DailyCache,
  generate: (seed: string) => Promise<PuzzleData>,
  now = new Date(),
) {
  const today = getNewYorkDateString(now);
  const results = [];

  // Also generate today's puzzle if it doesn't exist (safety net)
  for (const offset of [0, 1, 2]) {
    const date = addDays(today, offset);
    const key = `puzzle:${date}`;
    const puzzleNumber = getPuzzleNumberFromNyDateString(date);
    try {
      if (await redis.exists(key)) {
        results.push({ date, puzzleNumber, status: 'exists' });
        continue;
      }

      const seed = getDailySeed(new Date(`${date}T12:00:00Z`));
      const puzzle = await generate(seed);
      const stored = await redis.set(key, puzzle, { nx: true });
      results.push({ date, puzzleNumber, status: stored ? 'generated' : 'exists' });
    } catch (error) {
      console.error(`[cron/generate] Failed to prepare ${date}`, error);
      results.push({ date, puzzleNumber, status: 'generation_failed' });
    }
  }

  return { success: results.every(result => result.status !== 'generation_failed'), results };
}
