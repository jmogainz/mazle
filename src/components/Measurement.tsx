'use client';

import { useEffect } from 'react';
import { observeMetaConsent } from '@/utils/consent';
import { onConsent, observeJourney } from '@/lib/measurement/client';

export default function Measurement() {
  useEffect(() => {
    if (location.pathname.startsWith('/admin')) return;
    const stopConsent = observeMetaConsent(onConsent);
    const stopJourney = observeJourney();
    return () => {
      stopJourney?.();
      stopConsent?.();
    };
  }, []);
  return null;
}
