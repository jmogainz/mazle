import { NextResponse } from 'next/server';
import { resolveMeIdentity } from '@/lib/server/identity';
import { jsonError, readJsonBody } from '@/lib/server/responses';
import { setGuestIdCookie } from '@/lib/server/cookies';
import { ensureDbSchema, getDbPool } from '@/lib/server/db';
import { ensureTrailLeaderboardSchema, submitTrailResult } from '@/lib/server/trailLeaderboard';
import { getExpectedParForDate } from '@/lib/server/puzzles';
import { TRAIL_MIN_ACTIVE_TIME_MS } from '@/lib/server/account';
import { getNewYorkDateString, getPuzzleNumberFromNyDateString } from '@/game/puzzleGenerator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Body = {
  date?: unknown;
  // Legacy experimental metric fields are accepted but ignored: scores are derived from daily_results.
  activeTimeMs?: unknown;
  moveCount?: unknown;
  par?: unknown;
  cleanPar?: unknown;
  puzzleNumber?: unknown;
  seed?: unknown;
};

function isValidNyDateString(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export async function POST(request: Request) {
  let body: Body;
  try {
    body = await readJsonBody<Body>(request);
  } catch {
    return jsonError(400, 'INVALID_REQUEST', 'Invalid JSON body.');
  }

  if (!isValidNyDateString(body.date)) {
    return jsonError(400, 'INVALID_DATE', 'Invalid date.');
  }

  const today = getNewYorkDateString();
  if (body.date !== today) {
    return jsonError(400, 'DATE_NOT_TODAY', 'Only today’s result can be submitted.');
  }

  try {
    const me = await resolveMeIdentity(request);
    if (!me.userId) {
      return jsonError(401, 'AUTH_REQUIRED', 'Sign in to submit to the leaderboard.');
    }

    await ensureDbSchema();
    const pool = getDbPool();
    const dailyRes = await pool.query<{
      completed: boolean;
      time_ms: number | null;
      move_count: number | null;
      par: number | null;
      clean_par: boolean | null;
    }>(
      `select completed, time_ms, move_count, par, clean_par
       from daily_results
       where user_id=$1 and date=$2::date and mode='trail' and is_recent = false`,
      [me.userId, body.date]
    );

    if ((dailyRes.rowCount ?? 0) === 0) {
      return jsonError(400, 'NO_RECORDED_RESULT', 'No recorded result found for today.');
    }

    const daily = dailyRes.rows[0]!;
    if (!daily.completed || daily.time_ms == null || daily.move_count == null || daily.par == null) {
      return jsonError(400, 'NOT_COMPLETED', 'Only completed runs can be submitted.');
    }

    // Re-verify the recorded row against the authoritative puzzle before it can reach the board.
    const expectedPar = await getExpectedParForDate(body.date);
    if (expectedPar == null) {
      return jsonError(503, 'RESULT_UNVERIFIED', 'Could not verify result.');
    }
    if (
      daily.par !== expectedPar ||
      daily.move_count < expectedPar ||
      daily.time_ms < TRAIL_MIN_ACTIVE_TIME_MS
    ) {
      return jsonError(400, 'INVALID_RESULT', 'Result could not be verified.');
    }

    // Derive everything from the recorded result; never trust client-supplied metrics.
    const cleanPar = daily.move_count === daily.par;
    const puzzleNumber = getPuzzleNumberFromNyDateString(body.date);

    await ensureTrailLeaderboardSchema();
    const result = await submitTrailResult({
      date: body.date,
      userId: me.userId,
      activeTimeMs: daily.time_ms,
      moveCount: daily.move_count,
      par: daily.par,
      cleanPar,
      puzzleNumber,
      seed: body.date,
    });

    const res = NextResponse.json(
      {
        ok: true,
        created: result.created,
        alreadyLocked: result.alreadyLocked,
        updated: false,
        ranks: {
          fastest: result.fastest?.rank ?? null,
          strokes: result.strokes?.rank ?? null,
        },
        entry: result.fastest
          ? {
              date: body.date,
              displayName: result.fastest.displayName,
              activeTimeMs: result.fastest.activeTimeMs,
              moveCount: result.fastest.moveCount,
              par: result.fastest.par,
              cleanPar: result.fastest.cleanPar,
              submittedAt: result.fastest.submittedAt,
            }
          : null,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    console.error('[trail/leaderboard/submit] failed', err);
    return jsonError(500, 'SUBMIT_FAILED', 'Failed to submit result.');
  }
}
