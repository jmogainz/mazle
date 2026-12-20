import { useRef } from 'react';
import { track, siteContext } from './client';
import type { Context } from './events';

export function useLessonMeasurement(mode: Context['mode']) {
  const moving = useRef(false);
  const run = useRef({ start: 0, moves: 0 });
  const context = (): Context => ({ ...siteContext(), mode, scope: 'practice' });
  return {
    jump(reset: boolean) {
      if (reset && !moving.current) run.current = { start: 0, moves: 0 };
      moving.current = false;
    },
    move(solved: boolean) {
      moving.current = true;
      const current = run.current;
      if (!current.start) {
        current.start = Date.now();
        track('lesson_start', context());
      }
      current.moves++;
      if (solved) {
        track('lesson_solve', context(), { moves: current.moves, time_ms: Date.now() - current.start });
        run.current = { start: 0, moves: 0 };
      }
    },
    hint() { track('lesson_hint', context()); },
  };
}
