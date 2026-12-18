import { ensureDbSchema, getDbPool } from './db';
import { env } from './env';

export type AnalyticsMode = 'classic' | 'trail';

export function isAnalyticsMode(value: unknown): value is AnalyticsMode {
  return value === 'classic' || value === 'trail';
}

export type AnalyticsSubject = {
  date: string; // YYYY-MM-DD (NY date string)
  playerId: string; // guest cookie UUID
  userId: string | null; // signed-in user UUID (nullable)
  mode?: AnalyticsMode; // defaults to 'classic' for old clients
};

function resolveMode(subject: AnalyticsSubject): AnalyticsMode {
  return subject.mode === 'trail' ? 'trail' : 'classic';
}

export async function recordAnalyticsStart(subject: AnalyticsSubject): Promise<boolean> {
  if (!env('DB_URL')) return false;
  await ensureDbSchema();
  const pool = getDbPool();
  const mode = resolveMode(subject);
  await pool.query(
    `insert into analytics_daily_plays (date, player_id, mode, user_id, started_at, viewed_at, updated_at)
     values ($1::date, $2::uuid, $3, $4::uuid, now(), now(), now())
     on conflict (date, player_id, mode) do update
       set started_at = coalesce(analytics_daily_plays.started_at, excluded.started_at),
           viewed_at = coalesce(analytics_daily_plays.viewed_at, excluded.viewed_at),
           user_id = coalesce(analytics_daily_plays.user_id, excluded.user_id),
           updated_at = now()`,
    [subject.date, subject.playerId, mode, subject.userId]
  );
  return true;
}

export async function recordAnalyticsFinish(
  subject: AnalyticsSubject,
  input: { completed: boolean; timeMs: number | null; attemptsUsed: number | null }
): Promise<boolean> {
  if (!env('DB_URL')) return false;
  await ensureDbSchema();
  const pool = getDbPool();
  const mode = resolveMode(subject);
  // analytics_daily_plays.time_ms still requires > 0 in the schema; trail 0ms runs store null.
  const timeMs = input.timeMs != null && input.timeMs > 0 ? input.timeMs : null;
  const attemptsUsed = mode === 'trail' ? null : input.attemptsUsed;
  await pool.query(
    `insert into analytics_daily_plays (date, player_id, mode, user_id, started_at, finished_at, completed, time_ms, attempts_used, viewed_at, updated_at)
     values ($1::date, $2::uuid, $3, $4::uuid, now(), now(), $5, $6, $7, now(), now())
     on conflict (date, player_id, mode) do update
       set started_at = coalesce(analytics_daily_plays.started_at, excluded.started_at),
           finished_at = coalesce(analytics_daily_plays.finished_at, excluded.finished_at),
           completed = coalesce(analytics_daily_plays.completed, excluded.completed),
           time_ms = coalesce(analytics_daily_plays.time_ms, excluded.time_ms),
           attempts_used = coalesce(analytics_daily_plays.attempts_used, excluded.attempts_used),
           viewed_at = coalesce(analytics_daily_plays.viewed_at, excluded.viewed_at),
           user_id = coalesce(analytics_daily_plays.user_id, excluded.user_id),
           updated_at = now()`,
    [subject.date, subject.playerId, mode, subject.userId, input.completed, timeMs, attemptsUsed]
  );
  return true;
}

export async function recordAnalyticsShare(
  subject: AnalyticsSubject,
  input: { kind: 'copy' | 'native' }
): Promise<boolean> {
  void input;
  if (!env('DB_URL')) return false;
  await ensureDbSchema();
  const pool = getDbPool();
  const mode = resolveMode(subject);
  await pool.query(
    `insert into analytics_daily_plays (date, player_id, mode, user_id, started_at, share_count, shared_at, viewed_at, updated_at)
     values ($1::date, $2::uuid, $3, $4::uuid, now(), 1, now(), now(), now())
     on conflict (date, player_id, mode) do update
       set started_at = coalesce(analytics_daily_plays.started_at, excluded.started_at),
           share_count = analytics_daily_plays.share_count + 1,
           shared_at = coalesce(analytics_daily_plays.shared_at, excluded.shared_at),
           viewed_at = coalesce(analytics_daily_plays.viewed_at, excluded.viewed_at),
           user_id = coalesce(analytics_daily_plays.user_id, excluded.user_id),
           updated_at = now()`,
    [subject.date, subject.playerId, mode, subject.userId]
  );
  return true;
}

export async function recordAnalyticsView(subject: AnalyticsSubject): Promise<boolean> {
  if (!env('DB_URL')) return false;
  await ensureDbSchema();
  const pool = getDbPool();
  const mode = resolveMode(subject);
  await pool.query(
    `insert into analytics_daily_plays (date, player_id, mode, user_id, viewed_at, updated_at)
     values ($1::date, $2::uuid, $3, $4::uuid, now(), now())
     on conflict (date, player_id, mode) do update
       set viewed_at = coalesce(analytics_daily_plays.viewed_at, excluded.viewed_at),
           user_id = coalesce(analytics_daily_plays.user_id, excluded.user_id),
           updated_at = now()`,
    [subject.date, subject.playerId, mode, subject.userId]
  );
  return true;
}
