import { useMemo } from 'react';
import { track } from './client';
import type { Context, Properties, Surface } from './events';

type Input = NonNullable<Properties['input']>;
type Outcome = NonNullable<Properties['outcome']>;
export type SceneInput = {
  input: 'swipe' | 'key';
  outcome: 'attempt' | 'blocked' | 'early';
  step: number;
  attempt: number;
};

/** Sample each input and outcome once. On fixed routes, retain the first difficulty at each step too. */
export function createBoardInput(context: Context, surface: Surface, send = track) {
  const seen = new Set<string>();
  const steps = surface === 'challenge' ? 5 : surface === 'lesson' ? 6 : 0;
  return (input: Input, outcome: Outcome, step?: number, attempt?: number) => {
    const key = input + '/' + outcome;
    const difficulty = (outcome === 'wrong' || outcome === 'blocked') && step && step > 0 && step <= steps
      ? outcome + '/' + step : null;
    if (seen.has(key) && (!difficulty || seen.has(difficulty))) return;
    seen.add(key);
    if (difficulty) seen.add(difficulty);
    send('board_input', context, { surface, input, outcome, step, attempt });
  };
}

/** Scope input samples to one board, independently of temporary overlays and pauses. */
export function useBoardInput({ mode, date, scope }: Context, surface: Surface) {
  return useMemo(() => createBoardInput({ mode, date, scope }, surface), [mode, date, scope, surface]);
}
