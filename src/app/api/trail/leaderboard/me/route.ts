import { NextResponse } from 'next/server';
import { resolveSubjectIdentity } from '@/lib/server/identity';
import { jsonError } from '@/lib/server/responses';
import { setGuestIdCookie } from '@/lib/server/cookies';
import { getTrailMe, isTrailBoard } from '@/lib/server/trailLeaderboard';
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

  try {
    const me = await resolveSubjectIdentity(request);
    if (me.subjectType !== 'user') {
      const res = NextResponse.json(null, { headers: { 'Cache-Control': 'no-store' } });
      if (me.setGuestCookie) {
        setGuestIdCookie(res, me.guestId);
      }
      return res;
    }

    const row = await getTrailMe({ date: dateParam, board: boardParam, userId: me.subjectId });
    const res = NextResponse.json(
      row ? { date: dateParam, board: boardParam, ...row } : null,
      { headers: { 'Cache-Control': 'no-store' } }
    );
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    console.error('[trail/leaderboard] failed', err);
    return jsonError(500, 'LEADERBOARD_FAILED', 'Failed to load your rank.');
  }
}
