'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { goal } from './helpContent';
import { reportIssue } from '@/lib/measurement/issues';
import {
  type HelpMazeLegacyProps,
  type HelpMazePhaserProps,
  type HelpMazeProps,
  type HelpMotion,
} from './helpMazeTypes';
import styles from './HelpMaze.module.css';

export type { HelpMotion };

const IMPORT_TIMEOUT_MS = 8000;

type RendererMode = 'loading' | 'phaser' | 'legacy' | 'error';

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export default function HelpMaze({
  open,
  position,
  motion,
  respawnKey,
  skinId,
  onReady,
  onMoveLand,
}: HelpMazeProps) {
  const [attempt, setAttempt] = useState(0);
  const [phaserComp, setPhaserComp] = useState<ComponentType<HelpMazePhaserProps> | null>(null);
  const [legacyComp, setLegacyComp] = useState<ComponentType<HelpMazeLegacyProps> | null>(null);
  const [mode, setMode] = useState<RendererMode>('loading');
  const [phaserReady, setPhaserReady] = useState(false);
  const [solved, setSolved] = useState(false);

  const mountedRef = useRef(true);
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;
  const motionRef = useRef(motion);
  motionRef.current = motion;
  const onMoveLandRef = useRef(onMoveLand);
  onMoveLandRef.current = onMoveLand;

  const lastDispatchedMotionIdRef = useRef<number | null>(null);
  const lastLandedMotionIdRef = useRef<number | null>(null);
  const pendingTimerRef = useRef<number | null>(null);
  const pendingTimerMotionIdRef = useRef<number | null>(null);
  const fallbackStartedRef = useRef(false);
  const legacyBlockedMotionIdRef = useRef<number | null>(null);

  const clearPendingLandTimer = useCallback(() => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    pendingTimerMotionIdRef.current = null;
  }, []);

  const deliverMoveLand = useCallback(
    (motionId: number, to: number) => {
      if (!mountedRef.current) return;
      if (lastLandedMotionIdRef.current === motionId) return;
      const current = motionRef.current;
      if (!current || current.kind !== 'slide' || current.id !== motionId) return;
      lastLandedMotionIdRef.current = motionId;
      clearPendingLandTimer();
      if (to === goal) setSolved(true);
      onMoveLandRef.current?.();
    },
    [clearPendingLandTimer]
  );

  const resolvePendingLanding = useCallback(() => {
    const current = motionRef.current;
    if (current?.kind === 'slide' && lastLandedMotionIdRef.current !== current.id) {
      deliverMoveLand(current.id, current.to);
    }
  }, [deliverMoveLand]);

  const handleMotionStart = useCallback(
    (id: number) => {
      lastDispatchedMotionIdRef.current = id;
      if (pendingTimerMotionIdRef.current === id) clearPendingLandTimer();
    },
    [clearPendingLandTimer]
  );

  const handlePhaserMoveLand = useCallback(
    (id: number) => {
      const current = motionRef.current;
      if (current?.kind !== 'slide' || current.id !== id) return;
      deliverMoveLand(id, current.to);
    },
    [deliverMoveLand]
  );

  const handleLegacyMoveLand = useCallback(() => {
    const current = motionRef.current;
    if (current?.kind !== 'slide') return;
    deliverMoveLand(current.id, current.to);
  }, [deliverMoveLand]);

  const beginLegacyFallback = useCallback(() => {
    if (fallbackStartedRef.current) return;
    fallbackStartedRef.current = true;
    setPhaserComp(null);
    setPhaserReady(false);
    setMode('loading');
    const failedAttempt = attemptRef.current;
    withTimeout(import('./HelpMazeLegacy'), IMPORT_TIMEOUT_MS, 'Help legacy load timeout')
      .then((mod) => {
        if (!mountedRef.current || attemptRef.current !== failedAttempt) return;
        const current = motionRef.current;
        let blockedId: number | null = null;
        if (current) {
          if (current.kind === 'slide' && lastLandedMotionIdRef.current === current.id) {
            blockedId = current.id;
          }
          if (current.kind === 'bump' && lastDispatchedMotionIdRef.current === current.id) {
            blockedId = current.id;
          }
        }
        legacyBlockedMotionIdRef.current = blockedId;
        setLegacyComp(() => mod.default);
        setMode('legacy');
      })
      .catch(() => {
        if (!mountedRef.current || attemptRef.current !== failedAttempt) return;
        setMode('error');
        resolvePendingLanding();
      });
  }, [resolvePendingLanding]);

  const handlePhaserError = useCallback(() => {
    if (!mountedRef.current) return;
    const current = motionRef.current;
    if (current?.kind === 'slide' && lastDispatchedMotionIdRef.current === current.id) {
      lastDispatchedMotionIdRef.current = null;
    }
    if (current?.kind === 'bump') {
      lastDispatchedMotionIdRef.current = current.id;
    }
    beginLegacyFallback();
  }, [beginLegacyFallback]);

  const handlePhaserReady = useCallback(() => {
    if (!mountedRef.current) return;
    setPhaserReady(true);
  }, []);

  useLayoutEffect(() => {
    if (phaserReady || mode === 'legacy' || mode === 'error') onReady?.();
  }, [phaserReady, mode, onReady]);

  /** A failed background warmup alone does not mean the visitor encountered a renderer error. */
  useEffect(() => {
    if (open && (mode === 'legacy' || mode === 'error')) reportIssue('renderer');
  }, [open, mode]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPendingLandTimer();
      // Unmounting during a slide (e.g. Quick rules) must still unlock
      // HelpModal's blockedUntil by resolving the pending landing once.
      const current = motionRef.current;
      if (current?.kind === 'slide' && lastLandedMotionIdRef.current !== current.id) {
        lastLandedMotionIdRef.current = current.id;
        onMoveLandRef.current?.();
      }
    };
  }, [clearPendingLandTimer]);

  useEffect(() => {
    const failedAttempt = attempt;
    let cancelled = false;
    fallbackStartedRef.current = false;
    legacyBlockedMotionIdRef.current = null;
    setPhaserComp(null);
    setLegacyComp(null);
    setPhaserReady(false);
    setMode('loading');

    withTimeout(import('./HelpMazePhaser'), IMPORT_TIMEOUT_MS, 'Help Phaser load timeout')
      .then((mod) => {
        if (cancelled || !mountedRef.current || attemptRef.current !== failedAttempt) return;
        setPhaserComp(() => mod.default);
        setMode('phaser');
      })
      .catch(() => {
        if (cancelled || !mountedRef.current || attemptRef.current !== failedAttempt) return;
        beginLegacyFallback();
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, beginLegacyFallback]);

  useEffect(() => {
    setSolved(false);
    clearPendingLandTimer();
  }, [respawnKey, clearPendingLandTimer]);

  useEffect(() => {
    if (motion?.kind === 'slide') setSolved(false);
  }, [motion]);

  // Deterministic landing when a slide is pending before any renderer starts it.
  useEffect(() => {
    if (!motion || motion.kind !== 'slide') {
      clearPendingLandTimer();
      return;
    }
    if (lastLandedMotionIdRef.current === motion.id) {
      clearPendingLandTimer();
      return;
    }
    if (mode === 'legacy' && legacyComp) {
      // The legacy renderer starts slides in its layout effect and owns landing.
      lastDispatchedMotionIdRef.current = motion.id;
      clearPendingLandTimer();
      return;
    }
    if (lastDispatchedMotionIdRef.current === motion.id) {
      clearPendingLandTimer();
      return;
    }
    if (pendingTimerMotionIdRef.current === motion.id && pendingTimerRef.current !== null) {
      return;
    }
    clearPendingLandTimer();
    const motionId = motion.id;
    const to = motion.to;
    pendingTimerMotionIdRef.current = motionId;
    pendingTimerRef.current = window.setTimeout(() => {
      pendingTimerRef.current = null;
      pendingTimerMotionIdRef.current = null;
      if (!mountedRef.current) return;
      const current = motionRef.current;
      if (!current || current.kind !== 'slide' || current.id !== motionId) return;
      if (lastLandedMotionIdRef.current === motionId) return;
      deliverMoveLand(motionId, to);
    }, motion.timing.duration + 16);
  }, [motion, mode, legacyComp, phaserReady, deliverMoveLand, clearPendingLandTimer]);

  const retry = useCallback(() => {
    if (!mountedRef.current) return;
    const current = motionRef.current;
    if (current?.kind === 'bump') lastDispatchedMotionIdRef.current = current.id;
    clearPendingLandTimer();
    setLegacyComp(null);
    setPhaserComp(null);
    setPhaserReady(false);
    setMode('loading');
    setAttempt((value) => value + 1);
  }, [clearPendingLandTimer]);

  const phaserMotion: HelpMotion =
    motion &&
    lastLandedMotionIdRef.current !== motion.id &&
    lastDispatchedMotionIdRef.current !== motion.id
      ? motion
      : null;
  const legacyMotion: HelpMotion =
    motion &&
    motion.id !== legacyBlockedMotionIdRef.current &&
    lastLandedMotionIdRef.current !== motion.id
      ? motion
      : null;
  const LegacyRenderer = legacyComp;
  const PhaserRenderer = phaserComp;

  return (
    <div className={styles.root} data-mazle-rendered={phaserReady || mode === 'legacy' || undefined}>
      {mode === 'legacy' && LegacyRenderer ? (
        <LegacyRenderer
          position={position}
          motion={legacyMotion}
          solved={solved}
          respawnKey={respawnKey}
          skinId={skinId}
          onMoveLand={handleLegacyMoveLand}
        />
      ) : mode === 'error' ? (
        <div className={styles.error} role="alert">
          <p>Practice board couldn&apos;t load.</p>
          <button type="button" className={styles.retry} onClick={retry}>
            Retry
          </button>
        </div>
      ) : (
        <>
          {PhaserRenderer && (
            <PhaserRenderer
              position={position}
              motion={phaserMotion}
              respawnKey={respawnKey}
              skinId={skinId}
              active={open && phaserReady}
              solved={solved}
              onReady={handlePhaserReady}
              onMotionStart={handleMotionStart}
              onMoveLand={handlePhaserMoveLand}
              onError={handlePhaserError}
            />
          )}
          {!phaserReady && <div className={styles.placeholder} aria-hidden="true" />}
        </>
      )}
    </div>
  );
}
