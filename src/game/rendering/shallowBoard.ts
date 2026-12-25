import type { MovementConfig } from '../movement/types';
import { drawInsetArrow } from './insetArrow';
import { COLORS, TILE_SIZE, TileType, type Position, type PuzzleData } from '../types';

export interface BoardGraphics {
  fillStyle(color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
  fillEllipse(x: number, y: number, width: number, height: number): unknown;
  fillRoundedRect(x: number, y: number, width: number, height: number, radius: number): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath(): unknown;
  fillPath(): unknown;
  lineStyle(width: number, color: number, alpha: number): unknown;
  strokePath(): unknown;
  lineBetween(x1: number, y1: number, x2: number, y2: number): unknown;
  fillPoints(points: Position[], closeShape?: boolean): unknown;
}

type Edge = { from: Position; to: Position; direction: number };
const key = ({ x, y }: Position) => `${x},${y}`;

export function wallContours(tiles: TileType[][]): Position[][] {
  const edges: Edge[] = [];
  const wall = (x: number, y: number) => tiles[y]?.[x] === TileType.WALL;
  tiles.forEach((row, y) => row.forEach((tile, x) => {
    if (tile !== TileType.WALL) return;
    if (!wall(x, y - 1)) edges.push({ from: { x, y }, to: { x: x + 1, y }, direction: 0 });
    if (!wall(x + 1, y)) edges.push({ from: { x: x + 1, y }, to: { x: x + 1, y: y + 1 }, direction: 1 });
    if (!wall(x, y + 1)) edges.push({ from: { x: x + 1, y: y + 1 }, to: { x, y: y + 1 }, direction: 2 });
    if (!wall(x - 1, y)) edges.push({ from: { x, y: y + 1 }, to: { x, y }, direction: 3 });
  }));
  const outgoing = new Map<string, Edge[]>();
  for (const edge of edges) outgoing.set(key(edge.from), [...(outgoing.get(key(edge.from)) ?? []), edge]);
  const unused = new Set(edges);
  const contours: Position[][] = [];
  for (const first of edges) {
    if (!unused.has(first)) continue;
    const points: Position[] = [];
    let edge = first;
    while (unused.has(edge)) {
      unused.delete(edge);
      points.push(edge.from);
      if (key(edge.to) === key(first.from)) break;
      const candidates = (outgoing.get(key(edge.to)) ?? []).filter(candidate => unused.has(candidate));
      const next = [1, 0, 3, 2].flatMap(turn => candidates.filter(candidate => (candidate.direction - edge.direction + 4) % 4 === turn))[0];
      if (!next) break;
      edge = next;
    }
    contours.push(points.filter((point, index) => {
      const before = points[(index + points.length - 1) % points.length];
      const after = points[(index + 1) % points.length];
      return (point.x - before.x) * (after.y - point.y) !== (point.y - before.y) * (after.x - point.x);
    }));
  }
  return contours;
}

export function roundedContour(points: Position[], size: number, cornerRadius: number | ((point: Position) => number)): Position[] {
  return points.flatMap((point, index) => {
    const radius = typeof cornerRadius === 'number' ? cornerRadius : cornerRadius(point);
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    const incoming = Math.hypot(point.x - before.x, point.y - before.y);
    const outgoing = Math.hypot(after.x - point.x, after.y - point.y);
    const start = { x: point.x * size - (point.x - before.x) / incoming * radius, y: point.y * size - (point.y - before.y) / incoming * radius };
    const end = { x: point.x * size + (after.x - point.x) / outgoing * radius, y: point.y * size + (after.y - point.y) / outgoing * radius };
    return Array.from({ length: 7 }, (_, step) => {
      const t = step / 6;
      return { x: (1 - t) ** 2 * start.x + 2 * (1 - t) * t * point.x * size + t ** 2 * end.x, y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * point.y * size + t ** 2 * end.y };
    });
  });
}

export const ROOM_MATERIALS = {
  floor: COLORS.GROUND_FACE, ice: COLORS.ICE_FACE, wall: COLORS.WALL_FACE,
  side: COLORS.WALL_EDGE, ledge: COLORS.LEDGE_FACE,
  start: COLORS.START_FACE, goal: COLORS.GOAL_FACE,
};

type RoomCamera = { center: Position; distance: number; wallHeight: number };
export type WallSurface = { base: Position[]; top: Position[] };

export function roomCamera(width: number, height: number, size: number): RoomCamera {
  const wallHeight = 7 * size / 32;
  return { center: { x: width / 2, y: height - size }, distance: Math.max(Math.max(width, height) * 0.8, wallHeight * 21), wallHeight };
}

// The camera targets the lowest inner floor boundary. Raised contours expose
// opposing side faces and top depth, tapering to zero at the bottom inner lip.
export function projectRoomVertex(point: Position, z: number, camera: RoomCamera): Position {
  const scale = camera.distance / (camera.distance - z);
  return { x: camera.center.x + (point.x - camera.center.x) * scale, y: camera.center.y + (point.y - camera.center.y) * scale };
}

export function wallSurfaces(tiles: TileType[][], size: number): { camera: RoomCamera; surfaces: WallSurface[] } {
  const width = tiles[0].length;
  const height = tiles.length;
  const camera = roomCamera(width * size, height * size, size);
  const surfaces = wallContours(tiles).map(points => {
    const base = roundedContour(points, size, point => {
      const outerCorner = (point.x === 0 || point.x === width) && (point.y === 0 || point.y === height);
      return (outerCorner ? 12 : 8) * size / 32;
    });
    return { base, top: base.map(point => projectRoomVertex(point, camera.wallHeight, camera)) };
  });
  return { camera, surfaces };
}

export function visibleWallSides(surfaces: WallSurface[], camera: RoomCamera): Position[][] {
  return surfaces.flatMap(({ base, top }) => base.flatMap((a, i) => {
    const next = (i + 1) % base.length;
    const b = base[next];
    const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const facing = (b.y - a.y) * (camera.center.x - midpoint.x) + (a.x - b.x) * (camera.center.y - midpoint.y);
    return facing > 1e-8 ? [{ points: [a, b, top[next], top[i]], distance: Math.hypot(midpoint.x - camera.center.x, midpoint.y - camera.center.y) }] : [];
  })).sort((a, b) => b.distance - a.distance).map(face => face.points);
}

export function insetWallFaceColor(surface: number, a: Position, b: Position): number {
  const horizontal = Math.abs(b.x - a.x) / Math.hypot(b.x - a.x, b.y - a.y);
  const light = 0.53 + 0.15 * horizontal;
  return [16, 8, 0].reduce((color, shift) => color | Math.round(((surface >> shift) & 255) * light) << shift, 0);
}

// A single floor geometry for terrain, hints and attempt/solution recoloring.
export function drawFloorCell(g: BoardGraphics, x: number, y: number, size: number, color: number): void {
  const s = size / 32;
  const inset = 0.75 * s;
  const seam = [16, 8, 0].reduce((value, shift) => value | Math.round(((COLORS.ICE_FACE >> shift) & 255) * 0.90) << shift, 0);
  g.fillStyle(seam);
  g.fillRect(x, y, size, size);
  g.fillStyle(color);
  g.fillRoundedRect(x + inset, y + inset, size - 2 * inset, size - 2 * inset, 5 * s);
}

export function drawShallowBoard(g: BoardGraphics, puzzle: PuzzleData, origin: Position, size: number, screenSurface?: number, layer: 'all' | 'floor' | 'shadow' | 'walls' = 'all'): void {
  const s = size / 32;
  const material = (color: number) => color;
  const width = puzzle.width * size;
  const height = puzzle.height * size;
  if (layer === 'all' || layer === 'floor') {
  g.fillStyle(material(ROOM_MATERIALS.ice));
  g.fillRoundedRect(origin.x, origin.y, width, height, 8 * s);
  puzzle.tiles.forEach((row, y) => row.forEach((tile, x) => {
    if (tile === TileType.WALL) return;
    const color = tile === TileType.ICE ? ROOM_MATERIALS.ice : tile === TileType.START ? ROOM_MATERIALS.start : tile === TileType.GOAL ? ROOM_MATERIALS.goal : tile >= TileType.LEDGE_UP && tile <= TileType.LEDGE_RIGHT ? ROOM_MATERIALS.ledge : ROOM_MATERIALS.floor;
    drawFloorCell(g, origin.x + x * size, origin.y + y * size, size, material(color));
  }));
  }
  if (layer === 'floor') return;
  const { camera, surfaces } = wallSurfaces(puzzle.tiles, size);
  const fill = (loops: Position[][], color: number, alpha = 1, dx = 0, dy = 0) => {
    g.fillStyle(color, alpha);
    g.beginPath();
    for (const points of loops) {
      g.moveTo(origin.x + points[0].x + dx, origin.y + points[0].y + dy);
      for (const point of points.slice(1)) g.lineTo(origin.x + point.x + dx, origin.y + point.y + dy);
      g.closePath();
    }
    g.fillPath();
  };
  if (layer === 'all' || layer === 'shadow') {
    if (screenSurface === undefined) fill(surfaces.map(surface => surface.base), COLORS.WALL_FACE, 0.14, 3 * s, 4 * s);
    if (layer === 'shadow') return;
  }
  const lightInset = screenSurface !== undefined && [16, 8, 0].reduce((sum, shift) => sum + ((screenSurface >> shift) & 255), 0) > 384;
  const wallFace = screenSurface ?? material(ROOM_MATERIALS.wall);
  const sides = visibleWallSides(surfaces, camera).map(points => ({
    points,
    color: lightInset ? insetWallFaceColor(wallFace, points[0], points[1]) : material(ROOM_MATERIALS.side),
  }));
  for (const color of [...new Set(sides.map(side => side.color))].sort((a, b) => a - b)) {
    fill(sides.filter(side => side.color >= color).map(side => side.points), color);
  }
  // The oppositely wound inner contours retain floor holes in Canvas. All
  // equal-height tops occlude sides, including disconnected wall components.
  fill(surfaces.map(surface => surface.top), wallFace);
  if (lightInset) {
    // Keep the outer rim open where the projected walls meet the page.
    g.lineStyle(0.72 * s, 0x645f50, 0.58);
    for (const { top } of surfaces) {
      if (top.some(p => p.x < 0 || p.y < 0 || p.x > width || p.y > height)) continue;
      g.beginPath();
      g.moveTo(origin.x + top[0].x, origin.y + top[0].y);
      for (const p of top.slice(1)) g.lineTo(origin.x + p.x, origin.y + p.y);
      g.closePath();
      g.strokePath();
    }
  }
}

export const WALL_DEPTH = 21;
export const TILE_FACE_LIFT = 3 * (TILE_SIZE / 32);

export function watchBoardSurface(paint: (surface: number) => void): () => void {
  const root = document.documentElement;
  const repaint = () => {
    const hex = getComputedStyle(root).getPropertyValue('--color-background').trim();
    paint(/^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : COLORS.BACKGROUND);
  };
  repaint();
  const observer = new MutationObserver(repaint);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

export function drawBoardFloor(
  g: BoardGraphics, puzzle: PuzzleData, origin: Position, size: number, rules: MovementConfig
): void {
  drawShallowBoard(g, puzzle, origin, size, 0, 'floor');
  puzzle.tiles.forEach((row, y) => row.forEach((tile, x) => {
    drawFloorMarkings(g, tile, origin.x + x * size, origin.y + y * size, size, rules);
  }));
}

export function drawTintedCell(
  g: BoardGraphics, tile: TileType, x: number, y: number, size: number, color: number, rules: MovementConfig
): void {
  drawFloorCell(g, x, y, size, color);
  drawFloorMarkings(g, tile, x, y, size, rules);
}

function drawFloorMarkings(
  g: BoardGraphics, tile: TileType, x: number, y: number, size: number, rules: MovementConfig
): void {
  const s = size / 32;
  if (tile === TileType.GROUND) {
    g.lineStyle(1 * s, 0x31462f, 0.62);
    g.lineBetween(x + 10 * s, y + 10 * s, x + 11.5 * s, y + 10.6 * s);
    g.lineBetween(x + 20.5 * s, y + 14.5 * s, x + 19 * s, y + 15.1 * s);
    g.lineBetween(x + 13.5 * s, y + 22.5 * s, x + 15 * s, y + 22 * s);
  }
  if (tile === TileType.ICE) {
    g.lineStyle(0.8 * s, 0xffffff, 0.38);
    g.lineBetween(x + size * 0.30, y + size * 0.66, x + size * 0.65, y + size * 0.31);
    g.lineBetween(x + size * 0.59, y + size * 0.70, x + size * 0.75, y + size * 0.54);
  }
  const direction = rules.ledgeEntryRules.get(tile);
  if (direction !== undefined) drawInsetArrow(g, x + size / 2, y + size / 2, size, direction);
}
