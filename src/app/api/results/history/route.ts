import { NextResponse } from 'next/server';
import { resolveMeIdentity } from '@/lib/server/identity';
import { setGuestIdCookie } from '@/lib/server/cookies';
import { jsonError } from '@/lib/server/responses';
import { getAllDailyResultsForUser, isResultMode, type ResultMode } from '@/lib/server/account';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const me = await resolveMeIdentity(request);
  if (!me.userId) {
    return jsonError(401, 'AUTH_REQUIRED', 'Sign in to view history.');
  }

  const url = new URL(request.url);
  const modeParam = url.searchParams.get('mode');
  if (modeParam !== null && modeParam !== '' && modeParam !== 'all' && !isResultMode(modeParam)) {
    return jsonError(400, 'INVALID_MODE', 'Invalid mode.');
  }
  const mode: ResultMode | 'all' = modeParam === 'all' ? 'all' : isResultMode(modeParam) ? modeParam : 'classic';

  try {
    const history = await getAllDailyResultsForUser(me.userId, mode);
    const res = NextResponse.json({ ok: true, history }, { headers: { 'Cache-Control': 'no-store' } });
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    console.error('[results/history] failed', err);
    return jsonError(500, 'HISTORY_LOAD_FAILED', 'Failed to load history.');
  }
}
