import { TILE_SIZE } from '@/game/types';
import type { BumpDirection, MoveEase } from '@/game/movement/animation';
import { lessonPoint, lessonPuzzle } from './helpContent';

export const RESPAWN_MS = 160;
export const FLOOR_ARIA_LABEL = 'Slide right, down, then left twice. Slide right until the one-way arrow stops you below the star. Slide up to finish.';

export type HelpMotion =
  | { id: number; kind: 'slide'; from: number; to: number; pathLength: number; timing: { duration: number; isSliding: boolean; ease: MoveEase } }
  | { id: number; kind: 'bump'; direction: BumpDirection }
  | null;

export type HelpSlideMotion = Extract<NonNullable<HelpMotion>, { kind: 'slide' }>;
export type HelpBumpMotion = Extract<NonNullable<HelpMotion>, { kind: 'bump' }>;

export type HelpMazeProps = {
  position: number;
  motion: HelpMotion;
  respawnKey: number;
  hint: boolean;
  skinId?: string | null;
  onReady?: () => void;
  onMoveLand?: () => void;
};

export type HelpMazeLegacyProps = HelpMazeProps & { solved: boolean };

export type HelpMazePhaserProps = {
  position: number;
  motion: HelpMotion;
  respawnKey: number;
  hint: boolean;
  skinId?: string | null;
  active: boolean;
  solved: boolean;
  onReady: () => void;
  onMotionStart: (id: number) => void;
  onMoveLand: (id: number) => void;
  onError: () => void;
};

export function place(position: number, lift = 0) {
  const { x, y } = lessonPoint(position);
  const height = lessonPuzzle.height * TILE_SIZE;
  return {
    left: `${(x + 0.5) * 100 / lessonPuzzle.width}%`,
    top: `${((y + 0.5) * TILE_SIZE - lift) * 100 / height}%`,
  };
}
