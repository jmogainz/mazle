import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { getNewYorkDateString } from '../src/game/puzzleGenerator';
import { cleanProperties, metaName, type Context } from '../src/lib/measurement/events';
import { Foreground, Journey } from '../src/lib/measurement/journey';
import { resourceIssue } from '../src/lib/measurement/issues';
import { parseEvent } from '../src/lib/server/measurement';

const site: Context = { date: getNewYorkDateString(), scope: 'site', mode: 'classic' };
const challenge: Context = { ...site, scope: 'practice' };
const daily: Context = { ...site, scope: 'daily' };

test('time in a hidden or frozen document does not count toward foreground dwell', () => {
  const clock = new Foreground(50, true);
  assert.equal(clock.elapsed(9000), 0);
  assert.equal(clock.change(9000, false), true);
  assert.equal(clock.change(9100, false), false);
  assert.equal(clock.change(9150, true), true);
  assert.equal(clock.change(9350, true), false);
  assert.equal(clock.elapsed(60000), 150);
  clock.change(60000, false);
  assert.equal(clock.elapsed(60010), 160);
});

test('a rendered surface, attempted input and a move are distinct, with per-board deduplication', () => {
  const j = new Journey('challenge', 100, false, 14.6);
  const c = { surface: 'challenge' } as const;
  const page = j.measure('page_view', site, {}, 100);
  assert.deepEqual(page, { journey: 1, entry: 'challenge', background: false, time_ms: 100, ttfb_ms: 15 });
  assert.equal(j.measure('game_loaded', challenge, c, 120)?.stage, 'ready');
  assert.equal(j.measure('page_hidden', site, {}, 140)?.stage, 'ready');
  assert.equal(j.measure('board_visible', challenge, c, 180)?.visible_ms, 80);
  assert.equal(j.measure('board_visible', challenge, c, 190), null);
  assert.equal(j.measure('board_input', challenge, { ...c, outcome: 'short', input: 'tap' }, 200)?.stage, 'input');
  assert.equal(j.measure('board_wait', challenge, c, 5180)?.exposure_ms, 5000);
  assert.equal(j.measure('first_move', challenge, c, 5200)?.exposure_ms, 5020);
  assert.equal(j.measure('board_wait', challenge, c, 10000), null);
  assert.equal(j.measure('practice_solve', challenge, c, 10200)?.stage, 'result');
  assert.equal(j.measure('board_visible', daily, {}, 11000)?.surface, 'daily');
  assert.equal(j.measure('first_move', daily, {}, 11200)?.exposure_ms, 200);
  assert.equal(j.measure('page_exit', site, { persisted: false }, 11300)?.stage, 'moved');
  assert.deepEqual(j.measure('page_view', site, {}, 12000), page);
});

test('a tutorial move cannot fabricate daily exposure or suppress a later daily wait', () => {
  const j = new Journey('daily', 100, false);
  j.measure('game_loaded', daily, {}, 150);
  j.measure('lesson_start', challenge, {}, 230);
  assert.equal(j.measure('board_wait', challenge, { surface: 'lesson' }, 5500), null);
  assert.equal(j.measure('start_visible', daily, {}, 7000)?.exposure_ms, undefined);
  j.measure('board_visible', daily, {}, 8000);
  assert.equal(j.measure('board_wait', daily, {}, 13000)?.exposure_ms, 5000);
});

test('allowlisted errors are first-party, bounded and contain no free text or stack data', () => {
  const j = new Journey('challenge', 0, false);
  const origin = 'https://mazle.io';
  assert.equal(resourceIssue('SCRIPT', '/_next/static/chunks/example.js?token=x', origin), 'chunk');
  assert.equal(resourceIssue('SCRIPT', 'https://example.org/pixel', origin), undefined);
  assert.equal(resourceIssue('IMG', '/assets/splash.svg', origin), 'resource');
  const payload = { ...site, name: 'client_error', eventId: randomUUID(), visitor: randomUUID(),
    session: randomUUID(), allowed: true, properties: { issue: 'runtime', stack: 'private', message: 'private', x: 50 } };
  const parsed = parseEvent(payload)!;
  assert.deepEqual(parsed.properties, { issue: 'runtime' });
  assert.equal(parsed.status, 'not_applicable');
  assert.equal(parsed.pixel, 'not_applicable');
  assert.equal(j.measure('client_error', site, parsed.properties, 12)?.stage, 'landing');
  assert.equal(j.measure('client_error', site, parsed.properties, 15), null);
  assert.equal(parseEvent({ ...payload, properties: { issue: 'arbitrary' } }), null);
  assert.equal(parseEvent({ ...payload, scope: 'daily' }), null);
  assert.equal(parseEvent({ ...payload, name: 'challenge_step', scope: 'practice',
    properties: { surface: 'challenge', step: 6 } }), null);
  assert.equal(parseEvent({ ...payload, name: 'board_input', scope: 'daily',
    properties: { surface: 'challenge', input: 'swipe', outcome: 'short' } }), null);
  assert.deepEqual(cleanProperties({ step: -1, surface: 'name', input: 'ArrowLeft', x: 20,
    issue: 'secret', message: 'error', visible_ms: 5.5, URL: 'secret' }), {});
  for (const event of ['board_visible', 'start_visible', 'board_wait', 'board_input', 'locked_visible'] as const) {
    assert.equal(metaName(event, 'daily'), null);
  }
});
