import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/measurement/events';
import { getDbPool } from '@/lib/server/db';
import { getSessionUserId, GUEST_COOKIE } from '@/lib/server/identity';
import { parseEvent, recordEvent } from '@/lib/server/measurement';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 16384;
const RATE_LIMIT = 120;
const RATE_WINDOW_MS = 60_000;

type RateBucket = { start: number; count: number };
const globalForAnalytics = globalThis as typeof globalThis & {
  __mazleAnalyticsRate?: Map<string, RateBucket>;
};

function localOrigins(request: NextRequest) {
  const host = request.headers.get('host');
  return [
    request.nextUrl.origin,
    host ? `${request.nextUrl.protocol}//${host}` : null,
    host ? `https://${host}` : null,
  ].filter((value): value is string => Boolean(value));
}

function rateLimited(request: NextRequest) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = forwarded || request.headers.get('x-real-ip') || 'unknown';
  const now = Date.now();
  const buckets = globalForAnalytics.__mazleAnalyticsRate ??= new Map();
  const bucket = buckets.get(ip);
  if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
    buckets.set(ip, { start: now, count: 1 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_LIMIT;
}

function reject(request: NextRequest) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  const sameOrigin = origin ? localOrigins(request).includes(origin) : site === 'same-origin';
  if (!sameOrigin || site === 'cross-site') return new NextResponse(null, { status: 403 });
  if (!request.headers.get('content-type')?.startsWith('application/json')) return new NextResponse(null, { status: 400 });
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  if (rateLimited(request)) return new NextResponse(null, { status: 429 });
  return null;
}

async function readJson(request: NextRequest) {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function objectBody(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export async function POST(request: NextRequest) {
  const invalid = reject(request);
  if (invalid) return invalid;
  const body = objectBody(await readJson(request));
  const event = body && parseEvent(body);
  if (!body || !event) return new NextResponse(null, { status: 400 });
  if (!process.env.DB_URL) return NextResponse.json({ stored: false });
  try {
    const stored = await recordEvent(event, request.headers, request.cookies.get(GUEST_COOKIE)?.value,
      await getSessionUserId(request), body.cookies as object | undefined);
    return NextResponse.json({ stored });
  } catch {
    return NextResponse.json({ stored: false }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const invalid = reject(request);
  if (invalid) return invalid;
  const body = objectBody(await readJson(request));
  if (!body || !isUuid(body.visitor) || !isUuid(body.eventId) ||
      (body.status !== 'dispatched' && body.status !== 'failed')) return new NextResponse(null, { status: 400 });
  if (!process.env.DB_URL) return NextResponse.json({ stored: false });
  try {
    const result = await getDbPool().query(
      `update analytics_events set pixel_status=$3
       where event_id=$1 and visitor_id=$2 and meta_allowed and pixel_status='queued'`,
      [body.eventId, body.visitor, body.status]
    );
    return NextResponse.json({ stored: !!result.rowCount });
  } catch {
    return NextResponse.json({ stored: false }, { status: 503 });
  }
}
