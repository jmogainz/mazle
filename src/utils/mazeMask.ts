import { PuzzleData, TileType } from '@/game/types';
import { wallSurfaces } from '@/game/rendering/shallowBoard';

export function buildMazeMaskDataUrl(puzzle: PuzzleData): string | null {
  if (typeof document === 'undefined') return null;
  const { width, height, tiles } = puzzle;
  if (!width || !height || !tiles.length) return null;

  const isWall = (x: number, y: number) => tiles[y]?.[x] === TileType.WALL;
  const exteriorWalls = new Set<string>();
  const queue: Array<[number, number]> = [];
  const pushWall = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (x < 0 || y < 0 || x >= width || y >= height || exteriorWalls.has(key) || !isWall(x, y)) return;
    exteriorWalls.add(key);
    queue.push([x, y]);
  };

  for (let x = 0; x < width; x++) {
    pushWall(x, 0);
    pushWall(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushWall(0, y);
    pushWall(width - 1, y);
  }
  while (queue.length > 0) {
    const [x, y] = queue.shift()!;
    pushWall(x - 1, y);
    pushWall(x + 1, y);
    pushWall(x, y - 1);
    pushWall(x, y + 1);
  }

  // Treat the whole room (including interior pillars) as one solid shape.
  // Use the same projected lip and rounded corners as the sunken board.
  const room = tiles.map((row, y) => row.map((_, x) =>
    exteriorWalls.has(`${x},${y}`) ? TileType.GROUND : TileType.WALL
  ));
  const cell = 32;
  const mask = document.createElement('canvas');
  mask.width = width * cell;
  mask.height = height * cell;
  const ctx = mask.getContext('2d');
  if (!ctx) return null;
  for (const { top } of wallSurfaces(room, cell).surfaces) {
    ctx.moveTo(top[0].x, top[0].y);
    for (const point of top.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.closePath();
  }
  ctx.fill();
  return mask.toDataURL('image/png');
}
