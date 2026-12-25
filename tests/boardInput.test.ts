import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type PointerEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Direction } from '../src/game/types';
import { useBoardSwipe } from '../src/game/useBoardSwipe';
import { createBoardInput } from '../src/lib/measurement/useBoardInput';
import type { Properties } from '../src/lib/measurement/events';

const context = { mode: 'classic', date: '2026-12-22', scope: 'practice' } as const;

test('first input samples exclude gesture details and repeated retries', () => {
  const samples: Properties[] = [];
  const input = createBoardInput(context, 'challenge', (name, ctx, props) => {
    assert.equal(name, 'board_input');
    assert.equal(ctx, context);
    assert.ok(props);
    samples.push(props);
  });
  for (let attempt = 1; attempt <= 100; attempt++) {
    input('tap', 'short', 1, attempt);
    input('swipe', 'early', 1, attempt);
    input('swipe', 'blocked', 1, attempt);
    input('swipe', 'attempt', 1, attempt);
    input('key', 'attempt', 2, attempt);
  }
  assert.deepEqual(samples, [
    { surface: 'challenge', input: 'tap', outcome: 'short', step: 1, attempt: 1 },
    { surface: 'challenge', input: 'swipe', outcome: 'early', step: 1, attempt: 1 },
    { surface: 'challenge', input: 'swipe', outcome: 'blocked', step: 1, attempt: 1 },
    { surface: 'challenge', input: 'swipe', outcome: 'attempt', step: 1, attempt: 1 },
    { surface: 'challenge', input: 'key', outcome: 'attempt', step: 2, attempt: 1 },
  ]);
});

test('board gestures preserve the threshold and distinguish taps and lost capture exactly once', () => {
  let swipe!: ReturnType<typeof useBoardSwipe>;
  const events: string[] = [];
  function Board() {
    swipe = useBoardSwipe(direction => events.push(direction), kind => events.push(kind));
    return null;
  }
  renderToStaticMarkup(createElement(Board));
  const pointer = (clientX: number, pointerId = 1) => ({
    clientX, clientY: 10, pointerId, button: 0, isPrimary: true,
    target: { closest: () => null },
    currentTarget: { setPointerCapture() {} },
  } as unknown as PointerEvent<HTMLElement>);

  swipe.onPointerDown(pointer(80));
  swipe.onPointerUp(pointer(120, 2));
  swipe.onPointerUp(pointer(94));
  swipe.onLostPointerCapture(pointer(94));
  swipe.onPointerDown(pointer(80));
  swipe.onPointerCancel(pointer(100));
  swipe.onLostPointerCapture(pointer(100));
  swipe.onPointerDown(pointer(80));
  swipe.onPointerUp(pointer(95));
  swipe.onLostPointerCapture(pointer(95));
  assert.deepEqual(events, ['tap', 'cancel', Direction.RIGHT]);
});

test('a full-screen swipe surface distinguishes backdrop taps from captured releases and control presses', () => {
  let swipe!: ReturnType<typeof useBoardSwipe>;
  const events: string[] = [];
  const backdrop: object = { closest: () => null, setPointerCapture() {} };
  const heading = { closest: () => null };
  const control = { closest: () => true };
  function Tutorial() {
    swipe = useBoardSwipe(
      direction => events.push(direction),
      (kind, target) => events.push(kind === 'tap' && target === backdrop ? 'dismiss' : kind),
    );
    return null;
  }
  renderToStaticMarkup(createElement(Tutorial));
  const pointer = (x: number, y: number, target: object = backdrop) => ({
    clientX: x, clientY: y, pointerId: 1, button: 0, isPrimary: true, target, currentTarget: backdrop,
  } as unknown as PointerEvent<HTMLElement>);

  swipe.onPointerDown(pointer(50, 50, heading));
  swipe.onPointerUp(pointer(50, 50));
  swipe.onPointerDown(pointer(50, 50, control));
  swipe.onPointerUp(pointer(50, 100));
  swipe.onPointerDown(pointer(50, 50));
  swipe.onPointerUp(pointer(50, 100));
  swipe.onPointerDown(pointer(50, 50, heading));
  swipe.onPointerUp(pointer(100, 50));
  swipe.onPointerDown(pointer(50, 50));
  swipe.onPointerMove(pointer(50, 100));
  swipe.onPointerUp(pointer(50, 50));
  swipe.onPointerDown(pointer(50, 50));
  swipe.onPointerUp(pointer(100, 100));
  swipe.onPointerDown(pointer(50, 50));
  swipe.onPointerUp(pointer(51, 49));
  assert.deepEqual(events, ['tap', Direction.DOWN, Direction.RIGHT, 'cancel', 'cancel', 'dismiss']);
});

test('fixed routes retain later points of friction while open-ended games stay bounded', () => {
  for (const surface of ['daily', 'archive', 'lesson', 'challenge'] as const) {
    const samples: number[] = [];
    const scope = surface === 'lesson' || surface === 'challenge' ? 'practice' : surface;
    const input = createBoardInput({ ...context, scope }, surface, (_, __, props) => samples.push(props!.step!));
    for (let repeat = 0; repeat < 3; repeat++) {
      for (let step = 1; step <= 100; step++) {
        input('swipe', surface === 'lesson' ? 'wrong' : 'blocked', step);
      }
    }
    const limit = surface === 'lesson' ? 6 : surface === 'challenge' ? 5 : 1;
    assert.deepEqual(samples, Array.from({ length: limit }, (_, index) => index + 1));
  }
});
