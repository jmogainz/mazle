import { Suspense } from 'react';
import ArchiveRouteClient from '@/components/ArchiveRouteClient';

export const dynamic = 'force-dynamic';

function getInitialTodayNy(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

function firstParam(value?: string | string[]): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

export default async function ArchiveOverlayPage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string | string[]; paywall?: string | string[]; checkout?: string | string[] }>;
}) {
  const params = await searchParams;
  const d = firstParam(params.d);
  const paywall = firstParam(params.paywall);
  const checkout = firstParam(params.checkout);
  const initialTodayNy = getInitialTodayNy();
  return (
    <Suspense fallback={<div style={{ padding: '1rem' }}>Loading archive…</div>}>
      <ArchiveRouteClient
        presentation="overlay"
        initialTodayNy={initialTodayNy}
        initialDate={d}
        initialPaywallDate={paywall === '1' ? d : null}
        initialCheckout={checkout}
      />
    </Suspense>
  );
}
