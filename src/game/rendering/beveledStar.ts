import { TILE_SIZE } from '../types';

export const GOAL_SIZE = 25.2 * (TILE_SIZE / 32);

function starPath(context: CanvasRenderingContext2D, radius: number): void {
  const points = Array.from({length: 10}, (_, index) => {
    const angle = -Math.PI / 2 + index * Math.PI / 5;
    const length = radius * (index % 2 ? 0.51 : 1);
    return {x: Math.cos(angle) * length, y: Math.sin(angle) * length};
  });
  context.beginPath();
  points.forEach((point, index) => {
    const before = points[(index + 9) % 10], after = points[(index + 1) % 10];
    const inset = index % 2 ? 0.13 : 0.18;
    const a = {x: point.x + (before.x - point.x) * inset, y: point.y + (before.y - point.y) * inset};
    const b = {x: point.x + (after.x - point.x) * inset, y: point.y + (after.y - point.y) * inset};
    if (index === 0) context.moveTo(a.x, a.y); else context.lineTo(a.x, a.y);
    context.quadraticCurveTo(point.x, point.y, b.x, b.y);
  });
  context.closePath();
}
export function drawBeveledStar(context: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  context.save();
  context.translate(x, y);
  context.save();
  context.translate(0, radius * .065);
  starPath(context, radius);
  context.fillStyle = '#c4aa4e';
  context.fill();
  context.restore();
  starPath(context, radius);
  const fill = context.createRadialGradient(-radius * .34, -radius * .43, 0, 0, 0, radius * 1.5);
  fill.addColorStop(0, '#fff1ac');
  fill.addColorStop(.4, '#f0d474');
  fill.addColorStop(1, '#d5b347');
  context.fillStyle = fill;
  context.fill();
  context.strokeStyle = '#d0b151';
  context.lineWidth = radius * .047;
  context.stroke();
  context.clip();
  context.beginPath();
  context.moveTo(-radius * .65, -radius * .15);
  context.quadraticCurveTo(-radius * .1, -radius * .48, radius * .45, -radius * .28);
  context.strokeStyle = '#fff7ce55';
  context.lineWidth = radius * .055;
  context.lineCap = 'round';
  context.stroke();
  context.restore();
}
export function createBeveledStarCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create star texture.');
  drawBeveledStar(context, 128, 128, 112);
  return canvas;
}
