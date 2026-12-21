import { NextResponse } from 'next/server';
import { resolveMeIdentity } from '@/lib/server/identity';
import { setGuestIdCookie } from '@/lib/server/cookies';
import { jsonError, readJsonBody } from '@/lib/server/responses';
import { coerceArchiveViewMode, coerceThemePreference, updateUserSettings } from '@/lib/server/account';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Body = {
  theme?: unknown;
  leaderboardAutoSubmit?: unknown;
  archiveViewMode?: unknown;
};

export async function PATCH(request: Request) {
  const me = await resolveMeIdentity(request);
  if (!me.userId) {
    return jsonError(401, 'AUTH_REQUIRED', 'Sign in to update settings.');
  }

  let body: Body;
  try {
    body = await readJsonBody<Body>(request);
  } catch {
    return jsonError(400, 'INVALID_REQUEST', 'Invalid JSON body.');
  }

  const theme = body.theme != null ? coerceThemePreference(body.theme) : null;
  if (body.theme != null && theme == null) {
    return jsonError(400, 'INVALID_THEME', 'theme must be one of: system, light, dark.');
  }

  const leaderboardAutoSubmit =
    body.leaderboardAutoSubmit != null ? (typeof body.leaderboardAutoSubmit === 'boolean' ? body.leaderboardAutoSubmit : null) : null;
  if (body.leaderboardAutoSubmit != null && leaderboardAutoSubmit == null) {
    return jsonError(400, 'INVALID_AUTOSUBMIT', 'leaderboardAutoSubmit must be a boolean.');
  }

  const archiveViewMode = body.archiveViewMode != null ? coerceArchiveViewMode(body.archiveViewMode) : null;
  if (body.archiveViewMode != null && archiveViewMode == null) {
    return jsonError(400, 'INVALID_ARCHIVE_VIEW_MODE', 'archiveViewMode must be one of: calendar, list.');
  }

  try {
    const settings = await updateUserSettings(me.userId, {
      theme: theme ?? undefined,
      leaderboardAutoSubmit: leaderboardAutoSubmit ?? undefined,
      archiveViewMode: archiveViewMode ?? undefined,
    });

    const res = NextResponse.json({ ok: true, settings }, { headers: { 'Cache-Control': 'no-store' } });
    if (me.setGuestCookie) {
      setGuestIdCookie(res, me.guestId);
    }
    return res;
  } catch (err) {
    console.error('[settings] failed', err);
    return jsonError(500, 'SETTINGS_FAILED', 'Failed to update settings.');
  }
}
