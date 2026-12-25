import { useState } from 'react';
import s from './analytics.module.css';

import type { FunnelReport, Metrics } from '@/lib/measurement/report';

const rate = (n: number, d: number) => d ? (100 * n / d).toFixed(1) + '%' : '—';
const time = (ms: number | null) => ms == null ? '—' : (ms / 1000).toFixed(1) + 's';
const retained = (n: number, d: number) => d ? `${rate(n, d)} (${n}/${d})` : '—';

function Table({ headers, rows }: { headers: string[]; rows: (string | number | null)[][] }) {
  if (!rows.length) return <p className={s.subtitle}>No matching events yet.</p>;
  return <div className={s.funnelScroll}>
    <table className={s.table}>
      <thead><tr>{headers.map(h => <th className={s.th} scope="col" key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i} className={i % 2 ? s.rowAlt : ''}>
        {row.map((cell, j) => <td key={j} className={s.td}>{cell ?? '—'}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

const comparisons = {
  Outcomes: (r: Metrics) => ({
    Landers: r.landers, Views: r.views, Starts: r.starts, 'Start %': rate(r.landing_start, r.landers),
    '1st move': r.first_moves, Solves: r.solves, 'Solve %': rate(r.start_solve, r.starts),
    Exhausted: r.failures, Shares: r.shares, 'Share %': rate(r.start_share, r.starts),
  }),
  Behavior: (r: Metrics) => ({
    'Start p50': time(r.median_start), '1st move p50': time(r.median_first), 'Solve p50': time(r.median_solve),
    'Solve p90': time(r.p90), 'Tries/start': r.attempts, 'Tries/finish': r.used, Moves: r.moves, Losses: r.losses, Hints: r.hints,
    Help: r.help, Dismissed: r.dismissed, Lessons: r.lessons, Requests: r.requests, Copies: r.copies, Native: r.native,
  }),
  Audience: (r: Metrics) => ({
    Visitors: r.visitors, Players: r.players, New: r.new_visitors, Returning: r.returning_visitors,
    'D1 any': retained(r.returned1, r.eligible1), 'D7 any': retained(r.returned7, r.eligible7),
    'D1 play': retained(r.replayed1, r.movers1), 'D7 play': retained(r.replayed7, r.movers7),
    'Allowed %': rate(r.allowed, r.landers), 'Archive opens': r.archive, 'Archive runs': r.archive_runs, 'Seed runs': r.practice_runs,
  }),
};

export default function Funnel({ data }: { data: FunnelReport }) {
  const [segment, setSegment] = useState('creative');
  const [metric, setMetric] = useState<keyof typeof comparisons>('Outcomes');
  const t = data.rows.find(r => r.segment === 'total')!;
  const steps: [string, number, number, number][] = [
    ['Daily view', t.views, t.landing_view, t.landers],
    ['Start', t.starts, t.view_start, t.views],
    ['First move', t.first_moves, t.start_move, t.starts],
    ['Solve', t.solves, t.move_solve, t.first_moves],
    ['Share', t.shares, t.solve_share, t.solves],
  ];
  const branches: [string, number, number][] = [
    ['View → Help', t.view_help, t.views], ['Help → Dismiss', t.help_close, t.help],
    ['Dismiss → Start', t.close_start, t.dismissed], ['First move → Loss', t.move_loss, t.first_moves],
    ['Loss → Hint', t.loss_hint, t.lost], ['Hint → Solve', t.hint_solve, t.hinted],
    ['First move → Exhausted', t.move_fail, t.first_moves],
  ];
  const labels: Record<string, string> = {
    day: 'NY day', device: 'Device', click: 'Click · creative', creative: 'Creative · source / campaign',
    campaign: 'Campaign · source', source: 'Source',
  };
  const group = data.rows.filter(r => r.segment === segment);
  const format = comparisons[metric];
  const deliveries = data.delivery ?? [];
  const failures = deliveries.reduce((sum, row) => sum + (row.capi_status === 'failed' ? row.n : 0), 0);
  return <>
    <div className={s.steps}>
      <div><span>Landers</span><strong>{t.landers}</strong><small>{t.visitors} unique visitors</small></div>
      {steps.map(([label, count, match, base]) => <div key={label}>
        <span>{label}</span><strong>{count}</strong>
        <small>{rate(match, base)} · {base - match} dropped</small>
      </div>)}
    </div>
    <p className={s.subtitle}>Each count is visits reaching that stage. Rates and drops use the intersection with the previous stage.
      One visit per tab session per NY day. Resumed play and shares can skip stages.</p>
    <HomeJourney data={data.journey} />
    <div className={s.rangeRow}>
      <strong>Compare</strong>
      <select aria-label="Group visits by" className={s.metricSelect} value={segment} onChange={e => setSegment(e.target.value)}>
        <option value="creative">Campaign &amp; creative</option><option value="campaign">Campaign</option>
        <option value="source">Source</option><option value="day">Day</option>
        <option value="click">Meta click (masked)</option><option value="device">Device</option>
      </select>
      {Object.keys(comparisons).map(key => <button key={key} type="button" aria-pressed={key === metric}
        onClick={() => setMetric(key as keyof typeof comparisons)} className={s.pill + (key === metric ? ' ' + s.pillActive : '')}>{key}</button>)}
    </div>
    <Table headers={[labels[segment], ...Object.keys(format(t))]} rows={group.map(r => {
      const title = r.click ? r.click + ' · ' + r.creative
        : r.creative ? r.creative + ' · ' + r.source + ' / ' + r.campaign
        : r.campaign ? r.campaign + ' · ' + r.source : r.day ?? r.device ?? r.source;
      return [title, ...Object.values(format(r))];
    })} />
    <p className={s.subtitle}>Latest tagged touch · top 100 groups by landers. Start % uses landers. Solve and share % use starts.
      D1/D7 use new visitors with a full follow-up day. Any counts any event. Play requires a first move on that day’s daily
      puzzle both on day zero and the exact return day, from any source. Small cohorts are directional. A dash means unavailable.</p>
    <div className={s.insights}>
      <div><b>{t.failures} exhausted · {t.losses} lives lost · {t.hints} hints</b>
        <p>{t.attempts ?? '—'} tries/start · {t.used ?? '—'} tries/finish · {t.moves} moves in finished attempts</p>
        <p>{t.requests} share taps · {t.copies} copies · {t.native} native shares</p></div>
      <div><b>First move {time(t.median_first)} · solve {time(t.median_solve)} median</b>
        <p>Means {time(t.avg_first)} / {time(t.avg_solve)} · solve p25–p90 {time(t.p25)}–{time(t.p90)}</p>
        <p>Landing to start {time(t.median_start)} median</p></div>
      <div><b>{t.players} players · {t.new_visitors} new visitors · {t.returning_visitors} returning</b>
        <p>Any · D1 {retained(t.returned1, t.eligible1)} · D7 {retained(t.returned7, t.eligible7)}</p>
        <p>Play · D1 {retained(t.replayed1, t.movers1)} · D7 {retained(t.replayed7, t.movers7)}</p>
        <p>{t.archive} archive opens · {t.selections} selections · {t.archive_runs + t.practice_runs} unscored runs</p></div>
    </div>
    <details><summary>Help, retries, modes and next actions</summary>
      <div className={s.insights}>{branches.map(([label, n, d]) => <span key={label}>{label} · {n}/{d} ({rate(n, d)})</span>)}</div>
      <p>Help lesson · {t.lessons} starts · {t.lesson_hints} hints · {t.lesson_solves} solves</p>
      <p className={s.subtitle}>These optional paths show visits with both actions. Mode totals below count events, including replay.</p>
      <Table headers={['Puzzle · mode', 'Visitors', 'Loaded', 'Starts', 'First moves', 'Solves', 'Exhausted', 'Shares']}
        rows={(data.modes ?? []).map(r => [r.scope + ' · ' + r.mode, r.visitors, r.loads, r.starts, r.first_moves, r.solves, r.failures, r.shares])} />
      <p>Next tracked action after a daily result · {data.next_actions?.map(r => r.action.replaceAll('_', ' ') + ' ' + r.n).join(' · ') || '—'}</p>
      <p>Top countries by visitor · {data.countries?.map(r => r.country + ' ' + r.visitors).join(' · ') || '—'}</p>
    </details>
    <details><summary>Measurement · {rate(t.allowed, t.landers)} of landing visits allowed Meta · Pixel {data.pixelConfigured ? 'configured' : 'off'} · CAPI {data.capiConfigured ? 'configured' : 'off'} · {failures} CAPI failures</summary>
      <p>Landing coverage {t.landers}/{t.sessions} · daily boards loaded {t.loaded} · timed first moves {t.timed_first}/{t.first_moves} · timed solves {t.timed_solve}/{t.solves} · country available {t.geo}/{t.sessions}</p>
      <p className={s.subtitle}>Allowed includes regions outside the consent gate. Pixel status records a browser call or queue, never proof of receipt. CAPI sent means the API acknowledged the event.</p>
      <Table headers={['Event', 'Pixel', 'CAPI', 'Error', 'Events']} rows={deliveries.map(r => [r.event_name, r.pixel_status, r.capi_status, r.capi_error, r.n])} />
    </details>
  </>;
}

/** Keep uninstrumented landings out of every diagnostic rate. */
function HomeJourney({ data }: { data: FunnelReport['journey'] }) {
  const t = data.groups[0];
  if (!t.visits) return <p className={s.subtitle}>Homepage diagnostics unavailable · 0 of {data.home} visits covered.</p>;
  const a = data.summary;
  const surfaces = data.surfaces ?? [];
  const latency = (ms: number | null) => ms != null && ms < 1000 ? Math.round(ms) + 'ms' : time(ms);
  return <details>
    <summary>Homepage · {t.visits}/{data.home} visits covered · {rate(t.board, t.visits)} board visible · {t.exit_no_board} pagehides without board or locked result · {a.js} visits with JS errors</summary>
    <p className={s.subtitle}>Only visits starting on the homepage with diagnostics enabled. Each visit counts
      once per measure, even after retries. A board can be the challenge, lesson or daily. Tap to Play is a separate prompt. Archives are excluded.</p>
    <div className={s.insights}>
      <div><b>{t.ready} game ready · {t.board} board visible</b>
        <p>{a.locked} locked results · {a.ready_no_board} ready without board or locked result</p>
        <p>{t.stalls} waited 5s in the foreground without a board or prompt</p>
        <p>Tap to Play → daily start {retained(a.prompt_start, t.prompt)}</p></div>
      <div><b>{t.input} tried input · {t.moved} moved</b>
        <p>Daily starts {retained(t.starts, t.visits)} · daily moves {retained(t.daily_moves, t.visits)}</p>
        <p>{a.background} opened in background · {a.hidden} hidden · {a.resumed} resumed</p></div>
      <div><b>{t.errors} visits with errors · {a.js} JavaScript · {a.api} API</b>
        <p>API errors among daily fetches {retained(a.fetch_errors, a.fetched)}</p>
        <p>JavaScript includes script, chunk, runtime and promise errors.</p></div>
    </div>
    <Table headers={['Furthest observation', 'Visits', 'Pagehide', 'Hidden', 'Cached', 'Resumed', 'No signal', 'Stall', 'Error']}
      rows={(data.stages ?? []).map(r => [r.stage, r.visits, r.exits, r.hidden, r.cached, r.resumed, r.unobserved, r.stalls, r.errors])} />
    <p className={s.subtitle}>The last lifecycle signal separates pagehide from a temporary hide, page cache or resume.
      No signal includes open tabs and missing events. A pagehide can include a reload. A stall means no board or prompt in 5s of foreground time.
      This can happen on a locked daily result and does not establish a load failure.</p>
    <details><summary>Compare entry, device, referrer and attribution</summary>
      <Table headers={['Group', 'Visits', 'Ready', 'Prompt', 'Board', 'Board %', 'Input', 'Moved', 'Pagehide without board or locked result', 'Stall', 'Error', 'Daily starts', 'Daily moves']}
        rows={data.groups.map(r => [r.segment + ' · ' + r.label, r.visits, r.ready, r.prompt, r.board, rate(r.board, r.visits),
          r.input, r.moved, r.exit_no_board, r.stalls, r.errors, r.starts, r.daily_moves])} />
      <p className={s.subtitle}>Fresh tags were captured at landing. Stored tags came from a previous visit. Neither identifies a new visitor.
        Referrer uses the browser’s reported origin. Fresh referrer restricts that breakdown to freshly tagged visits.
        A Meta tag alone leaves the referring platform unknown.</p>
    </details>
    <details><summary>Load time, first actions and error types</summary>
      <Table headers={['Interval', 'Timed / eligible', 'p25', 'Median', 'p90']}
        rows={(data.timings ?? []).map(r => [r.label, r.timed + '/' + r.eligible, latency(r.p25), latency(r.p50), latency(r.p90)])} />
      <p className={s.subtitle}>Foreground time starts at the page view and excludes hidden time. Intervals without eligible visits are omitted.</p>
      {data.issues && <Table headers={['Error type', 'Stage when reported', 'Visits']}
        rows={data.issues.map(r => [r.issue, r.stage, r.visits])} />}
    </details>
    <details><summary>Board input, progress and challenge → daily · {a.handoffs} chose daily</summary>
      <Table headers={['Board', 'Visible', 'Input', 'Visible → input', 'Moved', 'Input → move', 'Waited 5s', 'Waited & moved', 'Move median', 'Timed / moved', 'Solved', 'Failed']}
        rows={surfaces.map(r => [r.surface, r.board, r.input, retained(r.board_input, r.board), r.moved, retained(r.input_move, r.input),
          r.waited, r.waited_move, latency(r.exposure), r.timed + '/' + r.moved, r.solved, r.surface === 'lesson' ? null : r.failed])} />
      <p className={s.subtitle}>Rates require both events on the same board type. Waited means five foreground seconds without moving.
        Move median runs from board visibility to first move in foreground time. Retries can produce both a failure and a solve.</p>
      <Table headers={['Board', 'Tap', 'Swipe', 'Key', 'Cancel', 'Early', 'Short', 'Wrong', 'Blocked', 'Attempt']}
        rows={surfaces.map(r => [r.surface, r.tap, r.swipe, r.keypress, r.cancel, r.early, r.short, r.wrong, r.blocked, r.attempted])} />
      {data.progress && <Table headers={['Move', 'Reached or passed', 'Stopped before', 'Wrong or blocked']}
        rows={data.progress.map(r => [r.surface + ' · ' + r.step, r.completed, r.stopped, r.trouble])} />}
      <p className={s.subtitle}>Progress uses the furthest completed move across retries. Stopped includes visits still in progress.
        Input samples record the first occurrence of each input and outcome pair. An attempt may be rejected.</p>
      <p>Challenge · {a.retries} retried · {a.header} chose daily from the header · {a.win} after winning · {a.loss} after losing</p>
      <p>After choosing daily · viewed {retained(a.views, a.handoffs)} · started {retained(a.starts, a.handoffs)} · moved {retained(a.moves, a.handoffs)}</p>
    </details>
  </details>;
}
