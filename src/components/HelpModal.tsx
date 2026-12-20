'use client';

import { useEffect, useRef, useState } from 'react';
import { useLessonMeasurement } from '@/lib/measurement/useLessonMeasurement'; // measurement-only
import Image from 'next/image';
import { GameMode, HINTS_ENABLED } from '@/game/types';
import { arrow, Direction, goal, start, steps } from './helpContent';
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
function place(position: number) {
  return { left: ((position % 10 + 0.5) * 100 / 9) + '%', top: ((Math.floor(position / 10) + 0.5) * 100 / 8) + '%' };
}

interface HelpModalProps {
  onClose: () => void;
  hintsEnabled?: boolean;
  mode?: GameMode;
}

export default function HelpModal({ onClose, hintsEnabled = HINTS_ENABLED, mode = 'trail' }: HelpModalProps) {
  const lesson = useLessonMeasurement(mode); // measurement-only
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const touch = useRef<{ id: number; x: number; y: number } | null>(null);
  const blockedUntil = useRef(0);
  const [position, setPosition] = useState(start);
  const [rules, setRules] = useState(false);
  const [message, setMessage] = useState('');
  const [hint, setHint] = useState(false);
  const solved = position === goal;
  const step = steps[position];
  const action = hint ? 'up' : step.action;
  const progress = position === start ? 0 : position === 17 ? 1 : [57, 67].includes(position) ? 2 : solved ? 4 : 3;

  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    heading.current?.focus();
    return () => dialog.close();
  }, []);

  function jump(to: number) {
    blockedUntil.current = 0;
    touch.current = null;
    lesson.jump(to === start); // measurement-only
    setPosition(to);
    setHint(false);
    setRules(false);
    setMessage('');
  }

  function move(direction: Direction) {
    if (rules || solved || performance.now() < blockedUntil.current) return;
    const next = step.moves[direction];
    if (!next) {
      setMessage(position === 64 ? step.hint : 'That way is blocked. Try the suggested move.');
      return;
    }
    // The arrow buttons unmount on exit. Keep keyboard input in the lesson.
    if (position === arrow) heading.current?.focus({ preventScroll: true });
    lesson.move(next === goal); // measurement-only
    jump(next);
    blockedUntil.current = performance.now() + 225;
    if (position === arrow && next === 57) setMessage('You went backwards! Slide left to get back on the arrow.');
  }

  function advance() {
    if (rules || action === 'reset') return jump(start);
    if (action === 'return') return jump(arrow);
    if (action === 'hint') {
      lesson.hint(); // measurement-only
      setHint(true);
      setMessage('The star is above you. Swipe up, even though the arrow points left.');
      return;
    }
    move(action);
  }

  return (
    <dialog ref={modal} className={styles.card} aria-labelledby="help-title" data-testid="help-modal" data-mode={mode}
      onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => {
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        const direction = keys[e.key];
        if (direction) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) move(direction);
        }
      }}>
      <div className={styles.content}>
        <div className={styles.heading}>
          <button aria-label="Restart practice" onClick={() => jump(start)}>↺</button>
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
          <Image unoptimized src="/assets/images/lesson-board.png" width={576} height={512}
            alt="Ice leads right, down to tan ground, then left to an arrow below the star." />
          <Image unoptimized className={styles.player} style={place(position)} src="/assets/images/lesson-player.png"
            width={288} height={320} alt="" />
          {position === arrow && directions.map((direction, i) => (
            <button key={direction} aria-label={'Move ' + direction} style={place(arrow + offsets[direction])}
              onClick={() => move(direction)}>
              <svg width="18" height="18" viewBox="0 0 24 24" style={{ transform: 'rotate(' + i * 90 + 'deg)' }} aria-hidden="true">
                <path d="m5 16 7-7 7 7" stroke="currentColor" fill="none" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </button>
          ))}
          {solved && <span className={styles.finish} style={place(goal)} aria-hidden="true">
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
          if (solved) jump(arrow);
          else setRules(true);
        }}>
          {solved ? 'Try another exit' : 'Quick rules'}
        </button>}
      </div>
    </dialog>
  );
}
