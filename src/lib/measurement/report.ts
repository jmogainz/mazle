export type Metrics = Record<
  'visitors' | 'players' | 'new_visitors' | 'returning_visitors' | 'eligible1' | 'eligible7' | 'returned1' | 'returned7' |
  'landers' | 'allowed' | 'loaded' | 'views' | 'help' | 'dismissed' | 'starts' | 'first_moves' | 'solves' | 'failures' |
  'shares' | 'lost' | 'hinted' | 'landing_view' | 'landing_start' | 'view_start' | 'start_move' | 'move_solve' | 'move_fail' |
  'start_solve' | 'start_share' | 'solve_share' | 'help_close' | 'view_help' | 'close_start' | 'move_loss' | 'loss_hint' |
  'hint_solve' | 'moves' | 'losses' | 'hints' | 'copies' | 'native' | 'timed_first' | 'timed_solve' | 'geo' | 'sessions' |
  'requests' | 'lessons' | 'lesson_solves' | 'lesson_hints' | 'archive' | 'selections' | 'archive_runs' | 'practice_runs' | 'practice_solves' | 'practice_fails', number
> & Record<'median_first' | 'avg_first' | 'median_solve' | 'avg_solve' | 'median_start' | 'p25' | 'p90' | 'attempts' | 'used', number | null>
  & Record<'segment' | 'day' | 'source' | 'campaign' | 'creative' | 'device' | 'click', string | null>;

export type FunnelReport = {
  rows: Metrics[];
  delivery: { event_name: string; pixel_status: string; capi_status: string; capi_error: string | null; n: number }[] | null;
  modes: { scope: string; mode: string; visitors: number; loads: number; starts: number; first_moves: number; solves: number; failures: number; shares: number }[] | null;
  next_actions: { action: string; n: number }[] | null;
  countries: { country: string; visitors: number }[] | null;
  capiConfigured: boolean;
  pixelConfigured: boolean;
};
