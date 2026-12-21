import { TileType, type PuzzleData } from '@/game/types';

// Practice is a fixed 9 × 8 board. Each position is 10 * row + column.
// Only the positions a player can stop on need entries.
export type Direction = 'up' | 'down' | 'left' | 'right';
type Step = {
  title: string;
  hint: string;
  action: Direction | 'return' | 'reset' | 'hint';
  moves: Partial<Record<Direction, number>>;
};

export const start = 11;
export const goal = 34;
export const arrow = 54;
export function lessonPoint(position: number) {
  return { x: position % 10, y: Math.floor(position / 10) };
}

const { WALL: W, ICE: I, START: S, GOAL: G, LEDGE_LEFT: L, GROUND: T } = TileType;
export const lessonPuzzle: PuzzleData = {
  width: 9,
  height: 8,
  start: lessonPoint(start),
  goal: lessonPoint(goal),
  optimalMoves: 4,
  tiles: [
    [W, W, W, W, W, W, W, W, W],
    [W, S, I, I, I, I, I, I, W],
    [W, W, W, W, W, W, W, I, W],
    [W, W, W, W, G, W, W, I, W],
    [W, W, W, W, I, W, W, I, W],
    [W, I, I, I, L, I, I, T, W],
    [W, W, W, W, I, W, W, I, W],
    [W, W, W, W, W, W, W, W, W],
  ],
};

export const steps: Record<number, Step> = {
  [start]: {
    title: 'Ice', hint: 'Swipe right. Ice carries you to the wall.',
    action: 'right', moves: { right: 17 },
  },
  17: {
    title: 'Walls', hint: 'You stop just before a wall. Swipe down to the tan tile.',
    action: 'down', moves: { down: 57, left: start },
  },
  57: {
    title: 'Ground', hint: 'You stop on tan ground. Swipe left to follow the arrow.',
    action: 'left', moves: { up: 17, down: 67, left: arrow },
  },
  [arrow]: {
    title: 'Arrows', hint: 'Enter with the arrow. Leave any open way, even back the way you came.',
    action: 'hint', moves: { up: goal, down: 64, left: 51, right: 57 },
  },
  [goal]: {
    title: 'Solved', hint: 'You reached the star! The arrow only controls how you enter.',
    action: 'reset', moves: {},
  },
  67: {
    title: 'Ground', hint: 'Slide back up. Tan ground stops you from either side.',
    action: 'up', moves: { up: 57 },
  },
  51: {
    title: 'Straight ahead', hint: 'Now try going back. Can you get onto that arrow from here?',
    action: 'right', moves: { right: 53 },
  },
  53: {
    title: 'One-way entry', hint: 'You stopped short. You can only enter this arrow going left.',
    action: 'return', moves: { left: 51 },
  },
  64: {
    title: 'Turned down', hint: 'You can turn down, but you can’t enter the arrow from below.',
    action: 'return', moves: {},
  },
};
