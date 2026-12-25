'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { onGameEvent } from '@/game/events';
import type { GameControls } from '@/game/PhaserGame';
import { movesLeft, movesShown, ragebaitCheckpoint, ragebaitPuzzle } from '@/game/ragebait';
import type { GameState } from '@/game/types';
import { useBoardSwipe } from '@/game/useBoardSwipe';
import { getNewYorkDateString } from '@/game/puzzleGenerator';
import { track } from '@/lib/measurement/client';
import { useBoardInput, type SceneInput } from '@/lib/measurement/useBoardInput';
import { useSurfaceMeasurement } from '@/lib/measurement/useSurfaceMeasurement';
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
  const frame = useRef<HTMLDivElement>(null);
  const furthestStep = useRef(0);
  const nextStep = useRef(1);
  const input = useBoardInput(context, 'challenge');
  useSurfaceMeasurement(frame, context, 'challenge', ready && !help && !result ? 'board' : null);
  const swipe = useBoardSwipe(direction => {
    if (help || result) return;
    if (!ready) input('swipe', 'early', nextStep.current, attempt);
    else controls.current?.movePlayer(direction);
  }, kind => {
    if (help || result) return;
    const outcome = !ready ? 'early' : kind === 'tap' ? 'short' : 'blocked';
    input(kind, outcome, nextStep.current, attempt);
  });

  useEffect(() => {
    let started = false;
    const offInput = onGameEvent('boardInput', data => {
      const event = data as SceneInput;
      if (!controls.current) return;
      input(event.input, event.outcome, Math.min(event.step - movesShown, movesLeft), attempt);
    });
    const offState = onGameEvent('stateUpdate', data => {
      const state = data as GameState;
      const step = state.moveCount - movesShown;
      if (!controls.current || step < 1 || step > movesLeft) return;
      nextStep.current = Math.min(step + 1, movesLeft);
      const elapsed = Date.now() - state.startTime;
      if (!started) {
        started = true;
        setMoved(true);
        track('practice_start', context, { surface: 'challenge', attempt });
        track('first_move', context, { surface: 'challenge', attempt, time_ms: elapsed });
      }
      if (step > furthestStep.current) {
        furthestStep.current = step;
        track('challenge_step', context, { surface: 'challenge', step, attempt, time_ms: elapsed });
      }
    });
    const offComplete = onGameEvent('gameComplete', data => {
      if (!started) return;
      const { failed, moveCount, activeTimeMs } = data as {
        failed: boolean; moveCount: number; activeTimeMs?: number;
      };
      setResult(failed ? 'lost' : 'won');
      track(failed ? 'practice_failed' : 'practice_solve', context, {
        surface: 'challenge', attempt, moves: moveCount - movesShown, time_ms: activeTimeMs,
      });
    });
    return () => { offInput(); offState(); offComplete(); };
  }, [context, attempt, input]);

  /** Restore before the first frame, without counting the ad's moves as player input. */
  function start(game: GameControls) {
    controls.current = game;
    game.restoreState(checkpoint);
    game.setPaused(help);
    delete document.documentElement.dataset.puzzlePlayed;
    setReady(true);
    if (attempt === 1) track('game_loaded', context, { surface: 'challenge' });
  }

  /** Only show help on an explicit request, with the challenge paused behind it. */
  function toggleHelp(open: boolean) {
    controls.current?.setPaused(open);
    setHelp(open);
    track(open ? 'help_open' : 'help_dismiss', context, { surface: 'challenge' });
  }

  /** Distinguish the header shortcut from each result's daily handoff. */
  function daily(action: 'daily_header' | 'daily_win' | 'daily_loss') {
    track('challenge_action', context, { surface: 'challenge', action, attempt });
    onDaily();
  }

  /** Give each retry a clean scene without replaying the first five moves. */
  function retry() {
    if (attempt === 1) track('challenge_action', context, { surface: 'challenge', action: 'retry', attempt });
    nextStep.current = 1;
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
        rightAction={<button className={surface.secondary} onClick={() => daily('daily_header')}>Daily →</button>}
      />
      <div className={styles.gameWrapper} {...swipe}>
        <div className={styles.gameCluster}>
          <div className={styles.gameUiWrapper}>
            <GameUI key={attempt} puzzleNumber={0} hidePuzzleNumber optimalMoves={ragebaitPuzzle.optimalMoves}
              initialState={checkpoint} showPenalty={false} loading={!ready} isResultModalActive={!!result} />
          </div>
          <div className={styles.gameArea}>
            <div ref={frame} className={styles.gameFrame} aria-busy={!ready}>
              <PhaserGame key={attempt} puzzle={ragebaitPuzzle} onReady={start} />
              {!ready && <div className={styles.frameLoader}><Loader /></div>}
            </div>
          </div>
          <div className={styles.controlsArea}>
            {ready && !moved && <div className={styles.swipeHint}>Swipe to reach the star</div>}
          </div>
        </div>
      </div>
      {(ready || help) && <HelpModal open={help} mode="classic" onClose={() => toggleHelp(false)} />}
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
              <button className={surface.primary} onClick={() => daily(result === 'won' ? 'daily_win' : 'daily_loss')} autoFocus>Try today’s maze</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
