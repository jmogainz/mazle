-- 000010_unified_mode_results.up.sql
-- 1) daily_results: mode + trail scoring columns, one locked row per user/date/mode.
ALTER TABLE daily_results
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'classic'
    CHECK (mode IN ('classic','trail')),
  ADD COLUMN IF NOT EXISTS move_count integer
    CHECK (move_count IS NULL OR (move_count > 0 AND move_count <= 100000)),
  ADD COLUMN IF NOT EXISTS par integer
    CHECK (par IS NULL OR (par > 0 AND par <= 100)),
  ADD COLUMN IF NOT EXISTS clean_par boolean;

ALTER TABLE daily_results DROP CONSTRAINT IF EXISTS daily_results_pkey;
ALTER TABLE daily_results ADD PRIMARY KEY (user_id, date, mode);
CREATE INDEX IF NOT EXISTS daily_results_user_mode_date_idx
  ON daily_results (user_id, mode, date DESC);

-- Trail active time is stored in time_ms (no penalties); allow 0 ms boundary like trail board.
ALTER TABLE daily_results DROP CONSTRAINT IF EXISTS daily_results_time_ms_check;
ALTER TABLE daily_results
  ADD CONSTRAINT daily_results_time_ms_check CHECK (time_ms IS NULL OR time_ms >= 0);

-- Trail rows are always completed, have no attempts, and clean_par is derived.
-- Classic rows keep their legacy shape (trail columns null).
ALTER TABLE daily_results DROP CONSTRAINT IF EXISTS daily_results_trail_shape_check;
ALTER TABLE daily_results ADD CONSTRAINT daily_results_trail_shape_check CHECK (
  mode = 'classic' OR (
    completed = true
    AND attempts_used IS NULL
    AND attempt_scores IS NULL
    AND attempts_json IS NULL
    AND is_recent IN (true, false)
    AND move_count IS NOT NULL
    AND par IS NOT NULL
    AND move_count >= par
    AND time_ms IS NOT NULL
    AND clean_par IS NOT NULL
    AND clean_par = (move_count = par)
  )
);

-- 2) analytics: per-mode row; existing rows become classic.
ALTER TABLE analytics_daily_plays
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'classic'
    CHECK (mode IN ('classic','trail'));
ALTER TABLE analytics_daily_plays DROP CONSTRAINT IF EXISTS analytics_daily_plays_pkey;
ALTER TABLE analytics_daily_plays ADD PRIMARY KEY (date, player_id, mode);

-- 3) trail podium snapshot (canonical fastest board for Hall of Fame / podium entitlements).
CREATE TABLE IF NOT EXISTS trail_leaderboard_podium (
  date date NOT NULL,
  board text NOT NULL DEFAULT 'fastest' CHECK (board IN ('fastest','strokes')),
  rank integer NOT NULL CHECK (rank IN (1,2,3)),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_time_ms integer NOT NULL CHECK (active_time_ms >= 0),
  move_count integer NOT NULL CHECK (move_count > 0),
  par integer NOT NULL CHECK (par > 0),
  clean_par boolean NOT NULL DEFAULT false,
  display_name_at_time text NOT NULL,
  character_id_at_time text NOT NULL,
  skin_id_at_time text NOT NULL,
  PRIMARY KEY (date, board, rank),
  UNIQUE (date, board, user_id)
);
CREATE INDEX IF NOT EXISTS trail_leaderboard_podium_date_idx
  ON trail_leaderboard_podium (date, board, rank);

-- First-party events. Only pseudonymous identifiers, never raw request headers.
CREATE TABLE IF NOT EXISTS analytics_events (
  event_id uuid PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now(),
  visit_date date GENERATED ALWAYS AS ((received_at AT TIME ZONE 'America/New_York')::date) STORED,
  puzzle_date date NOT NULL,
  visitor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  player_id uuid,
  user_id uuid,
  mode text NOT NULL CHECK (mode IN ('classic','trail')),
  scope text NOT NULL CHECK (scope IN ('daily','archive','practice','site')),
  event_name text NOT NULL,
  path text NOT NULL,
  page_url text NOT NULL,
  referrer text,
  device text NOT NULL,
  country text,
  first_touch jsonb NOT NULL,
  latest_touch jsonb NOT NULL,
  properties jsonb NOT NULL,
  client_ms bigint NOT NULL,
  meta_allowed boolean NOT NULL,
  pixel_status text NOT NULL CHECK (pixel_status IN
    ('not_applicable','consent_blocked','not_configured','queued','dispatched','failed')),
  capi_status text NOT NULL CHECK (capi_status IN
    ('not_applicable','consent_blocked','not_configured','pending','sent','failed')),
  capi_error text
);
CREATE INDEX IF NOT EXISTS analytics_events_visit_idx ON analytics_events(visit_date, mode, event_name);
CREATE INDEX IF NOT EXISTS analytics_events_visitor_idx ON analytics_events(visitor_id, visit_date);
CREATE INDEX IF NOT EXISTS analytics_events_creative_idx ON analytics_events
  ((latest_touch->>'utm_source'), (latest_touch->>'utm_campaign'), (latest_touch->>'utm_content'), visit_date);

---- create above / drop below ----
-- 000010_unified_mode_results.down.sql
DROP TABLE IF EXISTS analytics_events;
DROP TABLE IF EXISTS trail_leaderboard_podium;
DELETE FROM analytics_daily_plays WHERE mode <> 'classic';
ALTER TABLE analytics_daily_plays DROP CONSTRAINT IF EXISTS analytics_daily_plays_pkey;
ALTER TABLE analytics_daily_plays ADD PRIMARY KEY (date, player_id);
ALTER TABLE analytics_daily_plays DROP COLUMN IF EXISTS mode;

DELETE FROM daily_results WHERE mode <> 'classic';
ALTER TABLE daily_results DROP CONSTRAINT IF EXISTS daily_results_trail_shape_check;
ALTER TABLE daily_results DROP CONSTRAINT IF EXISTS daily_results_time_ms_check;
ALTER TABLE daily_results ADD CONSTRAINT daily_results_time_ms_check CHECK (time_ms IS NULL OR time_ms > 0);
ALTER TABLE daily_results DROP CONSTRAINT IF EXISTS daily_results_pkey;
ALTER TABLE daily_results ADD PRIMARY KEY (user_id, date);
DROP INDEX IF EXISTS daily_results_user_mode_date_idx;
ALTER TABLE daily_results
  DROP COLUMN IF EXISTS clean_par,
  DROP COLUMN IF EXISTS par,
  DROP COLUMN IF EXISTS move_count,
  DROP COLUMN IF EXISTS mode;
