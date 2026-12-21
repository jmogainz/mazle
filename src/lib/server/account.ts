import { addDays } from '@/lib/date';
import { isArchiveDate } from '@/lib/archive';
import { getNewYorkDateString, LAUNCH_DATE_NY } from '@/game/puzzleGenerator';
import { RECENT_PUZZLE_DAYS } from '@/constants';
import { ensureDbSchema, getDbPool } from './db';
import { getGuestProfile } from './guestStore';
import { getExpectedParForDate } from './puzzles';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ArchiveViewMode = 'calendar' | 'list';

export type UserProfile = {
  characterId: string;
  skinId: string;
};

export type UserSettings = {
  theme: ThemePreference;
  leaderboardAutoSubmit: boolean;
  archiveViewMode: ArchiveViewMode;
};

export type ResultMode = 'classic' | 'trail';

export function isResultMode(value: unknown): value is ResultMode {
  return value === 'classic' || value === 'trail';
}

export type UserStats = {
  mode: ResultMode;
  playedStreak: number;
  winStreak: number;
  maxPlayedStreak: number;
  totalPlayed: number;
  totalWins: number;
  avgSolveTimeMs: number | null;
  avgMoveCount: number | null;
  cleanParCount: number;
  goldCount: number;
  silverCount: number;
  bronzeCount: number;
};

type AttemptPosition = { x: number; y: number };
export type AttemptPayload = {
  moveCount: number;
  correctMoves?: number | null;
  deviationIndex?: number | null;
  failedAt?: AttemptPosition | null;
  path?: AttemptPosition[];
};

export type FirstScoreSnapshot = {
  completed: boolean;
  timeMs: number | null;
  attemptsUsed?: number | null;
  moveCount?: number | null;
  par?: number | null;
  cleanPar?: boolean | null;
};

export type RecordedResult = {
  date: string;
  mode: ResultMode;
  completed: boolean;
  timeMs: number | null;
  moveCount: number | null;
  par: number | null;
  cleanPar: boolean | null;
  attemptsUsed: number | null;
  attemptScores: number[] | null;
  attempts: AttemptPayload[] | null;
  isRecent: boolean;
  firstResult?: FirstScoreSnapshot | null;
};

export const TRAIL_MAX_ACTIVE_TIME_MS = 6 * 60 * 60 * 1000;
export const TRAIL_MAX_MOVES = 100_000;
export const TRAIL_MAX_PAR = 100;
// Low plausibility bound for a real daily run (cannot reject human play; blocks 0/tiny forgery).
export const TRAIL_MIN_ACTIVE_TIME_MS = 1000;

const MAX_ATTEMPTS = 5;
const MAX_PATH = 512;

const ENTITLEMENT_SKIN_ROYAL = 'skin_royal';
const ENTITLEMENT_SKIN_OBSIDIAN = 'skin_obsidian';
const ENTITLEMENT_SKIN_PENGUIN = 'skin_penguin';

const DEV_SEED_WIN_STREAK = 20;

function isDevSeedEnv(): boolean {
  const env = process.env.NEXT_PUBLIC_ENV;
  return env === 'dev' || env === 'dev-test';
}

function shouldSeedDevForProvider(provider?: string | null): boolean {
  return isDevSeedEnv() && provider === 'apple';
}

async function maybeSeedDevWinStreak(
  userId: string,
  pool: ReturnType<typeof getDbPool>,
  provider?: string | null
): Promise<void> {
  if (!shouldSeedDevForProvider(provider)) return;

  // Check if already seeded (at least 10 classic results exist)
  const checkRes = await pool.query<{ count: string }>(
    "select count(*)::text as count from daily_results where user_id=$1 and mode='classic'",
    [userId]
  );
  if (Number(checkRes.rows[0]?.count ?? '0') >= 10) return;

  const target = DEV_SEED_WIN_STREAK;
  const today = getNewYorkDateString();
  const rows: Array<{ date: string; completed: boolean; time_ms: number; attempts_used: number }> = [];

  for (let i = 0; i < target; i += 1) {
    const date = addDays(today, -(i + 1));
    if (date < LAUNCH_DATE_NY) break;
    rows.push({
      date,
      completed: true,
      time_ms: 60_000 + i * 1000,
      attempts_used: 1,
    });
  }

  if (rows.length === 0) return;

  const payload = JSON.stringify(rows);
  await pool.query(
    `insert into daily_results (user_id, date, completed, time_ms, attempts_used, mode)
     select $1::uuid, r.date::date, r.completed, r.time_ms, r.attempts_used, 'classic'
     from jsonb_to_recordset($2::jsonb) as r(
       date text,
       completed boolean,
       time_ms integer,
       attempts_used integer
     )
     on conflict (user_id, date, mode) do update
       set completed = (daily_results.completed or excluded.completed),
           time_ms = coalesce(daily_results.time_ms, excluded.time_ms),
           attempts_used = coalesce(daily_results.attempts_used, excluded.attempts_used)`,
    [userId, payload]
  );
}

async function maybeSeedDevPodiums(
  userId: string,
  pool: ReturnType<typeof getDbPool>,
  provider?: string | null
): Promise<void> {
  if (!shouldSeedDevForProvider(provider)) return;

  const countRes = await pool.query<{ count: string }>(
    'select count(*)::text as count from leaderboard_podium where user_id=$1',
    [userId]
  );
  const existing = Number(countRes.rows[0]?.count ?? '0');
  const missing = 10 - existing;
  if (missing <= 0) return;

  const metaRes = await pool.query<{ display_name: string | null; character_id: string | null; skin_id: string | null }>(
    `select u.display_name, p.character_id, p.skin_id
     from users u
     left join user_profiles p on p.user_id = u.id
     where u.id=$1`,
    [userId]
  );
  const row = metaRes.rows[0];
  const displayName = row?.display_name ?? 'Player';
  const characterId = row?.character_id ?? 'default';
  const skinId = row?.skin_id ?? 'default';

  const seedDaysRaw = Number(process.env.DEV_SEED_DAYS ?? 30);
  const seedDays = Number.isFinite(seedDaysRaw) ? Math.max(1, Math.min(365, Math.floor(seedDaysRaw))) : 30;
  const today = getNewYorkDateString();
  const startOffset = seedDays + 10;

  let inserted = 0;
  const maxAttempts = Math.max(200, missing * 40);
  for (let i = 0; i < maxAttempts && inserted < missing; i += 1) {
    const date = addDays(today, -(startOffset + i));
    const timeMs = 45_000 + (i % 120) * 1000;
    const attemptsUsed = 1 + (i % 5);
    const res = await pool.query(
      `insert into leaderboard_podium
         (date, rank, user_id, time_ms, attempts_used, display_name_at_time, character_id_at_time, skin_id_at_time)
       values ($1::date, 1, $2::uuid, $3, $4, $5, $6, $7)
       on conflict do nothing`,
      [date, userId, timeMs, attemptsUsed, displayName, characterId, skinId]
    );
    if ((res.rowCount ?? 0) > 0) inserted += 1;
  }
}

export async function maybeGrantRoyalSkin(userId: string, playedStreak: number): Promise<void> {
  if (playedStreak < 20) return;

  await ensureDbSchema();
  const pool = getDbPool();

  // Already unlocked? (fast path)
  const existing = await pool.query('select 1 from entitlements where user_id=$1 and key=$2 limit 1', [userId, ENTITLEMENT_SKIN_ROYAL]);
  if ((existing.rowCount ?? 0) > 0) return;

  await pool.query(
    `insert into entitlements (user_id, key, source)
     values ($1, $2, $3)
     on conflict do nothing`,
    [userId, ENTITLEMENT_SKIN_ROYAL, 'streak_20_play']
  );
}

export async function maybeGrantObsidianSkin(userId: string, totalPodiums: number): Promise<void> {
  if (totalPodiums < 10) return;

  await ensureDbSchema();
  const pool = getDbPool();

  // Already unlocked? (fast path)
  const existing = await pool.query('select 1 from entitlements where user_id=$1 and key=$2 limit 1', [userId, ENTITLEMENT_SKIN_OBSIDIAN]);
  if ((existing.rowCount ?? 0) > 0) return;

  await pool.query(
    `insert into entitlements (user_id, key, source)
     values ($1, $2, $3)
     on conflict do nothing`,
    [userId, ENTITLEMENT_SKIN_OBSIDIAN, 'podium_10']
  );
}

export async function maybeGrantPenguinSkin(userId: string, winStreak: number): Promise<void> {
  if (winStreak < 20) return;

  await ensureDbSchema();
  const pool = getDbPool();

  // Already unlocked? (fast path)
  const existing = await pool.query('select 1 from entitlements where user_id=$1 and key=$2 limit 1', [userId, ENTITLEMENT_SKIN_PENGUIN]);
  if ((existing.rowCount ?? 0) > 0) return;

  await pool.query(
    `insert into entitlements (user_id, key, source)
     values ($1, $2, $3)
     on conflict do nothing`,
      [userId, ENTITLEMENT_SKIN_PENGUIN, 'win_streak_20']
  );
}

function isValidNyDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function isTodayOrYesterdayNyDate(dateStr: string): boolean {
  if (!isValidNyDateString(dateStr)) return false;
  const today = getNewYorkDateString();
  const yesterday = addDays(today, -1);
  return dateStr === today || dateStr === yesterday;
}

export function isRecentNyDate(dateStr: string): boolean {
  if (!isValidNyDateString(dateStr)) return false;
  if (dateStr < LAUNCH_DATE_NY) return false;
  const today = getNewYorkDateString();
  if (dateStr >= today) return false;
  const recentStart = addDays(today, -RECENT_PUZZLE_DAYS);
  return dateStr >= recentStart;
}

export function coerceThemePreference(value: unknown): ThemePreference | null {
  if (value === 'system' || value === 'light' || value === 'dark') return value;
  return null;
}

export function coerceArchiveViewMode(value: unknown): ArchiveViewMode | null {
  if (value === 'calendar' || value === 'list') return value;
  return null;
}

function isUndefinedColumnError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === '42703';
}

export async function ensureUserProfile(userId: string): Promise<UserProfile> {
  await ensureDbSchema();
  const pool = getDbPool();
  await pool.query('insert into user_profiles (user_id) values ($1) on conflict do nothing', [userId]);
  const res = await pool.query<{ character_id: string; skin_id: string }>(
    'select character_id, skin_id from user_profiles where user_id=$1',
    [userId]
  );
  const row = res.rows[0];
  return {
    characterId: row?.character_id ?? 'default',
    skinId: row?.skin_id ?? 'default',
  };
}

export async function ensureUserSettings(
  userId: string,
  defaults?: Partial<{ theme: ThemePreference; leaderboardAutoSubmit: boolean; archiveViewMode: ArchiveViewMode }>
): Promise<UserSettings> {
  await ensureDbSchema();
  const pool = getDbPool();
  const initTheme = defaults?.theme ?? 'light';
  const initAutoSubmit = defaults?.leaderboardAutoSubmit ?? true;
  const initArchiveViewMode = defaults?.archiveViewMode ?? 'calendar';
  try {
    await pool.query(
      'insert into user_settings (user_id, theme, leaderboard_auto_submit, archive_view_mode) values ($1, $2, $3, $4) on conflict do nothing',
      [userId, initTheme, initAutoSubmit, initArchiveViewMode]
    );
    const res = await pool.query<{ theme: string; leaderboard_auto_submit: boolean; archive_view_mode: string | null }>(
      'select theme, leaderboard_auto_submit, archive_view_mode from user_settings where user_id=$1',
      [userId]
    );
    const row = res.rows[0];
    return {
      theme: coerceThemePreference(row?.theme) ?? 'light',
      leaderboardAutoSubmit: row?.leaderboard_auto_submit ?? true,
      archiveViewMode: coerceArchiveViewMode(row?.archive_view_mode) ?? 'calendar',
    };
  } catch (err) {
    if (!isUndefinedColumnError(err)) throw err;
    await pool.query(
      'insert into user_settings (user_id, theme, leaderboard_auto_submit) values ($1, $2, $3) on conflict do nothing',
      [userId, initTheme, initAutoSubmit]
    );
    const res = await pool.query<{ theme: string; leaderboard_auto_submit: boolean }>(
      'select theme, leaderboard_auto_submit from user_settings where user_id=$1',
      [userId]
    );
    const row = res.rows[0];
    return {
      theme: coerceThemePreference(row?.theme) ?? 'light',
      leaderboardAutoSubmit: row?.leaderboard_auto_submit ?? true,
      archiveViewMode: 'calendar',
    };
  }
}

export async function updateUserSettings(
  userId: string,
  patch: Partial<{ theme: ThemePreference; leaderboardAutoSubmit: boolean; archiveViewMode: ArchiveViewMode }>
): Promise<UserSettings> {
  await ensureDbSchema();
  const pool = getDbPool();
  await pool.query('insert into user_settings (user_id) values ($1) on conflict do nothing', [userId]);

  if (patch.theme != null || patch.leaderboardAutoSubmit != null || patch.archiveViewMode != null) {
    try {
      await pool.query(
        `update user_settings
         set theme=coalesce($2, theme),
             leaderboard_auto_submit=coalesce($3, leaderboard_auto_submit),
             archive_view_mode=coalesce($4, archive_view_mode),
             updated_at=now()
         where user_id=$1`,
        [userId, patch.theme ?? null, patch.leaderboardAutoSubmit ?? null, patch.archiveViewMode ?? null]
      );
    } catch (err) {
      if (!isUndefinedColumnError(err)) throw err;
      if (patch.theme != null || patch.leaderboardAutoSubmit != null) {
        await pool.query(
          `update user_settings
           set theme=coalesce($2, theme),
               leaderboard_auto_submit=coalesce($3, leaderboard_auto_submit),
               updated_at=now()
           where user_id=$1`,
          [userId, patch.theme ?? null, patch.leaderboardAutoSubmit ?? null]
        );
      }
    }
  }

  return ensureUserSettings(userId);
}

export async function updateUserProfile(
  userId: string,
  patch: Partial<UserProfile>
): Promise<UserProfile> {
  await ensureDbSchema();
  const pool = getDbPool();
  await pool.query('insert into user_profiles (user_id) values ($1) on conflict do nothing', [userId]);

  if (patch.characterId != null || patch.skinId != null) {
    await pool.query(
      `update user_profiles
       set character_id=coalesce($2, character_id),
           skin_id=coalesce($3, skin_id),
           updated_at=now()
       where user_id=$1`,
      [userId, patch.characterId ?? null, patch.skinId ?? null]
    );
  }

  return ensureUserProfile(userId);
}

type TrailPayloadValidation =
  | { ok: true; timeMs: number; moveCount: number; par: number; cleanPar: boolean }
  | { ok: false; code: string; message: string };

export function parseTrailResultPayload(input: {
  completed?: unknown;
  timeMs?: unknown;
  activeTimeMs?: unknown;
  moveCount?: unknown;
  par?: unknown;
  optimalMoves?: unknown;
}): TrailPayloadValidation {
  if (input.completed !== true) {
    return { ok: false, code: 'INVALID_COMPLETED', message: 'completed must be true for this result.' };
  }
  const rawTime = input.timeMs !== undefined && input.timeMs !== null ? input.timeMs : input.activeTimeMs;
  if (
    typeof rawTime !== 'number' ||
    !Number.isFinite(rawTime) ||
    !Number.isInteger(rawTime) ||
    rawTime < TRAIL_MIN_ACTIVE_TIME_MS ||
    rawTime > TRAIL_MAX_ACTIVE_TIME_MS
  ) {
    return { ok: false, code: 'INVALID_TIME', message: 'timeMs must be a valid duration.' };
  }
  if (
    typeof input.moveCount !== 'number' ||
    !Number.isFinite(input.moveCount) ||
    !Number.isInteger(input.moveCount) ||
    input.moveCount < 1 ||
    input.moveCount > TRAIL_MAX_MOVES
  ) {
    return { ok: false, code: 'INVALID_MOVES', message: 'moveCount must be an integer between 1 and 100000.' };
  }
  const rawPar = input.par !== undefined && input.par !== null ? input.par : input.optimalMoves;
  if (
    typeof rawPar !== 'number' ||
    !Number.isFinite(rawPar) ||
    !Number.isInteger(rawPar) ||
    rawPar < 1 ||
    rawPar > TRAIL_MAX_PAR
  ) {
    return { ok: false, code: 'INVALID_PAR', message: 'par must be an integer between 1 and 100.' };
  }
  if (input.moveCount < rawPar) {
    return { ok: false, code: 'IMPLAUSIBLE_RESULT', message: 'Move count cannot be below par.' };
  }
  return {
    ok: true,
    timeMs: rawTime,
    moveCount: input.moveCount,
    par: rawPar,
    cleanPar: input.moveCount === rawPar,
  };
}

async function assertTrailMatchesPuzzle(
  date: string,
  parsed: { par: number; moveCount: number }
): Promise<void> {
  const expectedPar = await getExpectedParForDate(date);
  if (expectedPar == null) {
    throw new Error('PAR_UNAVAILABLE');
  }
  if (parsed.par !== expectedPar) {
    throw new Error('INVALID_PAR');
  }
  if (parsed.moveCount < expectedPar) {
    throw new Error('IMPLAUSIBLE_RESULT');
  }
}

function hasGenuineRowEvidence(row: {
  mode: string;
  completed: boolean;
  time_ms: number | null;
  attempts_used: number | null;
  attempt_scores?: unknown;
  attempts_json?: unknown;
  move_count: number | null;
}): boolean {
  if (row.mode === 'trail') {
    return row.completed === true && typeof row.move_count === 'number' && row.move_count > 0;
  }
  if (row.completed === true) return true;
  if (typeof row.attempts_used === 'number' && row.attempts_used > 0) return true;
  if (typeof row.time_ms === 'number' && row.time_ms > 0) return true;
  if ((coerceAttemptScores(row.attempt_scores)?.length ?? 0) > 0) return true;
  if ((coerceAttempts(row.attempts_json)?.length ?? 0) > 0) return true;
  return false;
}

function coerceFirstResult(value: unknown, mode: ResultMode): FirstScoreSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.completed !== 'boolean') return null;
  const toNum = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
  const snap: FirstScoreSnapshot = {
    completed: raw.completed,
    timeMs: toNum(raw.timeMs),
    attemptsUsed: toNum(raw.attemptsUsed),
    moveCount: toNum(raw.moveCount),
    par: toNum(raw.par),
    cleanPar: typeof raw.cleanPar === 'boolean' ? raw.cleanPar : null,
  };
  if (mode === 'trail') {
    return snap.completed === true && (snap.moveCount ?? 0) > 0 ? snap : null;
  }
  if (snap.completed === true || (snap.attemptsUsed ?? 0) > 0 || (snap.timeMs ?? 0) > 0) {
    return snap;
  }
  return null;
}

function buildFirstResultFromRow(row: {
  mode: string;
  completed: boolean;
  time_ms: number | null;
  attempts_used: number | null;
  attempt_scores?: unknown;
  attempts_json?: unknown;
  move_count: number | null;
  par: number | null;
  clean_par: boolean | null;
}): FirstScoreSnapshot | null {
  if (!hasGenuineRowEvidence(row)) return null;
  const isTrail = row.mode === 'trail';
  return {
    completed: isTrail ? true : row.completed,
    timeMs: row.time_ms,
    attemptsUsed: isTrail ? null : row.attempts_used,
    moveCount: isTrail ? row.move_count : null,
    par: isTrail ? row.par : null,
    cleanPar: isTrail
      ? (row.clean_par ?? (row.move_count != null && row.par != null ? row.move_count === row.par : null))
      : null,
  };
}

function mapRecordedResult(row: {
  date: string;
  mode: string;
  completed: boolean;
  time_ms: number | null;
  attempts_used: number | null;
  attempt_scores: unknown;
  attempts_json: unknown;
  move_count: number | null;
  par: number | null;
  clean_par: boolean | null;
  is_recent: boolean;
  first_result?: unknown;
}): RecordedResult {
  const mode: ResultMode = row.mode === 'trail' ? 'trail' : 'classic';
  return {
    date: row.date,
    mode,
    completed: row.completed,
    timeMs: row.time_ms,
    moveCount: mode === 'trail' ? row.move_count : (row.move_count ?? null),
    par: mode === 'trail' ? row.par : (row.par ?? null),
    cleanPar: mode === 'trail' ? (row.clean_par ?? (row.move_count != null && row.par != null ? row.move_count === row.par : null)) : (row.clean_par ?? null),
    attemptsUsed: row.attempts_used,
    attemptScores: coerceAttemptScores(row.attempt_scores),
    attempts: coerceAttempts(row.attempts_json),
    isRecent: !!row.is_recent,
    firstResult: coerceFirstResult(row.first_result, mode) ?? buildFirstResultFromRow(row),
  };
}

const RESULT_SELECT_COLUMNS = `to_char(date, 'YYYY-MM-DD') as date, mode, completed, time_ms, attempts_used, attempt_scores, attempts_json, move_count, par, clean_par, is_recent`;
const RESULT_SELECT_COLUMNS_WITH_FIRST = `${RESULT_SELECT_COLUMNS}, first_result`;

async function selectRecordedResult(
  pool: ReturnType<typeof getDbPool>,
  whereSql: string,
  params: unknown[]
): Promise<RecordedResult | null> {
  try {
    const res = await pool.query<Parameters<typeof mapRecordedResult>[0]>(
      `select ${RESULT_SELECT_COLUMNS_WITH_FIRST} from daily_results ${whereSql}`,
      params
    );
    const row = res.rows[0];
    return row ? mapRecordedResult(row) : null;
  } catch (err) {
    if (!isUndefinedColumnError(err)) throw err;
    const res = await pool.query<Parameters<typeof mapRecordedResult>[0]>(
      `select ${RESULT_SELECT_COLUMNS} from daily_results ${whereSql}`,
      params
    );
    const row = res.rows[0];
    return row ? mapRecordedResult(row) : null;
  }
}

export async function recordDailyResult(
  userId: string,
  input: {
    date: string;
    mode?: ResultMode;
    completed: boolean;
    timeMs: number | null;
    activeTimeMs?: number | null;
    moveCount?: number | null;
    par?: number | null;
    optimalMoves?: number | null;
    attemptsUsed: number | null;
    attemptScores?: number[] | null;
    attempts?: AttemptPayload[] | null;
  }
): Promise<{ created: boolean; result: RecordedResult }> {
  if (!isTodayOrYesterdayNyDate(input.date)) {
    throw new Error('DATE_NOT_ALLOWED');
  }

  const mode: ResultMode = input.mode ?? 'classic';
  await ensureDbSchema();
  const pool = getDbPool();

  if (mode === 'trail') {
    const parsed = parseTrailResultPayload(input);
    if (!parsed.ok) {
      throw new Error(parsed.code);
    }
    await assertTrailMatchesPuzzle(input.date, parsed);
    const insertRes = await pool.query<{ inserted: boolean }>(
      `insert into daily_results
         (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode, move_count, par, clean_par)
       values ($1, $2::date, true, $3, null, null, null, false, 'trail', $4, $5, $6)
       on conflict (user_id, date, mode) do nothing
       returning true as inserted`,
      [userId, input.date, parsed.timeMs, parsed.moveCount, parsed.par, parsed.cleanPar]
    );
    const created = (insertRes.rowCount ?? 0) > 0;

    if (created) {
      computeUserStats(userId, undefined, 'trail').then((s) => maybeGrantRoyalSkin(userId, s.playedStreak)).catch(() => null);
    }

    const res = await pool.query<Parameters<typeof mapRecordedResult>[0]>(
      `select ${RESULT_SELECT_COLUMNS}
       from daily_results
       where user_id=$1 and date=$2::date and mode='trail'`,
      [userId, input.date]
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error('RESULT_NOT_FOUND');
    }
    return { created, result: mapRecordedResult(row) };
  }

  const attemptScores = coerceAttemptScores(input.attemptScores);
  const normalizedAttempts = coerceAttempts(input.attempts);
  const derivedScores = attemptScores ?? (normalizedAttempts ? deriveAttemptScores(normalizedAttempts) : null);
  const attemptScoresPayload = derivedScores ? JSON.stringify(derivedScores) : null;
  const attemptsPayload = normalizedAttempts ? JSON.stringify(normalizedAttempts) : null;
  const insertRes = await pool.query<{ inserted: boolean }>(
    `insert into daily_results (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode)
     values ($1, $2::date, $3, $4, $5, $6::jsonb, $7::jsonb, false, 'classic')
     on conflict (user_id, date, mode) do update
       set attempt_scores = coalesce(daily_results.attempt_scores, excluded.attempt_scores),
           attempts_json = coalesce(daily_results.attempts_json, excluded.attempts_json),
           time_ms = coalesce(daily_results.time_ms, excluded.time_ms),
           attempts_used = coalesce(daily_results.attempts_used, excluded.attempts_used)
     returning (xmax = 0) as inserted`,
    [userId, input.date, input.completed, input.timeMs, input.attemptsUsed, attemptScoresPayload, attemptsPayload]
  );

  const created = insertRes.rows[0]?.inserted ?? false;

  if (created) {
    // Best-effort: unlock cosmetics without blocking gameplay if it fails.
    computeUserStats(userId, undefined, 'classic').then((s) => maybeGrantRoyalSkin(userId, s.playedStreak)).catch(() => null);
  }

  const res = await pool.query<Parameters<typeof mapRecordedResult>[0]>(
    `select ${RESULT_SELECT_COLUMNS}
     from daily_results
     where user_id=$1 and date=$2::date and mode='classic'`,
    [userId, input.date]
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error('RESULT_NOT_FOUND');
  }

  return { created, result: mapRecordedResult(row) };
}

export async function recordRecentResult(
  userId: string,
  input: {
    date: string;
    mode?: ResultMode;
    completed: boolean;
    timeMs: number | null;
    activeTimeMs?: number | null;
    moveCount?: number | null;
    par?: number | null;
    optimalMoves?: number | null;
    attemptsUsed: number | null;
    attemptScores?: number[] | null;
    attempts?: AttemptPayload[] | null;
  }
): Promise<{ created: boolean; result: RecordedResult }> {
  if (!isRecentNyDate(input.date)) {
    throw new Error('DATE_NOT_ALLOWED');
  }

  const mode: ResultMode = input.mode ?? 'classic';
  await ensureDbSchema();
  const pool = getDbPool();

  if (mode === 'trail') {
    const parsed = parseTrailResultPayload(input);
    if (!parsed.ok) {
      throw new Error(parsed.code);
    }
    await assertTrailMatchesPuzzle(input.date, parsed);
    const insertRes = await pool.query<{ inserted: boolean }>(
      `insert into daily_results
         (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode, move_count, par, clean_par)
       values ($1, $2::date, true, $3, null, null, null, true, 'trail', $4, $5, $6)
       on conflict (user_id, date, mode) do nothing
       returning true as inserted`,
      [userId, input.date, parsed.timeMs, parsed.moveCount, parsed.par, parsed.cleanPar]
    );
    const created = (insertRes.rowCount ?? 0) > 0;
    const res = await pool.query<Parameters<typeof mapRecordedResult>[0]>(
      `select ${RESULT_SELECT_COLUMNS}
       from daily_results
       where user_id=$1 and date=$2::date and mode='trail'`,
      [userId, input.date]
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error('RESULT_NOT_FOUND');
    }
    return { created, result: mapRecordedResult(row) };
  }

  const attemptScores = coerceAttemptScores(input.attemptScores);
  const normalizedAttempts = coerceAttempts(input.attempts);
  const derivedScores = attemptScores ?? (normalizedAttempts ? deriveAttemptScores(normalizedAttempts) : null);
  const attemptScoresPayload = derivedScores ? JSON.stringify(derivedScores) : null;
  const attemptsPayload = normalizedAttempts ? JSON.stringify(normalizedAttempts) : null;

  const insertRes = await pool.query<{ inserted: boolean }>(
    `insert into daily_results (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode)
     values ($1, $2::date, $3, $4, $5, $6::jsonb, $7::jsonb, true, 'classic')
     on conflict (user_id, date, mode) do update
       set is_recent = true,
           attempt_scores = coalesce(daily_results.attempt_scores, excluded.attempt_scores),
           attempts_json = coalesce(daily_results.attempts_json, excluded.attempts_json),
           time_ms = coalesce(daily_results.time_ms, excluded.time_ms),
           attempts_used = coalesce(daily_results.attempts_used, excluded.attempts_used)
     returning (xmax = 0) as inserted`,
    [userId, input.date, input.completed, input.timeMs, input.attemptsUsed, attemptScoresPayload, attemptsPayload]
  );

  const created = insertRes.rows[0]?.inserted ?? false;
  const res = await pool.query<Parameters<typeof mapRecordedResult>[0]>(
    `select ${RESULT_SELECT_COLUMNS}
     from daily_results
     where user_id=$1 and date=$2::date and mode='classic'`,
    [userId, input.date]
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error('RESULT_NOT_FOUND');
  }

  return { created, result: mapRecordedResult(row) };
}

export async function recordArchiveBestResult(
  userId: string,
  input: {
    date: string;
    mode?: ResultMode;
    completed?: boolean;
    timeMs: number | null;
    activeTimeMs?: number | null;
    moveCount?: number | null;
    par?: number | null;
    optimalMoves?: number | null;
    attemptsUsed?: number | null;
    attemptScores?: number[] | null;
    attempts?: AttemptPayload[] | null;
  }
): Promise<{ created: boolean; result: RecordedResult }> {
  const today = getNewYorkDateString();
  if (!isArchiveDate(input.date) || input.date < LAUNCH_DATE_NY || input.date >= today) {
    throw new Error('DATE_NOT_ALLOWED');
  }

  const mode: ResultMode = input.mode ?? 'classic';
  await ensureDbSchema();
  const pool = getDbPool();

  if (mode === 'trail') {
    const parsed = parseTrailResultPayload({ ...input, completed: true });
    if (!parsed.ok) {
      throw new Error(parsed.code);
    }
    await assertTrailMatchesPuzzle(input.date, parsed);

    const firstSnapshot: FirstScoreSnapshot = {
      completed: true,
      timeMs: parsed.timeMs,
      attemptsUsed: null,
      moveCount: parsed.moveCount,
      par: parsed.par,
      cleanPar: parsed.cleanPar,
    };
    const firstSnapshotJson = JSON.stringify(firstSnapshot);

    let created = false;
    try {
      const upsertRes = await pool.query<{ inserted: boolean }>(
        `insert into daily_results
           (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode, move_count, par, clean_par, first_result)
         values ($1, $2::date, true, $3, null, null, null, true, 'trail', $4, $5, $6, $7::jsonb)
         on conflict (user_id, date, mode) do update
           set first_result = coalesce(
                 daily_results.first_result,
                 jsonb_build_object(
                   'completed', daily_results.completed,
                   'timeMs', daily_results.time_ms,
                   'attemptsUsed', daily_results.attempts_used,
                   'moveCount', daily_results.move_count,
                   'par', daily_results.par,
                   'cleanPar', daily_results.clean_par
                 )
               ),
               move_count = excluded.move_count,
               time_ms = excluded.time_ms,
               clean_par = excluded.clean_par,
               par = excluded.par
           where daily_results.is_recent = true
             and (
               daily_results.move_count is null
               or excluded.move_count < daily_results.move_count
               or (
                 excluded.move_count = daily_results.move_count
                 and (daily_results.time_ms is null or excluded.time_ms < daily_results.time_ms)
               )
             )
         returning (xmax = 0) as inserted`,
        [userId, input.date, parsed.timeMs, parsed.moveCount, parsed.par, parsed.cleanPar, firstSnapshotJson]
      );
      created = upsertRes.rows[0]?.inserted ?? false;
    } catch (err) {
      if (!isUndefinedColumnError(err)) throw err;
      const upsertRes = await pool.query<{ inserted: boolean }>(
        `insert into daily_results
           (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode, move_count, par, clean_par)
         values ($1, $2::date, true, $3, null, null, null, true, 'trail', $4, $5, $6)
         on conflict (user_id, date, mode) do update
           set move_count = excluded.move_count,
               time_ms = excluded.time_ms,
               clean_par = excluded.clean_par,
               par = excluded.par
           where daily_results.is_recent = true
             and (
               daily_results.move_count is null
               or excluded.move_count < daily_results.move_count
               or (
                 excluded.move_count = daily_results.move_count
                 and (daily_results.time_ms is null or excluded.time_ms < daily_results.time_ms)
               )
             )
         returning (xmax = 0) as inserted`,
        [userId, input.date, parsed.timeMs, parsed.moveCount, parsed.par, parsed.cleanPar]
      );
      created = upsertRes.rows[0]?.inserted ?? false;
    }

    const recorded = await selectRecordedResult(
      pool,
      `where user_id=$1 and date=$2::date and mode='trail'`,
      [userId, input.date]
    );
    if (!recorded) {
      throw new Error('RESULT_NOT_FOUND');
    }
    return { created, result: recorded };
  }

  const completed = !!input.completed;
  const attemptScores = coerceAttemptScores(input.attemptScores);
  const normalizedAttempts = coerceAttempts(input.attempts);
  const derivedScores = attemptScores ?? (normalizedAttempts ? deriveAttemptScores(normalizedAttempts) : null);
  const attemptScoresPayload = derivedScores ? JSON.stringify(derivedScores) : null;
  const attemptsPayload = normalizedAttempts ? JSON.stringify(normalizedAttempts) : null;
  const firstSnapshot: FirstScoreSnapshot = {
    completed,
    timeMs: input.timeMs,
    attemptsUsed: input.attemptsUsed ?? null,
    moveCount: null,
    par: null,
    cleanPar: null,
  };
  const firstSnapshotJson = JSON.stringify(firstSnapshot);

  let created = false;
  try {
    const upsertRes = await pool.query<{ inserted: boolean }>(
      `insert into daily_results (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode, first_result)
       values ($1, $2::date, $3, $4, $5, $6::jsonb, $7::jsonb, true, 'classic', $8::jsonb)
       on conflict (user_id, date, mode) do update
         set first_result = coalesce(
               daily_results.first_result,
               case
                 when daily_results.completed = true
                   or (daily_results.attempts_used is not null and daily_results.attempts_used > 0)
                   or (daily_results.time_ms is not null and daily_results.time_ms > 0)
                 then jsonb_build_object(
                   'completed', daily_results.completed,
                   'timeMs', daily_results.time_ms,
                   'attemptsUsed', daily_results.attempts_used,
                   'moveCount', daily_results.move_count,
                   'par', daily_results.par,
                   'cleanPar', daily_results.clean_par
                 )
                 else excluded.first_result
               end
             ),
             completed = excluded.completed,
             time_ms = excluded.time_ms,
             attempts_used = excluded.attempts_used,
             attempt_scores = excluded.attempt_scores,
             attempts_json = excluded.attempts_json
         where daily_results.is_recent = true
           and (
             (daily_results.completed = false and daily_results.attempts_used is null and daily_results.time_ms is null)
             or (excluded.completed = true and daily_results.completed = false)
             or (
               excluded.completed = true
               and daily_results.completed = true
               and (
                 daily_results.attempts_used is null
                 or (
                   excluded.attempts_used is not null
                   and (
                     excluded.attempts_used < daily_results.attempts_used
                     or (
                       excluded.attempts_used = daily_results.attempts_used
                       and (
                         daily_results.time_ms is null
                         or (excluded.time_ms is not null and excluded.time_ms < daily_results.time_ms)
                       )
                     )
                   )
                 )
               )
             )
           )
       returning (xmax = 0) as inserted`,
      [userId, input.date, completed, input.timeMs, input.attemptsUsed ?? null, attemptScoresPayload, attemptsPayload, firstSnapshotJson]
    );
    created = upsertRes.rows[0]?.inserted ?? false;
  } catch (err) {
    if (!isUndefinedColumnError(err)) throw err;
    const upsertRes = await pool.query<{ inserted: boolean }>(
      `insert into daily_results (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode)
       values ($1, $2::date, $3, $4, $5, $6::jsonb, $7::jsonb, true, 'classic')
       on conflict (user_id, date, mode) do update
         set completed = excluded.completed,
             time_ms = excluded.time_ms,
             attempts_used = excluded.attempts_used,
             attempt_scores = excluded.attempt_scores,
             attempts_json = excluded.attempts_json
         where daily_results.is_recent = true
           and (
             (excluded.completed = true and daily_results.completed = false)
             or (
               excluded.completed = true
               and daily_results.completed = true
               and (
                 daily_results.attempts_used is null
                 or (
                   excluded.attempts_used is not null
                   and (
                     excluded.attempts_used < daily_results.attempts_used
                     or (
                       excluded.attempts_used = daily_results.attempts_used
                       and (
                         daily_results.time_ms is null
                         or (excluded.time_ms is not null and excluded.time_ms < daily_results.time_ms)
                       )
                     )
                   )
                 )
               )
             )
           )
       returning (xmax = 0) as inserted`,
      [userId, input.date, completed, input.timeMs, input.attemptsUsed ?? null, attemptScoresPayload, attemptsPayload]
    );
    created = upsertRes.rows[0]?.inserted ?? false;
  }

  const recorded = await selectRecordedResult(
    pool,
    `where user_id=$1 and date=$2::date and mode='classic'`,
    [userId, input.date]
  );
  if (!recorded) {
    throw new Error('RESULT_NOT_FOUND');
  }
  return { created, result: recorded };
}

export async function recordGuestDailyResult(
  guestId: string,
  input: {
    date: string;
    mode?: ResultMode;
    completed: boolean;
    timeMs: number | null;
    activeTimeMs?: number | null;
    moveCount?: number | null;
    par?: number | null;
    optimalMoves?: number | null;
    attemptsUsed: number | null;
    attemptScores?: number[] | null;
    attempts?: AttemptPayload[] | null;
  }
): Promise<{ created: boolean; result: RecordedResult }> {
  if (!isTodayOrYesterdayNyDate(input.date)) {
    throw new Error('DATE_NOT_ALLOWED');
  }

  const mode: ResultMode = input.mode ?? 'classic';

  // Best-effort refresh for the guest profile TTL; no guest stats are stored server-side.
  void getGuestProfile(guestId).catch(() => null);

  if (mode === 'trail') {
    const parsed = parseTrailResultPayload(input);
    if (!parsed.ok) {
      throw new Error(parsed.code);
    }
    return {
      created: false,
      result: {
        date: input.date,
        mode: 'trail',
        completed: true,
        timeMs: parsed.timeMs,
        moveCount: parsed.moveCount,
        par: parsed.par,
        cleanPar: parsed.cleanPar,
        attemptsUsed: null,
        attemptScores: null,
        attempts: null,
        isRecent: false,
      },
    };
  }

  const normalizedAttempts = coerceAttempts(input.attempts);
  const attemptScores = coerceAttemptScores(input.attemptScores);
  const derivedScores = attemptScores ?? (normalizedAttempts ? deriveAttemptScores(normalizedAttempts) : null);

  return {
    created: false,
    result: {
      date: input.date,
      mode: 'classic',
      completed: input.completed,
      timeMs: input.timeMs,
      moveCount: null,
      par: null,
      cleanPar: null,
      attemptsUsed: input.attemptsUsed,
      attemptScores: derivedScores ?? null,
      attempts: normalizedAttempts ?? null,
      isRecent: false,
    },
  };
}

export async function getDailyResultForUser(
  userId: string,
  date: string,
  mode: ResultMode = 'classic'
): Promise<RecordedResult | null> {
  await ensureDbSchema();
  const pool = getDbPool();
  const recorded = await selectRecordedResult(
    pool,
    `where user_id=$1 and date=$2::date and is_recent = false and mode=$3`,
    [userId, date, mode]
  );
  if (!recorded) return null;
  return { ...recorded, isRecent: false };
}

export async function getAllDailyResultsForUser(
  userId: string,
  mode: ResultMode | 'all' = 'all'
): Promise<Array<{
  date: string;
  mode: ResultMode;
  completed: boolean;
  timeMs: number | null;
  attemptsUsed: number | null;
  attemptScores: number[] | null;
  isRecent: boolean;
  moveCount: number | null;
  par: number | null;
  cleanPar: boolean | null;
  firstResult?: FirstScoreSnapshot | null;
}>> {
  await ensureDbSchema();
  const pool = getDbPool();
  const params: unknown[] = [userId];
  let modeClause = '';
  if (mode !== 'all') {
    params.push(mode);
    modeClause = ' and mode=$2';
  }
  let rows: Array<{
    date: string;
    mode: string;
    completed: boolean;
    time_ms: number | null;
    attempts_used: number | null;
    attempt_scores: unknown;
    is_recent: boolean;
    move_count: number | null;
    par: number | null;
    clean_par: boolean | null;
    first_result?: unknown;
  }>;
  try {
    const res = await pool.query<typeof rows[number]>(
      `select to_char(date, 'YYYY-MM-DD') as date, mode, completed, time_ms, attempts_used, attempt_scores, is_recent, move_count, par, clean_par, first_result
       from daily_results
       where user_id=$1${modeClause}
       order by date asc, mode asc`,
      params
    );
    rows = res.rows;
  } catch (err) {
    if (!isUndefinedColumnError(err)) throw err;
    const res = await pool.query<typeof rows[number]>(
      `select to_char(date, 'YYYY-MM-DD') as date, mode, completed, time_ms, attempts_used, attempt_scores, is_recent, move_count, par, clean_par
       from daily_results
       where user_id=$1${modeClause}
       order by date asc, mode asc`,
      params
    );
    rows = res.rows;
  }
  return rows.map((row) => {
    const rowMode: ResultMode = row.mode === 'trail' ? 'trail' : 'classic';
    return {
      date: row.date,
      mode: rowMode,
      completed: row.completed,
      timeMs: row.time_ms,
      attemptsUsed: row.attempts_used,
      attemptScores: coerceAttemptScores(row.attempt_scores),
      isRecent: !!row.is_recent,
      moveCount: row.move_count,
      par: row.par,
      cleanPar: row.clean_par,
      firstResult: coerceFirstResult(row.first_result, rowMode) ?? buildFirstResultFromRow(row),
    };
  });
}

export async function getDailyResultForGuest(
  guestId: string,
  date: string,
  mode: ResultMode = 'classic'
): Promise<RecordedResult | null> {
  void guestId;
  void date;
  void mode;
  return null;
}

export async function migrateGuestDailyResults(guestId: string, userId: string): Promise<void> {
  void guestId;
  void userId;
}

export async function importDailyResults(
  userId: string,
  history: Array<{
    date: string;
    mode?: string | null;
    completed: boolean;
    timeMs?: number | null;
    activeTimeMs?: number | null;
    moveCount?: number | null;
    par?: number | null;
    optimalMoves?: number | null;
    cleanPar?: boolean | null;
    attemptsUsed?: number | null;
    attemptScores?: number[] | null;
    attempts?: AttemptPayload[] | null;
    isRecent?: boolean | null;
  }>
): Promise<{ imported: number; skipped: number }> {
  await ensureDbSchema();
  const pool = getDbPool();

  const today = getNewYorkDateString();
  const yesterday = addDays(today, -1);
  let invalid = 0;

  const rows: Array<{
    date: string;
    mode: ResultMode;
    completed: boolean;
    time_ms: number | null;
    attempts_used: number | null;
    attempt_scores: number[] | null;
    attempts_json: AttemptPayload[] | null;
    is_recent: boolean;
    move_count: number | null;
    par: number | null;
    clean_par: boolean | null;
  }> = [];

  for (const h of history) {
    const rawMode = h.mode == null ? 'classic' : h.mode;
    if (!isResultMode(rawMode)) {
      invalid += 1;
      continue;
    }
    if (typeof h.date !== 'string' || !isValidNyDateString(h.date) || h.date < LAUNCH_DATE_NY || h.date > yesterday) {
      invalid += 1;
      continue;
    }
    const isRecent = h.isRecent ?? (!isTodayOrYesterdayNyDate(h.date) && isRecentNyDate(h.date));

    if (rawMode === 'trail') {
      const parsed = parseTrailResultPayload({
        completed: h.completed,
        timeMs: h.timeMs ?? undefined,
        activeTimeMs: h.activeTimeMs ?? undefined,
        moveCount: h.moveCount ?? undefined,
        par: h.par ?? undefined,
        optimalMoves: h.optimalMoves ?? undefined,
      });
      if (!parsed.ok) {
        invalid += 1;
        continue;
      }
      rows.push({
        date: h.date,
        mode: 'trail',
        completed: true,
        time_ms: parsed.timeMs,
        attempts_used: null,
        attempt_scores: null,
        attempts_json: null,
        is_recent: isRecent,
        move_count: parsed.moveCount,
        par: parsed.par,
        clean_par: parsed.cleanPar,
      });
      continue;
    }

    const timeMs = typeof h.timeMs === 'number' && Number.isFinite(h.timeMs) && h.timeMs > 0 ? Math.round(h.timeMs) : null;
    rows.push({
      date: h.date,
      mode: 'classic',
      completed: !!h.completed,
      time_ms: timeMs,
      attempts_used:
        typeof h.attemptsUsed === 'number' && Number.isFinite(h.attemptsUsed) && h.attemptsUsed >= 1 && h.attemptsUsed <= 5
          ? Math.round(h.attemptsUsed)
          : null,
      attempt_scores: coerceAttemptScores(h.attemptScores),
      attempts_json: coerceAttempts(h.attempts),
      is_recent: isRecent,
      move_count: null,
      par: null,
      clean_par: null,
    });
  }

  let imported = 0;
  if (rows.length > 0) {
    const payload = JSON.stringify(rows);
    const insertRes = await pool.query(
      `insert into daily_results
         (user_id, date, completed, time_ms, attempts_used, attempt_scores, attempts_json, is_recent, mode, move_count, par, clean_par)
       select $1::uuid, r.date, r.completed, r.time_ms, r.attempts_used, r.attempt_scores, r.attempts_json,
              coalesce(r.is_recent, false), r.mode, r.move_count, r.par, r.clean_par
       from jsonb_to_recordset($2::jsonb) as r(
         date date,
         mode text,
         completed boolean,
         time_ms integer,
         attempts_used integer,
         attempt_scores jsonb,
         attempts_json jsonb,
         is_recent boolean,
         move_count integer,
         par integer,
         clean_par boolean
       )
       on conflict (user_id, date, mode) do nothing`,
      [userId, payload]
    );
    imported = insertRes.rowCount ?? 0;
  }

  const skipped = invalid + (rows.length - imported);

  if (imported > 0) {
    computeUserStats(userId, undefined, 'classic').then((s) => maybeGrantRoyalSkin(userId, s.playedStreak)).catch(() => null);
  }
  return { imported, skipped };
}

export async function computeUserStats(
  userId: string,
  provider?: string | null,
  mode: ResultMode = 'classic'
): Promise<UserStats> {
  await ensureDbSchema();
  const pool = getDbPool();

  if (shouldSeedDevForProvider(provider) && mode === 'classic') {
    await maybeSeedDevWinStreak(userId, pool, provider).catch(() => null);
  }

  const totalsRes = await pool.query<{
    total_played: string;
    total_wins: string;
    avg_solve_time_ms: string | null;
    avg_move_count: string | null;
    clean_par_count: string;
  }>(
    `select
       count(*)::text as total_played,
       sum(case when completed then 1 else 0 end)::text as total_wins,
       avg(time_ms) filter (where completed)::text as avg_solve_time_ms,
       avg(move_count) filter (where completed and move_count is not null)::text as avg_move_count,
       count(*) filter (where clean_par is true)::text as clean_par_count
     from daily_results
     where user_id=$1 and mode=$2`,
    [userId, mode]
  );

  const totalPlayed = Number(totalsRes.rows[0]?.total_played ?? '0');
  const totalWins = Number(totalsRes.rows[0]?.total_wins ?? '0');
  const avgSolveTimeMsRaw = totalsRes.rows[0]?.avg_solve_time_ms;
  const avgSolveTimeMs = avgSolveTimeMsRaw != null ? Math.round(Number(avgSolveTimeMsRaw)) : null;
  const avgMoveCountRaw = totalsRes.rows[0]?.avg_move_count;
  const avgMoveCount = mode === 'trail' && avgMoveCountRaw != null ? Math.round(Number(avgMoveCountRaw)) : null;
  const cleanParCount = mode === 'trail' ? Number(totalsRes.rows[0]?.clean_par_count ?? '0') : 0;

  const recentRes = await pool.query<{ date: string; completed: boolean }>(
    `select to_char(date, 'YYYY-MM-DD') as date, completed
     from daily_results
     where user_id=$1 and is_recent = false and mode=$2
     order by date desc`,
    [userId, mode]
  );

  const rows = recentRes.rows;
  const datesDesc = rows.map((r) => r.date);
  const playedStreak = computePlayedStreak(datesDesc);
  const winStreak = computeWinStreak(rows.map((r) => ({ date: r.date, completed: r.completed })));
  const maxPlayedStreak = computeMaxPlayedStreak(datesDesc);

  if (shouldSeedDevForProvider(provider) && mode === 'classic') {
    await maybeSeedDevPodiums(userId, pool, provider).catch(() => null);
  }

  let goldCount = 0;
  let silverCount = 0;
  let bronzeCount = 0;
  if (mode === 'trail') {
    const { ensureTrailPodiumSchema } = await import('./trailLeaderboard');
    await ensureTrailPodiumSchema();
    const podiumRes = await pool.query<{
      gold_count: string;
      silver_count: string;
      bronze_count: string;
    }>(
      `select
         sum(case when rank = 1 then 1 else 0 end)::text as gold_count,
         sum(case when rank = 2 then 1 else 0 end)::text as silver_count,
         sum(case when rank = 3 then 1 else 0 end)::text as bronze_count
       from trail_leaderboard_podium
       where user_id=$1 and board='fastest'`,
      [userId]
    );
    goldCount = Number(podiumRes.rows[0]?.gold_count ?? '0');
    silverCount = Number(podiumRes.rows[0]?.silver_count ?? '0');
    bronzeCount = Number(podiumRes.rows[0]?.bronze_count ?? '0');
  } else {
    // Query podium counts from hall of fame snapshot (final positions, not submission-time ranks)
    const podiumRes = await pool.query<{
      gold_count: string;
      silver_count: string;
      bronze_count: string;
    }>(
      `select
         sum(case when rank = 1 then 1 else 0 end)::text as gold_count,
         sum(case when rank = 2 then 1 else 0 end)::text as silver_count,
         sum(case when rank = 3 then 1 else 0 end)::text as bronze_count
       from leaderboard_podium
       where user_id=$1`,
      [userId]
    );
    goldCount = Number(podiumRes.rows[0]?.gold_count ?? '0');
    silverCount = Number(podiumRes.rows[0]?.silver_count ?? '0');
    bronzeCount = Number(podiumRes.rows[0]?.bronze_count ?? '0');
  }
  const totalPodiums = goldCount + silverCount + bronzeCount;

  maybeGrantRoyalSkin(userId, playedStreak).catch(() => null);
  maybeGrantObsidianSkin(userId, totalPodiums).catch(() => null);
  maybeGrantPenguinSkin(userId, winStreak).catch(() => null);

  return {
    mode,
    playedStreak,
    winStreak,
    maxPlayedStreak,
    totalPlayed,
    totalWins,
    avgSolveTimeMs,
    avgMoveCount,
    cleanParCount,
    goldCount,
    silverCount,
    bronzeCount,
  };
}

function computePlayedStreak(datesDesc: string[]): number {
  if (datesDesc.length === 0) return 0;
  const today = getNewYorkDateString();
  const yesterday = addDays(today, -1);
  const mostRecent = datesDesc[0]!;
  if (mostRecent !== today && mostRecent !== yesterday) return 0;
  let streak = 1;
  let prev = mostRecent;
  for (let i = 1; i < datesDesc.length; i += 1) {
    const expected = addDays(prev, -1);
    const next = datesDesc[i]!;
    if (next !== expected) break;
    streak += 1;
    prev = next;
  }
  return streak;
}

function computeWinStreak(rowsDesc: Array<{ date: string; completed: boolean }>): number {
  if (rowsDesc.length === 0) return 0;
  const today = getNewYorkDateString();
  const yesterday = addDays(today, -1);
  const mostRecent = rowsDesc[0]!;
  if (!mostRecent.completed) return 0;
  if (mostRecent.date !== today && mostRecent.date !== yesterday) return 0;
  let streak = 1;
  let prev = mostRecent.date;
  for (let i = 1; i < rowsDesc.length; i += 1) {
    const row = rowsDesc[i]!;
    const expected = addDays(prev, -1);
    if (row.date !== expected) break;
    if (!row.completed) break;
    streak += 1;
    prev = row.date;
  }
  return streak;
}

function computeMaxPlayedStreak(datesDesc: string[]): number {
  if (datesDesc.length === 0) return 0;
  let maxStreak = 1;
  let current = 1;
  let prev = datesDesc[0]!;
  for (let i = 1; i < datesDesc.length; i += 1) {
    const date = datesDesc[i]!;
    if (date === addDays(prev, -1)) {
      current += 1;
    } else {
      current = 1;
    }
    if (current > maxStreak) maxStreak = current;
    prev = date;
  }
  return maxStreak;
}

function coerceNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(value);
}

function coercePosition(value: unknown): AttemptPosition | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { x?: unknown; y?: unknown };
  const x = coerceNumber(raw.x);
  const y = coerceNumber(raw.y);
  if (x == null || y == null) return null;
  return { x, y };
}

function coerceAttempts(value: unknown): AttemptPayload[] | null {
  if (!Array.isArray(value)) return null;
  const attempts: AttemptPayload[] = [];
  for (const raw of value.slice(0, MAX_ATTEMPTS)) {
    if (!raw || typeof raw !== 'object') continue;
    const attempt = raw as {
      moveCount?: unknown;
      correctMoves?: unknown;
      deviationIndex?: unknown;
      failedAt?: unknown;
      path?: unknown;
    };

    const moveCount = coerceNumber(attempt.moveCount) ?? 0;
    const correctMoves = coerceNumber(attempt.correctMoves);
    const deviationIndex = coerceNumber(attempt.deviationIndex);
    const failedAt = coercePosition(attempt.failedAt);

    let path: AttemptPosition[] | undefined;
    if (Array.isArray(attempt.path)) {
      const cleaned: AttemptPosition[] = [];
      for (const pos of attempt.path.slice(0, MAX_PATH)) {
        const coerced = coercePosition(pos);
        if (coerced) cleaned.push(coerced);
      }
      if (cleaned.length > 0) path = cleaned;
    }

    attempts.push({
      moveCount,
      correctMoves: correctMoves ?? undefined,
      deviationIndex: deviationIndex ?? undefined,
      failedAt: failedAt ?? undefined,
      path,
    });
  }
  return attempts.length > 0 ? attempts : null;
}

function deriveAttemptScores(attempts: AttemptPayload[]): number[] {
  return attempts.map((attempt) => {
    if (typeof attempt.correctMoves === 'number' && Number.isFinite(attempt.correctMoves)) {
      return Math.max(0, Math.round(attempt.correctMoves));
    }
    if (typeof attempt.deviationIndex === 'number' && Number.isFinite(attempt.deviationIndex) && attempt.deviationIndex >= 0) {
      return Math.max(0, Math.round(attempt.deviationIndex - 1));
    }
    if (typeof attempt.moveCount === 'number' && Number.isFinite(attempt.moveCount)) {
      return Math.max(0, Math.round(attempt.moveCount));
    }
    return 0;
  });
}

function coerceAttemptScores(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const scores = value
    .map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null))
    .filter((v): v is number => v != null);
  return scores.length > 0 ? scores : null;
}
