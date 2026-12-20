import { storedArchiveDates } from '@/lib/server/puzzles';
import { archiveLocked, isArchiveDate } from '@/lib/archive';
import { NextResponse } from 'next/server';
import { addDays } from '@/lib/date';
import { LAUNCH_DATE_NY, getNewYorkDateString } from '@/game/puzzleGenerator';
import { getSessionUserId, getEntitlementsForUser } from '@/lib/server/identity';
import { jsonError } from '@/lib/server/responses';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');

  if (!isArchiveDate(from) || !isArchiveDate(to) || from > to) {
    return jsonError(400, 'INVALID_RANGE', 'from/to must be YYYY-MM-DD.');
  }

  try {
    const userId = await getSessionUserId(request);
    const entitled = userId ? (await getEntitlementsForUser(userId)).archiveAccess : false;
    const today = getNewYorkDateString();

    const start = from < LAUNCH_DATE_NY ? LAUNCH_DATE_NY : from;
    const end = to;
    const days: Array<{ date: string; locked: boolean }> = [];

    let cursor = start;
    while (cursor <= end) {
      const locked = archiveLocked(cursor, today, entitled);
      days.push({ date: cursor, locked });
      cursor = addDays(cursor, 1);
      if (days.length > 62) return jsonError(400, 'INVALID_RANGE', 'Choose at most 62 days.');
    }

    const stored = await storedArchiveDates(days.filter(d => d.date < today).map(d => d.date));
    return NextResponse.json({
      entitled,
      days: days.map(day => ({ ...day, available: day.date === today || stored.has(day.date) })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return jsonError(503, 'ARCHIVE_FAILED', 'Unable to check saved puzzles.');
  }
}
