import { NextRequest, NextResponse } from 'next/server';
import { fillDailyCache } from '@/lib/server/dailyGeneration';
import { generateDailyWasm } from '@/lib/server/dailyWasm';
import { isDevMode } from '@/lib/server/env';
import { getKvRedis } from '@/lib/server/redis';

// This route uses request.headers, Redis, and external API calls - must be dynamic
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * GET /api/cron/generate
 *
 * At 03:00 UTC, fill today and the next two New York dates using the browser's WASM generator.
 * Vercel sends CRON_SECRET as a bearer token. Only local development can omit it.
 * Store in Vercel KV with no TTL (supports archive calendar).
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authorized = cronSecret
    ? request.headers.get('authorization') === `Bearer ${cronSecret}`
    : isDevMode() && !process.env.VERCEL;
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const redis = getKvRedis();
  if (!redis) {
    return NextResponse.json({ success: false, error: 'KV is not configured' }, { status: 500 });
  }

  const report = await fillDailyCache(redis, generateDailyWasm);
  console.log('[cron/generate]', report.results);
  return NextResponse.json(
    { ...report, generatedAt: new Date().toISOString() },
    { status: report.success ? 200 : 500 },
  );
}
