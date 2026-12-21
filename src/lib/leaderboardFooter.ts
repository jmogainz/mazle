import type { DailyStats, GameMode } from '@/game/types';
import type { TrailLeaderboardBoard } from '@/lib/api/types';

export type LeaderboardFooterKind = 'none' | 'hint' | 'button';

export function getLeaderboardFooterKind(
  todayResult: DailyStats | null,
  todayDate: string,
  surface: GameMode,
  board: TrailLeaderboardBoard
): LeaderboardFooterKind {
  if (!todayResult || todayResult.date !== todayDate) return 'hint';
  if (todayResult.failed) return 'hint';
  const submitted =
    surface === 'trail'
      ? typeof todayResult.leaderboardRanks?.[board] === 'number'
      : typeof todayResult.leaderboardRank === 'number';
  return submitted ? 'none' : 'button';
}

export function getLeaderboardPromptHint(
  todayResult: DailyStats | null,
  todayDate: string
): string {
  if (!todayResult || todayResult.date !== todayDate) {
    return "Play today's puzzle to join the leaderboard.";
  }
  return 'Only successful solves can be submitted.';
}
