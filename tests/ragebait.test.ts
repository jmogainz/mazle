import test from 'node:test';
import assert from 'node:assert/strict';
import { arrow, arrowExits, goal, lessonMove, lessonPuzzle, reboundStop, start, steps } from '../src/components/helpContent';
import { getAllDirections, iceMovementConfig, positionsEqual, simulateMove } from '../src/game/movement';
import { isRagebaitVisit, movesLeft, ragebaitCheckpoint, ragebaitPuzzle } from '../src/game/ragebait';
import { Direction, TileType, type Position, type PuzzleData } from '../src/game/types';
import { metaName } from '../src/lib/measurement/events';

const { RIGHT, DOWN, LEFT, UP } = Direction;

/** Exercise the same ice and ledge rules as a real swipe. */
function slide(board: PuzzleData, from: Position, direction: Direction) {
  return simulateMove(board.tiles, from, direction, board.width, board.height, iceMovementConfig);
}

test('only the live Ragebait tags start the challenge', () => {
  const tags = new URLSearchParams('utm_campaign=mazle_combo_dec2026&utm_source=meta&utm_content=ragebait_20');
  assert.ok(isRagebaitVisit(tags));
  tags.set('fbclid', 'example');
  assert.ok(isRagebaitVisit(tags));
  for (const param of ['utm_source', 'utm_campaign', 'utm_content']) {
    const other = new URLSearchParams(tags);
    other.set(param, 'different');
    assert.equal(isRagebaitVisit(other), false);
    other.delete(param);
    assert.equal(isRagebaitVisit(other), false);
  }
  assert.equal(isRagebaitVisit(new URLSearchParams()), false);
});

test('the ad stops after its fifth move with the correct trail and one life', () => {
  const checkpoint = ragebaitCheckpoint();
  const path = [ragebaitPuzzle.start];
  for (const direction of [RIGHT, DOWN, RIGHT, RIGHT, UP]) {
    const result = slide(ragebaitPuzzle, path[path.length - 1], direction);
    assert.ok(result.valid);
    path.push(result.pos);
  }
  assert.deepEqual(checkpoint.moveHistory, path);
  assert.deepEqual(checkpoint.playerPos, { x: 11, y: 8 });
  assert.equal(checkpoint.lives, 1);
  assert.equal(checkpoint.currentAttemptCorrectMoves, 5);
  assert.equal(ragebaitPuzzle.optimalMoves - checkpoint.currentAttemptMoves, 5);
  assert.equal(checkpoint.unlockedHintEdges?.length, 5);
  assert.equal(checkpoint.isPlaying, true);
});

test('the five remaining moves have exactly one solution and no shortcut', () => {
  const solutions: Direction[][] = [];
  function visit(pos: Position, moves: Direction[]) {
    if (positionsEqual(pos, ragebaitPuzzle.goal)) {
      solutions.push(moves);
      return;
    }
    if (moves.length === movesLeft) return;
    for (const direction of getAllDirections()) {
      const result = slide(ragebaitPuzzle, pos, direction);
      if (result.valid) visit(result.pos, [...moves, direction]);
    }
  }
  visit(ragebaitCheckpoint().playerPos, []);
  assert.deepEqual(solutions, [[LEFT, DOWN, RIGHT, LEFT, UP]]);
});

test('practice events do not count as daily Meta conversions', () => {
  for (const event of ['game_loaded', 'first_move', 'practice_start', 'practice_solve', 'practice_failed'] as const) {
    assert.equal(metaName(event, 'practice'), null);
  }
  assert.equal(metaName('first_move', 'daily'), 'FirstMove');
});

test('the opening slide crosses the open lane above the star and stops at the far wall', () => {
  const first = slide(lessonPuzzle, lessonPuzzle.start, RIGHT);
  assert.ok(first.path?.some(point => point.x === lessonPuzzle.goal.x &&
    positionsEqual(slide(lessonPuzzle, point, DOWN).pos, lessonPuzzle.goal)));
  assert.equal(lessonPuzzle.tiles[first.pos.y][first.pos.x + 1], TileType.WALL);
  const second = slide(lessonPuzzle, first.pos, DOWN);
  assert.ok(second.path?.slice(0, -1).some(point => slide(lessonPuzzle, point, LEFT).valid));
  assert.equal(lessonPuzzle.tiles[second.pos.y][second.pos.x], TileType.GROUND);
  assert.equal(slide(lessonPuzzle, second.pos, DOWN).valid, true);
});

test('the tutorial enters the arrow from the right and rebounds to its left', () => {
  const route = [RIGHT, DOWN, LEFT, LEFT, RIGHT, UP];
  assert.equal(lessonPuzzle.optimalMoves, route.length);
  const stops = [start];
  for (const direction of route) {
    assert.equal(steps[stops[stops.length - 1]].direction, direction);
    const slide = lessonMove(stops[stops.length - 1], direction);
    assert.ok(slide);
    stops.push(slide.to);
    assert.equal(steps[slide.to].progress, stops.length - 1);
  }
  assert.deepEqual(stops, [11, 17, 57, 55, 51, 54, 34]);
  assert.equal(lessonMove(arrow, UP), null);
  assert.equal(lessonMove(reboundStop, RIGHT), null);
});

test('every tutorial stop has guidance and the left wall is required to solve', () => {
  const paths = new Map<number, number[]>([[start, [start]]]);
  for (const [position, path] of paths) {
    assert.ok(steps[position]);
    if (position === goal) continue;
    const exits = getAllDirections().map(dir => lessonMove(position, dir)).filter(move => move !== null);
    assert.ok(exits.length > 0);
    for (const { to } of exits) {
      if (to === reboundStop) assert.equal(position, 51);
      if (!paths.has(to)) paths.set(to, [...path, to]);
    }
  }
  assert.equal(paths.size, Object.keys(steps).length);
  assert.deepEqual(paths.get(goal), [start, 17, 57, arrow, 51, reboundStop, goal]);
});

test('the arrow offers both exits and every suggested swipe leads back to the star', () => {
  assert.deepEqual(new Set(arrowExits), new Set([LEFT, RIGHT]));
  assert.equal(lessonMove(arrow, RIGHT)?.to, 57);
  assert.equal(steps[goal].direction, null);
  for (const stop of Object.keys(steps)) {
    let current = Number(stop);
    const visited = new Set<number>();
    while (current !== goal) {
      assert.ok(!visited.has(current), `guidance loop at ${current}`);
      visited.add(current);
      const direction = steps[current].direction;
      assert.ok(direction);
      const slide = lessonMove(current, direction);
      assert.ok(slide);
      current = slide.to;
    }
  }
});
