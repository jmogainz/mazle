import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import type { Context, EventName, Properties } from '../src/lib/measurement/events';
import { getFunnel } from '../src/lib/server/funnel';

const local = process.env.ANALYTICS_TEST_DB_URL;
const day = '2026-01-01';
const at = Date.parse(day + 'T18:00Z');
const tag = { utm_source: 'social', utm_campaign: 'ice', utm_content: 'a', fbclid: 'hidden-id', at };

/** Keep fixtures on one connection so no operation can write to a shared table. */
test('homepage journeys roll up by visit and observed lifecycle, independently of daily conversion and return',
  { skip: !local }, async () => {
    assert.equal(new URL(local!).hostname, '127.0.0.1');
    const db = new Pool({ connectionString: local, max: 1 });
    try {
      await db.query('create temporary table analytics_events (like public.analytics_events including all)');
      function visit(visitor = randomUUID(), date = day, path = '/', referrer: string | null = null) {
        const session = randomUUID();
        let clock = Date.parse(date + 'T18:00Z');
        async function add(name: EventName, scope: Context['scope'], properties: Properties = {}, touch: object = {}) {
          await db.query(`insert into pg_temp.analytics_events
            (event_id,visitor_id,session_id,received_at,puzzle_date,mode,scope,event_name,path,page_url,device,
             referrer,first_touch,latest_touch,properties,client_ms,meta_allowed,pixel_status,capi_status)
            values ($1,$2,$3,$4,$5,'classic',$6,$7,$8,'https://mazle.io/','mobile',
              $9,'{}',$10,$11,$12,false,'not_applicable','not_applicable')`,
          [randomUUID(), visitor, session, new Date(clock), date, scope, name, path, referrer, touch, properties, clock++]);
        }
        return { visitor, add };
      }

      const challenge = visit(undefined, day, '/', 'https://l.instagram.com');
      const c = { surface: 'challenge' } as const;
      await challenge.add('page_view', 'site', { journey: 1, entry: 'challenge', ttfb_ms: 0 }, tag);
      await challenge.add('page_view', 'site', { journey: 1, entry: 'daily', ttfb_ms: 900 });
      await challenge.add('game_loaded', 'practice', c);
      await challenge.add('help_open', 'practice');
      await challenge.add('board_visible', 'practice', { ...c, since_view_ms: 800 });
      await challenge.add('board_wait', 'practice', c);
      for (const exposure_ms of [5400, 120]) {
        await challenge.add('board_input', 'practice', { ...c, step: 2, input: 'swipe', outcome: 'blocked' });
        await challenge.add('first_move', 'practice', { ...c, exposure_ms });
        await challenge.add('challenge_step', 'practice', { ...c, step: 1 });
        await challenge.add('practice_failed', 'practice', c);
        await challenge.add('challenge_action', 'practice', { ...c, action: 'retry' });
      }
      await challenge.add('challenge_action', 'practice', { ...c, action: 'daily_loss' });
      await challenge.add('daily_view', 'daily');
      await challenge.add('start_visible', 'daily', { surface: 'daily' });
      await challenge.add('start_puzzle', 'daily');
      await challenge.add('first_move', 'daily');
      await challenge.add('page_hidden', 'site');
      await challenge.add('page_resumed', 'site');
      await visit(challenge.visitor, '2026-01-02').add('first_move', 'daily');
      await visit(challenge.visitor, '2026-01-08').add('first_move', 'practice', c);

      const exit = visit(undefined, day, '/', 'https://facebook.com');
      const landing = { journey: 1, entry: 'daily' } as const;
      await exit.add('page_view', 'site', landing, { ...tag, at: at - 1000 });
      await exit.add('load_stall', 'site');
      await exit.add('daily_fetch', 'site');
      for (const issue of ['api', 'runtime', 'runtime'] as const) {
        await exit.add('client_error', 'site', { issue, stage: 'landing' });
      }
      await exit.add('page_hidden', 'site');
      await exit.add('page_exit', 'site', { persisted: false, visible_ms: 5800 });

      const lesson = visit();
      await lesson.add('page_view', 'site', landing);
      await lesson.add('board_visible', 'practice', { surface: 'lesson' });
      await lesson.add('board_input', 'practice', { surface: 'lesson', input: 'key', outcome: 'wrong', step: 1 });
      await lesson.add('page_hidden', 'site');
      const cached = visit();
      await cached.add('page_view', 'site', landing);
      await cached.add('page_exit', 'site', { persisted: true });
      const locked = visit();
      await locked.add('page_view', 'site', landing);
      await locked.add('game_loaded', 'daily');
      await locked.add('locked_visible', 'daily', { surface: 'daily' });
      await locked.add('page_exit', 'site', { persisted: false });
      await visit().add('page_view', 'site', landing);
      await visit().add('page_view', 'site');
      await visit(undefined, day, '/about').add('page_view', 'site', landing);

      const report = (query = '', today = '2026-01-09') => getFunnel(db, day, day, today, new URLSearchParams(query));
      const data = await report();
      const j = data.journey;
      const t = data.rows.find(row => row.segment === 'total')!;
      assert.equal(t.help, 0);
      assert.deepEqual([t.first_moves, t.movers1, t.replayed1, t.movers7, t.replayed7, t.returned7], [1, 1, 1, 1, 0, 1]);
      assert.equal(j.home, 7);
      assert.equal(j.groups[0].visits, 6);
      assert.equal(j.summary.locked, 1);
      assert.equal(j.summary.ready_no_board, 0);
      assert.equal(j.groups[0].exit_no_board, 1);
      assert.equal(j.groups[0].stalls, 1);
      assert.equal(j.groups[0].errors, 1);
      for (const label of ['Instagram', 'Facebook', 'Fresh tag', 'Stored tag', 'Challenge']) {
        assert.equal(j.groups.find(row => row.label === label && row.segment !== 'Fresh referrer')?.visits, 1, label);
      }
      assert.deepEqual(j.groups.filter(row => row.segment === 'Fresh referrer').map(row => row.label), ['Instagram']);
      assert.equal(j.stages?.find(row => row.stage === 'Moved')?.resumed, 1);
      assert.equal(j.stages?.find(row => row.stage === 'Input, no move')?.hidden, 1);
      const stalled = j.stages?.find(row => row.stage === 'No surface')!;
      assert.deepEqual([stalled.exits, stalled.cached, stalled.unobserved], [1, 1, 1]);
      assert.equal(j.issues?.find(row => row.issue === 'runtime')?.visits, 1);
      const { js, api, retries, handoffs, views, starts, moves, prompt_start } = j.summary;
      assert.deepEqual([js, api, retries, handoffs, views, starts, moves, prompt_start], [1, 1, 1, 1, 1, 1, 1, 1]);
      const board = j.surfaces?.find(row => row.surface === 'challenge')!;
      assert.deepEqual([board.blocked, board.waited, board.waited_move, board.exposure, board.failed], [1, 1, 1, 5400, 1]);
      assert.equal(j.progress?.find(row => row.surface === 'challenge' && row.step === 2)?.stopped, 1);
      assert.equal(j.progress?.find(row => row.surface === 'lesson' && row.step === 1)?.trouble, 1);
      const ttfb = j.timings?.find(row => row.label.includes('first byte'))!;
      assert.deepEqual([ttfb.timed, ttfb.eligible, ttfb.p50], [1, 6, 0]);
      assert.equal(j.timings?.find(row => row.label.includes('without board'))?.p50, 5800);
      for (const value of [challenge.visitor, 'hidden-id', 'l.instagram.com']) assert.ok(!JSON.stringify(data).includes(value));

      const filtered = await report('source=social&campaign=ice&utm_content=a&mode=classic&puzzle=' + day, '2026-01-08');
      assert.equal(filtered.journey.groups[0].visits, 2);
      const fresh = await report('source=social&referrer=Instagram&attribution=Fresh+tag&device=mobile');
      assert.equal(fresh.journey.groups[0].visits, 1);
      assert.equal(fresh.rows.find(row => row.segment === 'total')!.first_moves, 1);
      assert.equal((await report('referrer=Facebook&attribution=Fresh+tag')).journey.groups[0].visits, 0);
      assert.equal((await report('device=desktop')).journey.home, 0);
      assert.equal(filtered.rows.find(row => row.segment === 'total')!.movers7, 0);
      const empty = (await report('mode=trail')).journey;
      assert.equal(empty.groups[0].visits, 0);
      assert.equal(empty.timings, null);
    } finally {
      await db.end();
    }
  });
