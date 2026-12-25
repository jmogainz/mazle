import { useRef, type PointerEvent } from 'react';
import { getSwipeDirection } from './swipe';
import type { Direction } from './types';

/** Accept one swipe or mouse drag per gesture, including releases outside the board. */
export function useBoardSwipe(
  move: (direction: Direction) => void,
  onMiss: (input: 'tap' | 'cancel') => void,
) {
  const origin = useRef<{ id: number; x: number; y: number } | null>(null);
  /** A cancellation can be followed by a lost capture for the same pointer. */
  function cancel(e: PointerEvent<HTMLElement>) {
    if (origin.current?.id !== e.pointerId) return;
    origin.current = null;
    onMiss('cancel');
  }

  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('button')) return;
      origin.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const point = origin.current;
      if (!point || point.id !== e.pointerId) return;
      origin.current = null;
      const direction = getSwipeDirection(e.clientX - point.x, e.clientY - point.y, 14);
      if (direction) move(direction);
      else onMiss('tap');
    },
  };
}
