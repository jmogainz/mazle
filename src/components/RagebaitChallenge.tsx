'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { onGameEvent } from '@/game/events';
import type { GameControls } from '@/game/PhaserGame';
import { movesShown, ragebaitCheckpoint, ragebaitPuzzle } from '@/game/ragebait';
import type { GameState } from '@/game/types';
import { useBoardSwipe } from '@/game/useBoardSwipe';
import { getNewYorkDateString } from '@/game/puzzleGenerator';
import { track } from '@/lib/measurement/client';
import Header from './Header';
import GameUI from './GameUI';
import HelpModal from './HelpModal';
import Loader from './Loader';
import ResultCharacter from './ResultCharacter';
import styles from '@/app/page.module.css';
import card from './ShareCard.module.css';
import surface from './ResultSurface.module.css';

const PhaserGame = dynamic(() => import('@/game/PhaserGame'), { ssr: false });
const checkpoint = ragebaitCheckpoint();

/** A single unranked life, isolated from daily storage, results and conversions. */
export default function RagebaitChallenge({ onDaily }: { onDaily: () => void }) {
  const controls = useRef<GameControls | null>(null);
  const [context] = useState(() => ({
    mode: 'classic', scope: 'practice', date: getNewYorkDateString(),
  } as const));
  const [ready, setReady] = useState(false);
  const [help, setHelp] = useState(false);
  const [attempt, setAttempt] = useState(1);
  const [result, setResult] = useState<'won' | 'lost' | null>(null);
  const [moved, setMoved] = useState(false);
  const swipe = useBoardSwipe(direction => {
    if (ready && !help && !result) controls.current?.movePlayer(direction);
  });

  useEffect(() => {
    let started = false;
    const offState = onGameEvent('stateUpdate', data => {
      const state = data as GameState;
      if (!controls.current || started || state.moveCount <= movesShown) return;
      started = true;
      setMoved(true);
      track('practice_start', context, { attempt });
      track('first_move', context, { attempt, time_ms: Date.now() - state.startTime });
    });
    const offComplete = onGameEvent('gameComplete', data => {
      if (!started) return;
      const { failed, moveCount, activeTimeMs } = data as {
        failed: boolean; moveCount: number; activeTimeMs?: number;
      };
      setResult(failed ? 'lost' : 'won');
      track(failed ? 'practice_failed' : 'practice_solve', context, {
        attempt, moves: moveCount - movesShown, time_ms: activeTimeMs,
      });
    });
    return () => { offState(); offComplete(); };
  }, [context, attempt]);

  /** Restore before the first frame, without counting the ad's moves as player input. */
  function start(game: GameControls) {
    controls.current = game;
    game.restoreState(checkpoint);
    game.setPaused(help);
    delete document.documentElement.dataset.puzzlePlayed;
    setReady(true);
    if (attempt === 1) track('game_loaded', context);
  }

  /** Only show help on an explicit request, with the challenge paused behind it. */
  function toggleHelp(open: boolean) {
    controls.current?.setPaused(open);
    setHelp(open);
    track(open ? 'help_open' : 'help_dismiss', context);
  }

  /** Give each retry a clean scene without replaying the first five moves. */
  function retry() {
    controls.current = null;
    setReady(false);
    setMoved(false);
    setResult(null);
    setAttempt(value => value + 1);
  }

  return (
    <main className={styles.main} aria-label="Five-move challenge">
      <Header
        puzzleInfo="Five-move challenge"
        onHelpClick={() => toggleHelp(true)}
        showThemeToggle={false}
        rightAction={<button className={surface.secondary} onClick={onDaily}>Daily →</button>}
      />
      <div className={styles.gameWrapper} {...swipe}>
        <div className={styles.gameCluster}>
          <div className={styles.gameUiWrapper}>
            <GameUI key={attempt} puzzleNumber={0} hidePuzzleNumber optimalMoves={ragebaitPuzzle.optimalMoves}
              initialState={checkpoint} showPenalty={false} loading={!ready} isResultModalActive={!!result} />
          </div>
          <div className={styles.gameArea}>
            <div className={styles.gameFrame} aria-busy={!ready}>
              <PhaserGame key={attempt} puzzle={ragebaitPuzzle} onReady={start} />
              {!ready && <div className={styles.frameLoader}><Loader /></div>}
            </div>
          </div>
          <div className={styles.controlsArea}>
            {ready && !moved && <div className={styles.swipeHint}>Swipe to reach the star</div>}
          </div>
        </div>
      </div>
      {help && <HelpModal mode="classic" onClose={() => toggleHelp(false)} />}
      {result && (
        <div className={card.overlay} role="dialog" aria-modal="true" aria-labelledby="challenge-result">
          <div className={card.card}>
            <div className={card.header}>
              <div className={card.characterIcon}><ResultCharacter completed={result === 'won'} /></div>
              <h2 id="challenge-result" className={card.title}>Ad playthrough complete</h2>
              <p className={card.puzzleNumber}>{result === 'won' ? 'Solved in 5 moves!' : 'Out of moves. You get 3 lives in the daily.'}</p>
            </div>
            <div className={card.shareSection}>
              <button className={surface.secondary} onClick={retry}>Try again</button>
              <button className={surface.primary} onClick={onDaily} autoFocus>Try today’s maze</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
