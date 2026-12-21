import type { BoardGraphics } from './shallowBoard';

function rgba(color: number, alpha: number) {
  return `rgba(${color >> 16}, ${(color >> 8) & 255}, ${color & 255}, ${alpha})`;
}

// The subset of Phaser Graphics used by the board and character shadow.
// Keep compound paths intact so the inner wall contours cut out the floor.
export function canvasGraphics(ctx: CanvasRenderingContext2D) {
  return {
    fillStyle(color, alpha = 1) { ctx.fillStyle = rgba(color, alpha); },
    fillRect(x, y, width, height) { ctx.fillRect(x, y, width, height); },
    fillRoundedRect(x, y, width, height, radius) {
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, radius);
      ctx.fill();
    },
    fillEllipse(x, y, width, height) {
      ctx.beginPath();
      ctx.ellipse(x, y, width / 2, height / 2, 0, 0, 2 * Math.PI);
      ctx.fill();
    },
    beginPath() { ctx.beginPath(); },
    moveTo(x, y) { ctx.moveTo(x, y); },
    lineTo(x, y) { ctx.lineTo(x, y); },
    closePath() { ctx.closePath(); },
    fillPath() { ctx.fill(); },
    lineStyle(width, color, alpha) {
      ctx.lineWidth = width;
      ctx.strokeStyle = rgba(color, alpha);
    },
    strokePath() { ctx.stroke(); },
    lineBetween(x1, y1, x2, y2) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    },
    fillPoints(points, closeShape) {
      if (!points.length) return;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
      if (closeShape) ctx.closePath();
      ctx.fill();
    },
  } satisfies BoardGraphics;
}
