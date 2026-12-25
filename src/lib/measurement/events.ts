// A null mapping is first-party only. Practice and archive runs never count as daily conversions.
export const events = {
  page_view: 'PageView',
  page_hidden: null,
  page_resumed: null,
  page_exit: null,
  client_error: null,
  load_stall: null,
  daily_fetch: null,
  start_visible: null,
  locked_visible: null,
  board_visible: null,
  board_wait: null,
  board_input: null,
  challenge_action: null,
  challenge_step: null,
  lesson_step: null,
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
const numbers = ['attempt', 'moves', 'time_ms', 'since_view_ms', 'penalty_ms', 'lives', 'hint_tiles',
  'visible_ms', 'ttfb_ms', 'exposure_ms'] as const;
const categories = {
  kind: ['native', 'copy'],
  entry: ['challenge', 'daily'],
  surface: ['challenge', 'daily', 'archive', 'lesson'],
  stage: ['landing', 'ready', 'visible', 'input', 'moved', 'result'],
  issue: ['chunk', 'script', 'resource', 'runtime', 'promise', 'api', 'network', 'renderer'],
  input: ['tap', 'swipe', 'key', 'cancel'],
  outcome: ['early', 'short', 'wrong', 'blocked', 'attempt'],
  action: ['retry', 'daily_header', 'daily_win', 'daily_loss'],
} as const;
type Categories = { [K in keyof typeof categories]?: typeof categories[K][number] };
export type Surface = NonNullable<Categories['surface']>;
export type Issue = NonNullable<Categories['issue']>;
export type Properties = Partial<Record<typeof numbers[number], number>> & Categories & {
  journey?: 1;
  step?: number;
  background?: boolean;
  persisted?: boolean;
  reset?: boolean;
  won?: boolean;
};
export function cleanProperties(raw: Record<string, unknown>): Properties {
  const props: Properties = {};
  for (const key of numbers) {
    const n = raw[key];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 2147483647) props[key] = n;
  }
  for (const key of Object.keys(categories) as (keyof Categories)[]) {
    const value = raw[key];
    if (typeof value === 'string' && (categories[key] as readonly string[]).includes(value)) {
      Object.assign(props, { [key]: value });
    }
  }
  if (raw.journey === 1) props.journey = 1;
  if (typeof raw.step === 'number' && Number.isInteger(raw.step) && raw.step > 0 && raw.step <= 64) props.step = raw.step;
  if (typeof raw.background === 'boolean') props.background = raw.background;
  if (typeof raw.persisted === 'boolean') props.persisted = raw.persisted;
  if (typeof raw.reset === 'boolean') props.reset = raw.reset;
  if (typeof raw.won === 'boolean') props.won = raw.won;
  return props;
}

/** Restrict diagnostics to the surface that produced them, including unscored lessons. */
export function validEventContext(name: EventName, scope: Context['scope'], props: Properties) {
  const site = ['page_view', 'page_hidden', 'page_resumed', 'page_exit', 'load_stall', 'client_error', 'daily_fetch'];
  if (site.includes(name)) return scope === 'site' && (name !== 'client_error' || !!props.issue);
  if (scope === 'site') return false;
  if (name === 'locked_visible') return scope === 'daily' && props.surface === 'daily';
  if (name === 'challenge_action') return scope === 'practice' && props.surface === 'challenge' && !!props.action;
  if (name === 'challenge_step') return scope === 'practice' && props.surface === 'challenge' && !!props.step && props.step <= 5;
  if (name === 'lesson_step') return scope === 'practice' && props.surface === 'lesson' && !!props.step && props.step <= 6;
  if (name === 'board_input' && !(props.input && props.outcome)) return false;
  if (name === 'start_visible' && scope === 'practice') return false;
  if (['board_input', 'board_visible', 'board_wait', 'start_visible'].includes(name)) {
    return scope === 'practice' ? props.surface === 'lesson' || props.surface === 'challenge' : props.surface === scope;
  }
  if (['start_puzzle', 'daily_view', 'solve', 'puzzle_failed'].includes(name)) return scope === 'daily';
  if (name.startsWith('practice_')) return scope === 'archive' || scope === 'practice';
  if (name.startsWith('lesson_')) return scope === 'practice';
  return true;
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
