import { DEFAULT_LIVES } from '@/constants';
import type { DailyStats, FirstScoreSnapshot } from '@/game/types';
import { extractFirstScore, formatTime, hasGenuineArchiveScore, isSameArchiveScore } from '@/utils/storage';
import styles from './ArchiveScoreHistory.module.css';

function formatScore({ completed, attemptsUsed, timeMs }: FirstScoreSnapshot) {
  if (!completed) return 'DNF';
  const parts: string[] = [];
  if (typeof attemptsUsed === 'number' && Number.isFinite(attemptsUsed) && attemptsUsed > 0) {
    parts.push(`${attemptsUsed}/${DEFAULT_LIVES}`);
  }
  if (typeof timeMs === 'number' && Number.isFinite(timeMs) && timeMs > 0) {
    parts.push(formatTime(timeMs));
  }
  return parts.join(' · ');
}

type Scores = { first: string; best: string | null };

export function archiveScores(record: DailyStats | null): Scores | null {
  if (!record || record.mode === 'trail' || !hasGenuineArchiveScore(record)) return null;
  const snapshot = extractFirstScore(record);
  const first = formatScore(snapshot);
  if (!first) return null;
  const best = isSameArchiveScore(snapshot, record, 'classic') ? null : formatScore(record);
  return { first, best };
}

export default function ArchiveScoreHistory({ first, best, compact }: Scores & { compact?: boolean }) {
  return (
    <span role="group" aria-label="Archive score history" className={compact ? styles.compact : styles.history}>
      <span>First <strong>{first}</strong></span>
      {best && <span>Best <strong className={styles.best}>{best}</strong></span>}
    </span>
  );
}
