import { useLayoutEffect, useRef } from 'react';
import { COLORS, TILE_SIZE } from '@/game/types';
import { iceMovementConfig } from '@/game/movement';
import { canvasGraphics } from '@/game/rendering/canvasGraphics';
import { createBeveledStarCanvas, GOAL_SIZE } from '@/game/rendering/beveledStar';
import {
  characterColors, createOriginalCharacterCanvas, drawPlayerShadow, originalCharacterFrame, PENGUIN,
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

type HelpMazeProps = { position: number; slide: boolean; hint: boolean; skinId?: string | null };

export default function HelpMaze({ position, slide, hint, skinId }: HelpMazeProps) {
  const floor = useRef<HTMLCanvasElement>(null);
  const walls = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const ctx = floor.current?.getContext('2d');
    if (ctx) drawBoardFloor(canvasGraphics(ctx), lessonPuzzle, origin, TILE_SIZE, iceMovementConfig);
  }, []);

  useLayoutEffect(() => {
    if (!hint) return;
    const ctx = floor.current?.getContext('2d');
    if (!ctx) return;
    // Paint and restore only the arrow and the ice leading to the goal.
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
    const ctx = player.current?.getContext('2d');
    if (!ctx) return;
    const scale = TILE_SIZE / 32;
    const skin = isSkinDisabled(skinId) ? null : getSkinById(skinId);
    ctx.setTransform(1, 0, 0, 1, TILE_SIZE / 2, TILE_SIZE / 2);
    ctx.clearRect(-TILE_SIZE / 2, -TILE_SIZE / 2, TILE_SIZE, TILE_SIZE);
    drawPlayerShadow(canvasGraphics(ctx), scale);
    if (skin?.id === 'penguin') {
      const image = new Image();
      const size = TILE_SIZE * PENGUIN.scale;
      image.onload = () => ctx.drawImage(image, -size / 2, -size / 2, size, size);
      image.src = PENGUIN.src;
      return () => { image.onload = null; };
    }
    const { face, edge } = characterColors(skin);
    const sprite = createOriginalCharacterCanvas(face, edge);
    const frame = originalCharacterFrame(scale);
    ctx.drawImage(sprite, -frame.width / 2, frame.y - frame.height / 2, frame.width, frame.height);
  }, [skinId]);

  // The sprite is exactly one tile wide and tall, so translate in tile units.
  const { x, y } = lessonPoint(position);
  const translate = `${x * 100}% ${(y - TILE_FACE_LIFT / TILE_SIZE) * 100}%`;

  // Match GameScene depth order. Keep the painted canvases mounted across moves.
  return (
    <>
      <canvas ref={floor} width={width} height={height} role="img"
        aria-label="Ice leads right, down to tan ground, then left to an arrow below the star." />
      <canvas ref={paintGoal} className={styles.goal} style={place(goal, TILE_FACE_LIFT)}
        width={TILE_SIZE} height={TILE_SIZE} aria-hidden="true" />
      <canvas ref={player} className={styles.player} data-slide={slide} style={{ translate }}
        width={TILE_SIZE} height={TILE_SIZE} aria-hidden="true" />
      <canvas ref={walls} className={styles.walls} width={width} height={height} aria-hidden="true" />
    </>
  );
}
