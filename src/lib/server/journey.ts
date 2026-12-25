/**
 * Aggregate the filtered funnel visits in Postgres. Only the first page view
 * sets coverage and attribution. A reload or a retry cannot create another
 * observation for the same visit, surface or step.
 */
export const journey = `
with home as (
  select visitor_id,session_id,visit_date,device,
    properties->>'journey'='1' covered,
    case properties->>'entry' when 'challenge' then 'Challenge' when 'daily' then 'Daily' else 'Unknown' end entry,
    family, attribution, client_ms arrival_ms
  from filtered where first_event and event_name='page_view' and path='/'
), events as (
  select visitor_id,session_id,visit_date,client_ms,received_at,first_event,event_name,scope,properties,
    case when event_name like 'lesson_%' then 'lesson'
      when scope='daily' then 'daily'
      when scope='practice' and properties->>'surface' in ('challenge','lesson') then properties->>'surface'
    end surface,
    (properties->>'step')::int step,
    (properties->>'since_view_ms')::int elapsed,
    (properties->>'visible_ms')::int foreground
  from filtered join home using(visitor_id,session_id,visit_date)
  where covered and client_ms>=arrival_ms and path='/' and scope<>'archive'
), signals as (
  select visitor_id,session_id,visit_date,
    bool_or(first_event and properties->>'background'='true') background,
    bool_or(event_name='game_loaded') ready,
    bool_or(event_name='start_visible') prompt,
    bool_or(event_name='locked_visible') locked,
    bool_or(event_name='board_visible') board,
    bool_or(event_name='board_input') input,
    bool_or(event_name in ('first_move','lesson_start')) moved,
    bool_or(event_name='load_stall') stall,
    bool_or(event_name='daily_fetch') fetched,
    bool_or(event_name='client_error') error,
    bool_or(event_name='client_error' and properties->>'issue' in ('runtime','script','promise','chunk')) js,
    bool_or(event_name='client_error' and properties->>'issue'='api') api,
    bool_or(event_name='page_hidden') hidden,
    bool_or(event_name='page_resumed') resumed,
    (array_agg(case when event_name='page_exit' and properties->>'persisted'='true' then 'cache' else event_name end
      order by client_ms desc,(event_name='page_resumed') desc,(event_name='page_exit') desc,received_at desc)
      filter(where event_name in ('page_exit','page_hidden','page_resumed','page_view')))[1] last_signal,
    bool_or(event_name='challenge_action' and properties->>'action'='retry') retry,
    bool_or(event_name='challenge_action' and properties->>'action'='daily_header') header,
    bool_or(event_name='challenge_action' and properties->>'action'='daily_win') win,
    bool_or(event_name='challenge_action' and properties->>'action'='daily_loss') loss,
    min(client_ms) filter(where event_name='challenge_action' and properties->>'action' in ('daily_header','daily_win','daily_loss')) handoff,
    max(client_ms) filter(where event_name='daily_view' and scope='daily') daily_view,
    max(client_ms) filter(where event_name='start_puzzle' and scope='daily') daily_start,
    max(client_ms) filter(where event_name='first_move' and scope='daily') daily_move,
    min((properties->>'ttfb_ms')::int) filter(where first_event) ttfb,
    min((properties->>'time_ms')::int) filter(where first_event) view_ms,
    (array_agg(elapsed order by client_ms,received_at) filter(where event_name='board_visible'))[1] board_ms,
    (array_agg(foreground order by client_ms,received_at) filter(where event_name='board_visible'))[1] board_visible_ms,
    (array_agg(elapsed order by client_ms,received_at) filter(where event_name='board_input'))[1] input_ms,
    (array_agg(elapsed order by client_ms,received_at) filter(where event_name in ('first_move','lesson_start')))[1] move_ms,
    (array_agg(foreground order by client_ms desc,received_at desc) filter(where event_name='page_exit'))[1] exit_ms
  from events group by visitor_id,session_id,visit_date
), observed as (
  select *,case when attribution='Fresh tag' then family end fresh_referrer,
    case when moved then 'Moved' when input then 'Input, no move'
      when board then 'Board, no input' when locked then 'Locked result' when prompt then 'Prompt only'
      else 'No surface' end stage
  from signals join home using(visitor_id,session_id,visit_date)
), segments as (
  select case when grouping(entry)=0 then 'Entry' when grouping(device)=0 then 'Device'
    when grouping(family)=0 then 'Referrer' when grouping(attribution)=0 then 'Tag'
    when grouping(fresh_referrer)=0 then 'Fresh referrer' else 'Total' end segment,
    coalesce(entry,device,family,attribution,fresh_referrer,'All') label,
    count(*) visits,count(*) filter(where ready) ready,count(*) filter(where prompt) prompt,
    count(*) filter(where board) board,count(*) filter(where input) input,count(*) filter(where moved) moved,
    count(*) filter(where stall) stalls,count(*) filter(where error) errors,
    count(*) filter(where last_signal='page_exit' and not board and not locked) exit_no_board,
    count(daily_start) starts,count(daily_move) daily_moves
  from observed group by grouping sets((),(entry),(device),(family),(attribution),(fresh_referrer))
  having grouping(fresh_referrer)=1 or fresh_referrer is not null
), surfaces as (
  select visitor_id,session_id,visit_date,surface,
    bool_or(event_name='board_visible') board,
    bool_or(event_name='board_input') input,
    bool_or(event_name in ('lesson_start','first_move')) moved,
    bool_or(event_name='board_wait') waited,
    (array_agg((properties->>'exposure_ms')::int order by client_ms,received_at)
      filter(where event_name in ('lesson_start','first_move')))[1] exposure,
    bool_or(event_name in ('lesson_solve','practice_solve','solve')) solved,
    bool_or(event_name in ('practice_failed','puzzle_failed')) failed,
    bool_or(event_name='board_input' and properties->>'input'='tap') tap,
    bool_or(event_name='board_input' and properties->>'input'='swipe') swipe,
    bool_or(event_name='board_input' and properties->>'input'='key') keypress,
    bool_or(event_name='board_input' and properties->>'input'='cancel') cancel,
    bool_or(event_name='board_input' and properties->>'outcome'='early') early,
    bool_or(event_name='board_input' and properties->>'outcome'='short') short,
    bool_or(event_name='board_input' and properties->>'outcome'='blocked') blocked,
    bool_or(event_name='board_input' and properties->>'outcome'='wrong') wrong,
    bool_or(event_name='board_input' and properties->>'outcome'='attempt') attempted,
    max(step) filter(where event_name in ('lesson_step','challenge_step')) best,
    array_agg(distinct step) filter(where event_name='board_input' and properties->>'outcome' in ('wrong','blocked')) trouble
  from events where surface is not null group by visitor_id,session_id,visit_date,surface
)
select json_build_object(
  'home',(select count(*) from home),
  'groups',(select json_agg(g order by segment='Total' desc,segment,visits desc,label) from segments g),
  'summary',(select row_to_json(s) from (
    select count(*) filter(where background) background,count(*) filter(where hidden) hidden,
      count(*) filter(where resumed) resumed,count(*) filter(where js) js,count(*) filter(where api) api,
      count(*) filter(where ready and not board and not locked) ready_no_board,count(*) filter(where locked) locked,
      count(*) filter(where fetched) fetched,count(*) filter(where fetched and api) fetch_errors,
      count(*) filter(where prompt and daily_start is not null) prompt_start,
      count(*) filter(where retry) retries,count(*) filter(where header) header,
      count(*) filter(where win) win,count(*) filter(where loss) loss,
      count(handoff) handoffs,count(*) filter(where daily_view>=handoff) views,
      count(*) filter(where daily_start>=handoff) starts,count(*) filter(where daily_move>=handoff) moves
    from observed
  ) s),
  'stages',(select json_agg(s) from (
    select stage,count(*) visits,count(*) filter(where last_signal='page_exit') exits,
      count(*) filter(where last_signal='page_hidden') hidden,count(*) filter(where last_signal='cache') cached,
      count(*) filter(where last_signal='page_resumed') resumed,count(*) filter(where last_signal='page_view') unobserved,
      count(*) filter(where stall) stalls,count(*) filter(where error) errors
    from observed group by stage order by count(*) desc,stage
  ) s),
  'timings',(select json_agg(t) from (
    select label,count(ms) timed,count(*) eligible,
      percentile_cont(.25) within group(order by ms) p25,
      percentile_cont(.5) within group(order by ms) p50,
      percentile_cont(.9) within group(order by ms) p90
    from observed cross join lateral (values
      (1,'Navigation → first byte',ttfb,true),
      (2,'Navigation → page view',view_ms,true),
      (3,'View → board',board_ms,board),
      (4,'Foreground → board',board_visible_ms,board),
      (5,'View → input',input_ms,input),
      (6,'View → first move',move_ms,moved),
      (7,'Foreground at pagehide without board or locked result',exit_ms,last_signal='page_exit' and not board and not locked)
    ) samples(ord,label,ms,eligible) where eligible group by ord,label order by ord
  ) t),
  'surfaces',(select json_agg(s) from (
    select surface,count(*) filter(where board) board,count(*) filter(where input) input,
      count(*) filter(where waited) waited,count(*) filter(where waited and moved) waited_move,
      count(exposure) timed,percentile_cont(.5) within group(order by exposure) exposure,
      count(*) filter(where board and input) board_input,count(*) filter(where input and moved) input_move,
      count(*) filter(where moved) moved,count(*) filter(where solved) solved,count(*) filter(where failed) failed,
      count(*) filter(where tap) tap,count(*) filter(where swipe) swipe,count(*) filter(where keypress) keypress,
      count(*) filter(where cancel) cancel,count(*) filter(where early) early,count(*) filter(where short) short,
      count(*) filter(where wrong) wrong,count(*) filter(where blocked) blocked,count(*) filter(where attempted) attempted
    from surfaces group by surface order by surface
  ) s),
  'progress',(select json_agg(p) from (
    select surface,n step,count(*) filter(where best>=n) completed,
      count(*) filter(where (best=n-1 or (n=1 and best is null and not moved)) and not solved) stopped,count(*) filter(where n=any(trouble)) trouble
    from surfaces cross join lateral generate_series(1,case when surface='lesson' then 6 else 5 end) n
    where surface in ('challenge','lesson') and (board or input or moved or best is not null)
    group by surface,n order by surface,n
  ) p),
  'issues',(select json_agg(i) from (
    select properties->>'issue' issue,properties->>'stage' stage,
      count(distinct (visitor_id,session_id,visit_date)) visits
    from events where event_name='client_error' group by 1,2 order by 3 desc,1,2 limit 60
  ) i)
)`;
