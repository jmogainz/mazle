import { NextResponse } from 'next/server';
import { resolveSubjectIdentity } from '@/lib/server/identity';
import { jsonError } from '@/lib/server/responses';
import { setGuestIdCookie } from '@/lib/server/cookies';
import { getTrailAround, isTrailBoard } from '@/lib/server/trailLeaderboard';
import { getNewYorkDateString } from '@/game/puzzleGenerator';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isValidNyDateString(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const dateParam = url.searchParams.get('date');
  const boardParam = url.searchParams.get('board') ?? 'fastest';
  const rankParam = url.searchParams.get('rank');
  const windowParam = url.searchParams.get('window');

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

  const rank = Math.max(1, Number(rankParam ?? '1') || 1);
  const windowSize = Math.max(1, Math.min(50, Number(windowParam ?? '5') || 5));

  try {
    const me = await resolveSubjectIdentity(request);
    const viewerUserId = me.subjectType === 'user' ? me.subjectId : null;
    const entries = await getTrailAround({
      date: dateParam,
      board: boardParam,
      rank,
      window: windowSize,
      viewerUserId,
    });

    const res = NextResponse.json(
      { date: dateParam, board: boardParam, entries },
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
