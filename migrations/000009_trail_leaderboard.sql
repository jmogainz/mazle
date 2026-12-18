-- 000009_trail_leaderboard.up.sql
-- Open Trail leaderboard rows are intentionally separate from Classic
-- leaderboard_submissions and Redis lb:<date> zsets. One locked run per user
-- per NY date; the primary key enforces first-write-wins at the database layer.
CREATE TABLE IF NOT EXISTS trail_leaderboard_submissions (
  date date NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_time_ms integer NOT NULL CHECK (active_time_ms >= 0 AND active_time_ms <= 21600000),
  move_count integer NOT NULL CHECK (move_count > 0 AND move_count <= 100000),
  par integer NOT NULL CHECK (par > 0 AND par <= 100),
  clean_par boolean NOT NULL DEFAULT false,
  puzzle_number integer,
  seed text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date, user_id),
  CONSTRAINT trail_leaderboard_clean_par_check CHECK (clean_par = (move_count = par))
);

-- Fastest Solve: active_time_ms, then move_count, then earliest submitted_at.
CREATE INDEX IF NOT EXISTS trail_leaderboard_fastest_idx
  ON trail_leaderboard_submissions (date, active_time_ms, move_count, submitted_at, user_id);

-- Fewest Strokes: move_count, then active_time_ms, then earliest submitted_at.
CREATE INDEX IF NOT EXISTS trail_leaderboard_strokes_idx
  ON trail_leaderboard_submissions (date, move_count, active_time_ms, submitted_at, user_id);

-- Supports history / future Weekly Tour aggregation by user/date.
CREATE INDEX IF NOT EXISTS trail_leaderboard_user_date_idx
  ON trail_leaderboard_submissions (user_id, date DESC);

---- create above / drop below ----

-- 000009_trail_leaderboard.down.sql
DROP TABLE IF EXISTS trail_leaderboard_submissions;
