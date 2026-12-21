import { useLayoutEffect, useRef } from 'react';
import { COLORS, TILE_SIZE } from '@/game/types';
import { iceMovementConfig } from '@/game/movement';
import {
  PLAYER_MOTION,
  bounceOut,
  easeMove,
  elasticOut,
  getBumpScale,
  getMoveStretch,
  quadOut,
  type BumpDirection,
  type MoveEase,
} from '@/game/movement/animation';
import { canvasGraphics } from '@/game/rendering/canvasGraphics';
import { createBeveledStarCanvas, GOAL_SIZE } from '@/game/rendering/beveledStar';
import {
  characterColors, createOriginalCharacterCanvas, drawPlayerShadow, originalCharacterFrame, penguinDrawSize, PENGUIN,
} from '@/game/rendering/originalCharacter';
import {
  drawBoardFloor, drawShallowBoard, drawTintedCell, ROOM_MATERIALS, TILE_FACE_LIFT, watchBoardSurface,
} from '@/game/rendering/shallowBoard';
import { getSkinById, isSkinDisabled } from '@/lib/skins';
import { arrow, goal, lessonPoint, lessonPuzzle } from './helpContent';
import styles from './HelpModal.module.css';

const origin = { x: 0, y: 0 };
const width = lessonPuzzle.width * TILE_SIZE;
const height = lessonPuzzle.height * TILE_SIZE;
const RESPAWN_MS = 160;
const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let penguinSprite: HTMLImageElement | null = null;

export type HelpMotion =
  | { id: number; kind: 'slide'; from: number; to: number; pathLength: number; timing: { duration: number; isSliding: boolean; ease: MoveEase } }
  | { id: number; kind: 'bump'; direction: BumpDirection }
  | null;

export function place(position: number, lift = 0) {
  const { x, y } = lessonPoint(position);
  return {
    left: `${(x + 0.5) * 100 / lessonPuzzle.width}%`,
    top: `${((y + 0.5) * TILE_SIZE - lift) * 100 / height}%`,
  };
}

function paintGoal(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  const offset = (TILE_SIZE - GOAL_SIZE) / 2;
  canvas.getContext('2d')?.drawImage(createBeveledStarCanvas(), offset, offset, GOAL_SIZE, GOAL_SIZE);
}

type HelpMazeProps = {
  position: number;
  motion: HelpMotion;
  respawnKey: number;
  hint: boolean;
  skinId?: string | null;
  onMoveLand?: () => void;
};

type BoardMetrics = { pitch: number; lift: number; boxWidth: number; boxHeight: number };

function measureBoard(canvas: HTMLCanvasElement, board: HTMLElement): BoardMetrics {
  const pitch = board.clientWidth / lessonPuzzle.width;
  const style = getComputedStyle(canvas);
  return {
    pitch,
    lift: TILE_FACE_LIFT * pitch / TILE_SIZE,
    boxWidth: parseFloat(style.width) || pitch,
    boxHeight: parseFloat(style.height) || pitch,
  };
}

function centerOf(position: number, metrics: BoardMetrics) {
  const { x, y } = lessonPoint(position);
  return { x: (x + 0.5) * metrics.pitch, y: (y + 0.5) * metrics.pitch - metrics.lift };
}

function applyPlayer(
  canvas: HTMLCanvasElement,
  metrics: BoardMetrics,
  centerX: number,
  centerY: number,
  scaleX: number,
  scaleY: number,
  opacity?: number
) {
  const left = centerX - metrics.boxWidth / 2;
  const top = centerY - metrics.boxHeight / 2;
  canvas.style.transform = `translate3d(${left}px, ${top}px, 0) scale(${scaleX}, ${scaleY})`;
  canvas.style.opacity = opacity === undefined ? '' : String(opacity);
}

export default function HelpMaze({ position, motion, respawnKey, hint, skinId, onMoveLand }: HelpMazeProps) {
  const floor = useRef<HTMLCanvasElement>(null);
  const walls = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLCanvasElement>(null);
  const scaleRef = useRef({ x: 1, y: 1 });
  const positionRef = useRef(position);
  const initialRespawnRef = useRef(respawnKey);
  const onMoveLandRef = useRef(onMoveLand);
  positionRef.current = position;
  onMoveLandRef.current = onMoveLand;

  useLayoutEffect(() => {
    const ctx = floor.current?.getContext('2d');
    if (ctx) drawBoardFloor(canvasGraphics(ctx), lessonPuzzle, origin, TILE_SIZE, iceMovementConfig);
  }, []);

  useLayoutEffect(() => {
    if (!hint) return;
    const ctx = floor.current?.getContext('2d');
    if (!ctx) return;
    const g = canvasGraphics(ctx);
    const stop = lessonPoint(arrow);
    function paintPath(arrowColor: number, iceColor: number) {
      for (let y = stop.y; y > lessonPuzzle.goal.y; y--) {
        const color = y === stop.y ? arrowColor : iceColor;
        drawTintedCell(g, lessonPuzzle.tiles[y][stop.x], stop.x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, color, iceMovementConfig);
      }
    }
    paintPath(COLORS.HINT_TILE_FACE, COLORS.HINT_PATH_FACE);
    return () => paintPath(ROOM_MATERIALS.ledge, ROOM_MATERIALS.ice);
  }, [hint]);

  useLayoutEffect(() => {
    const ctx = walls.current?.getContext('2d');
    if (!ctx) return;
    const g = canvasGraphics(ctx);
    return watchBoardSurface(surface => {
      ctx.clearRect(0, 0, width, height);
      drawShallowBoard(g, lessonPuzzle, origin, TILE_SIZE, surface, 'walls');
    });
  }, []);

  useLayoutEffect(() => {
    const canvas = player.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let cancelled = false;
    const scale = TILE_SIZE / 32;
    const skin = isSkinDisabled(skinId) ? null : getSkinById(skinId);
    const draw = () => {
      if (cancelled) return;
      ctx.setTransform(1, 0, 0, 1, TILE_SIZE / 2, TILE_SIZE / 2);
      ctx.clearRect(-TILE_SIZE / 2, -TILE_SIZE / 2, TILE_SIZE, TILE_SIZE);
      drawPlayerShadow(canvasGraphics(ctx), scale);
      if (skin?.id === 'penguin') {
        if (!penguinSprite) {
          penguinSprite = new Image();
          penguinSprite.src = PENGUIN.src;
        }
        if (penguinSprite.complete && penguinSprite.naturalWidth > 0) {
          const { width: w, height: h } = penguinDrawSize(TILE_SIZE);
          ctx.drawImage(penguinSprite, -w / 2, -h / 2, w, h);
        }
      } else {
        const { face, edge } = characterColors(skin);
        const sprite = createOriginalCharacterCanvas(face, edge);
        const frame = originalCharacterFrame(scale);
        ctx.drawImage(sprite, -frame.width / 2, frame.y - frame.height / 2, frame.width, frame.height);
      }
    };
    draw();
    if (skin?.id === 'penguin' && penguinSprite && !penguinSprite.complete) {
      const onLoad = () => draw();
      penguinSprite.addEventListener('load', onLoad, { once: true });
      return () => {
        cancelled = true;
        penguinSprite?.removeEventListener('load', onLoad);
      };
    }
    return () => { cancelled = true; };
  }, [skinId]);

  useLayoutEffect(() => {
    const canvas = player.current;
    const board = canvas?.parentElement;
    if (!canvas || !board) return;
    let raf: number | null = null;
    let settleRaf: number | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let active = false;
    let metrics = measureBoard(canvas, board);

    const cancel = () => {
      if (raf !== null) cancelAnimationFrame(raf);
      if (settleRaf !== null) cancelAnimationFrame(settleRaf);
      raf = null;
      settleRaf = null;
    };

    const rest = (pos = positionRef.current) => {
      cancel();
      active = false;
      metrics = measureBoard(canvas, board);
      const center = centerOf(pos, metrics);
      scaleRef.current = { x: 1, y: 1 };
      applyPlayer(canvas, metrics, center.x, center.y, 1, 1);
    };

    const land = () => onMoveLandRef.current?.();

    const run = () => {
      cancel();
      active = false;
      metrics = measureBoard(canvas, board);
      const reduced = prefersReducedMotion();
      if (!motion) {
        if (respawnKey !== initialRespawnRef.current) {
          if (reduced) {
            rest(position);
            return;
          }
          active = true;
          const center = centerOf(position, metrics);
          let start: number | null = null;
          const tick = (now: number) => {
            if (start === null) start = now;
            const t = Math.min(Math.max(0, now - start) / RESPAWN_MS, 1);
            const eased = quadOut(t);
            const scale = 0.65 + 0.35 * eased;
            const opacity = 0.4 + 0.6 * eased;
            scaleRef.current = { x: scale, y: scale };
            applyPlayer(canvas, metrics, center.x, center.y, scale, scale, opacity);
            if (t < 1) raf = requestAnimationFrame(tick);
            else rest(position);
          };
          raf = requestAnimationFrame(tick);
          return;
        }
        rest(position);
        return;
      }

      if (motion.kind === 'bump') {
        if (reduced) {
          rest(position);
          return;
        }
        active = true;
        const center = centerOf(position, metrics);
        const base = { ...scaleRef.current };
        const target = getBumpScale(motion.direction);
        let start: number | null = null;
        const tick = (now: number) => {
          if (start === null) start = now;
          const elapsed = Math.max(0, now - start);
          let sx = base.x;
          let sy = base.y;
          if (elapsed <= PLAYER_MOTION.bumpMs) {
            const k = quadOut(Math.min(elapsed / PLAYER_MOTION.bumpMs, 1));
            sx = base.x + (target.scaleX - base.x) * k;
            sy = base.y + (target.scaleY - base.y) * k;
          } else if (elapsed <= PLAYER_MOTION.bumpMs * 2) {
            const k = quadOut(Math.min((elapsed - PLAYER_MOTION.bumpMs) / PLAYER_MOTION.bumpMs, 1));
            sx = target.scaleX + (base.x - target.scaleX) * k;
            sy = target.scaleY + (base.y - target.scaleY) * k;
          } else if (elapsed <= PLAYER_MOTION.bumpMs * 2 + PLAYER_MOTION.bumpSettleMs) {
            const k = bounceOut(Math.min((elapsed - PLAYER_MOTION.bumpMs * 2) / PLAYER_MOTION.bumpSettleMs, 1));
            sx = base.x + (1 - base.x) * k;
            sy = base.y + (1 - base.y) * k;
          }
          scaleRef.current = { x: sx, y: sy };
          applyPlayer(canvas, metrics, center.x, center.y, sx, sy);
          if (elapsed < PLAYER_MOTION.bumpMs * 2 + PLAYER_MOTION.bumpSettleMs) raf = requestAnimationFrame(tick);
          else rest(position);
        };
        raf = requestAnimationFrame(tick);
        return;
      }

      const startCenter = centerOf(motion.from, metrics);
      const endCenter = centerOf(motion.to, metrics);
      const dx = endCenter.x - startCenter.x;
      const dy = endCenter.y - startCenter.y;
      const stretch = getMoveStretch(dx, dy);
      const duration = motion.timing.duration;
      if (reduced) {
        scaleRef.current = { x: 1, y: 1 };
        applyPlayer(canvas, metrics, endCenter.x, endCenter.y, 1, 1);
        land();
        return;
      }
      active = true;
      const startScale = { ...scaleRef.current };
      let start: number | null = null;
      let landed = false;

      const beginSettle = () => {
        scaleRef.current = { x: stretch.scaleY, y: stretch.scaleX };
        applyPlayer(canvas, metrics, endCenter.x, endCenter.y, scaleRef.current.x, scaleRef.current.y);
        land();
        let settleStart: number | null = null;
        const settleTick = (now: number) => {
          if (settleStart === null) settleStart = now;
          const t = Math.min(Math.max(0, now - settleStart) / PLAYER_MOTION.settleMs, 1);
          const k = elasticOut(t);
          const sx = stretch.scaleY + (1 - stretch.scaleY) * k;
          const sy = stretch.scaleX + (1 - stretch.scaleX) * k;
          scaleRef.current = { x: sx, y: sy };
          applyPlayer(canvas, metrics, endCenter.x, endCenter.y, sx, sy);
          if (t < 1) settleRaf = requestAnimationFrame(settleTick);
          else {
            scaleRef.current = { x: 1, y: 1 };
            applyPlayer(canvas, metrics, endCenter.x, endCenter.y, 1, 1);
            active = false;
          }
        };
        settleRaf = requestAnimationFrame(settleTick);
      };

      const tick = (now: number) => {
        active = true;
        if (start === null) start = now;
        const elapsed = Math.max(0, now - start);
        const t = Math.min(elapsed / duration, 1);
        const p = easeMove(t, motion.timing.ease);
        const cx = startCenter.x + (endCenter.x - startCenter.x) * p;
        const cy = startCenter.y + (endCenter.y - startCenter.y) * p;
        const stretchT = Math.min(elapsed, PLAYER_MOTION.stretchMs) / PLAYER_MOTION.stretchMs;
        const stretchK = quadOut(stretchT);
        const sx = startScale.x + (stretch.scaleX - startScale.x) * stretchK;
        const sy = startScale.y + (stretch.scaleY - startScale.y) * stretchK;
        scaleRef.current = { x: sx, y: sy };
        applyPlayer(canvas, metrics, cx, cy, sx, sy);
        if (!landed && elapsed >= duration) {
          landed = true;
          raf = null;
          beginSettle();
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    run();
    resizeObserver = new ResizeObserver(() => {
      if (!active) rest(positionRef.current);
    });
    resizeObserver.observe(board);
    return () => {
      cancel();
      resizeObserver?.disconnect();
    };
  }, [motion, respawnKey]);

  return (
    <>
      <canvas ref={floor} width={width} height={height} role="img"
        aria-label="Ice leads right, down to tan ground, then left to an arrow below the star." />
      <canvas ref={paintGoal} className={styles.goal} style={place(goal, TILE_FACE_LIFT)}
        width={TILE_SIZE} height={TILE_SIZE} aria-hidden="true" />
      <canvas ref={player} className={styles.player}
        width={TILE_SIZE} height={TILE_SIZE} aria-hidden="true" />
      <canvas ref={walls} className={styles.walls} width={width} height={height} aria-hidden="true" />
    </>
  );
}
