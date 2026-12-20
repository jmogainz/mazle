import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/measurement/events';
import { getDbPool } from '@/lib/server/db';
import { getSessionUserId, GUEST_COOKIE } from '@/lib/server/identity';
import { parseEvent, recordEvent } from '@/lib/server/measurement';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function reject(request: NextRequest) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  const local = [request.nextUrl.origin, request.nextUrl.protocol + '//' + host, 'https://' + host];
  if ((origin && !local.includes(origin)) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return new NextResponse(null, { status: 403 });
  }
  if (!request.headers.get('content-type')?.startsWith('application/json') ||
      Number(request.headers.get('content-length')) > 16384) return new NextResponse(null, { status: 400 });
}

export async function POST(request: NextRequest) {
  const invalid = reject(request);
  if (invalid) return invalid;
  const body = await request.json().catch(() => null);
  const event = body && parseEvent(body);
  if (!event) return new NextResponse(null, { status: 400 });
  if (!process.env.DB_URL) return NextResponse.json({ stored: false });
  try {
    const stored = await recordEvent(event, request.headers, request.cookies.get(GUEST_COOKIE)?.value,
      await getSessionUserId(request), body.cookies);
    return NextResponse.json({ stored });
  } catch {
    return NextResponse.json({ stored: false }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const invalid = reject(request);
  if (invalid) return invalid;
  const body = await request.json().catch(() => null);
  if (!isUuid(body?.visitor) || !isUuid(body?.eventId) ||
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
