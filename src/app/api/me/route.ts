import { NextResponse } from 'next/server';
import { getEntitlementsForUser, resolveMeIdentity } from '@/lib/server/identity';
import { jsonError } from '@/lib/server/responses';
import { setGuestIdCookie } from '@/lib/server/cookies';
import {
  computeUserStats,
  ensureUserProfile,
  ensureUserSettings,
  isResultMode,
  maybeGrantRoyalSkin,
  type ResultMode,
  type ThemePreference,
} from '@/lib/server/account';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const me = await resolveMeIdentity(request);

    const url = new URL(request.url);
    const modeParam = url.searchParams.get('mode');
    if (modeParam !== null && modeParam !== '' && !isResultMode(modeParam)) {
      return jsonError(400, 'INVALID_MODE', 'Invalid mode.');
    }
    const statsMode: ResultMode = isResultMode(modeParam) ? modeParam : 'classic';

    const profile = me.userId ? await ensureUserProfile(me.userId) : undefined;
    // Pass guest prefs as defaults so new accounts inherit them
    const guestTheme = url.searchParams.get('theme');
    const guestAutoSubmit = url.searchParams.get('autoSubmit');
    const settingsDefaults = (guestTheme || guestAutoSubmit != null) ? {
      theme: guestTheme === 'system' || guestTheme === 'light' || guestTheme === 'dark' ? guestTheme as ThemePreference : undefined,
      leaderboardAutoSubmit: guestAutoSubmit === 'true' ? true : guestAutoSubmit === 'false' ? false : undefined,
    } : undefined;
    const settings = me.userId ? await ensureUserSettings(me.userId, settingsDefaults) : undefined;
    const stats = me.userId ? await computeUserStats(me.userId, me.provider, statsMode) : undefined;
    let entitlements = me.entitlements;
    if (me.userId && stats) {
      await maybeGrantRoyalSkin(me.userId, stats.playedStreak);
      entitlements = await getEntitlementsForUser(me.userId);
    }

    const res = NextResponse.json(
      {
        mode: me.mode,
        userId: me.userId,
        displayName: me.displayName,
        entitlements,
        profile,
        settings,
        stats,
        provider: me.provider,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    console.error('[me] failed', err);
    return jsonError(500, 'ME_FAILED', 'Failed to load profile.');
  }
}
