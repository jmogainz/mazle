'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Loader from '@/components/Loader';
import MazleHome from '@/components/MazleHome';
import RagebaitChallenge from '@/components/RagebaitChallenge';
import { isRagebaitVisit } from '@/game/ragebait';

/** Keep the unscored challenge and the daily game's listeners mutually exclusive. */
function Entry() {
  const params = useSearchParams();
  const [fromChallenge, setFromChallenge] = useState(false);

  if (isRagebaitVisit(params)) {
    return <RagebaitChallenge onDaily={() => {
      setFromChallenge(true);
      window.history.replaceState(null, '', '/');
    }} />;
  }

  return <MazleHome fromChallenge={fromChallenge} />;
}

export default function Home() {
  return <Suspense fallback={<Loader />}><Entry /></Suspense>;
}
