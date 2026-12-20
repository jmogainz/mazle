'use client';

import { useEffect } from 'react';
import { observeMetaConsent } from '@/utils/consent';
import { onConsent } from '@/lib/measurement/client';

export default function Measurement() {
  useEffect(() => {
    if (!location.pathname.startsWith('/admin')) return observeMetaConsent(onConsent);
  }, []);
  return null;
}
