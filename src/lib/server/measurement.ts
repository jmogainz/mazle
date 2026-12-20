import { cleanTouch } from '@/lib/measurement/attribution';
import {
  cleanProperties, events, isUuid, metaName, referrerOrigin, safePath, type EventName,
} from '@/lib/measurement/events';
import { isAnalyticsMode } from './analytics';
import { isTodayOrYesterdayNyDate } from './account';
import { ensureDbSchema, getDbPool } from './db';
import { capiConfigured, sendConversion } from './meta';

export function parseEvent(body: Record<string, unknown>) {
  const { mode, scope, date, visitor, session, eventId, name, device, clientMs } = body;
  if (!isUuid(visitor) || !isUuid(session) || !isUuid(eventId) || !isAnalyticsMode(mode) ||
      !(scope === 'site' || scope === 'archive' || scope === 'practice' || scope === 'daily') ||
      typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(events, name) ||
      typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      (scope !== 'archive' && !isTodayOrYesterdayNyDate(date))) return null;

  if ((name === 'page_view') !== (scope === 'site') ||
      (['start_puzzle', 'daily_view', 'solve', 'puzzle_failed'].includes(name) && scope !== 'daily') ||
      (name.startsWith('practice_') && scope !== 'archive' && scope !== 'practice') ||
      (name.startsWith('lesson_') && scope !== 'practice')) return null;

  const allowed = body.allowed === true;
  const conversion = metaName(name as EventName, scope);
  const pixel = !conversion ? 'not_applicable' : !allowed ? 'consent_blocked' :
    body.pixel === 'dispatched' || body.pixel === 'queued' || body.pixel === 'failed' ? body.pixel : 'not_configured';
  const status = !conversion ? 'not_applicable' : !allowed ? 'consent_blocked' :
    capiConfigured() ? 'pending' : 'not_configured';
  const path = safePath(body.path);
  const now = Date.now();
  return {
    name, mode, scope, date, visitor, session, eventId, allowed, conversion, pixel, status, path,
    clientMs: typeof clientMs === 'number' && Number.isSafeInteger(clientMs) && Math.abs(clientMs - now) < 86400000 ? clientMs : now,
    url: 'https://mazle.io' + path,
    referrer: referrerOrigin(body.referrer),
    device: device === 'mobile' || device === 'tablet' || device === 'desktop' ? device : 'unknown',
    first: cleanTouch(body.first as object, allowed),
    latest: cleanTouch(body.latest as object, allowed),
    properties: cleanProperties((body.properties ?? {}) as Record<string, unknown>),
  } as const;
}

type Parsed = NonNullable<ReturnType<typeof parseEvent>>;
export async function recordEvent(
  event: Parsed, headers: Headers, player: unknown, user: unknown, cookies?: object
) {
  await ensureDbSchema();
  const db = getDbPool();
  const country = headers.get('x-vercel-ip-country') || headers.get('cf-ipcountry');
  // A pending CMP can resolve after the first-party landing. Promote that same row exactly once.
  const claim = await db.query(
    `insert into analytics_events
      (event_id,visitor_id,session_id,player_id,user_id,puzzle_date,mode,scope,event_name,path,page_url,
       referrer,device,country,first_touch,latest_touch,properties,client_ms,meta_allowed,pixel_status,capi_status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
     on conflict (event_id) do update set
       meta_allowed=true, pixel_status=excluded.pixel_status, capi_status=excluded.capi_status,
       first_touch=excluded.first_touch, latest_touch=excluded.latest_touch
     where analytics_events.event_name='page_view' and excluded.event_name='page_view'
       and analytics_events.visitor_id=excluded.visitor_id and analytics_events.session_id=excluded.session_id
       and not analytics_events.meta_allowed and excluded.meta_allowed
     returning event_id`,
    [event.eventId, event.visitor, event.session, isUuid(player) ? player : null, isUuid(user) ? user : null,
      event.date, event.mode, event.scope, event.name, event.path, event.url, event.referrer, event.device,
      country && /^[A-Z]{2}$/.test(country) ? country : null, event.first, event.latest, event.properties,
      event.clientMs, event.allowed, event.pixel, event.status]
  );
  if (!claim.rowCount) return false;
  if (event.status === 'pending' && event.conversion) {
    const result = await sendConversion({
      ...event, name: event.conversion, content: event.latest.utm_content, cookies,
    }, headers);
    await db.query('update analytics_events set capi_status=$2, capi_error=$3 where event_id=$1',
      [event.eventId, result.status, result.error]);
  }
  return true;
}
