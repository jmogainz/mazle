import { useEffect } from 'react';
import type { Direction } from '@/game/types';
import { getSwipeDirection, SWIPE_MIN_DISTANCE_PX } from '@/game/swipe';

type UseGlobalSwipeMovesOptions = {
  enabled: boolean;
  blocked?: boolean;
  baseWidth: number;
  baseHeight: number;
  gameFrameRef: React.RefObject<HTMLElement | null>;
  canAcceptMove: () => boolean;
  onMove: (dir: Direction) => void;
  onMiss?: (input: 'swipe' | 'tap' | 'cancel', outcome: 'early' | 'short' | 'blocked') => void;
};

export function useGlobalSwipeMoves({
  enabled,
  blocked = false,
  baseWidth,
  baseHeight,
  gameFrameRef,
  canAcceptMove,
  onMove,
  onMiss,
}: UseGlobalSwipeMovesOptions) {
  useEffect(() => {
    const isTouchCapable =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || (navigator as any).maxTouchPoints > 0);

    const allowMoves = isTouchCapable && enabled;
    if (blocked || (!allowMoves && !onMiss)) return;

    let active: { kind: 'touch' | 'pointer'; id: number } | null = null;
    let startX = 0;
    let startY = 0;
    let consumed = false;
    let lastTouchTs = 0;
    let target: 'board' | 'start' | null = null;
    let crossedThreshold = false;

    const getScale = () => {
      const rect = gameFrameRef.current?.getBoundingClientRect();
      const scaleX = rect && rect.width > 0 ? rect.width / baseWidth : 1;
      const scaleY = rect && rect.height > 0 ? rect.height / baseHeight : 1;
      return {
        scaleX: Math.max(scaleX, 1e-6),
        scaleY: Math.max(scaleY, 1e-6),
      };
    };

    /** Only diagnose missed gestures originating inside the board or on its start control. */
    function beginGesture(node: EventTarget | null) {
      target = null;
      crossedThreshold = false;
      if (!onMiss || !(node instanceof Element) || !gameFrameRef.current?.contains(node)) return;
      if (node.closest('[data-mazle-start]')) target = 'start';
      else if (!node.closest('button')) target = 'board';
    }

    /** Wait for release so a swipe accepted later in the same gesture is never reported as missed. */
    function finishGesture(point: Touch | PointerEvent, cancelled = false) {
      if (onMiss && target && !consumed) {
        const { scaleX, scaleY } = getScale();
        const swipe = crossedThreshold || getSwipeDirection((point.clientX - startX) / scaleX, (point.clientY - startY) / scaleY);
        if (cancelled) onMiss('cancel', enabled ? 'blocked' : 'early');
        else if (swipe) onMiss('swipe', enabled ? 'blocked' : 'early');
        else if (target === 'board') onMiss('tap', enabled ? 'short' : 'early');
      }
      active = null;
      consumed = false;
    }

    const capture = { capture: true } as const;
    const capturePassive = { capture: true, passive: true } as const;

    const onTouchStartCapture = (e: TouchEvent) => {
      lastTouchTs = Date.now();
      if (active) return;
      const touch = e.changedTouches[0];
      if (!touch) return;

      beginGesture(e.target);
      active = { kind: 'touch', id: touch.identifier };
      startX = touch.clientX;
      startY = touch.clientY;
      consumed = false;
    };

    const onTouchMoveCapture = (e: TouchEvent) => {
      lastTouchTs = Date.now();
      if (!active || active.kind !== 'touch') return;
      if (!allowMoves || consumed) return;

      const t = Array.from(e.touches).find((touch) => touch.identifier === active!.id);
      if (!t) return;

      const { scaleX, scaleY } = getScale();
      const dx = (t.clientX - startX) / scaleX;
      const dy = (t.clientY - startY) / scaleY;
      const dir = getSwipeDirection(dx, dy, SWIPE_MIN_DISTANCE_PX);
      if (!dir) return;
      crossedThreshold = true;
      if (!canAcceptMove()) return;

      onMove(dir);
      consumed = true;
    };

    const onTouchEndCapture = (e: TouchEvent) => {
      lastTouchTs = Date.now();
      if (!active || active.kind !== 'touch') return;
      const t = Array.from(e.changedTouches).find((touch) => touch.identifier === active!.id);
      if (!t) return;
      finishGesture(t);
    };

    const onTouchCancelCapture = (e: TouchEvent) => {
      lastTouchTs = Date.now();
      if (!active || active.kind !== 'touch') return;
      const t = Array.from(e.changedTouches).find((touch) => touch.identifier === active!.id);
      if (!t) return;
      finishGesture(t, true);
    };

    const onPointerDownCapture = (e: PointerEvent) => {
      if (Date.now() - lastTouchTs < 700) return;
      if (active) return;

      beginGesture(e.button === 0 ? e.target : null);
      active = { kind: 'pointer', id: e.pointerId };
      startX = e.clientX;
      startY = e.clientY;
      consumed = false;
    };

    const onPointerMoveCapture = (e: PointerEvent) => {
      if (!active || active.kind !== 'pointer' || active.id !== e.pointerId) return;
      if (!allowMoves || consumed) return;

      const { scaleX, scaleY } = getScale();
      const dx = (e.clientX - startX) / scaleX;
      const dy = (e.clientY - startY) / scaleY;
      const dir = getSwipeDirection(dx, dy, SWIPE_MIN_DISTANCE_PX);
      if (!dir) return;
      crossedThreshold = true;
      if (!canAcceptMove()) return;

      onMove(dir);
      consumed = true;
    };

    const onPointerUpCapture = (e: PointerEvent) => {
      if (!active || active.kind !== 'pointer' || active.id !== e.pointerId) return;
      finishGesture(e);
    };

    const onPointerCancelCapture = (e: PointerEvent) => {
      if (!active || active.kind !== 'pointer' || active.id !== e.pointerId) return;
      finishGesture(e, true);
    };

    document.addEventListener('touchstart', onTouchStartCapture, capturePassive);
    document.addEventListener('touchmove', onTouchMoveCapture, capturePassive);
    document.addEventListener('touchend', onTouchEndCapture, capture);
    document.addEventListener('touchcancel', onTouchCancelCapture, capture);
    document.addEventListener('pointerdown', onPointerDownCapture, capture);
    document.addEventListener('pointermove', onPointerMoveCapture, capture);
    document.addEventListener('pointerup', onPointerUpCapture, capture);
    document.addEventListener('pointercancel', onPointerCancelCapture, capture);

    return () => {
      document.removeEventListener('touchstart', onTouchStartCapture, capturePassive as any);
      document.removeEventListener('touchmove', onTouchMoveCapture, capturePassive as any);
      document.removeEventListener('touchend', onTouchEndCapture, capture as any);
      document.removeEventListener('touchcancel', onTouchCancelCapture, capture as any);
      document.removeEventListener('pointerdown', onPointerDownCapture, capture as any);
      document.removeEventListener('pointermove', onPointerMoveCapture, capture as any);
      document.removeEventListener('pointerup', onPointerUpCapture, capture as any);
      document.removeEventListener('pointercancel', onPointerCancelCapture, capture as any);
    };
  }, [baseHeight, baseWidth, blocked, canAcceptMove, enabled, gameFrameRef, onMove, onMiss]);
}

