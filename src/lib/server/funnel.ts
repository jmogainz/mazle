import type { Metrics, FunnelReport } from '@/lib/measurement/report';
import type { Pool } from 'pg';
import { capiConfigured } from './meta';
import { journey } from './journey';

// A visit is one browser session on one NY day. Anchor attribution to the
// landing, including a click added when the CMP resolves after hydration.
const selected = `
with visits as (
  select distinct on (visitor_id,session_id,visit_date)
    visitor_id,session_id,visit_date,event_id landing_id,device landing_device,
    case when referrer ~* '^https?://([a-z0-9-]+[.])*instagram[.]com(:[0-9]+)?$' then 'Instagram'
      when referrer ~* '^https?://([a-z0-9-]+[.])*(facebook[.]com|fb[.]com)(:[0-9]+)?$' then 'Facebook'
      when referrer is null then 'No referrer' else 'Other' end family,
    case when event_name<>'page_view' or latest_touch - 'at' = '{}'::jsonb then 'Untagged'
      when latest_touch->>'at'=client_ms::text then 'Fresh tag' else 'Stored tag' end attribution,
    coalesce(latest_touch->>'utm_source',case when latest_touch ? 'fbclid' then 'facebook' else 'direct' end) source,
    coalesce(latest_touch->>'utm_campaign','—') campaign,
    coalesce(latest_touch->>'utm_content','—') creative,
    case when latest_touch ? 'fbclid' then left(encode(sha256(convert_to(latest_touch->>'fbclid','UTF8')),'hex'),12) end click
  from analytics_events where visit_date between $1 and $2
  order by visitor_id,session_id,visit_date,(event_name='page_view') desc,client_ms,received_at
), filtered as (
  select visitor_id,session_id,visit_date,source,campaign,creative,click,device,country,
    event_name,mode,scope,puzzle_date,properties,client_ms,received_at,meta_allowed,pixel_status,capi_status,capi_error,
    path,event_id=landing_id as first_event,family,attribution
  from analytics_events join visits using(visitor_id,session_id,visit_date)
  where visit_date between $1 and $2
    and ($3::text is null or source=$3) and ($4::text is null or campaign=$4)
    and ($5::text is null or creative=$5) and ($6::text is null or mode=$6)
    and ($7::date is null or puzzle_date=$7)
    and ($8::text is null or attribution=$8)
    and ($9::text is null or family=$9)
    and ($10::text is null or landing_device=$10)
)`;

const report = selected + `,
origins as materialized (
  select f.visitor_id, (select min(visit_date) from analytics_events e where e.visitor_id=f.visitor_id) first_day
  from (select distinct visitor_id from filtered) f
), cohorts as materialized (
  select *, exists(select 1 from analytics_events e where e.visitor_id=o.visitor_id and e.visit_date=first_day+1) d1,
    exists(select 1 from analytics_events e where e.visitor_id=o.visitor_id and e.visit_date=first_day+7) d7,
    exists(select 1 from analytics_events e where e.visitor_id=o.visitor_id and e.visit_date=first_day+1
      and e.puzzle_date=e.visit_date and scope='daily' and event_name='first_move') played1,
    exists(select 1 from analytics_events e where e.visitor_id=o.visitor_id and e.visit_date=first_day+7
      and e.puzzle_date=e.visit_date and scope='daily' and event_name='first_move') played7
  from origins o
), daily as (
  select visitor_id,session_id,visit_date,source,campaign,creative,click,
    min(device) device, min(country) country,
    bool_or(event_name='page_view') landed,
    bool_or(event_name='page_view' and meta_allowed) consented,
    bool_or(event_name='game_loaded' and scope='daily') loaded,
    bool_or(event_name='daily_view') viewed,
    bool_or(event_name='help_open' and scope='daily') helped,
    bool_or(event_name='help_dismiss' and scope='daily') dismissed,
    bool_or(event_name='start_puzzle') started,
    bool_or(event_name='first_move' and scope='daily') moved,
    bool_or(event_name='first_move' and scope='daily' and puzzle_date=visit_date) played_today,
    bool_or(event_name='solve') solved,
    bool_or(event_name='puzzle_failed') exhausted,
    bool_or(event_name='share' and scope='daily') shared,
    count(*) filter(where event_name='share' and scope='daily' and properties->>'kind'='copy') copies,
    count(*) filter(where event_name='share' and scope='daily' and properties->>'kind'='native') native,
    count(*) filter(where event_name='life_lost' and scope='daily') losses,
    count(*) filter(where event_name='hint_used' and scope='daily') hints,
    count(*) filter(where event_name='attempt_start' and scope='daily') attempts,
    max((properties->>'attempt')::int) filter(where event_name in ('solve','puzzle_failed')) finished_attempts,
    count(*) filter(where event_name='start_puzzle') runs,
    sum((properties->>'moves')::int) filter(where event_name='attempt_end' and scope='daily') moves,
    min((properties->>'time_ms')::int) filter(where event_name='first_move' and scope='daily') first_ms,
    min((properties->>'time_ms')::int) filter(where event_name='solve') solve_ms,
    min((properties->>'since_view_ms')::int) filter(where event_name='start_puzzle') start_ms,
    bool_or(event_name='archive_open') archive,
    bool_or(event_name='archive_select') selected,
    count(*) filter(where event_name='lesson_start') lessons,
    count(*) filter(where event_name='lesson_solve') lesson_solves,
    count(*) filter(where event_name='lesson_hint') lesson_hints,
    count(*) filter(where event_name='share_requested' and scope='daily') requests,
    count(*) filter(where event_name='practice_start' and scope='archive') archive_runs,
    count(*) filter(where event_name='practice_start' and scope='practice') practice_runs,
    count(*) filter(where event_name='practice_solve') practice_solves,
    count(*) filter(where event_name='practice_failed') practice_fails
  from filtered group by visitor_id,session_id,visit_date,source,campaign,creative,click
), metrics as (
  select case when grouping(visit_date)=0 then 'day' when grouping(click)=0 then 'click'
      when grouping(creative)=0 then 'creative' when grouping(campaign)=0 then 'campaign'
      when grouping(source)=0 then 'source' when grouping(device)=0 then 'device' else 'total' end segment,
    to_char(visit_date,'YYYY-MM-DD') as day, source,campaign,creative,click,device,
    count(distinct visitor_id)::int visitors,
    count(distinct visitor_id) filter(where started)::int players,
    count(distinct visitor_id) filter(where visit_date=first_day)::int new_visitors,
    count(distinct visitor_id) filter(where visit_date>first_day)::int as returning_visitors,
    count(distinct visitor_id) filter(where visit_date=first_day and first_day+1 < $11::date)::int eligible1,
    count(distinct visitor_id) filter(where visit_date=first_day and first_day+1 < $11::date and d1)::int returned1,
    count(distinct visitor_id) filter(where visit_date=first_day and first_day+7 < $11::date)::int eligible7,
    count(distinct visitor_id) filter(where visit_date=first_day and first_day+7 < $11::date and d7)::int returned7,
    count(distinct visitor_id) filter(where visit_date=first_day and played_today and first_day+1 < $11::date)::int movers1,
    count(distinct visitor_id) filter(where visit_date=first_day and played_today and first_day+1 < $11::date and played1)::int replayed1,
    count(distinct visitor_id) filter(where visit_date=first_day and played_today and first_day+7 < $11::date)::int movers7,
    count(distinct visitor_id) filter(where visit_date=first_day and played_today and first_day+7 < $11::date and played7)::int replayed7,
    count(*) filter(where landed)::int landers,
    count(*) filter(where consented)::int allowed,
    count(*) filter(where loaded)::int loaded,
    count(*) filter(where viewed)::int views,
    count(*) filter(where helped)::int help,
    count(*) filter(where dismissed)::int dismissed,
    count(*) filter(where started)::int starts,
    count(*) filter(where moved)::int first_moves,
    count(*) filter(where solved)::int solves,
    count(*) filter(where exhausted)::int failures,
    count(*) filter(where shared)::int shares,
    count(*) filter(where losses>0)::int lost,
    count(*) filter(where hints>0)::int hinted,
    count(*) filter(where landed and viewed)::int landing_view,
    count(*) filter(where landed and started)::int landing_start,
    count(*) filter(where viewed and started)::int view_start,
    count(*) filter(where started and moved)::int start_move,
    count(*) filter(where moved and solved)::int move_solve,
    count(*) filter(where moved and exhausted)::int move_fail,
    count(*) filter(where started and solved)::int start_solve,
    count(*) filter(where started and shared)::int start_share,
    count(*) filter(where solved and shared)::int solve_share,
    count(*) filter(where helped and dismissed)::int help_close,
    count(*) filter(where viewed and helped)::int view_help,
    count(*) filter(where dismissed and started)::int close_start,
    count(*) filter(where moved and losses>0)::int move_loss,
    count(*) filter(where losses>0 and hints>0)::int loss_hint,
    count(*) filter(where hints>0 and solved)::int hint_solve,
    coalesce(sum(moves),0)::int moves, coalesce(sum(losses),0)::int losses, coalesce(sum(hints),0)::int hints,
    coalesce(sum(copies),0)::int copies, coalesce(sum(native),0)::int native,
    round(sum(attempts) filter(where started)/nullif(sum(runs),0),2)::float attempts,
    round(avg(finished_attempts),2)::float used,
    percentile_cont(0.5) within group(order by first_ms) median_first,
    avg(first_ms)::float avg_first, avg(solve_ms)::float avg_solve,
    percentile_cont(0.5) within group(order by solve_ms) median_solve,
    percentile_cont(0.25) within group(order by solve_ms) p25,
    percentile_cont(0.9) within group(order by solve_ms) p90,
    percentile_cont(0.5) within group(order by start_ms) median_start,
    count(first_ms)::int timed_first, count(solve_ms)::int timed_solve,
    count(*) filter(where country is not null)::int geo,
    count(*)::int sessions,
    count(*) filter(where archive)::int archive, count(*) filter(where selected)::int selections,
    coalesce(sum(lessons),0)::int lessons, coalesce(sum(lesson_solves),0)::int lesson_solves,
    coalesce(sum(lesson_hints),0)::int lesson_hints, coalesce(sum(requests),0)::int requests,
    coalesce(sum(archive_runs),0)::int archive_runs, coalesce(sum(practice_runs),0)::int practice_runs,
    coalesce(sum(practice_solves),0)::int practice_solves, coalesce(sum(practice_fails),0)::int practice_fails
  from daily join cohorts using(visitor_id)
  group by grouping sets ((),(source),(source,campaign),(source,campaign,creative),(source,campaign,creative,click),(visit_date),(device))
), ranked as (
  select *, row_number() over(partition by segment order by landers desc,visitors desc,source,campaign,creative,click) rn
  from metrics where segment <> 'click' or click is not null
)
select * from ranked where segment not in ('click','creative','campaign','source') or rn<=100 order by segment,day desc,rn`;

const details = selected + `,
actions as (
  select event_name, lead(event_name) over(partition by visitor_id,session_id,visit_date order by client_ms,received_at) next
  from filtered where event_name in ('solve','puzzle_failed','share','help_open','archive_open','archive_select',
    'practice_start','start_puzzle','page_view','stats_open','leaderboard_open','result_open','share_requested')
)
select
  (${journey}) journey,
  (select json_agg(s) from (
    select event_name, pixel_status, capi_status, capi_error, count(*)::int n
    from filtered where capi_status <> 'not_applicable'
    group by 1,2,3,4 order by 1,2,3,4
  ) s) delivery,
  (select json_agg(s) from (
    select scope, mode, count(distinct visitor_id)::int visitors,
      count(*) filter(where event_name='game_loaded')::int loads,
      count(*) filter(where event_name in ('start_puzzle','practice_start'))::int starts,
      count(*) filter(where event_name='first_move')::int first_moves,
      count(*) filter(where event_name in ('solve','practice_solve'))::int solves,
      count(*) filter(where event_name in ('puzzle_failed','practice_failed'))::int failures,
      count(*) filter(where event_name='share')::int shares
    from filtered where scope <> 'site' and event_name not like 'lesson_%' group by 1,2 order by 1,2
  ) s) modes,
  (select json_agg(s) from (
    select coalesce(next,'No tracked action') action,count(*)::int n from actions
    where event_name in ('solve','puzzle_failed') group by 1 order by 2 desc
  ) s) next_actions,
  (select json_agg(s) from (
    select country,count(distinct visitor_id)::int visitors from filtered where country is not null
    group by 1 order by 2 desc limit 10
  ) s) countries`;

export async function getFunnel(db: Pool, start: string, end: string, today: string, filters: URLSearchParams): Promise<FunnelReport> {
  const param = (key: string) => filters.get(key)?.trim().slice(0, 120) || null;
  const args = [start, end, param('source'), param('campaign'), param('utm_content'), param('mode'), param('puzzle'),
    param('attribution'), param('referrer'), param('device')];
  const metrics = await db.query<Metrics>(report, [...args, today]);
  const breakdown = await db.query<Pick<FunnelReport, 'journey' | 'delivery' | 'modes' | 'next_actions' | 'countries'>>(details, args);
  return {
    rows: metrics.rows, ...breakdown.rows[0],
    capiConfigured: capiConfigured(),
    pixelConfigured: /^\d+$/.test(process.env.NEXT_PUBLIC_META_PIXEL_ID || ''),
  };
}
