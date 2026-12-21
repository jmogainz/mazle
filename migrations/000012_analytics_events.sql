-- 000012_analytics_events.up.sql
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
-- 000012_analytics_events.down.sql
DROP TABLE IF EXISTS analytics_events;
