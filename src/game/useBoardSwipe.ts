import { useRef, type PointerEvent } from 'react';
import { getSwipeDirection } from './swipe';
import type { Direction } from './types';

const threshold = 14;
type Gesture = { id: number; x: number; y: number; target: Element; dragged: boolean };

/** A drag that doubles back or lands on a diagonal must not turn into a tap. */
function draggedFrom(start: Gesture, e: PointerEvent<HTMLElement>) {
  return Math.max(Math.abs(e.clientX - start.x), Math.abs(e.clientY - start.y)) > threshold;
}

/** Accept one swipe or mouse drag per gesture, including releases outside the board. */
export function useBoardSwipe(
  move: (direction: Direction) => void,
  onMiss: (input: 'tap' | 'cancel', target: Element) => void,
) {
  const origin = useRef<Gesture | null>(null);
  /** A cancellation can be followed by a lost capture for the same pointer. */
  function cancel(e: PointerEvent<HTMLElement>) {
    const point = origin.current;
    if (point?.id !== e.pointerId) return;
    origin.current = null;
    onMiss('cancel', point.target);
  }

  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      const target = e.target as Element;
      if (!e.isPrimary || e.button !== 0 || target.closest('button')) return;
      origin.current = { id: e.pointerId, x: e.clientX, y: e.clientY, target, dragged: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const point = origin.current;
      if (point?.id === e.pointerId && draggedFrom(point, e)) point.dragged = true;
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const point = origin.current;
      if (!point || point.id !== e.pointerId) return;
      origin.current = null;
      const direction = getSwipeDirection(e.clientX - point.x, e.clientY - point.y, threshold);
      if (direction) move(direction);
      else onMiss(point.dragged || draggedFrom(point, e) ? 'cancel' : 'tap', point.target);
    },
  };
}
