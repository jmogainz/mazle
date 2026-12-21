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
    D1: retained(r.returned1, r.eligible1), D7: retained(r.returned7, r.eligible7),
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
      D1/D7 use new visitors with a full follow-up day. Small cohorts are directional. A dash means unavailable.</p>
    <div className={s.insights}>
      <div><b>{t.failures} exhausted · {t.losses} lives lost · {t.hints} hints</b>
        <p>{t.attempts ?? '—'} tries/start · {t.used ?? '—'} tries/finish · {t.moves} moves in finished attempts</p>
        <p>{t.requests} share taps · {t.copies} copies · {t.native} native shares</p></div>
      <div><b>First move {time(t.median_first)} · solve {time(t.median_solve)} median</b>
        <p>Means {time(t.avg_first)} / {time(t.avg_solve)} · solve p25–p90 {time(t.p25)}–{time(t.p90)}</p>
        <p>Landing to start {time(t.median_start)} median</p></div>
      <div><b>{t.players} players · {t.new_visitors} new visitors · {t.returning_visitors} returning</b>
        <p>D1 {retained(t.returned1, t.eligible1)} · D7 {retained(t.returned7, t.eligible7)}</p>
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
