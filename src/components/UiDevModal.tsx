'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { getNewYorkDateString, getPuzzleNumberFromNyDateString } from '@/game/puzzleGenerator';
import type { GameMode } from '@/game/types';
import { getPlayerStats, getTodaysResultForMode, recordLeaderboardRank, recordTrailLeaderboardRanks } from '@/utils/storage';
import { DEFAULT_LIVES } from '@/constants/game';
import { IS_DEV_PLAY_MODE_ENV } from '@/lib/playMode';
import DevPlayModeControl from './DevPlayModeControl';
import styles from './UiDevModal.module.css';

type UiDevModalProps = {
  open: boolean;
  onClose: () => void;
  onOpenStats: () => void;
  onOpenAccount: () => void;
  onOpenLeaderboard: () => void;
  onOpenHallOfFame: () => void;
  onApplyTodayResult: (kind: 'clear' | 'win' | 'loss') => void;
  /** Active internal play mode (hidden devboard switch). Defaults to production trail. */
  playMode?: GameMode;
  onPlayModeChange?: (mode: GameMode) => void;
  playModeSwitchDisabled?: boolean;
  playModeDisabledReason?: string;
};

const getErrorMessage = (err: unknown, fallback: string): string => {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
};

export default function UiDevModal({
  open,
  onClose,
  onOpenStats,
  onOpenAccount,
  onOpenLeaderboard,
  onOpenHallOfFame,
  onApplyTodayResult,
  playMode = 'trail',
  onPlayModeChange,
  playModeSwitchDisabled = false,
  playModeDisabledReason,
}: UiDevModalProps) {
  const activeMode: GameMode = playMode === 'classic' ? 'classic' : 'trail';
  const isTrailMode = activeMode === 'trail';
  const pointerDownTypeRef = useRef<'touch' | 'mouse' | null>(null);
  const ignoreBackdropCloseUntilRef = useRef(0);

  const [meMode, setMeMode] = useState<'unknown' | 'guest' | 'user'>('unknown');
  const [busy, setBusy] = useState<'idle' | 'submitting'>('idle');
  const [toast, setToast] = useState<string | null>(null);
  const [stateVersion, setStateVersion] = useState(0);

  const todayNy = useMemo(() => getNewYorkDateString(), []);
  const puzzleNumber = useMemo(() => getPuzzleNumberFromNyDateString(todayNy), [todayNy]);
  const todayResult = useMemo(
    () => getTodaysResultForMode(activeMode),
    [activeMode, open, toast, stateVersion]
  );

  useEffect(() => {
    if (!open) return;
    ignoreBackdropCloseUntilRef.current = Date.now() + 600;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    api
      .me()
      .then((me) => setMeMode(me.mode))
      .catch(() => setMeMode('unknown'));
  }, [open, toast]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const applyResult = useCallback(
    (kind: 'clear' | 'win' | 'loss') => {
      if (isTrailMode && kind === 'loss') return;
      onApplyTodayResult(kind);
      setStateVersion((v) => v + 1);
    },
    [isTrailMode, onApplyTodayResult]
  );

  const submitToLeaderboard = useCallback(async () => {
    const today = getNewYorkDateString();

    if (isTrailMode) {
      const result = getTodaysResultForMode('trail');
      if (!result || result.date !== today) {
        setToast('No Open Trail result for today.');
        return;
      }
      if (meMode !== 'user') {
        setToast('Sign in with an account to submit.');
        return;
      }

      const activeTimeMs = Math.max(0, Math.round(result.timeMs));
      const moveCount = Math.max(1, Math.round(result.moveCount));
      const par = Math.max(1, Math.round(result.par ?? result.optimalMoves ?? 10));
      const cleanPar = moveCount === par;

      setBusy('submitting');
      try {
        // Record first so the dashboard/database row exists even if the board
        // submit fails. Trail rows are immutable server-side; re-recording an
        // existing row is a no-op.
        await api.resultsRecord({
          date: today,
          mode: 'trail',
          completed: true,
          timeMs: activeTimeMs,
          activeTimeMs,
          moveCount,
          par,
          cleanPar,
          puzzleNumber: result.puzzleNumber,
          ...(result.seed ? { seed: result.seed } : {}),
        });
        const res = await api.trailLeaderboardSubmit({ date: today });
        const fastest = res.ranks?.fastest ?? null;
        const strokes = res.ranks?.strokes ?? null;
        recordTrailLeaderboardRanks(today, { fastest, strokes });
        setToast(
          fastest != null || strokes != null
            ? `Submitted. Fastest #${fastest ?? '—'} · Strokes #${strokes ?? '—'}.`
            : 'Submitted to Open Trail leaderboard.'
        );
        onOpenLeaderboard();
      } catch (err) {
        setToast(getErrorMessage(err, 'Submit failed.'));
      } finally {
        setBusy('idle');
      }
      return;
    }

    const result = getTodaysResultForMode('classic');
    if (!result || result.date !== today) {
      setToast('No result for today.');
      return;
    }
    if (result.failed || !result.completed) {
      setToast('Only wins can be submitted.');
      return;
    }

    const failedAttempts = result.attempts?.length ?? 0;
    const attemptsUsed = Math.min(DEFAULT_LIVES, Math.max(1, failedAttempts + 1));

    setBusy('submitting');
    try {
      await api.resultsRecord({
        date: today,
        mode: 'classic',
        completed: true,
        timeMs: result.timeMs,
        attemptsUsed,
      });
      const res = await api.leaderboardSubmit({ date: today });
      if (res.rank != null) {
        recordLeaderboardRank(today, res.rank);
      }
      setToast(res.rank != null ? `Submitted. Rank #${res.rank}.` : 'Submitted.');
      onOpenLeaderboard();
    } catch (err) {
      setToast(getErrorMessage(err, 'Submit failed.'));
    } finally {
      setBusy('idle');
    }
  }, [isTrailMode, meMode, onOpenLeaderboard]);

  if (!open) return null;

  const currentStats = getPlayerStats(undefined, undefined, activeMode);

  const activeResultLabel = (() => {
    if (!todayResult || todayResult.date !== todayNy) return 'None';
    if (isTrailMode) return 'Win';
    if (todayResult.failed || !todayResult.completed) return 'Loss';
    return 'Win';
  })();

  const submitBlockedReason = (() => {
    if (meMode === 'unknown') return 'Checking account status…';
    if (isTrailMode) {
      if (meMode !== 'user') {
        return activeResultLabel === 'Win'
          ? 'Sign in with an account to submit.'
          : "Sign in with an account and set today's Open Trail result to Win to submit.";
      }
      return activeResultLabel === 'Win'
        ? null
        : "Set today's Open Trail result to Win to submit.";
    }
    if (meMode !== 'user') {
      return activeResultLabel === 'Win'
        ? 'Sign in with an account to submit.'
        : "Sign in with an account and set today's result to Win to submit.";
    }
    if (activeResultLabel === 'Win') return null;
    return activeResultLabel === 'Loss'
      ? 'Only wins can be submitted.'
      : "Complete today's puzzle as a win to submit.";
  })();

  const canSubmit = busy === 'idle' && submitBlockedReason === null;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="uidev-title"
      onPointerDown={(e) => {
        pointerDownTypeRef.current = e.pointerType === 'touch' ? 'touch' : 'mouse';
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (pointerDownTypeRef.current === 'touch') return;
        if (Date.now() < ignoreBackdropCloseUntilRef.current) return;
        onClose();
      }}
    >
      <div className={styles.panel} onClick={(e) => e.stopPropagation()}>
        <div className={styles.grabber} aria-hidden="true" />

        <header className={styles.header}>
          <div className={styles.headerTop}>
            <div className={styles.brand}>
              <span className={styles.brandIcon} aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M3 10h18M9 4v16" />
                </svg>
              </span>
              <div className={styles.titleBlock}>
                <span className={styles.kicker}>Mazle Lab</span>
                <h2 className={styles.title} id="uidev-title">UI Dev Tools</h2>
              </div>
            </div>
            <button
              type="button"
              className={styles.closeButton}
              onClick={onClose}
              aria-label="Close UI dev tools"
              title="Close"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <p className={styles.subtitle}>
            Fast UI scenarios for <code className={styles.code}>ENV=dev</code> or{' '}
            <code className={styles.code}>ENV=dev-test</code>
          </p>
          <div className={styles.triggerRow}>
            <span className={styles.triggerLabel}>Trigger · type</span>
            <code className={styles.triggerCode}>UIUIUIUI</code>
          </div>
        </header>

        {toast && (
          <div className={styles.toast} role="status" aria-live="polite">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4M12 8h.01" />
            </svg>
            <span>{toast}</span>
          </div>
        )}

        <div className={styles.body}>
          <div className={styles.stack}>
            <section className={`${styles.card} ${styles.stateCard}`}>
              <div className={styles.sectionHead}>
                <h3 className={styles.sectionTitle}>Current state</h3>
              </div>
              <div className={styles.stateList}>
                <div className={styles.stateRow}>
                  <div className={styles.stateText}>
                    <span className={styles.stateLabel}>Identity</span>
                    <span className={styles.stateHint}>Current identity mode</span>
                  </div>
                  <span
                    className={`${styles.pill} ${
                      meMode === 'user'
                        ? styles.pillSuccess
                        : meMode === 'guest'
                          ? styles.pillGuest
                          : styles.pillMuted
                    }`}
                  >
                    <span className={styles.pillDot} aria-hidden="true" />
                    {meMode === 'unknown' ? 'Loading…' : meMode === 'user' ? 'Account' : 'Guest'}
                  </span>
                </div>
                <div className={styles.stateRow}>
                  <div className={styles.stateText}>
                    <span className={styles.stateLabel}>Current result</span>
                    <span className={styles.stateHint}>
                      {isTrailMode ? "Today's saved Open Trail state" : "Today's saved Classic state"}
                    </span>
                  </div>
                  <span
                    className={`${styles.pill} ${
                      activeResultLabel === 'Win'
                        ? styles.pillSuccess
                        : activeResultLabel === 'Loss'
                          ? styles.pillDanger
                          : styles.pillMuted
                    }`}
                  >
                    <span className={styles.pillDot} aria-hidden="true" />
                    {activeResultLabel}
                  </span>
                </div>
              </div>
            </section>

            {IS_DEV_PLAY_MODE_ENV && onPlayModeChange && (
              <section className={`${styles.card} ${styles.modeCard}`}>
                <DevPlayModeControl
                  mode={activeMode}
                  onChange={onPlayModeChange}
                  disabled={playModeSwitchDisabled}
                  disabledReason={
                    playModeDisabledReason ?? 'Finish or reset the current run to switch modes.'
                  }
                  testIdPrefix="uidev"
                />
              </section>
            )}

            <section className={`${styles.card} ${styles.resultCard}`}>
              <div className={styles.sectionHead}>
                <h3 className={styles.sectionTitle}>Set today&apos;s result</h3>
              </div>
              {isTrailMode ? (
                <>
                  <p className={styles.helper}>
                    Force win or clear state for today&apos;s Open Trail result. Open Trail has no
                    loss state.
                  </p>
                  <p className={styles.helper}>
                    Set Win creates a clean-par run and records it to your account when signed in.
                  </p>
                </>
              ) : (
                <p className={styles.helper}>
                  Force win, loss, or clear state for today&apos;s puzzle.
                </p>
              )}
              <div className={styles.actionStack}>
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonPrimary}`}
                  onClick={() => applyResult('win')}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  <span>Set Win</span>
                </button>
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonDanger}`}
                  onClick={() => applyResult('loss')}
                  disabled={isTrailMode}
                  title={isTrailMode ? 'Open Trail has no loss state' : undefined}
                  aria-disabled={isTrailMode || undefined}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                  <span>Set Loss</span>
                </button>
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonSubtle}`}
                  onClick={() => applyResult('clear')}
                  disabled={activeResultLabel === 'None'}
                  title={activeResultLabel === 'None' ? 'No result to clear' : undefined}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                  <span>Clear result</span>
                </button>
              </div>
            </section>

            <section className={`${styles.card} ${styles.leaderboardCard}`}>
              <div className={styles.sectionHead}>
                <h3 className={styles.sectionTitle}>Leaderboard</h3>
              </div>
              <p className={styles.helper}>
                {isTrailMode
                  ? "Submits today's locked Open Trail run to the Fastest Solve and Fewest Moves boards (requires Account + result)."
                  : "Submits today's win (requires Account + Win)."}
              </p>
              <div className={styles.actionStack}>
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonPrimary}`}
                  onClick={submitToLeaderboard}
                  disabled={!canSubmit}
                >
                  {busy === 'submitting' ? (
                    <span className={styles.spinner} aria-hidden="true" />
                  ) : (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 16V4M7 9l5-5 5 5" />
                      <path d="M4 20h16" />
                    </svg>
                  )}
                  <span>{busy === 'submitting' ? 'Submitting…' : 'Submit to Leaderboard'}</span>
                </button>
                {busy !== 'submitting' && submitBlockedReason && (
                  <p className={styles.reason}>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M12 16v-4M12 8h.01" />
                    </svg>
                    <span>{submitBlockedReason}</span>
                  </p>
                )}
                {busy !== 'submitting' && !submitBlockedReason && (
                  <p className={styles.readyNote}>
                    {isTrailMode
                      ? "Ready — today's Open Trail run can be submitted."
                      : "Ready — today's win can be submitted."}
                  </p>
                )}
                <button type="button" className={styles.button} onClick={onOpenLeaderboard}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M8 21h8M12 17v4" />
                    <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
                    <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
                  </svg>
                  <span>Open Leaderboard</span>
                </button>
              </div>
            </section>

            <section className={`${styles.card} ${styles.navigateCard}`}>
              <div className={styles.sectionHead}>
                <h3 className={styles.sectionTitle}>Navigate</h3>
                <span className={styles.sectionMeta}>Jump to any surface</span>
              </div>
              <div className={styles.actionStack}>
                <button type="button" className={styles.button} onClick={onOpenStats}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
                  </svg>
                  <span>Stats</span>
                </button>
                <button type="button" className={styles.button} onClick={onOpenAccount}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 21a8 8 0 0 1 16 0" />
                  </svg>
                  <span>Account</span>
                </button>
                <button type="button" className={styles.button} onClick={onOpenHallOfFame}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="8" r="5" />
                    <path d="m8.5 12.5-1.5 8 5-3 5 3-1.5-8" />
                  </svg>
                  <span>Hall of Fame</span>
                </button>
              </div>
            </section>

            <section className={styles.demoBlock} aria-label="Demo data">
              <div className={styles.sectionHead}>
                <h3 className={styles.sectionTitle}>Demo data</h3>
              </div>
              <div className={styles.demoGrid}>
                <div className={styles.demoItem}>
                  <span className={styles.demoValue}>{currentStats.currentStreak}</span>
                  <span className={styles.demoLabel}>Streak</span>
                </div>
                <div className={styles.demoItem}>
                  <span className={styles.demoValue}>
                    {currentStats.history.length}
                    <span className={styles.demoUnit}> days</span>
                  </span>
                  <span className={styles.demoLabel}>History</span>
                </div>
                <div className={styles.demoItem}>
                  <span className={styles.demoValue}>Mazle #{puzzleNumber}</span>
                  <span className={styles.demoLabel}>Today</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
