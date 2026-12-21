import { useEffect, useRef } from 'react';
import { onGameEvent } from '@/game/events';
import { track } from './client';
import type { Context } from './events';

export function useGameMeasurement(
  { date, mode, scope }: Context, ready: boolean, help: boolean, archive = false, identityReady = true
) {
  const previous = useRef({ board: '', daily: '', help: false, archive: false });
  useEffect(() => {
    const ctx = { mode, scope, date };
    const board = ready ? [scope, date, mode].join('/') : '';
    if (board && previous.current.board !== board) {
      track('game_loaded', ctx);
    }
    const daily = identityReady && scope === 'daily' ? board : '';
    if (daily && previous.current.daily !== daily) track('daily_view', ctx);
    if (help !== previous.current.help) track(help ? 'help_open' : 'help_dismiss', ctx);
    if (archive && !previous.current.archive) track('archive_open', ctx);
    previous.current = { board, daily, help, archive };
  }, [date, mode, scope, ready, help, archive, identityReady]);

  useEffect(() => {
    const ctx = { mode, scope, date };
    const daily = scope === 'daily';
    const listeners = [
      onGameEvent('runStarted', () => {
        track(daily ? 'start_puzzle' : 'practice_start', ctx, { attempt: 1 });
        track('attempt_start', ctx, { attempt: 1 });
      }),
      onGameEvent('attemptFirstMove', data => {
        const { attempt, timeMs } = data as { attempt: number; timeMs: number };
        if (attempt === 1) track('first_move', ctx, { attempt, time_ms: timeMs });
        else track('attempt_start', ctx, { attempt });
      }),
      onGameEvent('lifeLost', data => {
        const { attempt, moves, lives, penaltyMs, tiles } = data as {
          attempt: number; moves: number; lives: number; penaltyMs: number; tiles: number;
        };
        track('attempt_end', ctx, { attempt, moves, won: false });
        track('life_lost', ctx, { attempt, moves, lives, penalty_ms: penaltyMs, reset: lives > 0 });
        if (tiles > 0 && lives > 0) track('hint_used', ctx, { attempt, hint_tiles: tiles });
      }),
      onGameEvent('gameComplete', data => {
        const { attempts, failed, moveCount, timeMs } = data as {
          attempts: { moveCount: number }[]; failed: boolean; moveCount: number; timeMs: number;
        };
        const attempt = attempts.length + (failed ? 0 : 1);
        if (!failed) {
          const moves = moveCount - attempts.reduce((total, a) => total + a.moveCount, 0);
          track('attempt_end', ctx, { attempt, moves, won: true });
        }
        const name = failed ? (daily ? 'puzzle_failed' : 'practice_failed') : (daily ? 'solve' : 'practice_solve');
        track(name, ctx, { attempt, moves: moveCount, time_ms: timeMs });
      }),
    ];
    return () => listeners.forEach(off => off());
  }, [date, mode, scope]);
}

export function useOpenMeasurement(name: 'stats_open' | 'leaderboard_open', open: boolean, ctx: Context) {
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) track(name, ctx);
    wasOpen.current = open;
  }, [open, name, ctx]);
}
