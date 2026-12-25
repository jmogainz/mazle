'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import HelpMaze, { type HelpMotion } from './HelpMaze';
import HelpGesture from './HelpGesture';
import { useLessonMeasurement } from '@/lib/measurement/useLessonMeasurement'; // measurement-only
import { useSurfaceMeasurement } from '@/lib/measurement/useSurfaceMeasurement';
import { useBoardSwipe } from '@/game/useBoardSwipe';
import { type GameMode, Direction } from '@/game/types';
import { getMoveTiming } from '@/game/movement';
import { goal, lessonMove, lessonPuzzle, start, steps } from './helpContent';
import styles from './HelpModal.module.css';

const arrows = { up: '↑', down: '↓', left: '←', right: '→' };
const keys: Record<string, Direction> = {
  ArrowUp: Direction.UP, ArrowDown: Direction.DOWN, ArrowRight: Direction.RIGHT, ArrowLeft: Direction.LEFT,
  w: Direction.UP, a: Direction.LEFT, s: Direction.DOWN, d: Direction.RIGHT,
};
interface HelpModalProps {
  open: boolean;
  onClose: () => void;
  mode?: GameMode;
  skinId?: string | null;
}

/** Prepare one fresh lesson during idle time. Closing unmounts the played session. */
export default function HelpModal(props: HelpModalProps) {
  const [prepared, setPrepared] = useState(false);
  useEffect(() => {
    if (props.open) {
      setPrepared(false);
      return;
    }
    const prepare = () => setPrepared(true);
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prepare, { timeout: 500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(prepare, 100);
    return () => window.clearTimeout(id);
  }, [props.open]);

  return props.open || prepared ? <Lesson {...props} /> : null;
}

/** Only an open lesson owns focus, keyboard input and exposure measurement. */
function Lesson({ open, onClose, mode = 'trail', skinId }: HelpModalProps) {
  const lesson = useLessonMeasurement(mode); // measurement-only
  const board = useRef<HTMLDivElement>(null);
  useSurfaceMeasurement(board, lesson.context, 'lesson', open ? 'board' : null);
  const dialog = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const blockedUntil = useRef(0);
  const onCloseRef = useRef(onClose);
  const moveRef = useRef<(direction: Direction, input: 'key') => void>(() => {});
  const motionId = useRef(0);
  const [position, setPosition] = useState(start);
  const [motion, setMotion] = useState<HelpMotion>(null);
  const [respawnKey, setRespawnKey] = useState(0);
  const [landed, setLanded] = useState(true);
  const [ready, setReady] = useState(false);
  const [slowLoad, setSlowLoad] = useState(false);
  const reveal = useCallback(() => setReady(true), []);
  const solved = position === goal && landed;
  const step = steps[!landed && motion?.kind === 'slide' ? motion.from : position];
  const nextStep = Math.min(steps[position].progress + 1, lessonPuzzle.optimalMoves);
  const swipe = useBoardSwipe(move, (input, target) => {
    if (input === 'tap' && target === dialog.current) return onClose();
    if (!solved && board.current?.contains(target)) {
      measureInput(input, input === 'tap' ? 'short' : 'blocked');
    }
  });

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus({ preventScroll: true });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const direction = keys[e.key];
      if (direction) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) moveRef.current(direction, 'key');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (ready) {
      heading.current?.focus({ preventScroll: true });
      return;
    }
    const timer = window.setTimeout(() => setSlowLoad(true), 500);
    return () => window.clearTimeout(timer);
  }, [open, ready]);

  /** Give the star time to finish before closing the lesson. */
  useEffect(() => {
    if (!open || !solved) return;
    const timer = window.setTimeout(() => onCloseRef.current(), 1000);
    return () => window.clearTimeout(timer);
  }, [open, solved]);

  // Only a legal move follows a corridor. Restarts and returns cancel any slide.
  function placePlayer(to: number) {
    blockedUntil.current = 0;
    motionId.current += 1;
    setPosition(to);
    setMotion(null);
    setRespawnKey((key: number) => key + 1);
    setLanded(true);
    lesson.jump(to === start); // measurement-only
  }

  function handleMoveLand() {
    blockedUntil.current = 0;
    setLanded(true);
  }

  /** The lesson records early input while its renderer is still loading. */
  function measureInput(input: 'tap' | 'cancel' | 'swipe' | 'key', outcome: 'short' | 'blocked' | 'attempt' | 'wrong') {
    const rendered = board.current?.querySelector('[data-mazle-rendered="true"]');
    lesson.input(input, rendered ? outcome : 'early', nextStep);
  }

  /** Distinguish a blocked slide from an input that diverges from the displayed hint. */
  function move(direction: Direction, input: 'key' | 'swipe' = 'swipe') {
    if (solved) return;
    if (!ready || performance.now() < blockedUntil.current) {
      measureInput(input, 'blocked');
      return;
    }
    const slide = lessonMove(position, direction);
    measureInput(input, slide && direction === step.direction ? 'attempt' : 'wrong');
    if (!slide) {
      motionId.current += 1;
      setMotion({ id: motionId.current, kind: 'bump', direction });
      return;
    }
    const { to: next, pathLength } = slide;
    lesson.move(next === goal, steps[next].progress); // measurement-only
    const timing = getMoveTiming(pathLength);
    blockedUntil.current = Number.POSITIVE_INFINITY;
    motionId.current += 1;
    setPosition(next);
    setMotion({ id: motionId.current, kind: 'slide', from: position, to: next, pathLength, timing });
    setLanded(false);
  }
  moveRef.current = move;

  return (
    <div
      ref={dialog}
      hidden={!open}
      tabIndex={-1}
      className={`${styles.overlay} ${!ready && !slowLoad ? styles.preparing : ''}`}
      role="dialog"
      aria-modal="true"
      aria-busy={!ready}
      aria-labelledby="help-title"
      data-testid={open ? 'help-modal' : undefined}
      data-mode={mode}
      {...swipe}
    >
      {!ready && slowLoad && (
        <button className={styles.cancel} onClick={onClose} aria-label="Cancel loading practice">
          Loading practice… ×
        </button>
      )}
      <div className={styles.card}>
      <div className={styles.content}>
        <div className={styles.heading}>
          <button aria-label="Restart practice" onClick={() => placePlayer(start)}>↺</button>
          <h2 ref={heading} tabIndex={-1} id="help-title">Reach the star</h2>
          <button aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div ref={board} className={styles.board}>
          <HelpMaze
            open={open}
            position={position}
            motion={motion}
            respawnKey={respawnKey}
            skinId={skinId}
            onMoveLand={handleMoveLand}
            onReady={reveal}
          />
          {open && ready && landed && step.direction && (
            <HelpGesture key={respawnKey} position={position} direction={step.direction} />
          )}
        </div>
        <div className={styles.status} aria-live="polite">
          <strong>{step.direction ? `Swipe ${step.direction} ${arrows[step.direction]}` : 'Solved!'}</strong>
          <span>{step.hint}</span>
        </div>
        <div className={styles.progress} aria-hidden="true">
          {Array.from({ length: lessonPuzzle.optimalMoves }, (_, i) => (
            <i key={i} className={i < step.progress ? styles.done : ''} />
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}
