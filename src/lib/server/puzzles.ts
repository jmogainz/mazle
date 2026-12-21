import type { PuzzleData } from '@/game/types';
import path from 'path';
import { spawn } from 'child_process';
import { ensureDbSchema, getDbPool } from './db';
import { env } from './env';
import { getKvRedis } from './redis';

function isDevPuzzleEnv(): boolean {
  const value = process.env.NEXT_PUBLIC_ENV;
  return value === 'dev' || value === 'dev-test';
}

async function generateDevPuzzle(date: string): Promise<void> {
  const root = process.cwd();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/seed-dev-puzzles.mjs'), '--worker', date], {
      cwd: root,
      env: process.env,
      stdio: 'ignore',
    });
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Dev puzzle generation timed out'));
    }, 120_000);
    child.on('error', (error: Error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('exit', (code: number | null) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(`Dev puzzle generator exited ${code}`));
    });
  });
}

const GENERATOR_URL = env('GENERATOR_URL') || env('NEXT_PUBLIC_GENERATOR_URL') || 'http://localhost:8080';

export async function getPuzzleFromKv(date: string): Promise<PuzzleData | null> {
  const redis = getKvRedis();
  if (!redis) return null;
  return (await redis.get<PuzzleData>(`puzzle:${date}`)) ?? null;
}

export async function persistPuzzle(date: string, seed: string, puzzle: PuzzleData): Promise<void> {
  const redis = getKvRedis();
  if (redis) {
    await redis.set(`puzzle:${date}`, puzzle, { nx: true });
  }

  await ensureDbSchema();
  const pool = getDbPool();
  await pool.query(
    `insert into daily_puzzles (date, seed, puzzle_blob)
     values ($1::date, $2, $3::jsonb)
     on conflict do nothing`,
    [date, seed, JSON.stringify(puzzle)]
  );
}

export async function generatePuzzleFromBackend(seed: string, timeoutMs = 120_000): Promise<PuzzleData> {
  const url = `${GENERATOR_URL}/api/generate/${encodeURIComponent(seed)}?parallel=true`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Generator error: ${response.status} ${response.statusText}`);
  }
  const data = await response.json();
  if (!data?.puzzle) {
    throw new Error('Generator response missing puzzle');
  }
  return data.puzzle as PuzzleData;
}

const RESULT_VERIFY_GENERATOR_TIMEOUT_MS = 15_000;

function coerceExpectedPar(value: unknown): number | null {
  const par = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(par) || !Number.isInteger(par) || par < 1 || par > 100) return null;
  return par;
}

/**
 * Authoritative par (optimalMoves) for a daily puzzle date, used to validate
 * client-reported trail results. Order: KV cache -> daily_puzzles DB row ->
 * deterministic generator fetch (short timeout). Returns null if unresolvable
 * so callers can fail closed.
 */
export async function getExpectedParForDate(date: string): Promise<number | null> {
  // 1) KV puzzle cache
  try {
    const puzzle = await getPuzzleFromKv(date);
    const par = coerceExpectedPar((puzzle as Partial<PuzzleData> | null)?.optimalMoves);
    if (par != null) return par;
  } catch {
    // fall through
  }

  // 2) Durable daily_puzzles row
  try {
    if (env('DB_URL')) {
      await ensureDbSchema();
      const pool = getDbPool();
      const res = await pool.query<{ par: string | null }>(
        `select puzzle_blob->>'optimalMoves' as par
         from daily_puzzles
         where date=$1::date
         limit 1`,
        [date]
      );
      const par = coerceExpectedPar(res.rows[0]?.par);
      if (par != null) return par;
    }
  } catch {
    // fall through
  }

  // 3) Deterministic generator fallback (seed = date)
  try {
    const seed = date;
    const puzzle = await generatePuzzleFromBackend(seed, RESULT_VERIFY_GENERATOR_TIMEOUT_MS);
    const par = coerceExpectedPar((puzzle as Partial<PuzzleData>).optimalMoves);
    if (par != null) {
      persistPuzzle(date, seed, puzzle).catch(() => null);
      return par;
    }
  } catch {
    // unresolvable
  }

  return null;
}
// Keep past boards stable even after the generator changes.
export async function getStoredPuzzle(date: string): Promise<PuzzleData | null> {
  const cached = await getPuzzleFromKv(date).catch(() => null);
  if (cached) return cached;
  const query = async () => {
    const result = await getDbPool().query<{ puzzle_blob: PuzzleData }>(
      'select puzzle_blob from daily_puzzles where date=$1::date', [date]
    );
    return result.rows[0]?.puzzle_blob ?? null;
  };
  let puzzle = await query();
  if (!puzzle && isDevPuzzleEnv()) {
    await generateDevPuzzle(date).catch(() => null);
    puzzle = await query();
  }
  return puzzle;
}

export async function storedArchiveDates(dates: string[]): Promise<Set<string>> {
  if (!dates.length) return new Set();
  if (isDevPuzzleEnv()) return new Set(dates);
  const result = await getDbPool().query<{ day: string }>(
    "select to_char(date,'YYYY-MM-DD') as day from daily_puzzles where date = any($1::date[])", [dates]
  );
  const available = new Set(result.rows.map(row => row.day));
  const missing = dates.filter(date => !available.has(date));
  const redis = getKvRedis();
  if (redis && missing.length) {
    const pipeline = redis.pipeline();
    for (const date of missing) pipeline.exists('puzzle:' + date);
    const exists = await pipeline.exec<number[]>();
    missing.forEach((date, index) => { if (exists[index]) available.add(date); });
  }
  return available;
}
