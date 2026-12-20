'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { ErrorBoundary, Header, HelpModal, Loader, ShareCard, StatsModal, GameUI, AdSlot } from '@/components';
import MoreMenuModal from '@/components/MoreMenuModal';
import OverlayShell from '@/components/OverlayShell';
import AccountView from '@/components/AccountView';
import LeaderboardView from '@/components/LeaderboardView';
import HallOfFameView from '@/components/HallOfFameView';
import { useGameMeasurement } from '@/lib/measurement/useGameMeasurement';
import { onGameEvent, emitGameEvent, TILE_SIZE, getNewYorkDateString, type Direction, type PuzzleData } from '@/game';
import type { GameControls } from '@/game/PhaserGame';
import { api } from '@/lib/api';
import { cachedApi, prefetchAccount, prefetchLeaderboard, readCachedMe } from '@/lib/api/cached';
import { getPlayerStats, getStorageScope, setStorageScope } from '@/utils/storage';
import { useGlobalSwipeMoves } from '@/game/useGlobalSwipeMoves';
import type { TrailResult } from '@/game/types';
import baseStyles from '@/app/page.module.css';
import styles from './play-client.module.css';

const PhaserGame = dynamic(() => import('@/game/PhaserGame'), {
  ssr: false,
  loading: () => (
    <div className={baseStyles.loading}>
      <Loader text="Loading puzzle..." />
    </div>
  ),
});

function isValidNyDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export default function ArchivePlayClient({ date }: { date: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [puzzle, setPuzzle] = useState<PuzzleData | null>(null);
  const [puzzleNumber, setPuzzleNumber] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<{ kind: 'invalid' | 'locked' | 'missing' | 'unknown'; message: string } | null>(null);

  const [stats, setStats] = useState(() => getPlayerStats(undefined, undefined, 'trail'));
  const [accountMe, setAccountMe] = useState(() => readCachedMe('trail'));
  const [showShareCard, setShowShareCard] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [showHallOfFame, setShowHallOfFame] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [trailResult, setTrailResult] = useState<TrailResult | null>(null);
  const [isGameReady, setIsGameReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showInlineResult, setShowInlineResult] = useState(false);
  const [tapToPlayHeld, setTapToPlayHeld] = useState(false);
  const tapToPlayHeldTimer = useRef<number>(0);
  const [initialStats, setInitialStats] = useState<{
    lives?: number;
    currentAttemptMoves?: number;
    moveCount?: number;
    elapsedTimeMs?: number;
    penaltyTimeMs?: number;
  } | null>(null);

  const gameControlsRef = useRef<GameControls | null>(null);
  const gameFrameRef = useRef<HTMLDivElement | null>(null);
  const gameStageRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const [gameFrameSizePx, setGameFrameSizePx] = useState<{ width: number; height: number } | null>(null);

  const safeDate = useMemo(() => (isValidNyDateString(date) ? date : null), [date]);
  useGameMeasurement({ date: safeDate ?? getNewYorkDateString(), mode: 'trail', scope: 'archive' },
    !!puzzle && isGameReady, showHelp);
  const expectedPath = safeDate ? `/play/${safeDate}` : null;
  const isRouteOverlayOpen = expectedPath != null && pathname !== expectedPath;
  const isModalOpen = showHelp || showStats || showShareCard || showMenu || showLeaderboard || showHallOfFame || showAccount;
  const shouldPause = isRouteOverlayOpen || isModalOpen;

  useEffect(() => {
    let cancelled = false;
    cachedApi
      .me('trail')
      .then((me) => {
        setAccountMe(me ?? null);
        const scope = me?.mode === 'user' && me.userId ? `user:${me.userId}` : 'guest';
        setStorageScope(scope);
        if (!cancelled) {
          setStats(getPlayerStats(scope, undefined, 'trail'));
        }
      })
      .catch(() => {
        setAccountMe(readCachedMe('trail'));
        const fallbackScope = getStorageScope();
        setStorageScope(fallbackScope);
        if (!cancelled) {
          setStats(getPlayerStats(fallbackScope, undefined, 'trail'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const todayNy = getNewYorkDateString();
    const runPrefetch = () => {
      prefetchAccount('trail');
      prefetchLeaderboard(todayNy, 200);
    };

    const ric = (window as any).requestIdleCallback as ((cb: IdleRequestCallback, opts?: { timeout: number }) => number) | undefined;
    const cic = (window as any).cancelIdleCallback as ((id: number) => void) | undefined;
    if (typeof ric === 'function') {
      const id = ric(runPrefetch, { timeout: 1500 });
      return () => cic?.(id);
    }

    const id = window.setTimeout(runPrefetch, 800);
    return () => window.clearTimeout(id);
  }, []);

  // Sync CSS custom property to the real visual viewport height (iOS-safe)
  useEffect(() => {
    function setVH() {
      const vh = window.visualViewport?.height || window.innerHeight;
      document.documentElement.style.setProperty('--vh', `${vh}px`);
    }

    window.visualViewport?.addEventListener('resize', setVH);
    window.visualViewport?.addEventListener('scroll', setVH);
    window.addEventListener('resize', setVH);
    setVH();

    return () => {
      window.visualViewport?.removeEventListener('resize', setVH);
      window.visualViewport?.removeEventListener('scroll', setVH);
      window.removeEventListener('resize', setVH);
    };
  }, []);

  useEffect(() => {
    gameControlsRef.current?.setPaused?.(shouldPause);
  }, [shouldPause]);

  useEffect(() => {
    if (!safeDate) {
      setLoadError({ kind: 'invalid', message: 'Invalid date.' });
      return;
    }

    let cancelled = false;
    setLoadError(null);
    setPuzzle(null);
    setPuzzleNumber(null);
    setTrailResult(null);
    setShowShareCard(false);
    setShowInlineResult(false);
    setIsPlaying(false);
    setInitialStats(null);

    api
      .archivePuzzle(safeDate)
      .then((res) => {
        if (cancelled) return;
        setPuzzle({ ...res.puzzle, variant: 'archive' });
        setPuzzleNumber(res.puzzleNumber);
      })
      .catch((err) => {
        if (cancelled) return;
        const errorCode = err && typeof err === 'object' ? (err as any).errorCode : null;
        if (errorCode === 'ENTITLEMENT_REQUIRED') {
          setLoadError({ kind: 'locked', message: 'This day is locked. Unlock the archive to play past puzzles.' });
        } else if ((err as any)?.status === 404) {
          setLoadError({ kind: 'missing', message: 'That puzzle is not available.' });
        } else {
          setLoadError({ kind: 'unknown', message: 'Failed to load puzzle.' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [safeDate]);

  useEffect(() => {
    const unsubscribeComplete = onGameEvent('gameComplete', (data) => {
      const result = data as { moveCount: number; timeMs: number; activeTimeMs?: number; optimalMoves: number; failed?: boolean; attempts?: any[] };
      if (!safeDate) return;
      const par = typeof result.optimalMoves === 'number' && result.optimalMoves > 0
        ? Math.round(result.optimalMoves)
        : (puzzle?.optimalMoves ?? 10);
      const moveCount = Math.max(1, Math.round(result.moveCount ?? 0));
      const activeTimeMs = Math.max(
        0,
        Math.round(
          typeof result.activeTimeMs === 'number' && Number.isFinite(result.activeTimeMs)
            ? result.activeTimeMs
            : (result.timeMs ?? 0)
        )
      );
      const nextResult: TrailResult = {
        date: safeDate,
        completed: true,
        activeTimeMs,
        moveCount,
        par,
        puzzleNumber: puzzleNumber ?? 0,
        cleanPar: moveCount === par,
        seed: safeDate,
      };
      setTrailResult(nextResult);
      setShowShareCard(true);
      setIsPlaying(false);
      // Notify LeaderboardView to refresh with latest data
      emitGameEvent('leaderboardRefresh', {});

      setInitialStats({
        moveCount,
        currentAttemptMoves: moveCount,
        elapsedTimeMs: 0,
        penaltyTimeMs: 0,
      });
    });

    const unsubscribeOpenAccount = onGameEvent('openAccount', () => {
      setShowAccount(true);
    });

    return () => {
      unsubscribeComplete();
      unsubscribeOpenAccount();
    };
  }, [puzzle?.optimalMoves, puzzleNumber, safeDate]);

  const puzzleWidth = puzzle?.width ?? 10;
  const puzzleHeight = puzzle?.height ?? 10;
  const BUFFER = 16;
  const baseWidth = puzzleWidth * TILE_SIZE + BUFFER * 2;
  const baseHeight = puzzleHeight * TILE_SIZE + BUFFER * 2;

  useEffect(() => {
    const stage = gameStageRef.current;
    if (!stage) return;

    let rafId: number | null = null;
    const update = () => {
      const computedStyle = window.getComputedStyle(stage);
      const paddingX =
        parseFloat(computedStyle.paddingLeft || '0') + parseFloat(computedStyle.paddingRight || '0');
      const paddingY =
        parseFloat(computedStyle.paddingTop || '0') + parseFloat(computedStyle.paddingBottom || '0');

      const availableWidth = stage.clientWidth - paddingX;
      const availableHeight = stage.clientHeight - paddingY;
      if (availableWidth <= 0 || availableHeight <= 0) return;

      const scale = Math.min(1, availableWidth / baseWidth, availableHeight / baseHeight);
      const width = Math.max(1, Math.floor(baseWidth * scale));
      const height = Math.max(1, Math.floor(baseHeight * scale));

      setGameFrameSizePx((prev) => {
        if (prev && prev.width === width && prev.height === height) return prev;
        return { width, height };
      });
    };

    const scheduleUpdate = () => {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        update();
      });
    };

    scheduleUpdate();
    const resizeObserver = new ResizeObserver(scheduleUpdate);
    resizeObserver.observe(stage);
    window.visualViewport?.addEventListener('resize', scheduleUpdate);
    window.addEventListener('resize', scheduleUpdate);

    return () => {
      if (rafId != null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.visualViewport?.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [baseWidth, baseHeight]);

  const canAcceptMove = useCallback(() => gameControlsRef.current?.canAcceptMoveInput?.() ?? false, []);
  const move = useCallback((dir: Direction) => gameControlsRef.current?.movePlayer(dir), []);

  useGlobalSwipeMoves({
    enabled: !!puzzle && isGameReady && isPlaying,
    blocked: shouldPause,
    baseWidth,
    baseHeight,
    gameFrameRef,
    canAcceptMove,
    onMove: move,
  });

  const handleGameReady = useCallback((controls: GameControls) => {
    gameControlsRef.current = controls;
    setIsGameReady(true);
    controls.setPaused(shouldPause);

    const me = readCachedMe();
    emitGameEvent('cosmeticsUpdate', me?.mode === 'user' && me.profile ? me.profile : { characterId: 'default', skinId: 'default' });
  }, [shouldPause]);

  const handleBegin = useCallback(() => {
    setIsPlaying(true);
    gameControlsRef.current?.start();
  }, []);

  const handleRestart = useCallback(() => {
    setIsPlaying(false);
    gameControlsRef.current?.restart();
    setTrailResult(null);
    setShowShareCard(false);
    setShowInlineResult(false);
    setInitialStats(null);
  }, []);

  const showAnalysis = useCallback(() => {
    gameControlsRef.current?.showAnalysis([]);
  }, []);

  const handleViewResult = useCallback(() => {
    showAnalysis();
    setShowInlineResult(true);
    setIsPlaying(false);
    setShowShareCard(false);
  }, [showAnalysis]);

  const handleShowShareCard = useCallback(() => {
    showAnalysis();
    setShowInlineResult(true);
    setIsPlaying(false);
    setShowShareCard(true);
  }, [showAnalysis]);

  const handleCloseShareCard = useCallback(() => {
    setShowShareCard(false);
    setShowInlineResult(true);
    showAnalysis();
  }, [showAnalysis]);

  const isPostGame = !isPlaying && !!trailResult;
  const shouldBlur = showShareCard || (!isPlaying && isGameReady && !showInlineResult);
  const useLightBlur =
    showMenu &&
    !showShareCard &&
    !showHelp &&
    !showStats &&
    !showLeaderboard &&
    !showAccount &&
    !showHallOfFame;
  const showResultsButton = showInlineResult;

  const handleOpenStats = useCallback(() => {
    setStats(getPlayerStats(undefined, undefined, 'trail'));
    setShowStats(true);
  }, []);

  const onBackToToday = useCallback(() => {
    router.push('/');
  }, [router]);

  const onBackToArchive = useCallback(() => {
    router.push(safeDate ? `/archive?d=${safeDate}` : '/archive');
  }, [router, safeDate]);

  const onUnlockArchive = useCallback(() => {
    if (!safeDate) return;
    router.push(`/archive?paywall=1&d=${encodeURIComponent(safeDate)}`);
  }, [router, safeDate]);

  if (loadError) {
    return (
      <main className={`${baseStyles.main} bg-pattern`} style={{ justifyContent: 'flex-start' }}>
        <Header
          showThemeToggle={false}
          streak={accountMe?.mode === 'user' && accountMe.stats ? accountMe.stats.playedStreak : (stats.currentStreak || 0)}
          onHelpClick={() => setShowHelp(true)}
          onMenuClick={() => setShowMenu(true)}
          menuButtonRef={menuButtonRef}
        />
        <MoreMenuModal
          open={showMenu}
          onClose={() => setShowMenu(false)}
          onOpenStats={handleOpenStats}
          onOpenLeaderboard={() => setShowLeaderboard(true)}
          onOpenHallOfFame={() => setShowHallOfFame(true)}
          onOpenAccount={() => setShowAccount(true)}
          triggerButtonRef={menuButtonRef}
        />
        <div className={styles.errorCard}>
          <div className={styles.errorTitle}>
            {loadError.kind === 'locked' ? 'Locked day' : loadError.kind === 'invalid' ? 'Invalid date' : 'Unavailable'}
          </div>
          <div className={styles.errorText}>{loadError.message}</div>
          <div className={styles.actions}>
            <button type="button" className={styles.secondaryButton} onClick={onBackToArchive}>
              Back to Archive
            </button>
            <button type="button" className={styles.secondaryButton} onClick={onBackToToday}>
              Back to Today
            </button>
            {loadError.kind === 'locked' && (
              <button type="button" className={styles.primaryButton} onClick={onUnlockArchive}>
                Unlock Archive
              </button>
            )}
          </div>
        </div>
        {showHelp && <HelpModal onClose={() => setShowHelp(false)} hintsEnabled={false} />}
        {showStats && <StatsModal stats={stats} mode="trail" onClose={() => setShowStats(false)} />}
      </main>
    );
  }

  if (!puzzle || puzzleNumber == null || !safeDate) {
    return (
      <main className={`${baseStyles.main} bg-pattern`} style={{ justifyContent: 'center' }}>
        <Loader text="Loading puzzle..." />
      </main>
    );
  }

  const archiveDateLabel = new Date(safeDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const puzzleLabel = `#${puzzleNumber} · ${safeDate} (Archive)`;

  return (
    <ErrorBoundary>
      <main className={`${baseStyles.main} bg-pattern`}>
        <Header
          showThemeToggle={false}
          streak={accountMe?.mode === 'user' && accountMe.stats ? accountMe.stats.playedStreak : (stats.currentStreak || 0)}
          onHelpClick={() => setShowHelp(true)}
          onMenuClick={() => setShowMenu(true)}
          menuButtonRef={menuButtonRef}
        />

        <div className={baseStyles.gameWrapper}>
          <nav className={styles.topRow} aria-label="Archive navigation">
            <button type="button" className={styles.backButton} onClick={onBackToArchive}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m15 5-7 7 7 7" />
              </svg>
              Archive
            </button>
            <button type="button" className={styles.backButton} onClick={onBackToToday}>Today</button>
            <button aria-label="Podium" title="Podium" type="button" className={styles.backButton} onClick={() => setShowHallOfFame(true)}>
              <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 4h12v5a6 6 0 0 1-12 0zM6 6H2q0 6 5 6m11-6h4q0 6-5 6m-5 3v5m-4 1h8" />
              </svg>
            </button>
          </nav>

          <div className={baseStyles.puzzleNumberBanner}>
            <div className={styles.puzzleNumberBlock}>
              <span className={baseStyles.puzzleNumberText}>Mazle #{puzzleNumber}</span>
              <time className={styles.puzzleDateText} dateTime={safeDate}>
                {archiveDateLabel}
              </time>
            </div>
          </div>

          <GameUI
            puzzleNumber={puzzleNumber}
            puzzleLabel={puzzleLabel}
            optimalMoves={puzzle.optimalMoves}
            mode="trail"
            variant="header"
            hidePuzzleNumber={true}
            hintsEnabled={false}
            initialState={initialStats ?? undefined}
            frozen={isPostGame}
          />

          <div ref={gameStageRef} className={baseStyles.gameArea}>
            <div
              ref={gameFrameRef}
              className={`${baseStyles.gameFrame} ${shouldBlur ? (useLightBlur ? baseStyles.gameFrameBlurredLight : baseStyles.gameFrameBlurred) : ''}`}
              style={{
                width: gameFrameSizePx ? `${gameFrameSizePx.width}px` : undefined,
                height: gameFrameSizePx ? `${gameFrameSizePx.height}px` : undefined,
              }}
            >
              <PhaserGame
                puzzle={puzzle}
                mode="trail"
                viewportWidth={baseWidth}
                viewportHeight={baseHeight}
                onReady={handleGameReady}
              />
              <div className={`${baseStyles.darkOverlay} ${shouldBlur ? baseStyles.darkOverlayVisible : ''}`} />
              {!isPlaying && isGameReady && !showInlineResult && !showShareCard && (
                <div className={baseStyles.startOverlay}>
                  {isPostGame ? (
                    <div className={baseStyles.previousResult}>
                      <p>You already finished this puzzle.</p>
                      <button onClick={handleViewResult} className={baseStyles.viewResultButton}>
                        View Result
                      </button>
                      <button onClick={handleRestart} className={baseStyles.viewResultButton} style={{ marginTop: '0.5rem' }}>
                        Replay
                      </button>
                    </div>
                  ) : (
                    <button
                      className={`${baseStyles.tapToPlayOverlay} ${tapToPlayHeld ? baseStyles.tapToPlayHeld : ''}`}
                      onClick={handleBegin}
                      onPointerDown={() => {
                        tapToPlayHeldTimer.current = window.setTimeout(() => setTapToPlayHeld(true), 120);
                      }}
                      onPointerUp={() => {
                        clearTimeout(tapToPlayHeldTimer.current);
                        setTapToPlayHeld(false);
                      }}
                      onPointerCancel={() => {
                        clearTimeout(tapToPlayHeldTimer.current);
                        setTapToPlayHeld(false);
                      }}
                    >
                      Tap to Play
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className={baseStyles.controlsArea}>
            <button
              className={baseStyles.shareButton}
              onClick={handleShowShareCard}
              style={{
                visibility: showResultsButton ? 'visible' : 'hidden',
                opacity: showResultsButton ? 1 : 0,
                transform: showResultsButton ? 'scale(1)' : 'scale(0.9)',
                pointerEvents: showResultsButton ? 'auto' : 'none',
              }}
            >
              Share Score
            </button>
          </div>
        </div>

        <footer className={baseStyles.footer}>
          <p>Use arrow keys or swipe to move</p>
        </footer>

        <MoreMenuModal
          open={showMenu}
          onClose={() => setShowMenu(false)}
          onOpenStats={handleOpenStats}
          onOpenLeaderboard={() => setShowLeaderboard(true)}
          onOpenHallOfFame={() => setShowHallOfFame(true)}
          onOpenAccount={() => setShowAccount(true)}
          triggerButtonRef={menuButtonRef}
        />

        <OverlayShell
          title="Leaderboard"
          // subtitle="Today"
          variant="overlay"
          onClose={() => setShowLeaderboard(false)}
          open={showLeaderboard}
        >
          <LeaderboardView />
          <AdSlot placement="leaderboard" />
        </OverlayShell>

        {showHallOfFame && (
          <OverlayShell
            title="Hall of Fame"
            subtitle="Podium history"
            variant="overlay"
            onClose={() => setShowHallOfFame(false)}
          >
            <HallOfFameView initialDate={safeDate} mode="trail" />
            <AdSlot placement="leaderboard" />
          </OverlayShell>
        )}

        {showAccount && (
          <OverlayShell
            title="Account"
            // subtitle="Name, sign-in, settings"
            variant="overlay"
            onClose={() => setShowAccount(false)}
          >
            <AccountView mode="trail" />
            <AdSlot placement="account" />
          </OverlayShell>
        )}

        {showShareCard && trailResult && (
          <ShareCard
            measurement={{ date: safeDate ?? getNewYorkDateString(), mode: 'trail', scope: 'archive' }}
            puzzleNumber={puzzleNumber}
            puzzleLabel={puzzleLabel}
            archiveDateLabel={archiveDateLabel}
            mode="trail"
            trailResult={trailResult}
            timeMs={trailResult.activeTimeMs}
            optimalMoves={trailResult.par}
            mapType={puzzle.mapType}
            secondaryActionLabel="Back to Archive"
            onSecondaryAction={onBackToArchive}
            footerText="Pick another day in the Archive."
            onClose={handleCloseShareCard}
          />
        )}

        {showStats && <StatsModal stats={stats} mode="trail" onClose={() => setShowStats(false)} />}
        {showHelp && <HelpModal onClose={() => setShowHelp(false)} hintsEnabled={false} />}
      </main>
    </ErrorBoundary>
  );
}
