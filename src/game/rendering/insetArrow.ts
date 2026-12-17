import { type Direction, type Position } from '../types';
import { getDelta } from '../movement/simulateMove';

type ArrowGraphics = {
  fillStyle(color: number, alpha?: number): void;
  fillPoints(points: Position[], close?: boolean): void;
};

const outline: Position[] = [
  { x: 0, y: -.22 }, { x: .23, y: .015 }, { x: .09, y: .015 },
  { x: .09, y: .2 }, { x: -.09, y: .2 }, { x: -.09, y: .015 },
  { x: -.23, y: .015 },
];

function roundedPolygon(points: Position[]): Position[] {
  return points.flatMap((point, index) => {
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    const a = { x: point.x + (before.x - point.x) * .32, y: point.y + (before.y - point.y) * .32 };
    const b = { x: point.x + (after.x - point.x) * .32, y: point.y + (after.y - point.y) * .32 };
    return Array.from({ length: 9 }, (_, step) => {
      const t = step / 8, u = 1 - t;
      return { x: u * u * a.x + 2 * u * t * point.x + t * t * b.x, y: u * u * a.y + 2 * u * t * point.y + t * t * b.y };
    });
  });
}

const silhouette = roundedPolygon(outline);

function orient(points: Position[], size: number, direction: Direction): Position[] {
  const forward = getDelta(direction);
  return points.map(point => ({
    x: (-forward.y * point.x - forward.x * point.y) * size,
    y: (forward.x * point.x - forward.y * point.y) * size,
  }));
}

export function insetArrowPoints(size: number, direction: Direction): Position[] {
  return orient(silhouette, size, direction);
}

export function drawInsetArrow(g: ArrowGraphics, cx: number, cy: number, size: number, direction: Direction): void {
  const forward = getDelta(direction);
  const points = insetArrowPoints(size, direction);
  g.fillStyle(0xfffff3, 179 / 255);
  g.fillPoints(points.map(point => ({ x: cx + point.x - forward.x * size * .022, y: cy + point.y - forward.y * size * .022 })), true);
  g.fillStyle(0x293940);
  g.fillPoints(points.map(point => ({ x: cx + point.x, y: cy + point.y })), true);
}
