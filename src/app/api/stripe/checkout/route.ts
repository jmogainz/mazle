import { NextResponse } from 'next/server';
import { getEntitlementsForUser, getSessionUserId } from '@/lib/server/identity';
import { jsonError, readJsonBody } from '@/lib/server/responses';
import { archivePrice, getStripe, stripeLifetimePriceId } from '@/lib/server/stripe';
import { getStoredPuzzle } from '@/lib/server/puzzles';
import { env } from '@/lib/server/env';
import { isArchiveDate, archiveLocked } from '@/lib/archive';
import { LAUNCH_DATE_NY, getNewYorkDateString } from '@/game/puzzleGenerator';
import type { CheckoutRequest } from '@/lib/api/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const userId = await getSessionUserId(request);
  if (!userId) return jsonError(401, 'AUTH_REQUIRED', 'Sign in to purchase the archive.');
  const body = await readJsonBody<CheckoutRequest>(request).catch(() => null);
  if (!body?.priceId || body.priceId !== stripeLifetimePriceId()) {
    return jsonError(400, 'INVALID_PRICE', 'Unknown archive price.');
  }
  const today = getNewYorkDateString();
  const date = body.date;
  if (!isArchiveDate(date) || date < LAUNCH_DATE_NY || date > today || !archiveLocked(date, today, false)) {
    return jsonError(400, 'INVALID_DATE', 'Select a locked archive puzzle.');
  }
  try {
    const origin = new URL(env('AUTH_URL') || env('NEXTAUTH_URL') || request.url).origin;
    if (request.headers.get('origin') !== origin) {
      return jsonError(403, 'INVALID_ORIGIN', 'Start checkout from Mazle.');
    }
    const entitlements = await getEntitlementsForUser(userId);
    if (entitlements.archiveAccess) {
      return NextResponse.json({ alreadyOwned: true }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (!(await getStoredPuzzle(date))) {
      return jsonError(404, 'PUZZLE_MISSING', 'Select an available archive puzzle.');
    }
    const price = await archivePrice();
    const checkout = await getStripe().checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price: price.id, quantity: 1 }],
      success_url: `${origin}/archive?checkout=success&d=${date}`,
      cancel_url: `${origin}/archive?checkout=canceled&d=${date}`,
      metadata: { user_id: userId, plan: 'lifetime', price_id: price.id, product: 'mazle_archive' },
    }, { idempotencyKey: `archive:${userId}:${date}:${price.id}:${Math.floor(Date.now() / 60000)}` });
    if (!checkout.url) throw new Error('No Checkout URL');
    return NextResponse.json({ url: checkout.url }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return jsonError(503, 'CHECKOUT_FAILED', 'Unable to start checkout. Please try again later.');
  }
}
