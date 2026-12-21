import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { POST, PATCH } from '../src/app/api/analytics/event/route';
import { getNewYorkDateString } from '../src/game/puzzleGenerator';
import { capture, metaCookies } from '../src/lib/measurement/attribution';
import { metaName } from '../src/lib/measurement/events';
import { dispatchPixel } from '../src/lib/measurement/pixel';
import { parseEvent } from '../src/lib/server/measurement';
import { buildPayload, sendConversion } from '../src/lib/server/meta';
import { getFunnel } from '../src/lib/server/funnel';
import { metaPermission } from '../src/utils/consent';

const at = 1700000000000;
const date = getNewYorkDateString();
const base = {
  name: 'solve', date, scope: 'daily', mode: 'classic', visitor: randomUUID(), session: randomUUID(),
  eventId: randomUUID(), allowed: true, pixel: 'queued', properties: { time_ms: 800, attempt: 2 },
  latest: { utm_source: 'test', utm_campaign: 'a', utm_content: 'ice', fbclid: 'test-id', at },
} as const;
const conversion = { ...base, name: 'Solve', url: 'https://mazle.io/', content: 'ice',
  cookies: { fbp: 'fb.1.1700000000000.123', fbc: 'fb.1.1700000000000.test-id' } };
delete process.env.META_CONVERSIONS_API_TOKEN;
delete process.env.AUTH_SECRET;
delete process.env.NEXTAUTH_SECRET;
process.env.META_GRAPH_API_VERSION = 'v23.0';
process.env.META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID = '123';
process.env.META_CAPI_TEST_EVENT_CODE = 'mock';

test('first and latest tags survive direct return, change on tagged visits and expire', () => {
  const url = '?utm_source=meta&utm_medium=paid&utm_campaign=a&utm_content=ice&utm_term=t&fbclid=abc';
  const pending = capture(url, undefined, false, at);
  assert.equal(pending.first.fbclid, undefined);
  const one = capture(url, pending, true, at);
  assert.equal(one.first.fbclid, 'abc');
  const two = capture('?utm_content=two', JSON.parse(JSON.stringify(one)), true, at + 1000);
  assert.deepEqual(two.first, one.first);
  assert.equal(two.latest.utm_content, 'two');
  assert.equal(two.latest.utm_source, undefined);
  assert.deepEqual(capture('', two, true, at + 30 * 86400000), two);
  assert.equal(capture('', two, true, at + 91 * 86400000).first.utm_campaign, undefined);
  assert.equal(metaCookies('_fbc=fb.1.1700000000000.old', one.latest).fbc, 'fb.1.1700000000000.abc');
  assert.equal(metaCookies('_fbc=fb.1.1700000000100.abc', one.latest).fbc, 'fb.1.1700000000100.abc');
});

test('ad readiness alone is insufficient, including rejected vendor or purpose', () => {
  assert.equal(metaPermission({ eventStatus: 'useractioncomplete' }, '123'), false);
  const data = { purpose: { consents: { 1: true, 7: true } }, vendor: { consents: { 123: true } } };
  assert.equal(metaPermission(data, '123'), true);
  assert.equal(metaPermission(data, '456'), false);
  assert.equal(metaPermission({ ...data, purpose: { consents: { 1: true } } }, '123'), false);
  assert.equal(metaName('first_move', 'archive'), null);
});

test('allowlist discards PII, identifiers on denial, arbitrary JSON and invalid events', () => {
  const parsed = parseEvent({
    ...base, path: '/secret?a=abc', referrer: 'https://test.net/path?email=user@test.net',
    allowed: 'true', properties: { phone: '5551212', time_ms: -1, moves: 10 },
    latest: { ...base.latest, utm_content: 'user@test.net', utm_campaign: '192.0.2.1' },
  })!;
  assert.equal(parsed.status, 'consent_blocked');
  assert.equal(parsed.referrer, 'https://test.net');
  assert.deepEqual(parsed.properties, { moves: 10 });
  assert.deepEqual(parsed.latest, { at, utm_source: 'test' });
  assert.equal(parsed.url, 'https://mazle.io/');
  for (const invalid of [{ name: 'constructor' }, { scope: 'archive' }, { visitor: 'bob' }, { date: '2030-02-31' }]) {
    assert.equal(parseEvent({ ...base, ...invalid }), null);
  }
});

test('Pixel and CAPI share event name and ID, hash visitor and only forward transient match fields', () => {
  const calls: unknown[][] = [];
  Object.assign(globalThis, { window: { fbq: (...args: unknown[]) => calls.push(args) } });
  try {
    dispatchPixel(metaName('solve', 'daily')!, base.eventId, '123');
    const payload = buildPayload(conversion, new Headers({ 'user-agent': 'test', 'x-forwarded-for': '192.0.2.4, 10.0.0.1' }));
    const event = payload.data[0];
    assert.deepEqual(calls.at(-1), ['trackCustom', event.event_name, {}, { eventID: event.event_id }]);
    assert.equal(event.action_source, 'website');
    assert.equal(event.user_data.external_id[0], createHash('sha256').update(base.visitor).digest('hex'));
    assert.equal(event.user_data.client_ip_address, '192.0.2.4');
    assert.equal(event.user_data.fbc, conversion.cookies.fbc);
    assert.equal(event.user_data.fbp, conversion.cookies.fbp);
    assert.equal(event.custom_data.utm_content, 'ice');
    assert.equal(payload.test_event_code, 'mock');
    assert.ok(!JSON.stringify(payload).includes(base.visitor));
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});

test('missing token skips fetch, transient errors retry same payload and secrets stay out of diagnostics', async () => {
  const headers = new Headers();
  const result = await sendConversion(conversion, headers, async () => assert.fail());
  assert.equal(result.status, 'not_configured');
  process.env.META_CONVERSIONS_API_TOKEN = 'mock';
  const bodies: unknown[] = [];
  try {
    const sent = await sendConversion(conversion, headers, async (url, init) => {
      assert.equal(url, 'https://graph.facebook.com/v23.0/123/events');
      bodies.push(init?.body);
      return bodies.length === 1 ? new Response(null, { status: 503 }) : Response.json({ events_received: 1 });
    });
    assert.equal(sent.status, 'sent');
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0], bodies[1]);
    const rejected = await sendConversion(conversion, headers, async () => new Response('sensitive', { status: 400 }));
    assert.deepEqual(rejected, { status: 'failed', error: 'http_400' });
  } finally { delete process.env.META_CONVERSIONS_API_TOKEN; }
});

function request(data: object) {
  return new NextRequest('http://localhost/api/analytics/event', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'origin': 'http://localhost', 'sec-fetch-site': 'same-origin', 'x-vercel-ip-country': 'US' },
    body: JSON.stringify(data),
  });
}

test('route rejects missing-origin, cross-site and oversized calls before DB work', async () => {
  const headers = { 'content-type': 'application/json', 'x-vercel-ip-country': 'US' };
  const missing = new NextRequest('http://localhost/api/analytics/event', { method: 'POST', headers, body: '{}' });
  assert.equal((await POST(missing)).status, 403);
  const cross = new NextRequest('http://localhost/api/analytics/event', {
    method: 'POST', headers: { ...headers, origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' }, body: '{}',
  });
  assert.equal((await POST(cross)).status, 403);
  const large = request({ ...base, eventId: randomUUID(), padding: 'x'.repeat(17000) });
  assert.ok((await POST(large)).status >= 400);
});

test('route rejects unknown names and malformed IDs before DB work', async () => {
  assert.equal((await POST(request({ ...base, name: 'spam' }))).status, 400);
  assert.equal((await POST(request({ ...base, eventId: 'bad' }))).status, 400);
});

const local = process.env.ANALYTICS_TEST_DB_URL;
test('Postgres claims once, promotes consent once and reports masked creative cohorts with mature returns',
  { skip: !local }, async () => {
    assert.equal(new URL(local!).hostname, '127.0.0.1');
    process.env.DB_URL = local;
    const db = global.__mazleDbPool = new Pool({ connectionString: local, max: 1 });
    const original = global.fetch;
    let calls = 0;
    global.fetch = async () => { calls++; return Response.json({ events_received: 1 }); };
    process.env.META_CONVERSIONS_API_TOKEN = 'mock';
    try {
      await db.query('create temporary table analytics_events (like public.analytics_events including all)');
      const landing = { ...base, name: 'page_view', scope: 'site', eventId: randomUUID() };
      assert.equal((await POST(request({ ...landing, allowed: false }))).status, 200);
      assert.equal(calls, 0);
      for (const e of [landing, base]) {
        const results = await Promise.all([POST(request(e)), POST(request(e))]);
        assert.deepEqual((await Promise.all(results.map(r => r.json()))).map(v => v.stored).sort(), [false, true]);
      }
      assert.equal(calls, 2);
      const patch = { ...base, status: 'dispatched' };
      assert.equal((await (await PATCH(request(patch))).json()).stored, true);
      assert.equal((await (await PATCH(request(patch))).json()).stored, false);
      delete process.env.META_CONVERSIONS_API_TOKEN;
      for (const name of ['start_puzzle', 'first_move', 'attempt_start', 'daily_view', 'life_lost', 'share']) {
        assert.equal((await POST(request({ ...base, eventId: randomUUID(), name }))).status, 200);
      }
      await db.query("update pg_temp.analytics_events set received_at='2026-01-01 18:00Z'");
      for (const day of ['02', '08']) {
        const id = randomUUID();
        await POST(request({ ...landing, session: randomUUID(), eventId: id }));
        await db.query('update pg_temp.analytics_events set received_at=$1 where event_id=$2', ['2026-01-' + day + ' 18:00Z', id]);
      }
      const filters = new URLSearchParams('source=test&campaign=a&utm_content=ice&mode=classic');
      const data = await getFunnel(db, '2026-01-01', '2026-01-01', '2026-01-09', filters);
      const row = data.rows.find(r => r.segment === 'creative')!;
      for (const key of ['landers', 'views', 'starts', 'first_moves', 'solves', 'shares', 'losses', 'attempts', 'returned1', 'returned7'] as const) {
        assert.equal(row[key], 1, key);
      }
      assert.equal(row.median_solve, 800);
      assert.ok(!JSON.stringify(data).includes('test-id'));
      assert.equal(data.rows.filter(r => r.segment === 'click').length, 1);
      const immature = await getFunnel(db, '2026-01-01', '2026-01-02', '2026-01-08', filters);
      assert.equal(immature.rows.find(r => r.segment === 'total')!.eligible7, 0);
      assert.equal(immature.rows.find(r => r.segment === 'total')!.returning_visitors, 1);
    } finally {
      global.fetch = original;
      delete process.env.META_CONVERSIONS_API_TOKEN;
      await db.end();
    }
  });

test('disabled storage keeps in-memory identity, consent gates both transports and a single landing is promoted', async () => {
  const { onConsent, track } = await import('../src/lib/measurement/client');
  const calls: unknown[][] = [];
  const bodies: Record<string, unknown>[] = [];
  const original = global.fetch;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  function replace(key: string, descriptor: PropertyDescriptor) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { ...descriptor, configurable: true });
  }
  try {
    replace('window', { value: { fbq: (...args: unknown[]) => calls.push(args) } });
    replace('location', { value: new URL('https://mazle.io/?utm_content=ice&fbclid=click') });
    replace('document', { value: { referrer: '', get cookie() { throw Error('blocked'); } } });
    replace('navigator', { value: { platform: 'test', userAgent: 'Mobile' } });
    for (const key of ['localStorage', 'sessionStorage']) replace(key, { get() { throw Error('blocked'); } });
    global.fetch = async (_, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ stored: true });
    };
    onConsent(null);
    onConsent(false);
    track('start_puzzle', { date, mode: 'classic', scope: 'daily' });
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].pixel, 'consent_blocked');
    assert.ok(!JSON.stringify(bodies).includes('click'));
    assert.ok(!calls.some(c => c[0] === 'track' || c[0] === 'trackCustom'));
    onConsent(true);
    onConsent(true);
    onConsent(false);
    track('solve', { date, mode: 'classic', scope: 'daily' });
    assert.equal(bodies[0].eventId, bodies[2].eventId);
    assert.equal(bodies[0].visitor, bodies[3].visitor);
    assert.equal(bodies[0].session, bodies[3].session);
    assert.equal(bodies[3].allowed, false);
    assert.equal(calls.filter(c => c[0] === 'track').length, 1);
    assert.equal(calls.filter(c => c[0] === 'trackCustom').length, 0);
  } finally {
    global.fetch = original;
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
