import { NextResponse } from 'next/server';
import { getEntitlementsForUser, resolveMeIdentity } from '@/lib/server/identity';
import { setGuestIdCookie } from '@/lib/server/cookies';
import { jsonError, readJsonBody } from '@/lib/server/responses';
import { archiveLocked, isArchiveDate } from '@/lib/archive';
import { getNewYorkDateString, LAUNCH_DATE_NY } from '@/game/puzzleGenerator';
import {
  isRecentNyDate,
  isResultMode,
  isTodayOrYesterdayNyDate,
  parseTrailResultPayload,
  recordArchiveBestResult,
  recordDailyResult,
  recordGuestDailyResult,
  recordRecentResult,
  type ResultMode,
} from '@/lib/server/account';
import { recordAnalyticsFinish } from '@/lib/server/analytics';
import { getExpectedParForDate } from '@/lib/server/puzzles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Body = {
  date: string;
  mode?: unknown;
  completed: boolean;
  timeMs?: number;
  activeTimeMs?: number;
  moveCount?: number;
  par?: number;
  optimalMoves?: number;
  cleanPar?: boolean;
  attemptsUsed?: number;
  attemptScores?: number[];
  attempts?: unknown;
  isRecent?: boolean;
  isArchive?: boolean;
};

function isValidNyDateString(value: string | null): value is string {
  if (!value) return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

type AttemptPayload = {
  moveCount: number;
  correctMoves?: number;
  deviationIndex?: number;
  failedAt?: { x: number; y: number } | null;
  path?: Array<{ x: number; y: number }>;
};

const MAX_ATTEMPTS = 5;
const MAX_PATH = 512;

function coerceNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(value);
}

function coercePosition(value: unknown): { x: number; y: number } | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { x?: unknown; y?: unknown };
  const x = coerceNumber(raw.x);
  const y = coerceNumber(raw.y);
  if (x == null || y == null) return null;
  return { x, y };
}

function resolveAttemptScore(attempt: AttemptPayload): number {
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

    let path: Array<{ x: number; y: number }> | undefined;
    if (Array.isArray(attempt.path)) {
      const cleaned: Array<{ x: number; y: number }> = [];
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

export async function POST(request: Request) {
  const me = await resolveMeIdentity(request);

  let body: Body;
  try {
    body = await readJsonBody<Body>(request);
  } catch {
    return jsonError(400, 'INVALID_REQUEST', 'Invalid JSON body.');
  }

  if (body.mode !== undefined && body.mode !== null && !isResultMode(body.mode)) {
    return jsonError(400, 'INVALID_MODE', 'Invalid mode.');
  }
  const mode: ResultMode = isResultMode(body.mode) ? body.mode : 'classic';

  if (!isValidNyDateString(body.date)) {
    return jsonError(400, 'INVALID_DATE', 'Invalid date.');
  }
  if (typeof body.completed !== 'boolean') {
    return jsonError(400, 'INVALID_COMPLETED', 'completed must be a boolean.');
  }
  const wantsArchive = body.isArchive === true;
  const wantsRecent = body.isRecent === true;
  const isDailyDate = isTodayOrYesterdayNyDate(body.date);
  if (wantsArchive) {
    if (mode !== 'classic') {
      return jsonError(400, 'INVALID_MODE', 'Archive results must use classic mode.');
    }
    const today = getNewYorkDateString();
    if (!isArchiveDate(body.date) || body.date < LAUNCH_DATE_NY || body.date >= today) {
      return jsonError(400, 'DATE_NOT_ALLOWED', 'Date is outside the archive window.');
    }
    if (!me.userId) {
      return jsonError(401, 'AUTH_REQUIRED', 'Sign in to save archive bests.');
    }
    const entitled = (await getEntitlementsForUser(me.userId)).archiveAccess;
    if (archiveLocked(body.date, today, entitled)) {
      return jsonError(403, 'ENTITLEMENT_REQUIRED', 'Archive access required.');
    }
  } else {
    if (!isDailyDate && !wantsRecent) {
      return jsonError(400, 'DATE_NOT_ALLOWED', 'Only today or yesterday can be recorded.');
    }
    if (wantsRecent && !isDailyDate && !isRecentNyDate(body.date)) {
      return jsonError(400, 'DATE_NOT_ALLOWED', 'Date is outside the recent puzzle window.');
    }
    if (wantsRecent && !me.userId) {
      return jsonError(401, 'AUTH_REQUIRED', 'Sign in to record recent puzzles.');
    }
  }

  let completed = body.completed;
  let timeMs: number | null;
  let moveCount: number | null = null;
  let par: number | null = null;
  let attemptsUsed: number | null = null;
  let attemptScores: number[] | null = null;
  let attempts: AttemptPayload[] | null = null;

  if (mode === 'trail') {
    const parsed = parseTrailResultPayload(body);
    if (!parsed.ok) {
      return jsonError(400, parsed.code, parsed.message);
    }
    const expectedPar = await getExpectedParForDate(body.date);
    if (expectedPar == null) {
      return jsonError(503, 'RESULT_UNVERIFIED', 'Could not verify result.');
    }
    if (parsed.par !== expectedPar) {
      return jsonError(400, 'INVALID_PAR', 'par must match the puzzle.');
    }
    completed = true;
    timeMs = parsed.timeMs;
    moveCount = parsed.moveCount;
    par = parsed.par;
    attemptsUsed = null;
    attemptScores = null;
    attempts = null;
  } else {
    timeMs =
      typeof body.timeMs === 'number' && Number.isFinite(body.timeMs) && body.timeMs > 0
        ? Math.round(body.timeMs)
        : null;
    attemptsUsed =
      typeof body.attemptsUsed === 'number' && Number.isFinite(body.attemptsUsed) && body.attemptsUsed >= 1 && body.attemptsUsed <= 5
        ? Math.round(body.attemptsUsed)
        : null;
    attempts = coerceAttempts(body.attempts);
    const attemptScoresFromAttempts = attempts ? attempts.map(resolveAttemptScore) : null;
    attemptScores = Array.isArray(body.attemptScores)
      ? body.attemptScores
          .map((score) => (typeof score === 'number' && Number.isFinite(score) ? Math.max(0, Math.round(score)) : null))
          .filter((score): score is number => score != null)
      : attemptScoresFromAttempts;

    if (completed && timeMs == null) {
      return jsonError(400, 'INVALID_TIME', 'timeMs is required for completed results.');
    }
    if (completed && attemptsUsed == null) {
      return jsonError(400, 'INVALID_ATTEMPTS', 'attemptsUsed must be 1..5 for completed results.');
    }
    if (!completed && body.attemptsUsed != null && attemptsUsed == null) {
      return jsonError(400, 'INVALID_ATTEMPTS', 'attemptsUsed must be 1..5 when provided.');
    }
  }

  try {
    const recorded = me.userId
      ? (wantsArchive
        ? await recordArchiveBestResult(me.userId, {
            date: body.date,
            mode,
            completed,
            timeMs,
            moveCount,
            par,
            attemptsUsed,
            attemptScores,
            attempts,
          })
        : wantsRecent && !isDailyDate
          ? await recordRecentResult(me.userId, {
              date: body.date,
              mode,
              completed,
              timeMs,
              moveCount,
              par,
              attemptsUsed,
              attemptScores,
              attempts,
            })
          : await recordDailyResult(me.userId, {
              date: body.date,
              mode,
              completed,
              timeMs,
              moveCount,
              par,
              attemptsUsed,
              attemptScores,
              attempts,
            }))
      : await recordGuestDailyResult(me.guestId, {
          date: body.date,
          mode,
          completed,
          timeMs,
          moveCount,
          par,
          attemptsUsed,
          attemptScores,
          attempts,
        });

    // Best-effort analytics: should never block gameplay or recording.
    // Use the persisted/returned result so duplicate/immutable trails cannot skew analytics.
    if (!wantsArchive && (!wantsRecent || isDailyDate)) {
      recordAnalyticsFinish(
        { date: body.date, playerId: me.guestId, userId: me.userId, mode },
        {
          completed: recorded.result.completed,
          timeMs: recorded.result.timeMs,
          attemptsUsed: recorded.result.attemptsUsed,
        }
      ).catch(() => null);
    }

    const res = NextResponse.json(
      {
        ok: true,
        created: recorded.created,
        result: recorded.result,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    const validationCodes: Record<string, string> = {
      INVALID_COMPLETED: 'completed must be true for this result.',
      INVALID_TIME: 'timeMs must be a valid duration.',
      INVALID_MOVES: 'moveCount must be an integer between 1 and 100000.',
      INVALID_PAR: 'par must match the puzzle.',
      IMPLAUSIBLE_RESULT: 'Move count cannot be below par.',
    };
    if (message === 'DATE_NOT_ALLOWED') {
      return jsonError(400, 'DATE_NOT_ALLOWED', 'Only today or yesterday can be recorded.');
    }
    if (message in validationCodes) {
      return jsonError(400, message, validationCodes[message]!);
    }
    if (message === 'PAR_UNAVAILABLE') {
      return jsonError(503, 'RESULT_UNVERIFIED', 'Could not verify result.');
    }
    console.error('[results/record] failed', err);
    return jsonError(500, 'RECORD_FAILED', 'Failed to record result.');
  }
}
