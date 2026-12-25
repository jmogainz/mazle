import * as Phaser from 'phaser';
import { reboundStop, goal, lessonPoint } from '@/components/helpContent';
import {
  RESPAWN_MS,
  type HelpSlideMotion,
} from '@/components/helpMazeTypes';
import { COLORS, TILE_SIZE, type PuzzleData } from '@/game/types';
import { iceMovementConfig } from '@/game/movement';
import type { BumpDirection } from '@/game/movement/animation';
import {
  animatePlayerPath,
  playBumpAnimation,
} from '@/game/movement/playerTweens';
import {
  drawBoardFloor,
  drawShallowBoard,
  drawTintedCell,
  TILE_FACE_LIFT,
  WALL_DEPTH,
  watchBoardSurface,
} from '@/game/rendering/shallowBoard';
import { createGoalVisual, playGoalFinish, startGoalIdle } from '@/game/rendering/goalVisual';
import {
  DEFAULT_PLAYER_COSMETICS,
  createPlayerVisual,
  normalizeCosmetics,
  preloadPlayerAssets,
  updatePlayerVisual,
  type PlayerCosmetics,
  type PlayerVisual,
} from '@/game/rendering/playerVisual';

export type HelpSceneData = {
  puzzle: PuzzleData;
  skinId?: string | null;
  onReady?: () => void;
  onError?: () => void;
};

export class HelpScene extends Phaser.Scene {
  private puzzle!: PuzzleData;
  private skinId: string | null = null;
  private offsetX = 0;
  private offsetY = 0;
  private readonly tileFaceLift = TILE_FACE_LIFT;

  private tileGraphics!: Phaser.GameObjects.Graphics;
  private hintGraphics!: Phaser.GameObjects.Graphics;
  private walls!: Phaser.GameObjects.Graphics;
  private disconnectWalls: (() => void) | null = null;

  private cancelGoalFinish?: () => void;
  private goalContainer!: Phaser.GameObjects.Container;
  private goalFace!: Phaser.GameObjects.Image;
  private goalRestScale = 1;
  private goalStop: (() => void) | null = null;

  private cosmetics: PlayerCosmetics = DEFAULT_PLAYER_COSMETICS;
  private player!: Phaser.GameObjects.Container;
  private playerVisual!: PlayerVisual;

  private hint = false;
  private solved = false;
  private reducedMotion = false;
  private cleanedUp = false;

  private activeSlide: { id: number; to: number; onLand: () => void } | null = null;
  private respawnTween: Phaser.Tweens.Tween | null = null;

  private onSceneReady?: () => void;
  private onSceneError?: () => void;

  constructor() {
    super({ key: 'HelpScene' });
  }

  init(data: HelpSceneData) {
    this.puzzle = data.puzzle;
    this.skinId = typeof data.skinId === 'string' ? data.skinId : null;
    this.onSceneReady = data.onReady;
    this.onSceneError = data.onError;
    this.offsetX = 0;
    this.offsetY = 0;
    this.disconnectWalls = null;
    this.goalStop = null;
    this.hint = false;
    this.solved = false;
    this.cleanedUp = false;
    this.activeSlide = null;
    this.respawnTween = null;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  preload() {
    // A missing cosmetic SVG must not abort the lesson; drawing falls back to
    // the procedural cube if the texture is unavailable.
    this.load.on('loaderror', () => {});
    preloadPlayerAssets(this);
  }

  create() {
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.handleShutdown());
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.handleShutdown());
    try {
      this.build();
    } catch {
      const onError = this.onSceneError;
      this.onSceneError = undefined;
      this.onSceneReady = undefined;
      this.handleShutdown();
      onError?.();
      return;
    }
    const onReady = this.onSceneReady;
    this.onSceneReady = undefined;
    onReady?.();
  }

  private build() {
    const boardWidth = this.puzzle.width * TILE_SIZE;
    const boardHeight = this.puzzle.height * TILE_SIZE;
    this.offsetX = (this.scale.width - boardWidth) / 2;
    this.offsetY = (this.scale.height - boardHeight) / 2;
    const origin = { x: this.offsetX, y: this.offsetY };
    const zoom = Math.min(this.scale.width / boardWidth, this.scale.height / boardHeight);
    this.cameras.main.setZoom(zoom);
    this.cameras.main.centerOn(
      origin.x + boardWidth / 2,
      origin.y + boardHeight / 2
    );

    this.tileGraphics = this.add.graphics().setDepth(0);
    drawBoardFloor(this.tileGraphics, this.puzzle, origin, TILE_SIZE, iceMovementConfig);

    this.hintGraphics = this.add.graphics().setDepth(1);
    this.drawHint();

    const goalPoint = this.worldPoint(lessonPoint(goal));
    const goalVisual = createGoalVisual(this, goalPoint.x, goalPoint.y);
    this.goalContainer = goalVisual.container;
    this.goalFace = goalVisual.face;
    this.goalRestScale = goalVisual.restScale;

    this.cosmetics = normalizeCosmetics(DEFAULT_PLAYER_COSMETICS, {
      characterId: 'default',
      skinId: this.skinId ?? undefined,
    });
    const playerPoint = this.worldPoint(this.puzzle.start);
    const visual = createPlayerVisual(this, playerPoint.x, playerPoint.y, this.cosmetics);
    visual.container.setDepth(20);
    this.playerVisual = visual;
    this.player = visual.container;

    this.walls = this.add.graphics().setDepth(WALL_DEPTH);
    this.disconnectWalls = watchBoardSurface(surface => {
      if (!this.walls) return;
      drawShallowBoard(
        this.walls.clear(),
        this.puzzle,
        { x: this.offsetX, y: this.offsetY },
        TILE_SIZE,
        surface,
        'walls'
      );
    });

    this.ensureGoalIdle();
  }

  private worldPoint(point: { x: number; y: number }) {
    return {
      x: this.offsetX + point.x * TILE_SIZE + TILE_SIZE / 2,
      y: this.offsetY + point.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift,
    };
  }

  private positionPoint(position: number) {
    return this.worldPoint(lessonPoint(position));
  }

  private drawHint() {
    if (!this.hintGraphics) return;
    this.hintGraphics.clear();
    if (!this.hint) return;
    const stop = lessonPoint(reboundStop);
    for (let y = stop.y; y > this.puzzle.goal.y; y--) {
      const color = y === stop.y ? COLORS.HINT_TILE_FACE : COLORS.HINT_PATH_FACE;
      drawTintedCell(
        this.hintGraphics,
        this.puzzle.tiles[y][stop.x],
        this.offsetX + stop.x * TILE_SIZE,
        this.offsetY + y * TILE_SIZE,
        TILE_SIZE,
        color,
        iceMovementConfig
      );
    }
  }

  private ensureGoalIdle() {
    if (
      this.goalStop ||
      this.solved ||
      this.reducedMotion ||
      !this.goalFace ||
      !this.goalFace.scene
    ) {
      return;
    }
    this.goalStop = startGoalIdle(
      this,
      this.goalFace,
      this.goalRestScale,
      () => !this.solved && !this.reducedMotion
    ).stop;
  }

  private stopGoalIdleNow() {
    this.goalStop?.();
    this.goalStop = null;
  }

  private setSolvedInternal(solved: boolean) {
    const justSolved = solved && !this.solved;
    this.solved = solved;
    if (!this.player) return;
    this.player.setVisible(!solved);
    if (solved) {
      this.stopGoalIdleNow();
      if (justSolved && !this.reducedMotion) {
        this.cancelGoalFinish = playGoalFinish(this, this.goalContainer);
      }
    } else {
      this.cancelGoalFinish?.();
      this.cancelGoalFinish = undefined;
      this.ensureGoalIdle();
    }
  }

  private cancelRespawnPop() {
    if (this.respawnTween) {
      this.respawnTween.stop();
      this.respawnTween = null;
    }
  }

  /** Sync state without animating (used while activation is pending). */
  syncInactive({ position, hint, solved }: { position: number; hint: boolean; solved: boolean }) {
    if (!this.player) return;
    this.cancelRespawnPop();
    this.tweens.killTweensOf(this.player);
    this.activeSlide = null;
    this.respawnTween = null;
    const point = this.positionPoint(position);
    this.player.setPosition(point.x, point.y);
    this.player.setScale(1, 1);
    this.player.setAlpha(1);
    this.hint = hint;
    this.drawHint();
    this.setSolvedInternal(solved);
  }

  playSlide(motion: HelpSlideMotion, onLand: () => void, onStart?: () => void) {
    if (!this.player) return;
    this.cancelRespawnPop();
    this.player.setAlpha(1);
    this.player.setVisible(true);
    onStart?.();

    const target = this.positionPoint(motion.to);
    if (this.reducedMotion) {
      this.tweens.killTweensOf(this.player);
      this.activeSlide = null;
      this.player.setPosition(target.x, target.y);
      this.player.setScale(1, 1);
      this.player.setAlpha(1);
      if (motion.to === goal) this.setSolvedInternal(true);
      onLand();
      return;
    }

    const active = { id: motion.id, to: motion.to, onLand };
    this.activeSlide = active;
    animatePlayerPath(this, this.player, {
      targetX: target.x,
      targetY: target.y,
      pathLength: motion.pathLength,
      onComplete: () => {
        if (this.activeSlide !== active) return;
        this.activeSlide = null;
        if (motion.to === goal) this.setSolvedInternal(true);
        onLand();
      },
    });
  }

  playBump(direction: BumpDirection, onStart?: () => void) {
    if (!this.player) return;
    onStart?.();
    this.cancelRespawnPop();
    this.player.setAlpha(1);
    if (this.reducedMotion) {
      this.tweens.killTweensOf(this.player);
      this.player.setScale(1, 1);
      this.player.setAlpha(1);
      return;
    }
    playBumpAnimation(this, this.player, direction);
  }

  respawn(position: number) {
    if (!this.player) return;
    this.cancelRespawnPop();
    this.tweens.killTweensOf(this.player);
    this.activeSlide = null;
    this.respawnTween = null;
    const point = this.positionPoint(position);
    this.player.setPosition(point.x, point.y);
    this.player.setScale(1, 1);
    this.player.setAlpha(1);
    this.setSolvedInternal(false);

    if (this.reducedMotion) return;
    this.player.setScale(0.65);
    this.player.setAlpha(0.4);
    this.respawnTween = this.tweens.add({
      targets: this.player,
      scaleX: 1,
      scaleY: 1,
      alpha: 1,
      duration: RESPAWN_MS,
      ease: 'Quad.out',
      onComplete: () => {
        this.respawnTween = null;
      },
    });
  }

  setHint(hint: boolean) {
    this.hint = hint;
    this.drawHint();
  }

  setSolved(solved: boolean) {
    this.setSolvedInternal(solved);
  }

  setSkin(skinId?: string | null) {
    if (!this.playerVisual || !this.playerVisual.container.scene) return;
    const next = normalizeCosmetics(DEFAULT_PLAYER_COSMETICS, {
      characterId: 'default',
      skinId: typeof skinId === 'string' ? skinId : undefined,
    });
    this.cosmetics = next;
    updatePlayerVisual(this, this.playerVisual, next);
  }

  setReducedMotion(reduced: boolean) {
    if (this.reducedMotion === reduced) return;
    this.reducedMotion = reduced;
    if (!this.player) return;
    if (reduced) {
      this.cancelGoalFinish?.();
      this.cancelGoalFinish = undefined;
      this.stopGoalIdleNow();
      this.cancelRespawnPop();
      const active = this.activeSlide;
      this.activeSlide = null;
      this.tweens.killTweensOf(this.player);
      this.player.setScale(1, 1);
      this.player.setAlpha(1);
      if (active) {
        const point = this.positionPoint(active.to);
        this.player.setPosition(point.x, point.y);
        if (active.to === goal) {
          this.setSolvedInternal(true);
        } else {
          this.player.setVisible(true);
        }
        active.onLand();
      }
    } else {
      this.ensureGoalIdle();
    }
  }

  dispose() {
    this.handleShutdown();
  }

  private handleShutdown() {
    if (this.cleanedUp) return;
    this.cleanedUp = true;
    this.disconnectWalls?.();
    this.disconnectWalls = null;
    this.stopGoalIdleNow();
    if (this.player) {
      try {
        this.tweens.killTweensOf(this.player);
      } catch {
        // Scene systems may already be tearing down.
      }
    }
    this.respawnTween = null;
    this.activeSlide = null;
    this.onSceneReady = undefined;
    this.onSceneError = undefined;
  }
}
