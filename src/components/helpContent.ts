import { getAllDirections, iceMovementConfig, simulateMove } from '@/game/movement';
import { TileType, Direction, type PuzzleData } from '@/game/types';

// Practice is a fixed 9 × 8 board. Each position is 10 * row + column.
// Only the positions a player can stop on need entries.
type Step = {
  direction: Direction | null;
  hint: string;
  progress: number;
};

export const start = 11;
export const goal = 34;
export const arrow = 55;
export const reboundStop = 54;
export function lessonPoint(position: number) {
  return { x: position % 10, y: Math.floor(position / 10) };
}

const { WALL: W, ICE: I, START: S, GOAL: G, LEDGE_LEFT: L, GROUND: T } = TileType;
export const lessonPuzzle: PuzzleData = {
  width: 9,
  height: 8,
  start: lessonPoint(start),
  goal: lessonPoint(goal),
  optimalMoves: 6,
  tiles: [
    [W, W, W, W, W, W, W, W, W],
    [W, S, I, I, I, I, I, I, W],
    [W, W, I, I, I, I, I, I, W],
    [W, W, I, I, G, W, I, I, W],
    [W, W, I, I, I, W, I, I, W],
    [W, I, I, I, I, L, I, T, W],
    [W, W, W, W, I, W, W, I, W],
    [W, W, W, W, W, W, W, W, W],
  ],
};

export const steps: Record<number, Step> = {
  [start]: { direction: Direction.RIGHT, hint: 'Ice carries you to the wall.', progress: 0 },
  17: { direction: Direction.DOWN, hint: 'Brown tiles stop you.', progress: 1 },
  57: { direction: Direction.LEFT, hint: 'Follow the arrow to enter.', progress: 2 },
  [arrow]: { direction: Direction.LEFT, hint: 'You can leave either way.', progress: 3 },
  51: { direction: Direction.RIGHT, hint: 'Try sliding back.', progress: 4 },
  [reboundStop]: { direction: Direction.UP, hint: 'The arrow blocks this side.', progress: 5 },
  [goal]: { direction: null, hint: 'You reached the star.', progress: 6 },
  67: { direction: Direction.UP, hint: 'Back to the brown tile.', progress: 2 },
  64: { direction: Direction.UP, hint: 'Straight to the star.', progress: 5 },
};

/** Let the daily movement rules determine every stop, including backtracking. */
export function lessonMove(position: number, direction: Direction) {
  const { tiles, width, height } = lessonPuzzle;
  const { valid, pos, path } = simulateMove(tiles, lessonPoint(position), direction, width, height, iceMovementConfig);
  return valid ? { to: pos.y * 10 + pos.x, pathLength: path?.length ?? 1 } : null;
}

export const arrowExits = getAllDirections().filter(direction => lessonMove(arrow, direction));
