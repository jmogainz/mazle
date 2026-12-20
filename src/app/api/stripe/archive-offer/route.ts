import { NextResponse } from 'next/server';
import { jsonError } from '@/lib/server/responses';
import { archivePrice } from '@/lib/server/stripe';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const price = await archivePrice();
    return NextResponse.json({
      plans: [{ id: 'lifetime', priceId: price.id, formattedPrice: '$5', currency: 'usd', purchaseType: 'one_time' }],
      defaultPlanId: 'lifetime',
      grants: ['archive_access', 'ads_removed'],
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return jsonError(503, 'ARCHIVE_UNAVAILABLE', 'Archive purchases are temporarily unavailable.');
  }
}
