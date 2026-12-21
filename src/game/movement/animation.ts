export const PLAYER_MOTION = {
  singleMs: 120,
  slideBaseMs: 150,
  slidePerTileMs: 60,
  stretchMs: 100,
  stretchHorizontal: { scaleX: 1.15, scaleY: 0.85 },
  stretchVertical: { scaleX: 0.85, scaleY: 1.15 },
  settleMs: 500,
  settleEaseParams: [1.2, 0.6] as const,
  bumpMs: 100,
  bumpSquash: 0.6,
  bumpStretch: 1.4,
  bumpSettleMs: 300,
  deathMs: 200,
  respawnDelayMs: 200,
  respawnPopMs: 400,
  restartMs: 300,
} as const;

export type MoveEase = 'quadOut' | 'backOut';
export type BumpDirection = 'up' | 'down' | 'left' | 'right';

export function getMoveTiming(pathLength: number): { isSliding: boolean; duration: number; ease: MoveEase; pathLength: number } {
  const isSliding = pathLength > 1;
  return {
    isSliding,
    duration: isSliding
      ? PLAYER_MOTION.slideBaseMs + (pathLength - 1) * PLAYER_MOTION.slidePerTileMs
      : PLAYER_MOTION.singleMs,
    ease: isSliding ? 'quadOut' : 'backOut',
    pathLength,
  };
}

export function getMoveStretch(dx: number, dy: number): { scaleX: number; scaleY: number } {
  return Math.abs(dx) > Math.abs(dy) ? PLAYER_MOTION.stretchHorizontal : PLAYER_MOTION.stretchVertical;
}

export function getBumpScale(direction: BumpDirection): { scaleX: number; scaleY: number } {
  return direction === 'up' || direction === 'down'
    ? { scaleX: PLAYER_MOTION.bumpStretch, scaleY: PLAYER_MOTION.bumpSquash }
    : { scaleX: PLAYER_MOTION.bumpSquash, scaleY: PLAYER_MOTION.bumpStretch };
}

export function quadOut(t: number): number {
  return t * (2 - t);
}

export function backOut(t: number): number {
  if (t === 0) return 0;
  if (t === 1) return 1;
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const p = t - 1;
  return 1 + c3 * p * p * p + c1 * p * p;
}

export function elasticOut(
  t: number,
  amplitude: number = PLAYER_MOTION.settleEaseParams[0],
  period: number = PLAYER_MOTION.settleEaseParams[1]
): number {
  if (t === 0) return 0;
  if (t === 1) return 1;
  let a = amplitude;
  let s = period / 4;
  if (a < 1) {
    a = 1;
    s = period * 0.25;
  } else {
    s = period / (2 * Math.PI) * Math.asin(1 / a);
  }
  return a * Math.pow(2, -10 * t) * Math.sin((t - s) * (2 * Math.PI) / period) + 1;
}

export function bounceOut(t: number): number {
  if (t === 0) return 0;
  if (t === 1) return 1;
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) {
    const p = t - 1.5 / 2.75;
    return 7.5625 * p * p + 0.75;
  }
  if (t < 2.5 / 2.75) {
    const p = t - 2.25 / 2.75;
    return 7.5625 * p * p + 0.9375;
  }
  const p = t - 2.625 / 2.75;
  return 7.5625 * p * p + 0.984375;
}

export function easeMove(t: number, ease: MoveEase): number {
  return ease === 'quadOut' ? quadOut(t) : backOut(t);
}
