import { useMemo, useRef } from 'react';
import { getNewYorkDateString } from '@/game/puzzleGenerator';
import { track } from './client';
import { useBoardInput } from './useBoardInput';
import type { Context } from './events';

export function useLessonMeasurement(mode: Context['mode']) {
  const moving = useRef(false);
  const run = useRef({ start: 0, moves: 0 });
  const progress = useRef(0);
  const context = useMemo<Context>(() => ({ mode, scope: 'practice', date: getNewYorkDateString() }), [mode]);
  const input = useBoardInput(context, 'lesson');
  return {
    context,
    input,
    jump(reset: boolean) {
      if (reset && !moving.current) run.current = { start: 0, moves: 0 };
      moving.current = false;
    },
    move(solved: boolean, step: number) {
      moving.current = true;
      const current = run.current;
      if (!current.start) {
        current.start = Date.now();
        track('lesson_start', context);
      }
      current.moves++;
      if (step > progress.current) {
        progress.current = step;
        track('lesson_step', context, { surface: 'lesson', step, time_ms: Date.now() - current.start });
      }
      if (solved) {
        track('lesson_solve', context, { moves: current.moves, time_ms: Date.now() - current.start });
        run.current = { start: 0, moves: 0 };
      }
    },
    hint() { track('lesson_hint', context); },
  };
}
