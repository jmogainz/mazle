-- 000011_archive_account_state.up.sql
-- 1) user_settings: per-account archive view mode ('calendar' | 'list').
ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS archive_view_mode text NOT NULL DEFAULT 'calendar'
    CHECK (archive_view_mode IN ('calendar','list'));

-- 2) daily_results: preserve per-account earliest/first score snapshot across archive replays.
ALTER TABLE daily_results
  ADD COLUMN IF NOT EXISTS first_result jsonb;

-- 3) Index for fast per-user archive/history lookups.
CREATE INDEX IF NOT EXISTS daily_results_user_date_mode_idx
  ON daily_results (user_id, date DESC, mode);

---- create above / drop below ----
-- 000011_archive_account_state.down.sql
DROP INDEX IF EXISTS daily_results_user_date_mode_idx;
ALTER TABLE daily_results DROP COLUMN IF EXISTS first_result;
ALTER TABLE user_settings DROP COLUMN IF EXISTS archive_view_mode;
