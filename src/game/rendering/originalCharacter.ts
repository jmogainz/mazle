import type { BoardGraphics } from './shallowBoard';
import type { SkinCatalogEntry } from '@/lib/skins';
import { COLORS } from '../types';

export const PENGUIN = { src: '/assets/images/penguin.svg', scale: 0.816, aspect: 851 / 1024 } as const;
export const ORIGINAL_CHARACTER_BOUNDS = { x: -9, y: -11, width: 18, height: 20, anchorY: 8, deformationHeight: 19, presenceScale: 1.12 } as const;

export function penguinDrawSize(tileSize: number) {
  const height = tileSize * PENGUIN.scale;
  return { width: height * PENGUIN.aspect, height };
}
const PIXELS_PER_UNIT = 16;

export function characterColors(skin: SkinCatalogEntry | null) {
  function hex(value?: string) {
    const match = /^#?([0-9a-f]{6})$/i.exec(value?.trim() ?? '');
    return match ? parseInt(match[1], 16) : null;
  }
  return {
    face: hex(skin?.face) ?? COLORS.PLAYER_FACE,
    edge: hex(skin?.edge) ?? COLORS.PLAYER_EDGE,
  };
}

export function originalCharacterFrame(scale: number) {
  const { width, height, presenceScale } = ORIGINAL_CHARACTER_BOUNDS;
  return { width: width * scale * presenceScale, height: height * scale * presenceScale, y: -scale };
}

export function drawPlayerShadow(g: Pick<BoardGraphics, 'fillStyle' | 'fillEllipse'>, scale: number): void {
  g.fillStyle(0x000000, 0.25);
  g.fillEllipse(0, 8 * scale, 16 * scale, 6 * scale);
}

function color(value: number, tint = 0): string {
  const target = tint > 0 ? 255 : 0;
  return `rgb(${[16, 8, 0].map(shift => {
    const channel = (value >> shift) & 255;
    return Math.round(channel + (target - channel) * Math.abs(tint));
  }).join(',')})`;
}

export function createOriginalCharacterCanvas(face: number, edge: number, dead = false): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ORIGINAL_CHARACTER_BOUNDS.width * PIXELS_PER_UNIT;
  canvas.height = ORIGINAL_CHARACTER_BOUNDS.height * PIXELS_PER_UNIT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create the original character canvas.');
  context.scale(PIXELS_PER_UNIT, PIXELS_PER_UNIT);
  context.translate(-ORIGINAL_CHARACTER_BOUNDS.x, -ORIGINAL_CHARACTER_BOUNDS.y);

  const material = context.createRadialGradient(-4, -7, 0, -4, -7, 20);
  material.addColorStop(0, color(face, 0.10));
  material.addColorStop(0.48, color(face));
  material.addColorStop(1, color(face, -0.18));
  context.fillStyle = material;
  context.beginPath();
  context.roundRect(-8, -10, 16, 18, 3);
  context.fill();
  const perimeter = context.createLinearGradient(-8, -10, 8, 8);
  perimeter.addColorStop(0, color(face, 0.02));
  perimeter.addColorStop(0.45, color(face, -0.025));
  perimeter.addColorStop(0.7, color(edge, 0.18));
  perimeter.addColorStop(1, color(edge));
  context.strokeStyle = perimeter;
  context.lineWidth = 1.25;
  context.stroke();

  if (!dead) for (const x of [-3, 3]) {
    context.save();
    const shadow = context.createRadialGradient(x + 0.12, -3.68, 2.6, x + 0.12, -3.68, 3.45);
    shadow.addColorStop(0, color(edge));
    shadow.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = shadow;
    context.globalAlpha = 0.18;
    context.beginPath();
    context.arc(x + 0.12, -3.68, 3.45, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  for (const x of [-3, 3]) {
    if (dead) {
      context.strokeStyle = '#ffffff';
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(x - 2, -6);
      context.lineTo(x + 2, -2);
      context.moveTo(x + 2, -6);
      context.lineTo(x - 2, -2);
      context.stroke();
      continue;
    }
    const eye = context.createRadialGradient(x - 0.8, -5.1, 0, x - 0.8, -5.1, 4.5);
    eye.addColorStop(0, '#ffffff');
    eye.addColorStop(0.38, '#ffffff');
    eye.addColorStop(0.75, '#f4f4ef');
    eye.addColorStop(1, '#dcded8');
    context.fillStyle = eye;
    context.beginPath();
    context.arc(x, -4, 3, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#000000';
    context.beginPath();
    context.arc(x + 1, -4, 1.5, 0, Math.PI * 2);
    context.fill();
  }
  return canvas;
}
