import { archiveLocked, isArchiveDate } from '@/lib/archive';
import { NextRequest, NextResponse } from 'next/server';
import { LAUNCH_DATE_NY, getNewYorkDateString, getPuzzleNumberFromNyDateString } from '@/game/puzzleGenerator';
import { getSessionUserId, getEntitlementsForUser } from '@/lib/server/identity';
import { jsonError } from '@/lib/server/responses';
import { getStoredPuzzle } from '@/lib/server/puzzles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest, context: { params: Promise<{ date: string }> }) {
  const { date } = await context.params;
  if (!isArchiveDate(date)) {
    return jsonError(400, 'INVALID_DATE', 'Invalid date.');
  }

  if (date < LAUNCH_DATE_NY) {
    return jsonError(404, 'OUT_OF_RANGE', 'Date is before launch.');
  }

  const today = getNewYorkDateString();
  if (date > today) {
    return jsonError(404, 'OUT_OF_RANGE', 'Date is in the future.');
  }

  try {
    const userId = await getSessionUserId(request);
    const entitled = userId ? (await getEntitlementsForUser(userId)).archiveAccess : false;

    if (archiveLocked(date, today, entitled)) {
      return jsonError(403, 'ENTITLEMENT_REQUIRED', 'Archive access required.');
    }

    const seed = date;
    const puzzleNumber = getPuzzleNumberFromNyDateString(date);

    const puzzle = await getStoredPuzzle(date);
    if (!puzzle) return jsonError(404, 'PUZZLE_MISSING', 'This puzzle is not available.');

    return NextResponse.json({ date, puzzleNumber, seed, puzzle }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return jsonError(500, 'ARCHIVE_PUZZLE_FAILED', 'Failed to load puzzle.');
  }
}
