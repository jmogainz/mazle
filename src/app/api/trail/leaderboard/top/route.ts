import { NextResponse } from 'next/server';
import { resolveSubjectIdentity } from '@/lib/server/identity';
import { jsonError } from '@/lib/server/responses';
import { setGuestIdCookie } from '@/lib/server/cookies';
import {
  getTrailTop,
  isTrailBoard,
  TRAIL_LB_MAX_ROWS,
} from '@/lib/server/trailLeaderboard';
import { getNewYorkDateString } from '@/game/puzzleGenerator';
import { ensureDevSystemSeeded } from '@/lib/server/devSeed';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isValidNyDateString(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const dateParam = url.searchParams.get('date');
  const boardParam = url.searchParams.get('board') ?? 'fastest';
  const limitParam = url.searchParams.get('limit');
  const offsetParam = url.searchParams.get('offset');

  if (!isValidNyDateString(dateParam)) {
    return jsonError(400, 'INVALID_DATE', 'Missing or invalid date.');
  }

  const today = getNewYorkDateString();
  if (dateParam !== today) {
    return jsonError(400, 'DATE_NOT_TODAY', 'Only today’s leaderboard is available.');
  }

  if (!isTrailBoard(boardParam)) {
    return jsonError(400, 'INVALID_BOARD', 'Board must be "fastest" or "strokes".');
  }

  const limit = Math.max(1, Math.min(200, Number(limitParam ?? '50') || 50));
  const offsetRaw = Number(offsetParam ?? '0');
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;

  try {
    await ensureDevSystemSeeded().catch(() => false);
    const me = await resolveSubjectIdentity(request);
    const viewerUserId = me.subjectType === 'user' ? me.subjectId : null;
    const { entries, total, nextOffset } = await getTrailTop({
      date: dateParam,
      board: boardParam,
      limit,
      offset,
      viewerUserId,
    });

    const podium =
      offset === 0 && entries.length > 0
        ? entries.slice(0, 3).map((entry) => ({
            rank: entry.rank as 1 | 2 | 3,
            displayName: entry.displayName,
            activeTimeMs: entry.activeTimeMs,
            moveCount: entry.moveCount,
            par: entry.par,
            cleanPar: entry.cleanPar,
            submittedAt: entry.submittedAt,
            characterId: entry.characterId,
            skinId: entry.skinId,
            isMe: entry.isMe,
          }))
        : undefined;

    const res = NextResponse.json(
      {
        date: dateParam,
        board: boardParam,
        entries,
        podium,
        total: Math.min(total, TRAIL_LB_MAX_ROWS),
        nextOffset,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    console.error('[trail/leaderboard] failed', err);
    return jsonError(500, 'LEADERBOARD_FAILED', 'Failed to load leaderboard.');
  }
}
