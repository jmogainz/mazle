'use client';

import { useEffect, useState } from 'react';
import ArchiveView from '@/components/ArchiveView';
import OverlayShell from '@/components/OverlayShell';
import AccountView from '@/components/AccountView';
import AdSlot from '@/components/AdSlot';
import { onGameEvent } from '@/game/events';

type ArchiveRouteClientProps = {
  presentation: 'overlay' | 'page';
  initialTodayNy: string;
  initialDate?: string | null;
  initialPaywallDate?: string | null;
  initialCheckout?: string | null;
};

function parseArchiveCallbackUrl(data: unknown): string | undefined {
  if (!data || typeof data !== 'object' || !('callbackUrl' in data)) return undefined;
  const value = (data as { callbackUrl?: unknown }).callbackUrl;
  if (typeof value !== 'string') return undefined;
  return value === '/archive' || value.startsWith('/archive?') ? value : undefined;
}

export default function ArchiveRouteClient({
  presentation,
  initialTodayNy,
  initialDate = null,
  initialPaywallDate = null,
  initialCheckout = null,
}: ArchiveRouteClientProps) {
  const [showAccount, setShowAccount] = useState(false);
  const [signInCallbackUrl, setSignInCallbackUrl] = useState<string | undefined>(undefined);

  useEffect(() => {
    return onGameEvent('openAccount', (data) => {
      setSignInCallbackUrl(parseArchiveCallbackUrl(data));
      setShowAccount(true);
    });
  }, []);

  return (
    <>
      <ArchiveView
        presentation={presentation}
        initialTodayNy={initialTodayNy}
        initialDate={initialDate}
        initialPaywallDate={initialPaywallDate}
        initialCheckout={initialCheckout}
        accountOpen={showAccount}
      />
      {showAccount && (
        <OverlayShell
          title="Account"
          variant="overlay"
          onClose={() => {
            setShowAccount(false);
            setSignInCallbackUrl(undefined);
          }}
        >
          <AccountView mode="classic" signInCallbackUrl={signInCallbackUrl} />
          <AdSlot placement="account" />
        </OverlayShell>
      )}
    </>
  );
}
