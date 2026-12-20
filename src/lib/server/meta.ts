import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { Context, Properties } from '@/lib/measurement/events';

export function capiConfigured() {
  const id = process.env.META_PIXEL_ID;
  return !!(id && /^\d+$/.test(id) && process.env.META_CONVERSIONS_API_TOKEN?.trim() &&
    (!process.env.NEXT_PUBLIC_META_PIXEL_ID || process.env.NEXT_PUBLIC_META_PIXEL_ID === id));
}

export type Conversion = Context & {
  name: string;
  eventId: string;
  visitor: string;
  url: string;
  properties: Properties;
  content?: string;
  cookies?: { fbp?: unknown; fbc?: unknown };
};

export function buildPayload(event: Conversion, headers: Headers) {
  const ip = (headers.get('x-vercel-forwarded-for') || headers.get('x-forwarded-for') ||
    headers.get('x-real-ip'))?.split(',')[0].trim();
  const { fbp, fbc } = event.cookies ?? {};
  return {
    data: [{
      event_name: event.name,
      event_time: Math.floor(Date.now() / 1000),
      event_id: event.eventId,
      action_source: 'website',
      event_source_url: event.url,
      user_data: {
        client_ip_address: ip && isIP(ip) ? ip : undefined,
        client_user_agent: headers.get('user-agent')?.slice(0, 512),
        fbp: typeof fbp === 'string' && /^fb\.\d\.\d{10,13}\.\d{1,32}$/.test(fbp) ? fbp : undefined,
        fbc: typeof fbc === 'string' && /^fb\.\d\.\d{10,13}\.[\w-]{1,500}$/.test(fbc) ? fbc : undefined,
        external_id: [createHash('sha256').update(event.visitor).digest('hex')],
      },
      custom_data: {
        puzzle_date: event.date, mode: event.mode, attempt: event.properties.attempt,
        time_ms: event.properties.time_ms, utm_content: event.content,
      },
    }],
    test_event_code: process.env.META_CAPI_TEST_EVENT_CODE || undefined,
  };
}

export async function sendConversion(event: Conversion, headers: Headers, send = fetch) {
  if (!capiConfigured()) return { status: 'not_configured', error: null };
  const version = process.env.META_GRAPH_API_VERSION || 'v23.0';
  if (!/^v\d+\.0$/.test(version)) return { status: 'failed', error: 'version' };
  const url = `https://graph.facebook.com/${version}/${process.env.META_PIXEL_ID}/events`;
  const body = JSON.stringify(buildPayload(event, headers));
  let error = 'network';
  for (let retry = 0; retry <= 1; retry++) {
    const signal = AbortSignal.timeout(1500);
    try {
      const res = await send(url, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.META_CONVERSIONS_API_TOKEN },
        body,
      });
      if (res.ok) {
        if ((await res.json()).events_received === 1) return { status: 'sent', error: null };
        error = 'unacknowledged';
        break;
      }
      error = 'http_' + res.status;
      if (res.status < 500) break;
    } catch {
      error = signal.aborted ? 'timeout' : 'network';
    }
  }
  return { status: 'failed', error };
}
