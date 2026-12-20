// A null mapping is first-party only. Practice and archive runs never count as daily conversions.
export const events = {
  page_view: 'PageView',
  daily_view: null,
  game_loaded: null,
  lesson_start: null,
  lesson_hint: null,
  lesson_solve: null,
  stats_open: null,
  leaderboard_open: null,
  result_open: null,
  share_requested: null,
  help_open: null,
  help_dismiss: null,
  archive_open: null,
  archive_select: null,
  start_puzzle: 'StartPuzzle',
  first_move: 'FirstMove',
  attempt_start: null,
  attempt_end: null,
  life_lost: 'LifeLost',
  hint_used: 'HintUsed',
  solve: 'Solve',
  puzzle_failed: 'PuzzleFailed',
  share: 'Share',
  practice_start: null,
  practice_solve: null,
  practice_failed: null,
} as const;

export type EventName = keyof typeof events;
export type Context = {
  mode: 'classic' | 'trail';
  scope: 'site' | 'daily' | 'archive' | 'practice';
  date: string;
};
const numbers = ['attempt', 'moves', 'time_ms', 'since_view_ms', 'penalty_ms', 'lives', 'hint_tiles'] as const;
export type Properties = Partial<Record<typeof numbers[number], number>> & {
  kind?: 'native' | 'copy';
  reset?: boolean;
  won?: boolean;
};
export function cleanProperties(raw: Record<string, unknown>): Properties {
  const props: Properties = {};
  for (const key of numbers) {
    const n = raw[key];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 2147483647) props[key] = n;
  }
  if (raw.kind === 'copy' || raw.kind === 'native') props.kind = raw.kind;
  if (typeof raw.reset === 'boolean') props.reset = raw.reset;
  if (typeof raw.won === 'boolean') props.won = raw.won;
  return props;
}

export function metaName(name: EventName, scope: Context['scope']) {
  return scope === 'daily' || name === 'page_view' ? events[name] : null;
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[1-5][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value);
}

export function safePath(value: unknown) {
  return typeof value === 'string' && /^\/(?:about|account|archive|leaderboard|hall-of-fame|how-to-play|privacy|play\/\d{4}-\d\d-\d\d)?$/.test(value)
    ? value : '/';
}

export function referrerOrigin(value: unknown) {
  try {
    const url = new URL(String(value));
    if (/^https?:$/.test(url.protocol) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)) return url.origin;
  } catch { /* direct */ }
  return null;
}
