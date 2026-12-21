'use client';

import { useEffect, useRef, useState } from 'react';
import HelpMaze, { place, type HelpMotion } from './HelpMaze';
import { TILE_FACE_LIFT } from '@/game/rendering/shallowBoard';
import { useLessonMeasurement } from '@/lib/measurement/useLessonMeasurement'; // measurement-only
import { GameMode, HINTS_ENABLED, Direction as GameDirection } from '@/game/types';
import { iceMovementConfig, simulateMove, getMoveTiming } from '@/game/movement';
import { arrow, Direction, goal, lessonPoint, lessonPuzzle, start, steps } from './helpContent';
import styles from './HelpModal.module.css';

const keys: Record<string, Direction> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'right', ArrowLeft: 'left',
  w: 'up', a: 'left', s: 'down', d: 'right',
};
const directions = ['up', 'right', 'down', 'left'] as const;
const offsets = { up: -10, right: 1, down: 10, left: -1 };
const labels = {
  up: 'Slide up ↑', right: 'Slide right →', down: 'Slide down ↓', left: 'Slide left ←',
  reset: 'Play again', return: 'Back to arrow', hint: 'Show a hint',
};

interface HelpModalProps {
  onClose: () => void;
  hintsEnabled?: boolean;
  mode?: GameMode;
  skinId?: string | null;
}

export default function HelpModal({ onClose, hintsEnabled = HINTS_ENABLED, mode = 'trail', skinId }: HelpModalProps) {
  const lesson = useLessonMeasurement(mode); // measurement-only
  const heading = useRef<HTMLHeadingElement>(null);
  const touch = useRef<{ id: number; x: number; y: number } | null>(null);
  const blockedUntil = useRef(0);
  const onCloseRef = useRef(onClose);
  const moveRef = useRef<(direction: Direction) => void>(() => {});
  const motionId = useRef(0);
  const [position, setPosition] = useState(start);
  const [motion, setMotion] = useState<HelpMotion>(null);
  const [respawnKey, setRespawnKey] = useState(0);
  const [landed, setLanded] = useState(true);
  const [rules, setRules] = useState(false);
  const [message, setMessage] = useState('');
  const [hint, setHint] = useState(false);
  const solved = position === goal && landed;
  const step = steps[position];
  const action = hint ? 'up' : step.action;
  const progress = position === start ? 0 : position === 17 ? 1 : [57, 67].includes(position) ? 2 : solved ? 4 : 3;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    heading.current?.focus({ preventScroll: true });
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
        if (!e.repeat) moveRef.current(direction);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  // Only a legal move follows a corridor. Restarts and returns cancel any slide.
  function placePlayer(to: number, animate = false) {
    blockedUntil.current = animate ? Number.POSITIVE_INFINITY : 0;
    touch.current = null;
    motionId.current += 1;
    setPosition(to);
    setMotion(null);
    setRespawnKey((key: number) => key + 1);
    setLanded(true);
    lesson.jump(to === start); // measurement-only
    setHint(false);
    setRules(false);
    setMessage('');
  }

  function handleMoveLand() {
    blockedUntil.current = 0;
    setLanded(true);
  }

  function move(direction: Direction) {
    if (rules || solved || performance.now() < blockedUntil.current) return;
    const next = step.moves[direction];
    if (!next) {
      motionId.current += 1;
      setMotion({ id: motionId.current, kind: 'bump', direction });
      setMessage(position === 64 ? step.hint : 'That way is blocked. Try the suggested move.');
      return;
    }
    // The arrow buttons unmount on exit. Keep keyboard input in the lesson.
    if (position === arrow) heading.current?.focus({ preventScroll: true });
    lesson.move(next === goal); // measurement-only
    const current = lessonPoint(position);
    const destination = lessonPoint(next);
    const gameDirection = {
      up: GameDirection.UP, down: GameDirection.DOWN, left: GameDirection.LEFT, right: GameDirection.RIGHT,
    }[direction];
    const result = simulateMove(
      lessonPuzzle.tiles, current, gameDirection, lessonPuzzle.width, lessonPuzzle.height, iceMovementConfig
    );
    const pathLength = result.valid && result.pos.x === destination.x && result.pos.y === destination.y
      ? result.path?.length ?? 1
      : Math.max(1, Math.abs(destination.x - current.x) + Math.abs(destination.y - current.y));
    const timing = getMoveTiming(pathLength);
    blockedUntil.current = Number.POSITIVE_INFINITY;
    touch.current = null;
    motionId.current += 1;
    setPosition(next);
    setMotion({ id: motionId.current, kind: 'slide', from: position, to: next, pathLength, timing });
    setLanded(false);
    setHint(false);
    setRules(false);
    setMessage(position === arrow && next === 57 ? 'You went backwards! Slide left to get back on the arrow.' : '');
  }
  moveRef.current = move;

  function advance() {
    if (performance.now() < blockedUntil.current) return;
    if (rules || action === 'reset') return placePlayer(start);
    if (action === 'return') return placePlayer(arrow);
    if (action === 'hint') {
      lesson.hint(); // measurement-only
      setHint(true);
      setMessage('The star is above you. Swipe up, even though the arrow points left.');
      return;
    }
    move(action);
  }

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-title"
      data-testid="help-modal"
      data-mode={mode}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={styles.card} onClick={e => e.stopPropagation()}>
      <div className={styles.content}>
        <div className={styles.heading}>
          <button aria-label="Restart practice" onClick={() => placePlayer(start)}>↺</button>
          <h2 ref={heading} tabIndex={-1} id="help-title">How to play</h2>
          <button aria-label="Close" onClick={onClose}>×</button>
        </div>
        <p className={styles.controls}><strong>Reach the star in 4 moves</strong>Swipe or use the arrow keys or WASD.</p>
        {!rules && <div className={styles.board}
          onPointerDown={e => {
            if (!e.isPrimary || e.target !== e.currentTarget) return;
            touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={() => { touch.current = null; }}
          onPointerUp={e => {
            const point = touch.current;
            if (point?.id !== e.pointerId) return;
            touch.current = null;
            const x = e.clientX - point.x, y = e.clientY - point.y;
            if (Math.max(Math.abs(x), Math.abs(y)) > 14) {
              move(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up'));
            }
          }}>
          <HelpMaze position={position} motion={motion} respawnKey={respawnKey} hint={hint} skinId={skinId} onMoveLand={handleMoveLand} />
          {position === arrow && directions.map((direction, i) => (
            <button key={direction} aria-label={'Move ' + direction} style={place(arrow + offsets[direction])}
              onClick={() => move(direction)}>
              <svg width="18" height="18" viewBox="0 0 24 24" style={{ transform: 'rotate(' + i * 90 + 'deg)' }} aria-hidden="true">
                <path d="m5 16 7-7 7 7" stroke="currentColor" fill="none" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </button>
          ))}
          {solved && <span className={styles.finish} style={place(goal, TILE_FACE_LIFT)} aria-hidden="true">
            {Array.from({length: 8}, (_, i) => <i key={i} style={{ rotate: i * 45 + 'deg' }} />)}
          </span>}
        </div>}
        <div className={styles.status}>
          <strong>{rules ? 'Quick rules' : step.title}</strong>
          {!rules && [1, 2, 3, 4].map(n => <i key={n} className={progress >= n ? styles.done : ''} />)}
        </div>
        <p className={styles.hint} aria-live="polite">{rules
          ? 'Slide across ice. Stop before walls and on tan ground. Follow arrows to enter, then leave any open way.'
          : message || step.hint}</p>
        <button className={styles.next} onClick={advance}>{rules ? 'Try practice' : labels[action]}</button>
        <p className={styles.note}>{mode === 'classic'
          ? <>Daily gives you 3 lives and 10 moves per try. {hintsEnabled && 'After a miss, green tiles show correct moves.'}</>
          : 'In the archive, any route to the star wins. You can backtrack freely.'}</p>
        {!rules && <button className={styles.extra} onClick={() => {
          heading.current?.focus({ preventScroll: true });
          if (solved) placePlayer(arrow);
          else setRules(true);
        }}>
          {solved ? 'Try another exit' : 'Quick rules'}
        </button>}
      </div>
      </div>
    </div>
  );
}
