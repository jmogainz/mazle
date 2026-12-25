import { getNewYorkDateString } from '@/game/puzzleGenerator';
import { isRagebaitVisit } from '@/game/ragebait';
import { readDevPlayMode } from '@/lib/playMode';
import { capture, metaCookies, type Attribution } from './attribution';
import { isUuid, metaName, referrerOrigin, safePath, type Context, type EventName, type Properties } from './events';
import { dispatchPixel, pixelConsent, pixelLoadResult } from './pixel';
import { Journey } from './journey';

let journey: Journey | undefined;
let consent: boolean | null = null;
let visitor: string;
let session: { id: string; at: number };
let touches: Attribution;
let landing: { id: string; ctx: Context; path: string; search: string; at: number; metaSent?: boolean; sent: boolean };

function read(key: string, tab = false) {
  try { return JSON.parse((tab ? sessionStorage : localStorage).getItem(key) || 'null'); }
  catch { return null; }
}
function save(key: string, value: unknown, tab = false) {
  try { (tab ? sessionStorage : localStorage).setItem(key, JSON.stringify(value)); }
  catch { /* keep in memory */ }
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const n = crypto.getRandomValues(new Uint8Array(1))[0] % 16;
    return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });
}

export function siteContext(): Context {
  const archive = location.pathname.startsWith('/play/');
  return { scope: 'site', mode: archive ? 'classic' : readDevPlayMode(), date: getNewYorkDateString() };
}

export function onConsent(value: boolean | null) {
  try {
    if (!landing) {
      if (location.pathname.startsWith('/admin')) return;
      const at = Date.now();
      const stored = read('mazle_visitor');
      visitor = isUuid(stored) ? stored : uuid();
      save('mazle_visitor', visitor);
      session = read('mazle_session', true);
      // A new tagged navigation starts its own visit even within the 30-minute idle window.
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (navigation?.type === 'navigate' && /[?&](?:utm_(?:source|medium|campaign|content|term)|fbclid)=/.test(location.search)) {
        session = { id: uuid(), at };
      }
      landing = { id: uuid(), ctx: siteContext(), path: safePath(location.pathname), search: location.search, at, sent: false };
      if (location.pathname === '/') {
        const challenge = isRagebaitVisit(new URLSearchParams(landing.search));
        journey = new Journey(challenge ? 'challenge' : 'daily', performance.now(), !!document.hidden, navigation?.responseStart);
      }
    } else if (consent === value) return;
    consent = value;
    const allowed = value === true;
    const saved = read('mazle_touch');
    touches = capture(landing.search, saved, allowed, landing.at);
    // Pending permission must not erase a prior, consented click or persist a new click ID.
    if (value === null && saved) {
      const tags = new URLSearchParams(landing.search);
      tags.delete('fbclid');
      save('mazle_touch', capture(tags.toString(), saved, true, landing.at));
    } else {
      save('mazle_touch', touches);
    }
    pixelConsent(allowed);
    if (!landing.sent || (allowed && !landing.metaSent)) {
      landing.sent = true;
      landing.metaSent = allowed;
      track('page_view', landing.ctx, {});
    }
  } catch { /* measurement is optional */ }
}

/** Subscribe only after the first landing, independently of Meta permission. */
export function observeJourney() {
  return journey?.observe(landing.ctx, track);
}

async function post(body: string, allowed: boolean) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (allowed && !consent) return;
    try {
      const res = await fetch('/api/analytics/event', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true,
      });
      if (res.status < 500) return;
    } catch { /* retry once with the same ID */ }
  }
}

export function track(name: EventName, ctx: Context, properties: Properties = {}) {
  try {
    if (!landing) onConsent(null);
    if (!landing || location.pathname.startsWith('/admin')) return;
    if (journey && location.pathname === '/') {
      const measured = journey.measure(name, ctx, properties, performance.now());
      if (!measured) return;
      properties = measured;
    }
    const now = Date.now();
    if (!isUuid(session?.id) || !(now - session.at < 1800000)) session = { id: uuid(), at: now };
    session.at = now;
    save('mazle_session', session, true);
    const page = name === 'page_view';
    const eventId = page ? landing.id : uuid();
    const allowed = consent === true;
    const meta = metaName(name, ctx.scope);
    const pixel = !meta ? 'not_applicable' : !allowed ? 'consent_blocked' : dispatchPixel(meta, eventId);
    let cookies;
    if (allowed && meta) {
      try { cookies = metaCookies(document.cookie, touches.latest); } catch { /* disabled */ }
    }
    const body = JSON.stringify({
      ...ctx, name, eventId, visitor, session: session.id, clientMs: page ? landing.at : now,
      path: page ? landing.path : safePath(location.pathname), referrer: referrerOrigin(document.referrer),
      device: /iPad|Tablet|Android(?!.*Mobile)/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
        ? 'tablet' : /Mobile|iPhone|Android/i.test(navigator.userAgent) ? 'mobile' : 'desktop',
      ...touches, allowed, pixel, cookies,
      properties: { ...properties, since_view_ms: page ? 0 : now - landing.at },
    });
    if ((name === 'page_exit' || name === 'page_hidden') && navigator.sendBeacon) {
      try {
        if (navigator.sendBeacon('/api/analytics/event', new Blob([body], { type: 'application/json' }))) return;
      } catch { /* Fall back to the same keepalive request and event ID. */ }
    }
    const stored = post(body, allowed);
    const loaded = pixel === 'queued' && pixelLoadResult();
    if (loaded) {
      // Wait for the insert before reporting script load failure or queue dispatch.
      void Promise.all([stored, loaded]).then(([, status]) => {
        if (status === 'queued' || !consent) return;
        return fetch('/api/analytics/event', {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, keepalive: true,
          body: JSON.stringify({ visitor, eventId, status }),
        });
      }).catch(() => {});
    }
  } catch { /* never interrupt a game transition */ }
}
