-- psql -v archive_price=price_... -f scripts/archive-sales.sql
-- Aggregate indicators for the last 28 complete New York dates.
-- Daily players are browser IDs, buyers are accounts. This is not a user-level funnel.
with window_dates as (
  select (now() at time zone 'America/New_York')::date as today
), activity as (
  select player_id, count(*) as play_days
  from analytics_daily_plays cross join window_dates
  where date >= today - 28 and date < today and started_at is not null
  group by player_id
), sales as (
  select count(distinct user_id) as buyers, count(*) as checkouts
  from purchases cross join window_dates
  where stripe_price_id = :'archive_price' and stripe_subscription_id is null
    and stripe_checkout_session_id is not null
    and created_at >= ((today - 28)::timestamp at time zone 'America/New_York')
    and created_at < (today::timestamp at time zone 'America/New_York')
)
select count(*) as active_browsers,
       count(*) filter (where play_days >= 2) as repeat_browsers,
       count(*) filter (where play_days >= 7) as frequent_browsers,
       (select buyers from sales) as archive_buyers,
       (select checkouts from sales) as paid_checkouts,
       (select checkouts * 5 from sales) as gross_usd_before_refunds
from activity;
