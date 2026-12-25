import type { GameControls } from './PhaserGame';
import { positionKey } from './movement';
import type { PuzzleData } from './types';
import board from './ragebaitBoard.json';

/** Match only a fresh arrival using the live creative's tags, never saved attribution. */
export function isRagebaitVisit(params: Pick<URLSearchParams, 'get'>) {
  return params.get('utm_source') === 'meta'
    && params.get('utm_campaign') === 'mazle_combo_dec2026'
    && params.get('utm_content') === 'ragebait_20';
}

export const ragebaitPuzzle: PuzzleData = {
  width: board.width,
  height: board.height,
  tiles: board.tiles,
  start: board.start,
  goal: board.goal,
  solutionPath: board.win,
  optimalMoves: board.win.length - 1,
};

export const movesLeft = 5;
export const movesShown = ragebaitPuzzle.optimalMoves - movesLeft;
const path = board.win.slice(0, movesShown + 1);
const stops = path.slice(1).map(positionKey);

/** Resume the ad's third attempt with the same green stops and ice between them. */
export function ragebaitCheckpoint(): Parameters<GameControls['restoreState']>[0] {
  return {
    playerPos: path[movesShown],
    lives: 1,
    currentAttemptMoves: movesShown,
    currentAttemptCorrectMoves: movesShown,
    currentAttemptVisitedSolutionTiles: stops,
    moveCount: movesShown,
    elapsedTimeMs: 0,
    penaltyTimeMs: 0,
    attempts: [],
    moveHistory: path,
    unlockedHintTiles: stops,
    unlockedHintEdges: stops.map((stop, i) => `${positionKey(path[i])}->${stop}`),
    isPlaying: true,
  };
}
