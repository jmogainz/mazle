import { RECENT_PUZZLE_DAYS } from '@/constants/game';
import { addDays } from './date';

export function isArchiveDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function archiveLocked(date: string, today: string, owned: boolean) {
  return date > today || (!owned && date < addDays(today, -RECENT_PUZZLE_DAYS));
}
