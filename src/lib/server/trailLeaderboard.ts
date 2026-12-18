import { ensureDbSchema, getDbPool } from './db';

declare global {
  // eslint-disable-next-line no-var
  var __mazleTrailLbSchemaEnsured: boolean | undefined;
  // eslint-disable-next-line no-var
  var __mazleTrailPodiumSchemaEnsured: boolean | undefined;
}

export type TrailBoard = 'fastest' | 'strokes';

export type TrailPodiumEntry = {
  rank: 1 | 2 | 3;
  displayName: string;
  activeTimeMs: number;
  moveCount: number;
  par: number;
  cleanPar: boolean;
  characterId: string;
  skinId: string;
  userId: string;
};

export type TrailRankedEntry = {
  rank: number;
  displayName: string;
  activeTimeMs: number;
  moveCount: number;
  par: number;
  cleanPar: boolean;
  submittedAt: string;
  characterId: string;
  skinId: string;
  isMe: boolean;
};

export type TrailMeEntry = Omit<TrailRankedEntry, 'isMe'>;

export const TRAIL_LB_MAX_ROWS = 1000;
export const TRAIL_MAX_ACTIVE_TIME_MS = 6 * 60 * 60 * 1000;
export const TRAIL_MAX_MOVES = 100_000;
export const TRAIL_MAX_PAR = 100;

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS trail_leaderboard_submissions (
  date date NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_time_ms integer NOT NULL CHECK (active_time_ms >= 0 AND active_time_ms <= ${TRAIL_MAX_ACTIVE_TIME_MS}),
  move_count integer NOT NULL CHECK (move_count > 0 AND move_count <= ${TRAIL_MAX_MOVES}),
  par integer NOT NULL CHECK (par > 0 AND par <= ${TRAIL_MAX_PAR}),
  clean_par boolean NOT NULL DEFAULT false,
  puzzle_number integer,
  seed text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date, user_id),
  CONSTRAINT trail_leaderboard_clean_par_check CHECK (clean_par = (move_count = par))
)`;

const CREATE_FASTEST_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS trail_leaderboard_fastest_idx
  ON trail_leaderboard_submissions (date, active_time_ms, move_count, submitted_at, user_id)`;

const CREATE_STROKES_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS trail_leaderboard_strokes_idx
  ON trail_leaderboard_submissions (date, move_count, active_time_ms, submitted_at, user_id)`;

const CREATE_USER_DATE_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS trail_leaderboard_user_date_idx
  ON trail_leaderboard_submissions (user_id, date DESC)`;

export function isTrailBoard(value: string | null): value is TrailBoard {
  return value === 'fastest' || value === 'strokes';
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export async function ensureTrailLeaderboardSchema(): Promise<void> {
  await ensureDbSchema();
  if (global.__mazleTrailLbSchemaEnsured) return;

  const pool = getDbPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('mazle_trail_leaderboard_schema_v1')::bigint)");
    await client.query(CREATE_TABLE_SQL);
    await client.query(CREATE_FASTEST_INDEX_SQL);
    await client.query(CREATE_STROKES_INDEX_SQL);
    await client.query(CREATE_USER_DATE_INDEX_SQL);
    await client.query('COMMIT');
    global.__mazleTrailLbSchemaEnsured = true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

const CREATE_PODIUM_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS trail_leaderboard_podium (
  date date NOT NULL,
  board text NOT NULL DEFAULT 'fastest' CHECK (board IN ('fastest','strokes')),
  rank integer NOT NULL CHECK (rank IN (1,2,3)),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_time_ms integer NOT NULL CHECK (active_time_ms >= 0),
  move_count integer NOT NULL CHECK (move_count > 0),
  par integer NOT NULL CHECK (par > 0),
  clean_par boolean NOT NULL DEFAULT false,
  display_name_at_time text NOT NULL,
  character_id_at_time text NOT NULL,
  skin_id_at_time text NOT NULL,
  PRIMARY KEY (date, board, rank),
  UNIQUE (date, board, user_id)
)`;

const CREATE_PODIUM_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS trail_leaderboard_podium_date_idx
  ON trail_leaderboard_podium (date, board, rank)`;

export async function ensureTrailPodiumSchema(): Promise<void> {
  await ensureDbSchema();
  if (global.__mazleTrailPodiumSchemaEnsured) return;

  const pool = getDbPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('mazle_trail_leaderboard_podium_schema_v1')::bigint)");
    await client.query(CREATE_PODIUM_TABLE_SQL);
    await client.query(CREATE_PODIUM_INDEX_SQL);
    await client.query('COMMIT');
    global.__mazleTrailPodiumSchemaEnsured = true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function getTrailPodium(input: {
  date: string;
  board?: TrailBoard;
}): Promise<TrailPodiumEntry[]> {
  await ensureTrailPodiumSchema();
  const board: TrailBoard = input.board ?? 'fastest';
  const pool = getDbPool();
  const res = await pool.query<{
    rank: number;
    user_id: string;
    display_name_at_time: string;
    character_id_at_time: string;
    skin_id_at_time: string;
    active_time_ms: number;
    move_count: number;
    par: number;
    clean_par: boolean;
  }>(
    `select rank, user_id::text as user_id, display_name_at_time, character_id_at_time, skin_id_at_time,
            active_time_ms, move_count, par, clean_par
     from trail_leaderboard_podium
     where date=$1::date and board=$2
     order by rank asc`,
    [input.date, board]
  );
  return res.rows.map((row) => ({
    rank: row.rank as 1 | 2 | 3,
    displayName: row.display_name_at_time?.trim() || 'Player',
    activeTimeMs: Number(row.active_time_ms),
    moveCount: Number(row.move_count),
    par: Number(row.par),
    cleanPar: Boolean(row.clean_par),
    characterId: row.character_id_at_time || 'default',
    skinId: row.skin_id_at_time || 'default',
    userId: row.user_id,
  }));
}

export async function snapshotTrailPodium(input: {
  date: string;
  board?: TrailBoard;
}): Promise<number> {
  await ensureTrailLeaderboardSchema();
  await ensureTrailPodiumSchema();
  const board: TrailBoard = input.board ?? 'fastest';
  const orderBy =
    board === 'fastest'
      ? 't.active_time_ms ASC, t.move_count ASC, t.submitted_at ASC, t.user_id ASC'
      : 't.move_count ASC, t.active_time_ms ASC, t.submitted_at ASC, t.user_id ASC';

  const pool = getDbPool();
  const topRes = await pool.query<{
    user_id: string;
    active_time_ms: number;
    move_count: number;
    par: number;
    clean_par: boolean;
    display_name: string | null;
    character_id: string | null;
    skin_id: string | null;
  }>(
    `select
       t.user_id::text as user_id,
       t.active_time_ms,
       t.move_count,
       t.par,
       (t.move_count = t.par) as clean_par,
       u.display_name,
       p.character_id,
       p.skin_id
     from trail_leaderboard_submissions t
     join users u on u.id = t.user_id
     left join user_profiles p on p.user_id = t.user_id
     where t.date = $1::date
     order by ${orderBy}
     limit 3`,
    [input.date]
  );

  if (topRes.rows.length === 0) return 0;

  const payload = JSON.stringify(
    topRes.rows.map((row, idx) => ({
      date: input.date,
      board,
      rank: idx + 1,
      user_id: row.user_id,
      active_time_ms: row.active_time_ms,
      move_count: row.move_count,
      par: row.par,
      clean_par: row.clean_par,
      display_name_at_time: row.display_name?.trim() || 'Player',
      character_id_at_time: row.character_id || 'default',
      skin_id_at_time: row.skin_id || 'default',
    }))
  );

  const insertRes = await pool.query(
    `insert into trail_leaderboard_podium
       (date, board, rank, user_id, active_time_ms, move_count, par, clean_par, display_name_at_time, character_id_at_time, skin_id_at_time)
     select r.date, r.board, r.rank, r.user_id, r.active_time_ms, r.move_count, r.par, r.clean_par,
            r.display_name_at_time, r.character_id_at_time, r.skin_id_at_time
     from jsonb_to_recordset($1::jsonb) as r(
       date date,
       board text,
       rank integer,
       user_id uuid,
       active_time_ms integer,
       move_count integer,
       par integer,
       clean_par boolean,
       display_name_at_time text,
       character_id_at_time text,
       skin_id_at_time text
     )
     on conflict do nothing`,
    [payload]
  );
  return insertRes.rowCount ?? 0;
}

function rankedCte(board: TrailBoard): string {
  const orderBy =
    board === 'fastest'
      ? 't.active_time_ms ASC, t.move_count ASC, t.submitted_at ASC, t.user_id ASC'
      : 't.move_count ASC, t.active_time_ms ASC, t.submitted_at ASC, t.user_id ASC';

  return `WITH ranked AS (
    SELECT
      t.date,
      t.user_id,
      t.active_time_ms,
      t.move_count,
      t.par,
      t.clean_par,
      t.submitted_at,
      ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS rank
    FROM trail_leaderboard_submissions t
    WHERE t.date = $1::date
  )`;
}

type RawRankedRow = {
  rank: string | number;
  user_id: string;
  display_name: string | null;
  character_id: string | null;
  skin_id: string | null;
  active_time_ms: number;
  move_count: number;
  par: number;
  clean_par: boolean;
  submitted_at: Date | string;
};

function toIsoString(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}

function mapEntry(row: RawRankedRow, viewerUserId: string | null): TrailRankedEntry {
  return {
    rank: Number(row.rank),
    displayName: row.display_name?.trim() || 'Player',
    activeTimeMs: Number(row.active_time_ms),
    moveCount: Number(row.move_count),
    par: Number(row.par),
    cleanPar: Boolean(row.clean_par),
    submittedAt: toIsoString(row.submitted_at),
    characterId: row.character_id || 'default',
    skinId: row.skin_id || 'default',
    isMe: viewerUserId != null && row.user_id === viewerUserId,
  };
}

const ENTRY_SELECT = `
  SELECT
    r.rank,
    r.user_id::text AS user_id,
    u.display_name,
    p.character_id,
    p.skin_id,
    r.active_time_ms,
    r.move_count,
    r.par,
    r.clean_par,
    r.submitted_at
  FROM ranked r
  JOIN users u ON u.id = r.user_id
  LEFT JOIN user_profiles p ON p.user_id = r.user_id
`;

export async function getTrailTop(input: {
  date: string;
  board: TrailBoard;
  limit: number;
  offset: number;
  viewerUserId: string | null;
}): Promise<{ entries: TrailRankedEntry[]; total: number; nextOffset: number | null }> {
  await ensureTrailLeaderboardSchema();
  const pool = getDbPool();

  const totalRes = await pool.query<{ total: string }>(
    'SELECT count(*)::text AS total FROM trail_leaderboard_submissions WHERE date = $1::date',
    [input.date]
  );
  const total = Math.min(Number(totalRes.rows[0]?.total ?? '0') || 0, TRAIL_LB_MAX_ROWS);

  const startRank = input.offset + 1;
  const endRank = Math.min(input.offset + input.limit, TRAIL_LB_MAX_ROWS);
  if (startRank > endRank) {
    return { entries: [], total, nextOffset: null };
  }

  const res = await pool.query<RawRankedRow>(
    `${rankedCte(input.board)}
     ${ENTRY_SELECT}
     WHERE r.rank BETWEEN $2 AND $3
     ORDER BY r.rank ASC`,
    [input.date, startRank, endRank]
  );
  const entries = res.rows.map((row) => mapEntry(row, input.viewerUserId));
  const nextOffset = input.offset + entries.length < total ? input.offset + entries.length : null;
  return { entries, total, nextOffset };
}

export async function getTrailAround(input: {
  date: string;
  board: TrailBoard;
  rank: number;
  window: number;
  viewerUserId: string | null;
}): Promise<TrailRankedEntry[]> {
  await ensureTrailLeaderboardSchema();
  if (input.rank > TRAIL_LB_MAX_ROWS) return [];

  const startRank = Math.max(1, input.rank - input.window);
  const endRank = Math.min(TRAIL_LB_MAX_ROWS, input.rank + input.window);
  const pool = getDbPool();
  const res = await pool.query<RawRankedRow>(
    `${rankedCte(input.board)}
     ${ENTRY_SELECT}
     WHERE r.rank BETWEEN $2 AND $3
     ORDER BY r.rank ASC`,
    [input.date, startRank, endRank]
  );
  return res.rows.map((row) => mapEntry(row, input.viewerUserId));
}

export async function getTrailMe(input: {
  date: string;
  board: TrailBoard;
  userId: string;
}): Promise<TrailMeEntry | null> {
  await ensureTrailLeaderboardSchema();
  if (!isUuid(input.userId)) return null;

  const pool = getDbPool();
  const res = await pool.query<RawRankedRow>(
    `${rankedCte(input.board)}
     ${ENTRY_SELECT}
     WHERE r.user_id = $2::uuid
     LIMIT 1`,
    [input.date, input.userId]
  );
  const row = res.rows[0];
  if (!row) return null;
  const { isMe: _isMe, ...entry } = mapEntry(row, input.userId);
  return entry;
}

export async function submitTrailResult(input: {
  date: string;
  userId: string;
  activeTimeMs: number;
  moveCount: number;
  par: number;
  cleanPar: boolean;
  puzzleNumber: number | null;
  seed: string | null;
}): Promise<{
  created: boolean;
  alreadyLocked: boolean;
  fastest: TrailMeEntry | null;
  strokes: TrailMeEntry | null;
}> {
  await ensureTrailLeaderboardSchema();
  const pool = getDbPool();

  const insertRes = await pool.query(
    `INSERT INTO trail_leaderboard_submissions
       (date, user_id, active_time_ms, move_count, par, clean_par, puzzle_number, seed, submitted_at)
     VALUES ($1::date, $2::uuid, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (date, user_id) DO NOTHING
     RETURNING date`,
    [
      input.date,
      input.userId,
      input.activeTimeMs,
      input.moveCount,
      input.par,
      input.cleanPar,
      input.puzzleNumber,
      input.seed,
    ]
  );
  const created = (insertRes.rowCount ?? 0) > 0;

  const [fastest, strokes] = await Promise.all([
    getTrailMe({ date: input.date, board: 'fastest', userId: input.userId }),
    getTrailMe({ date: input.date, board: 'strokes', userId: input.userId }),
  ]);

  return { created, alreadyLocked: !created, fastest, strokes };
}
