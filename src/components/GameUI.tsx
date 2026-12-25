'use client';

import { useState, useEffect, useRef } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { GameState, GameMode } from '@/game/types';
import { emitGameEvent, onGameEvent } from '@/game/events';
import { formatTime } from '@/utils/storage';
import { STORAGE_KEYS, DEFAULT_LIVES } from '@/constants/game';
import styles from './GameUI.module.css';

interface InitialGameState {
  lives?: number;
  currentAttemptMoves?: number;
  moveCount?: number;
  elapsedTimeMs?: number;
  penaltyTimeMs?: number;
  maxLives?: number;
}

interface GameUIProps {
  puzzleNumber: number;
  puzzleLabel?: string;
  optimalMoves: number;
  mode?: GameMode;
  variant?: 'header' | 'footer';
  hidePuzzleNumber?: boolean;
  initialState?: InitialGameState;
  frozen?: boolean; // When true, ignore game events (for completed game display)
  maxLives?: number; // Override default lives (for dev tools)
  hintsEnabled?: boolean;
  showPenalty?: boolean;
  onReviewAttempt?: (index: number | null) => void;
  reviewAttemptIndex?: number | null;
  loading?: boolean; // When true, show skeleton placeholders
  analysisAnimationComplete?: boolean; // When true, solution animation has finished
  isResultModalActive?: boolean; // When true, the scorecard/share card is visible
}

export default function GameUI({
  puzzleNumber,
  puzzleLabel,
  optimalMoves,
  mode = 'classic',
  variant = 'header',
  hidePuzzleNumber = false,
  initialState,
  frozen = false,
  maxLives: propMaxLives,
  hintsEnabled = true,
  showPenalty = true,
  onReviewAttempt,
  reviewAttemptIndex,
  loading = false,
  analysisAnimationComplete = false,
  isResultModalActive = false,
}: GameUIProps) {
  const [currentAttemptMoves, setCurrentAttemptMoves] = useState(initialState?.currentAttemptMoves ?? 0);
  const [moveCount, setMoveCount] = useState(
    initialState?.moveCount ?? initialState?.currentAttemptMoves ?? 0
  );
  const [maxLives, setMaxLives] = useState(propMaxLives ?? initialState?.maxLives ?? DEFAULT_LIVES);
  const [lives, setLives] = useState(initialState?.lives ?? maxLives);
  const [elapsedTime, setElapsedTime] = useState(initialState?.elapsedTimeMs ?? 0);
  const [startTime, setStartTime] = useState<number | null>(null);
  const [visualPenaltyTimeMs, setVisualPenaltyTimeMs] = useState(initialState?.penaltyTimeMs ?? 0);
  const [isComplete, setIsComplete] = useState(frozen);
  const [isPaused, setIsPaused] = useState(false);
  const [penaltyFlash, setPenaltyFlash] = useState(false);
  const [reviewHintTarget, setReviewHintTarget] = useState<number | null>(null);
  const [showLivesTooltip, setShowLivesTooltip] = useState(false);
  const [isTooltipFadingOut, setIsTooltipFadingOut] = useState(false);
  const [flyingPenalty, setFlyingPenalty] = useState<{ x: number, y: number, targetX: number, targetY: number, final: boolean } | null>(null);
  const displayLabel = puzzleLabel ?? `#${puzzleNumber}`;

  const targetPenaltyTimeMsRef = useRef(initialState?.penaltyTimeMs ?? 0);
  const timerRef = useRef<HTMLSpanElement>(null);
  const penaltyRef = useRef<HTMLDivElement>(null);

  // Track if we've shown the review hint this game
  const hasShownReviewHintRef = useRef(false);
  const hasTriggeredLivesTooltipRef = useRef(false);

  // Sync maxLives and lives when prop changes (dev tools adjustment)
  useEffect(() => {
    if (propMaxLives !== undefined && propMaxLives !== maxLives) {
      setMaxLives(propMaxLives);
      setLives(propMaxLives);
    }
  }, [propMaxLives, maxLives]);

  // Sync frozen prop to isComplete state (stops timer when parent marks game complete)
  useEffect(() => {
    if (frozen) {
      setIsComplete(true);
    }
  }, [frozen]);

  // Reset hint flag when game restarts (lives returns to max)
  useEffect(() => {
    if (lives === maxLives) {
      hasShownReviewHintRef.current = false;
      setReviewHintTarget(null);
    }
  }, [lives, maxLives]);

  // Detect if device supports touch (mobile) or not (desktop)
  const isTouchDevice = typeof window !== 'undefined' &&
    ('ontouchstart' in window || navigator.maxTouchPoints > 0);

  // Tooltip text adapts to device type (touch vs mouse)
  const tooltipText = isTouchDevice ? 'Tap to see failed attempts' : 'Click to see failed attempts';

  // ... existing useEffects ...

  // Initialize startTime on client only to avoid hydration mismatch
  useEffect(() => {
    if (initialState?.elapsedTimeMs) {
      setStartTime(Date.now() - initialState.elapsedTimeMs);
    }
  }, [initialState?.elapsedTimeMs]);

  // Sync state when initialState changes (for completed game reload)
  // This handles the case where initialState is set asynchronously after mount
  useEffect(() => {
    if (initialState) {
      if (initialState.lives !== undefined) {
        setLives(initialState.lives);
      }
      if (initialState.currentAttemptMoves !== undefined) {
        setCurrentAttemptMoves(initialState.currentAttemptMoves);
      }
      if (initialState.moveCount !== undefined) {
        setMoveCount(initialState.moveCount);
      }
      if (initialState.elapsedTimeMs !== undefined) {
        setElapsedTime(initialState.elapsedTimeMs);
      }
      if (initialState.penaltyTimeMs !== undefined) {
        setVisualPenaltyTimeMs(initialState.penaltyTimeMs);
        targetPenaltyTimeMsRef.current = initialState.penaltyTimeMs;
      }
      if (initialState.maxLives !== undefined) {
        setMaxLives(initialState.maxLives);
      }
    }
  }, [initialState]);

  // Handle lives tooltip hint behavior
  useEffect(() => {
    // Open Trail has no lives-based hints/tooltips.
    if (mode === 'trail') return;
    // Only trigger if game is over (frozen), not loading, and not already triggered
    if (frozen && !loading && !hasTriggeredLivesTooltipRef.current) {
      if (typeof window === 'undefined') return;

      // Only show if at least one life was lost
      if (lives >= maxLives) return;

      const seen = localStorage.getItem(STORAGE_KEYS.LIVES_TOOLTIP_SEEN);
      if (seen) return;

      const isLoss = lives === 0;

      // TRIGGER CONDITIONS:
      // Loss: Solution animation done AND Scorecard closed
      // Win: Solution animation done (Scorecard is already closed to see analysis)
      const isTriggerReady = isLoss
        ? (analysisAnimationComplete && !isResultModalActive)
        : analysisAnimationComplete;

      if (!isTriggerReady) return;

      hasTriggeredLivesTooltipRef.current = true;

      let fadeTimer: NodeJS.Timeout;
      let cleanupTimer: NodeJS.Timeout;

      // Wait 1 second after trigger condition is met
      const showTimer = setTimeout(() => {
        setShowLivesTooltip(true);

        // Stay for 5.35 seconds then fade out
        fadeTimer = setTimeout(() => {
          setIsTooltipFadingOut(true);

          // Wait for fade animation to finish
          cleanupTimer = setTimeout(() => {
            setShowLivesTooltip(false);
            setIsTooltipFadingOut(false);
            localStorage.setItem(STORAGE_KEYS.LIVES_TOOLTIP_SEEN, 'true');
          }, 400); // Slightly longer than 0.35s animation
        }, 5350);
      }, 1000);

      return () => {
        clearTimeout(showTimer);
        clearTimeout(fadeTimer);
        clearTimeout(cleanupTimer);
      };
    }
  }, [frozen, analysisAnimationComplete, loading, isResultModalActive, lives, maxLives, mode]);

  // Clear tooltip when leaving a completed state or switching puzzles
  useEffect(() => {
    if (!frozen || loading) {
      setShowLivesTooltip(false);
      setIsTooltipFadingOut(false);
    }
  }, [frozen, loading, puzzleNumber]);

  useEffect(() => {
    // When frozen, don't subscribe to game events - scoreboard stays static
    if (frozen) return;

    const unsubscribeState = onGameEvent('stateUpdate', (data) => {
      const state = data as GameState & { maxLives?: number };
      setCurrentAttemptMoves(state.currentAttemptMoves);
      setMoveCount(state.moveCount ?? state.currentAttemptMoves);
      setLives(state.lives);
      if (state.maxLives !== undefined) {
        setMaxLives(state.maxLives);
      }
      setStartTime(state.startTime);
      targetPenaltyTimeMsRef.current = state.penaltyTimeMs;
      setIsComplete(state.isComplete);
      setIsPaused(state.isPaused);

      if (state.startTime === 0) {
        setElapsedTime(0);
      } else if (state.isComplete && state.lives === 0 && state.endTime != null) {
        setElapsedTime(state.endTime - state.startTime);
      }
    });

    const unsubscribeComplete = onGameEvent('gameComplete', () => {
      setIsComplete(true);
    });

    const unsubscribeLifeLost = onGameEvent('lifeLost', (data) => {
      if (mode === 'trail' || !showPenalty) return;
      const { lives: newLives, finalPos, canvasPoint } = data as {
        lives: number;
        finalPos?: { x: number; y: number };
        canvasPoint?: { x: number; y: number };
      };

      // Calculate screen position for DOM penalty fly-in
      if (finalPos || canvasPoint) {
        const canvas = document.querySelector<HTMLCanvasElement>('.game-container canvas');
        const timerEl = timerRef.current;
        if (canvas && timerEl) {
          const canvasRect = canvas.getBoundingClientRect();
          const timerRect = timerEl.getBoundingClientRect();

          const scaleX = canvasRect.width / (canvas.width || 1);
          const scaleY = canvasRect.height / (canvas.height || 1);

          const startX = canvasRect.left + (canvasPoint ? canvasPoint.x : (finalPos!.x * 64 + 32)) * scaleX;
          const startY = canvasRect.top + (canvasPoint ? canvasPoint.y : finalPos!.y * 64 + 32) * scaleY;
          const targetX = timerRect.left + timerRect.width / 2;
          const targetY = timerRect.top + timerRect.height / 2;

          // Spawn DOM fly-in after a short delay
          setTimeout(() => {
            setFlyingPenalty({ x: startX, y: startY, targetX, targetY, final: newLives === 0 });
          }, 150);
        }
      }

      // Trigger "Select" animation on first loss if hints are disabled
      if (!hintsEnabled && !hasShownReviewHintRef.current) {
        hasShownReviewHintRef.current = true;
        setReviewHintTarget(newLives); // The index of the just-lost life is 'newLives'

        // Clear after 5 seconds
        setTimeout(() => {
          setReviewHintTarget(null);
        }, 5000);
      }
    });

    return () => {
      unsubscribeState();
      unsubscribeComplete();
      unsubscribeLifeLost();
    };
  }, [frozen, hintsEnabled, mode, showPenalty]);

  // Handle Flying Penalty Animation (Distance-Based)
  useEffect(() => {
    if (flyingPenalty && penaltyRef.current) {
      const el = penaltyRef.current;
      const { x: sx, y: sy, targetX: tx, targetY: ty } = flyingPenalty;

      // The original pop occupies the first 10% of the motion. Fade over
      // the last 150px, keeping at least 20% of even a short flight opaque.
      const dist = Math.hypot(tx - sx, ty - sy);
      const timeFadeStart = 0.1 + 0.9 * Math.max(0.2, 1 - 150 / dist);

      const animation = el.animate([
        { opacity: 0, transform: `translate(${sx}px, ${sy}px) translate(-50%, -50%) scale(0.8)`, offset: 0 },
        { opacity: 1, transform: `translate(${sx}px, ${sy}px) translate(-50%, -50%) scale(1.2)`, offset: 0.03 },
        { opacity: 1, transform: `translate(${sx}px, ${sy - 20}px) translate(-50%, -50%) scale(1)`, offset: 0.1 },
        { opacity: 1, offset: timeFadeStart }, // Start fading
        { opacity: 0, transform: `translate(${tx}px, ${ty}px) translate(-50%, -50%) scale(1)`, offset: 1 }
      ], {
        duration: 1500,
        easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
        fill: 'forwards'
      });

      // The eased flight has a long, nearly transparent tail. Hand off the
      // last 15% of the fade to the clock as the glyphs reach the digits.
      const impactProgress = 1 - (1 - timeFadeStart) * 0.15;
      let applied = false;
      const applyPenalty = () => {
        if (applied) return;
        applied = true;
        // Paint the new value and the first red frame together.
        flushSync(() => {
          setVisualPenaltyTimeMs(targetPenaltyTimeMsRef.current);
          setPenaltyFlash(true);
        });
      };
      const checkImpact = () => {
        const progress = animation.effect?.getComputedTiming().progress;
        if (progress != null && progress >= impactProgress) {
          applyPenalty();
        } else {
          frame = requestAnimationFrame(checkImpact);
        }
      };
      let frame = requestAnimationFrame(checkImpact);

      animation.onfinish = () => {
        cancelAnimationFrame(frame);
        applyPenalty(); // Fallback if frame callbacks were suspended.
        setFlyingPenalty(null);
        emitGameEvent('penaltyAnimationComplete', { final: flyingPenalty.final });
      };

      return () => {
        cancelAnimationFrame(frame);
        animation.cancel();
      };
    }
  }, [flyingPenalty]);

  // Timer
  useEffect(() => {
    if (!startTime || isComplete || isPaused) return;

    const interval = setInterval(() => {
      setElapsedTime(Date.now() - startTime);
    }, 100);

    return () => clearInterval(interval);
  }, [startTime, isComplete, isPaused]);

  const movesRemaining = optimalMoves - currentAttemptMoves;
  const totalDisplayTime = elapsedTime + visualPenaltyTimeMs;

  if (variant === 'footer') {
    return (
      <div className={styles.footerContainer}>
        <div className={styles.movesRemainingContainer}>
          <span
            key={movesRemaining}
            className={`
              ${styles.movesValue}
              ${movesRemaining <= 5 ? styles.danger : ''}
              ${!loading && [1, 2, 3].includes(movesRemaining) ? styles.pop : ''}
            `}
          >
            {Math.max(0, movesRemaining)}
          </span>
          <span className={styles.movesLabel}>MOVES REMAINING</span>
        </div>
      </div>
    );
  }

  // Trail header: live move counter only — no lives, no timer, par hidden, no mode badge.
  if (mode === 'trail') {
    return (
      <div className={styles.headerContainer}>
        <div
          className={styles.trailHeader}
          data-testid="trail-header"
        >
          <div className={styles.trailMoves}>
            <span
              key={moveCount}
              className={`${styles.trailMovesValue} ${loading ? styles.skeleton : ''}`}
              data-testid="trail-moves"
              aria-label={`${moveCount} ${moveCount === 1 ? 'move' : 'moves'}`}
            >
              {loading ? '00' : moveCount}
            </span>
            <span className={styles.trailMovesLabel}>{moveCount === 1 ? 'Move' : 'Moves'}</span>
          </div>
        </div>
      </div>
    );
  }

  // Header Variant (Lives, Time, Puzzle Info)
  // Single return with conditional content to prevent DOM tree swapping
  return (
    <div className={styles.headerContainer}>
      {/* Filtered scoreboard ancestors would offset fixed viewport coordinates. */}
      {flyingPenalty && createPortal(
        <div ref={penaltyRef} className={styles.domPenaltyPopup}>+30s</div>,
        document.body
      )}

      {!hidePuzzleNumber && !loading && (
        <div className={styles.puzzleInfo}>
          <span className={styles.puzzleNumber}>{displayLabel}</span>
        </div>
      )}

      <div className={styles.statsRow}>
        {/* Lives */}
        <div className={styles.statGroup}>
          {showLivesTooltip && (
            <div className={`${styles.livesTooltip} ${isTooltipFadingOut ? styles.tooltipFadeOut : ''}`}>
              {tooltipText}
            </div>
          )}
          <div className={styles.livesContainer}>
            {loading ? (
              // Skeleton lives - flat row
              Array.from({ length: maxLives }).map((_, i) => (
                <div key={i} className={`${styles.lifeNode} ${styles.skeletonLife}`} />
              ))
            ) : (
              // Real lives - flat row
              Array.from({ length: maxLives }).map((_, i) => {
                const isLost = i >= lives;
                const isActive = i < lives;
                const attemptIndex = (maxLives - 1) - i;
                const canSelect = (!hintsEnabled || (frozen && analysisAnimationComplete)) && onReviewAttempt;
                const isSelected = reviewAttemptIndex === attemptIndex;
                const isHintTarget = reviewHintTarget === i;

                const handleClick = () => {
                  if (!canSelect) return;
                  if (isLost) {
                    if (isSelected) {
                      onReviewAttempt(null);
                    } else {
                      onReviewAttempt(attemptIndex);
                      if (isHintTarget) setReviewHintTarget(null);
                    }
                  } else {
                    onReviewAttempt(null);
                  }
                };

                const selectionClass = canSelect
                  ? (isSelected ? styles.lifeReviewing : (isLost ? styles.lifeSelectable : styles.lifeReturn))
                  : '';
                const hintClass = isHintTarget ? styles.lifeReviewHint : '';

                return (
                  <div
                    key={i}
                    className={`
                      ${styles.lifeNode}
                      ${isActive ? styles.lifeActive : styles.lifeLost}
                      ${selectionClass}
                      ${hintClass}
                    `}
                    onClick={handleClick}
                    role={canSelect ? "button" : undefined}
                    aria-label={isLost ? `Review attempt ${attemptIndex + 1}` : "Current life"}
                    tabIndex={canSelect ? 0 : undefined}
                  >
                    {isHintTarget && (
                      <span className={styles.selectTooltip}>SELECT</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <span className={styles.statLabel}>LIVES</span>
        </div>

        {/* Divider */}
        <div className={styles.statDivider} />

        {/* Moves */}
        <div className={styles.statGroup}>
          <span
            key={movesRemaining}
            className={`
              ${styles.statValue}
              ${loading ? styles.skeleton : ''}
              ${!loading && movesRemaining <= 5 ? styles.danger : ''}
              ${!loading && [1, 2, 3].includes(movesRemaining) ? styles.pop : ''}
            `}
          >
            {loading ? '00' : Math.max(0, movesRemaining)}
          </span>
          <div className={styles.statLabelRow}>
            <span className={styles.timeLabelWrap}>
              <span className={styles.statLabel}>MOVES LEFT</span>
            </span>
          </div>
        </div>

        {/* Divider */}
        <div className={styles.statDivider} />

        {/* Time */}
        <div className={styles.statGroup}>
          <span
            ref={timerRef}
            className={`${styles.statValue} ${loading ? styles.skeleton : ''} ${!loading && penaltyFlash ? styles.penaltyFlash : ''}`}
            onAnimationEnd={() => setPenaltyFlash(false)}
          >
            {loading ? '0:00' : formatTime(totalDisplayTime)}
          </span>
          <div className={styles.statLabelRow}>
            <span className={styles.timeLabelWrap}>
              <span className={styles.statLabel}>TIME</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
