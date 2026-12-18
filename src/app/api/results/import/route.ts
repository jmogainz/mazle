import { NextResponse } from 'next/server';
import { resolveMeIdentity } from '@/lib/server/identity';
import { setGuestIdCookie } from '@/lib/server/cookies';
import { jsonError, readJsonBody } from '@/lib/server/responses';
import { importDailyResults } from '@/lib/server/account';
import { getGuestMigrationOwner, markGuestMigrated } from '@/lib/server/guestStore';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Body = {
  history: Array<{
    date: string;
    mode?: 'classic' | 'trail' | null;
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
  }>;
};

type AttemptPayload = {
  moveCount: number;
  correctMoves?: number;
  deviationIndex?: number;
  failedAt?: { x: number; y: number } | null;
  path?: Array<{ x: number; y: number }>;
};

export async function POST(request: Request) {
  const me = await resolveMeIdentity(request);
  if (!me.userId) {
    return jsonError(401, 'AUTH_REQUIRED', 'Sign in to import results.');
  }

  let body: Body;
  try {
    body = await readJsonBody<Body>(request);
  } catch {
    return jsonError(400, 'INVALID_REQUEST', 'Invalid JSON body.');
  }

  if (!body || !Array.isArray(body.history)) {
    return jsonError(400, 'INVALID_HISTORY', 'history must be an array.');
  }

  if (body.history.length > 5000) {
    return jsonError(400, 'HISTORY_TOO_LARGE', 'Too many history rows.');
  }

  const normalized = body.history.map((row) => ({
    date: row?.date,
    mode: row?.mode ?? null,
    completed: !!row?.completed,
    timeMs: typeof row?.timeMs === 'number' && Number.isFinite(row.timeMs) ? Math.round(row.timeMs) : null,
    activeTimeMs: typeof row?.activeTimeMs === 'number' && Number.isFinite(row.activeTimeMs) ? Math.round(row.activeTimeMs) : null,
    moveCount: typeof row?.moveCount === 'number' && Number.isFinite(row.moveCount) ? Math.round(row.moveCount) : null,
    par:
      typeof row?.par === 'number' && Number.isFinite(row.par)
        ? Math.round(row.par)
        : typeof row?.optimalMoves === 'number' && Number.isFinite(row.optimalMoves)
          ? Math.round(row.optimalMoves)
          : null,
    cleanPar: row?.cleanPar ?? null,
    attemptsUsed:
      typeof row?.attemptsUsed === 'number' && Number.isFinite(row.attemptsUsed) ? Math.round(row.attemptsUsed) : null,
    attemptScores: row?.attemptScores,
    attempts: row?.attempts,
    isRecent: row?.isRecent ?? null,
  }));

  try {
    let migrationOwner: string | null = null;
    try {
      migrationOwner = await getGuestMigrationOwner(me.guestId);
    } catch {
      migrationOwner = null;
    }

    if (migrationOwner && migrationOwner !== me.userId) {
      const res = NextResponse.json(
        { ok: true, imported: 0, skipped: normalized.length },
        { headers: { 'Cache-Control': 'no-store' } }
      );
      if (me.setGuestCookie) {
        setGuestIdCookie(res, me.guestId);
      }
      return res;
    }

    const result = await importDailyResults(me.userId, normalized);
    if (result.imported + result.skipped > 0) {
      markGuestMigrated(me.guestId, me.userId).catch(() => null);
    }
    const res = NextResponse.json(
      { ok: true, imported: result.imported, skipped: result.skipped },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    console.error('[results/import] failed', err);
    return jsonError(500, 'IMPORT_FAILED', 'Failed to import results.');
  }
}
