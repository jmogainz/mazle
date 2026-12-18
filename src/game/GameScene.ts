import { createBeveledStarCanvas } from './rendering/beveledStar';
import { drawInsetArrow } from './rendering/insetArrow';
import { drawFloorCell, drawShallowBoard, projectRoomVertex, roomCamera } from './rendering/shallowBoard';
import { createOriginalCharacterCanvas, ORIGINAL_CHARACTER_BOUNDS } from './rendering/originalCharacter';
import * as Phaser from 'phaser';
import {
  TileType,
  Direction,
  Position,
  PuzzleData,
  GameState,
  GameMode,
  COLORS,
  TILE_SIZE,
  HINTS_ENABLED,
  DEFAULT_HINT_MODE,
} from './types';
import type { HintMode } from './types';
import { emitGameEvent, onGameEvent } from './events';
import {
  simulateMove,
  iceMovementConfig,
  MovementConfig,
  positionKey,
} from './movement';
import { PENALTY_MS, DEFAULT_LIVES } from '@/constants';
import { getSkinById, isSkinDisabled } from '@/lib/skins';

function cssHexToPhaserColor(value: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  return parseInt(m[1], 16);
}

function fnvHue(input: string): number {
  let acc = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    acc ^= input.charCodeAt(i);
    acc = Math.imul(acc, 16777619);
  }
  return ((acc % 360) + 360) % 360;
}

function hslToPhaserColor(h: number, s: number, l: number): number {
  const hue = ((((h % 360) + 360) % 360) / 360);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;

  const hueToRgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const r = Math.round(hueToRgb(hue + 1 / 3) * 255);
  const g = Math.round(hueToRgb(hue) * 255);
  const b = Math.round(hueToRgb(hue - 1 / 3) * 255);
  return (r << 16) | (g << 8) | b;
}

export class GameScene extends Phaser.Scene {
  private puzzle!: PuzzleData;
  private gameState!: GameState;
  private movementConfig!: MovementConfig;
  private player!: Phaser.GameObjects.Container;
  private playerBody!: Phaser.GameObjects.Graphics;
  private tileGraphics!: Phaser.GameObjects.Graphics;
  private hintTileContainers: Phaser.GameObjects.Container[] = [];
  private hintTileTweens: Phaser.Tweens.Tween[] = [];
  private fadingHintContainers: Phaser.GameObjects.Container[] = [];
  private hintFadeTweens: Phaser.Tweens.Tween[] = [];
  private reviewTileContainers: Phaser.GameObjects.Container[] = [];
  private reviewTileTweens: Phaser.Tweens.Tween[] = [];
  private goalSprite!: Phaser.GameObjects.Container;
  private flashOverlay!: Phaser.GameObjects.Graphics;
  private gameOverFlashTween: Phaser.Tweens.Tween | null = null;
  private isAnimating = false;
  private pauseStartedAtMs: number | null = null;
  private cursors: Phaser.Types.Input.Keyboard.CursorKeys | null = null;
  private wasd: { W: Phaser.Input.Keyboard.Key; A: Phaser.Input.Keyboard.Key; S: Phaser.Input.Keyboard.Key; D: Phaser.Input.Keyboard.Key } | null = null;
  private offsetX = 0;
  private offsetY = 0;
  private readonly tileFaceLift = 3 * (TILE_SIZE / 32); // lift sprites to sit on the top face of 3D tiles

  private isPlaying = false;
  private hintsEnabled = HINTS_ENABLED;
  private hintMode: HintMode = DEFAULT_HINT_MODE;
  private maxLives = DEFAULT_LIVES; // Configurable via dev tools
  private gameMode: GameMode = 'classic';

  private analysisObjects: Phaser.GameObjects.GameObject[] = [];
  private analysisTimers: Phaser.Time.TimerEvent[] = [];
  private analysisTweens: Phaser.Tweens.Tween[] = [];
  private analysisInProgress = false;
  private analysisCompleted = false; // Track if analysis animation finished playing

  private solutionIndexByKey: Map<string, number> | null = null;
  private solutionNextByKey: Map<string, string> | null = null;
  private solutionPosByKey: Map<string, Position> | null = null;

  private unlockedHintTiles: Set<string> = new Set();
  private unlockedHintEdges: Set<string> = new Set();
  private unlockedThisLifeTiles: Set<string> = new Set();
  private unlockedThisLifeEdges: Set<string> = new Set();
  private sequentialRevealIndex = 0;

  private cosmetics: { characterId: string; skinId: string } = { characterId: 'default', skinId: 'default' };
  private unsubscribeCosmeticsUpdate: (() => void) | null = null;

  /**
   * Generate pre-rendered number textures to avoid Canvas text rasterization artifacts.
   * Some digits (especially 2 and 4) render with black artifacts on certain browsers/Canvas.
   * Uses 2x supersampling with explicit canvas clearing for clean rendering.
   * Font metrics-based placement keeps digits aligned across devices.
   */
  private generateNumberTextures() {
    const scale = 2; // Supersampling factor for quality

    const drawNumber = (
      canvas: HTMLCanvasElement,
      text: string,
      font: string,
      fontSize: number,
      fillStyle: string,
      align: 'top-left' | 'center',
      margin: number,
      nudgeX = 0
    ) => {
      const ctx = canvas.getContext('2d', { alpha: true });
      if (!ctx) return;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      const metrics = ctx.measureText(text);
      const ascent = metrics.actualBoundingBoxAscent ?? fontSize * 0.8;
      const descent = metrics.actualBoundingBoxDescent ?? fontSize * 0.2;
      const left = metrics.actualBoundingBoxLeft ?? 0;
      const right = metrics.actualBoundingBoxRight ?? metrics.width;
      const textWidth = left + right;

      const baseSize = canvas.width / scale;
      let x = 0;
      let y = 0;

      if (align === 'top-left') {
        x = margin - left;
        y = margin + ascent + 1;
      } else {
        x = (baseSize - textWidth) / 2 - left;
        y = baseSize / 2 + (ascent - descent) / 2;
      }
      x += nudgeX;

      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = fillStyle;
      ctx.fillText(text, x, y);
    };

    // White numbers for solution path (font size 22)
    for (let i = 1; i <= 20; i++) {
      const key = `num_white_${i}`;
      if (this.textures.exists(key)) {
        this.textures.remove(key);
      }

      const canvas = document.createElement('canvas');
      const baseSize = 32;
      canvas.width = baseSize * scale;
      canvas.height = baseSize * scale;
      drawNumber(canvas, i.toString(), 'bold 22px Nunito, sans-serif', 22, '#ffffff', 'top-left', 2);
      this.textures.addCanvas(key, canvas);
    }

    // Red numbers for attempt badges (font size 18, centered)
    for (let i = 1; i <= 10; i++) {
      const key = `num_red_${i}`;
      if (this.textures.exists(key)) {
        this.textures.remove(key);
      }

      const canvas = document.createElement('canvas');
      const baseSize = 24;
      canvas.width = baseSize * scale;
      canvas.height = baseSize * scale;
      const nudgeX = i === 1 ? -1 : 0;
      drawNumber(canvas, i.toString(), 'bold 18px Nunito, sans-serif', 18, '#cc0000', 'center', 0, nudgeX);
      this.textures.addCanvas(key, canvas);
    }
  }

  /**
   * Create a number sprite using pre-rendered texture.
   */
  private createNumberSprite(
    x: number,
    y: number,
    num: number,
    variant: 'white' | 'red',
    originX: number,
    originY: number
  ): Phaser.GameObjects.Image {
    const key = `num_${variant}_${num}`;
    // Scale down from 2x supersampling
    return this.add.image(x, y, key).setOrigin(originX, originY).setScale(0.5);
  }

  constructor() {
    super({ key: 'GameScene' });
  }

  preload() {
    // Preload SVG assets
    this.load.svg('obsidian_char', '/assets/images/obsidian.svg', { width: 32, height: 32 });
    this.load.svg('penguin_char', '/assets/images/penguin.svg', { width: 32, height: 32 });
  }

  init(data: { puzzle: PuzzleData; cosmetics?: { characterId?: string | null; skinId?: string | null }; mode?: GameMode }) {
    this.puzzle = data.puzzle;
    this.gameMode = data.mode === 'trail' ? 'trail' : 'classic';
    // Open Trail v1 has no lives-based hint system.
    this.hintsEnabled = this.gameMode === 'trail' ? false : HINTS_ENABLED;
    this.applyCosmetics({
      characterId: typeof data.cosmetics?.characterId === 'string' ? data.cosmetics.characterId : undefined,
      skinId: typeof data.cosmetics?.skinId === 'string' ? data.cosmetics.skinId : undefined,
    });
    // Get movement config based on map type (defaults to ice for legacy puzzles)
    this.movementConfig = iceMovementConfig;
    this.isPlaying = false;
    this.gameState = {
      playerPos: { ...this.puzzle.start },
      moveCount: 0,
      currentAttemptMoves: 0,
      currentAttemptCorrectMoves: 0,
      currentAttemptVisitedSolutionTiles: new Set<string>(),
      lives: this.maxLives,
      penaltyTimeMs: 0,
      isPaused: false,
      attempts: [],
      startTime: 0,
      endTime: null,
      isComplete: false,
      isSliding: false,
      moveHistory: [{ ...this.puzzle.start }],
    };
    this.pauseStartedAtMs = null;

    this.unlockedHintTiles = new Set();
    this.unlockedHintEdges = new Set();
    this.unlockedThisLifeTiles = new Set();
    this.unlockedThisLifeEdges = new Set();
    this.sequentialRevealIndex = 0;
    this.indexSolutionPath();
  }

  create() {
    // Generate pre-rendered number textures (avoids Canvas text artifacts)
    this.generateNumberTextures();
    const fonts = document.fonts;
    if (fonts && (!fonts.check('bold 22px Nunito') || !fonts.check('bold 18px Nunito'))) {
      let cancelled = false;
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
        cancelled = true;
      });
      fonts.ready.then(() => {
        if (cancelled) return;
        this.generateNumberTextures();
      });
    }

    // Calculate offset to center the puzzle
    const gameWidth = this.scale.width;
    const gameHeight = this.scale.height;
    this.offsetX = (gameWidth - this.puzzle.width * TILE_SIZE) / 2;
    this.offsetY = (gameHeight - this.puzzle.height * TILE_SIZE) / 2;

    // Draw tiles
    this.drawTiles();

    // Create hint overlays (above tiles, below sprites)
    this.createHintOverlays();

    // Create goal with animation
    this.createGoal();

    // Create player
    this.createPlayer();

    // Create flash overlay
    this.createFlashOverlay();

    // Setup input
    this.setupInput();

    // Listen for cosmetics updates from UI (Account screen)
    this.unsubscribeCosmeticsUpdate?.();
    this.unsubscribeCosmeticsUpdate = onGameEvent('cosmeticsUpdate', (payload) => {
      const data = payload as { characterId?: unknown; skinId?: unknown } | null;
      this.applyCosmetics({
        characterId: typeof data?.characterId === 'string' ? data.characterId : undefined,
        skinId: typeof data?.skinId === 'string' ? data.skinId : undefined,
      });
      this.redrawPlayer();
    });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.unsubscribeCosmeticsUpdate?.();
      this.unsubscribeCosmeticsUpdate = null;
    });

    // Emit initial state
    emitGameEvent('stateUpdate', { ...this.gameState });
  }

  private applyCosmetics(patch: { characterId?: string; skinId?: string }) {
    const characterId = patch.characterId ?? this.cosmetics.characterId;
    const skinId = patch.skinId ?? this.cosmetics.skinId;
    const resolvedSkinId = typeof skinId === 'string' && skinId.length > 0 ? skinId : 'default';
    this.cosmetics = {
      characterId: typeof characterId === 'string' && characterId.length > 0 ? characterId : 'default',
      skinId: isSkinDisabled(resolvedSkinId) ? 'default' : resolvedSkinId,
    };
  }

  private resolveCharacterShape(): 'cube' | 'cylinder' | 'pyramid' {
    const id = (this.cosmetics.characterId || 'default').toLowerCase();
    if (id === 'cylinder') return 'cylinder';
    if (id === 'pyramid') return 'pyramid';
    return 'cube';
  }

  private resolvePlayerColors(): { face: number; edge: number } {
    const skin = getSkinById(this.cosmetics.skinId);
    if (skin) {
      const face = cssHexToPhaserColor(skin.face) ?? COLORS.PLAYER_FACE;
      const edge = cssHexToPhaserColor(skin.edge) ?? COLORS.PLAYER_EDGE;
      return { face, edge };
    }

    const hue = fnvHue(`${this.cosmetics.characterId}:${this.cosmetics.skinId}`);
    return {
      face: hslToPhaserColor(hue, 0.85, 0.60),
      edge: hslToPhaserColor(hue, 0.85, 0.40),
    };
  }

  private redrawPlayer() {
    if (!this.playerBody || !this.playerBody.scene) return;
    const s = TILE_SIZE / 32;
    const shape = this.resolveCharacterShape();
    const { face, edge } = this.resolvePlayerColors();
    this.drawCharacterGraphic(this.playerBody, { s, faceColor: face, edgeColor: edge, shape, dead: false });
  }

  private drawTiles() {
    this.tileGraphics = this.add.graphics();
    const walls = this.add.graphics().setDepth(21);
    const origin = { x: this.offsetX, y: this.offsetY };
    const boardWidth = this.puzzle.width * TILE_SIZE;
    const boardHeight = this.puzzle.height * TILE_SIZE;
    const zoom = Math.min(this.scale.width / boardWidth, this.scale.height / boardHeight);
    this.cameras.main.setZoom(zoom);
    this.cameras.main.centerOn(
      origin.x + boardWidth / 2,
      origin.y + boardHeight / 2
    );
    drawShallowBoard(this.tileGraphics, this.puzzle, origin, TILE_SIZE, 0, 'floor');
    this.puzzle.tiles.forEach((row, y) => row.forEach((tile, x) => {
      this.drawFloorMarkings(this.tileGraphics, tile, origin.x + x * TILE_SIZE, origin.y + y * TILE_SIZE);
    }));

    const paintWalls = () => {
      const background = getComputedStyle(document.documentElement).getPropertyValue('--color-background').trim();
      drawShallowBoard(walls.clear(), this.puzzle, origin, TILE_SIZE, cssHexToPhaserColor(background) ?? 0xffffff, 'walls');
    };
    paintWalls();
    const observer = new MutationObserver(paintWalls);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    walls.once('destroy', () => observer.disconnect());
  }

  private drawFloorMarkings(g: Phaser.GameObjects.Graphics, tile: TileType, x: number, y: number) {
    const size = TILE_SIZE;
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
    const direction = this.movementConfig.ledgeEntryRules.get(tile);
    if (direction !== undefined) drawInsetArrow(g, x + size / 2, y + size / 2, size, direction);
  }

  private drawFlatTint(g: Phaser.GameObjects.Graphics, tile: TileType, color: number) {
    drawFloorCell(g, -TILE_SIZE / 2, -TILE_SIZE / 2, TILE_SIZE, color);
    this.drawFloorMarkings(g, tile, -TILE_SIZE / 2, -TILE_SIZE / 2);
  }

  private createGoal() {
    const px = this.offsetX + this.puzzle.goal.x * TILE_SIZE + TILE_SIZE / 2;
    const py = this.offsetY + this.puzzle.goal.y * TILE_SIZE + TILE_SIZE / 2;
    const FACE_LIFT = this.tileFaceLift; // raise visuals to sit on the top face of the 3D tile

    this.goalSprite = this.add.container(px, py - FACE_LIFT);
    this.goalSprite.setDepth(10); // Above hint tiles

    const s = TILE_SIZE / 32;

    const textureKey = 'mazle-beveled-goal-v1';
    if (!this.textures.exists(textureKey)) this.textures.addCanvas(textureKey, createBeveledStarCanvas());
    const face = this.add.image(0, 0, textureKey).setDisplaySize(25.2 * s, 25.2 * s);
    this.goalSprite.add(face);
    const restScale = face.scaleX;

    // Periodic Pulse & Spin Animation
    this.time.addEvent({
      delay: 2400,
      loop: true,
      callback: () => {
        if (!this.goalSprite || !this.goalSprite.scene || this.gameState.isComplete) return;

        // Spin
        this.tweens.add({
          targets: [face],
          angle: 360,
          duration: 1000,
          ease: 'Cubic.easeInOut',
          onComplete: () => {
            face.angle = 0;
          }
        });

        // Pulse
        this.tweens.add({
          targets: [face],
          scale: restScale * 1.15,
          duration: 500,
          yoyo: true,
          ease: 'Sine.easeInOut'
        });
      }
    });
  }

  private createPlayer() {
    const px = this.offsetX + this.puzzle.start.x * TILE_SIZE + TILE_SIZE / 2;
    const py = this.offsetY + this.puzzle.start.y * TILE_SIZE + TILE_SIZE / 2;
    const FACE_LIFT = this.tileFaceLift; // raise visuals to sit on the top face of the 3D tile

    this.player = this.add.container(px, py - FACE_LIFT);
    this.player.setDepth(20); // Above everything except flash overlay

    const s = TILE_SIZE / 32;

    // Classic little character with eyes (returns from pre-overhaul)
    this.playerBody = this.add.graphics();
    this.player.add(this.playerBody);
    this.redrawPlayer();
  }

  private drawCharacterGraphic(
    g: Phaser.GameObjects.Graphics,
    opts: { s: number; faceColor: number; edgeColor: number; shape: 'cube' | 'cylinder' | 'pyramid'; dead: boolean },
    targetContainer: Phaser.GameObjects.Container = this.player
  ) {
    const { s, faceColor, edgeColor, shape, dead } = opts;
    
    targetContainer.getByName('cube_sprite')?.destroy();
    // Clear any existing graphics
    g.clear();
    
    // Remove any existing SVG sprite if we are switching back to procedural or refreshing
    const existingSprite = targetContainer.getByName('obsidian_sprite');
    if (existingSprite) {
      existingSprite.destroy();
    }
    const existingPenguin = targetContainer.getByName('penguin_sprite');
    if (existingPenguin) {
      existingPenguin.destroy();
    }

    if (this.cosmetics.skinId === 'obsidian') {
      const sprite = this.add.image(0, 0, 'obsidian_char');
      sprite.setName('obsidian_sprite');
      sprite.setScale(s);
      targetContainer.add(sprite);
      
      g.fillStyle(0x000000, 0.25);
      g.fillEllipse(0, 8 * s, 16 * s, 6 * s);
      
      return;
    }

    if (this.cosmetics.skinId === 'penguin') {
      const sprite = this.add.image(0, 0, 'penguin_char');
      sprite.setName('penguin_sprite');
      sprite.setScale(s * 0.816);
      targetContainer.add(sprite);
      
      g.fillStyle(0x000000, 0.25);
      g.fillEllipse(0, 8 * s, 16 * s, 6 * s);
      
      return;
    }

    // Shadow
    g.fillStyle(0x000000, 0.25);
    g.fillEllipse(0, 8 * s, 16 * s, 6 * s);

    if (shape === 'cube') {
      const key = `cube-${faceColor}-${edgeColor}-${dead}`;
      if (!this.textures.exists(key)) this.textures.addCanvas(key, createOriginalCharacterCanvas(faceColor, edgeColor, dead));
      const { width, height, presenceScale } = ORIGINAL_CHARACTER_BOUNDS;
      const cube = this.add.image(0, -s, key).setName('cube_sprite');
      cube.setDisplaySize(width * s * presenceScale, height * s * presenceScale);
      targetContainer.add(cube);
      return;
    }

    if (shape === 'pyramid') {
      const top = { x: 0, y: -12 * s };
      const left = { x: -10 * s, y: 10 * s };
      const right = { x: 10 * s, y: 10 * s };

      g.fillStyle(faceColor);
      g.fillTriangle(top.x, top.y, left.x, left.y, right.x, right.y);

      g.lineStyle(1.25 * s, edgeColor, 1);
      g.beginPath();
      g.moveTo(top.x, top.y);
      g.lineTo(left.x, left.y);
      g.lineTo(right.x, right.y);
      g.closePath();
      g.strokePath();
    } else {
      const radius = shape === 'cylinder' ? 8 * s : 3 * s;
      g.fillStyle(faceColor);
      g.fillRoundedRect(-8 * s, -10 * s, 16 * s, 18 * s, radius);

      g.lineStyle(1.25 * s, edgeColor, 1);
      g.strokeRoundedRect(-8 * s, -10 * s, 16 * s, 18 * s, radius);

      if (shape === 'cylinder') {
        g.fillStyle(faceColor);
        g.fillEllipse(0, -10 * s, 16 * s, 6 * s);
        g.lineStyle(1.25 * s, edgeColor, 1);
        g.strokeEllipse(0, -10 * s, 16 * s, 6 * s);
      }
    }

    const eyeYOffset = shape === 'pyramid' ? 2 * s : 0;

    if (!dead) {
      g.fillStyle(0xffffff);
      g.fillCircle(-3 * s, (-4 * s) + eyeYOffset, 3 * s);
      g.fillCircle(3 * s, (-4 * s) + eyeYOffset, 3 * s);
      g.fillStyle(0x000000);
      g.fillCircle(-2 * s, (-4 * s) + eyeYOffset, 1.5 * s);
      g.fillCircle(4 * s, (-4 * s) + eyeYOffset, 1.5 * s);
      return;
    }

    // X eyes for dead marker
    g.lineStyle(1.5 * s, 0xffffff, 1);
    // Left eye X
    g.beginPath();
    g.moveTo(-5 * s, (-6 * s) + eyeYOffset);
    g.lineTo(-1 * s, (-2 * s) + eyeYOffset);
    g.moveTo(-1 * s, (-6 * s) + eyeYOffset);
    g.lineTo(-5 * s, (-2 * s) + eyeYOffset);
    g.strokePath();
    // Right eye X
    g.beginPath();
    g.moveTo(1 * s, (-6 * s) + eyeYOffset);
    g.lineTo(5 * s, (-2 * s) + eyeYOffset);
    g.moveTo(5 * s, (-6 * s) + eyeYOffset);
    g.lineTo(1 * s, (-2 * s) + eyeYOffset);
    g.strokePath();
  }

  private drawDeadEyesOverlay(
    g: Phaser.GameObjects.Graphics,
    s: number,
    opts: { maskColor: number; xColor: number; eyeYOffset?: number; maskRadius?: number; lineWidth?: number }
  ) {
    const eyeYOffset = opts.eyeYOffset ?? 0;
    const maskRadius = opts.maskRadius ?? 4;
    const lineWidth = opts.lineWidth ?? 1.5;

    // Hide the baked sprite eyes first so dead-eyes don't stack visually.
    g.fillStyle(opts.maskColor, 1);
    g.fillCircle(-3 * s, (-4 * s) + eyeYOffset, maskRadius * s);
    g.fillCircle(3 * s, (-4 * s) + eyeYOffset, maskRadius * s);

    g.lineStyle(lineWidth * s, opts.xColor, 1);
    // Left eye X
    g.beginPath();
    g.moveTo(-5 * s, (-6 * s) + eyeYOffset);
    g.lineTo(-1 * s, (-2 * s) + eyeYOffset);
    g.moveTo(-1 * s, (-6 * s) + eyeYOffset);
    g.lineTo(-5 * s, (-2 * s) + eyeYOffset);
    g.strokePath();
    // Right eye X
    g.beginPath();
    g.moveTo(1 * s, (-6 * s) + eyeYOffset);
    g.lineTo(5 * s, (-2 * s) + eyeYOffset);
    g.moveTo(5 * s, (-6 * s) + eyeYOffset);
    g.lineTo(1 * s, (-2 * s) + eyeYOffset);
    g.strokePath();
  }

  private drawPenguinBeakOverlay(g: Phaser.GameObjects.Graphics, s: number, yOffset = 0) {
    const topY = 0.45 * s + yOffset;
    const midY = 1.65 * s + yOffset;
    const bottomY = 2.9 * s + yOffset;
    const halfW = 2.3 * s;

    g.fillStyle(0xed8827, 1);
    g.beginPath();
    g.moveTo(0, topY);
    g.lineTo(halfW, midY);
    g.lineTo(0, bottomY);
    g.lineTo(-halfW, midY);
    g.closePath();
    g.fillPath();

    g.lineStyle(0.8 * s, 0xe07415, 0.95);
    g.strokePath();
  }

  private createFlashOverlay() {
    this.flashOverlay = this.add.graphics();
    this.flashOverlay.fillStyle(0xff0000, 1);
    if (this.puzzle.width > 2 && this.puzzle.height > 2) {
      const boardWidth = this.puzzle.width * TILE_SIZE;
      const boardHeight = this.puzzle.height * TILE_SIZE;
      const camera = roomCamera(boardWidth, boardHeight, TILE_SIZE);
      const topLeft = projectRoomVertex({ x: TILE_SIZE, y: TILE_SIZE }, camera.wallHeight, camera);
      const bottomRight = projectRoomVertex(
        { x: boardWidth - TILE_SIZE, y: boardHeight - TILE_SIZE },
        camera.wallHeight,
        camera
      );
      const cornerRadius = (8 * TILE_SIZE / 32) * (camera.distance / (camera.distance - camera.wallHeight));
      this.flashOverlay.fillRoundedRect(
        this.offsetX + topLeft.x,
        this.offsetY + topLeft.y,
        bottomRight.x - topLeft.x,
        bottomRight.y - topLeft.y,
        cornerRadius
      );
    } else {
      this.flashOverlay.fillRect(0, 0, this.scale.width, this.scale.height);
    }
    this.flashOverlay.setAlpha(0);
    this.flashOverlay.setDepth(100); // Ensure it's on top
  }

  private setupInput() {
    // Keyboard input
    if (this.input.keyboard) {
      this.cursors = this.input.keyboard.createCursorKeys();
      this.wasd = {
        W: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W),
        A: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A),
        S: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S),
        D: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D),
      };
      // Don't capture keys globally - allows typing in textareas/inputs
      this.input.keyboard.disableGlobalCapture();
    }
  }
  update() {
    if (this.gameState.isPaused) return;
    if (this.isAnimating || this.gameState.isComplete) return;

    // Skip keyboard input if user is typing in an input/textarea
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement) {
      return;
    }

    // Check keyboard input (only if keyboard and cursors are available)
    if (this.input.keyboard && this.cursors && this.wasd) {
      if (Phaser.Input.Keyboard.JustDown(this.cursors.up) || Phaser.Input.Keyboard.JustDown(this.wasd.W)) {
        this.handleMove(Direction.UP);
      } else if (Phaser.Input.Keyboard.JustDown(this.cursors.down) || Phaser.Input.Keyboard.JustDown(this.wasd.S)) {
        this.handleMove(Direction.DOWN);
      } else if (Phaser.Input.Keyboard.JustDown(this.cursors.left) || Phaser.Input.Keyboard.JustDown(this.wasd.A)) {
        this.handleMove(Direction.LEFT);
      } else if (Phaser.Input.Keyboard.JustDown(this.cursors.right) || Phaser.Input.Keyboard.JustDown(this.wasd.D)) {
        this.handleMove(Direction.RIGHT);
      }
    }
  }

  private handleMove(dir: Direction) {
    if (this.gameState.isPaused) return;
    if (this.isAnimating || this.gameState.isComplete || !this.isPlaying) return;

    this.handleStandardMove(dir);
  }

  private getPlayerCanvasPoint(pos: Position): { x: number; y: number } {
    const camera = this.cameras.main;
    const worldX = this.offsetX + pos.x * TILE_SIZE + TILE_SIZE / 2;
    const worldY = this.offsetY + pos.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;
    return {
      x: (worldX - camera.worldView.x) * camera.zoom,
      y: (worldY - camera.worldView.y) * camera.zoom,
    };
  }

  private handleLifeLost(finalPos: Position) {
    // Open Trail never loses lives; every accepted move is valid and simply counted.
    if (this.gameMode === 'trail') return;
    const playerCanvasPoint = this.getPlayerCanvasPoint(finalPos);
    this.gameState.lives--;
    this.gameState.penaltyTimeMs += PENALTY_MS; // Daily/archive 30s penalty

    // Penalty animation is now handled by DOM (GameUI) for proper z-index control

    if (this.hintsEnabled) {
      this.applyHintsForLifeLost();
    }

    // Calculate deviation index
    const deviationIndex = this.findDeviationIndex(this.gameState.moveHistory, this.puzzle.solutionPath || []);

    // Record attempt
    this.gameState.attempts.push({
      moveCount: this.gameState.currentAttemptMoves,
      correctMoves: this.gameState.currentAttemptCorrectMoves,
      path: [...this.gameState.moveHistory], // Snapshot of history for this attempt
      failedAt: finalPos,
      deviationIndex,
    });

    // Final life: keep the board state and freeze moves remaining at 0.
    if (this.gameState.lives <= 0) {
      this.gameState.currentAttemptMoves = this.getAttemptMoveLimit();
      emitGameEvent('stateUpdate', { ...this.gameState });
      emitGameEvent('lifeLost', {
        lives: this.gameState.lives,
        penaltyMs: PENALTY_MS,
        finalPos: finalPos,
        canvasPoint: playerCanvasPoint
      });
      this.handleGameOver();
      return;
    }

    // Reset for next life
    this.gameState.currentAttemptMoves = 0;
    this.gameState.currentAttemptCorrectMoves = 0;
    this.gameState.currentAttemptVisitedSolutionTiles = new Set<string>();
    this.gameState.moveHistory = [{ ...this.puzzle.start }];
    this.gameState.playerPos = { ...this.puzzle.start };

    // Apply hint visuals (visible starting next life)
    if (this.hintsEnabled) {
      this.redrawHintOverlays();
    }

    emitGameEvent('stateUpdate', { ...this.gameState });
    emitGameEvent('lifeLost', {
      lives: this.gameState.lives,
      penaltyMs: PENALTY_MS,
      finalPos: finalPos,
      canvasPoint: playerCanvasPoint
    });

    // Block input during respawn sequence
    this.isAnimating = true;

    // Visual Feedback: Camera Shake & Subtle Red Flash
    this.cameras.main.shake(200, 0.01);

    // Flash overlay
    this.flashOverlay.setAlpha(0.3);
    this.tweens.add({
      targets: this.flashOverlay,
      alpha: 0,
      duration: 300,
      ease: 'Quad.easeOut'
    });

    // Player "Death" animation
    this.tweens.add({
      targets: this.player,
      scaleX: 1.5,
      scaleY: 1.5,
      alpha: 0,
      duration: 200,
      ease: 'Quad.easeOut',
      onComplete: () => {
        // ... rest of teleport logic
        this.time.delayedCall(200, () => {
          const px = this.offsetX + this.puzzle.start.x * TILE_SIZE + TILE_SIZE / 2;
          const py = this.offsetY + this.puzzle.start.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;
          this.player.setPosition(px, py);
          this.player.setScale(0); // Start small
          this.player.setAlpha(1);

          // Pop in at start
          this.tweens.add({
            targets: this.player,
            scaleX: 1,
            scaleY: 1,
            duration: 400,
            ease: 'Back.out',
            onComplete: () => {
              this.isAnimating = false;
            }
          });
        });
      }
    });
  }

  private showPenaltyAnimation(pos: Position) {
    const px = this.offsetX + pos.x * TILE_SIZE + TILE_SIZE / 2;
    const py = this.offsetY + pos.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;

    const s = TILE_SIZE / 32;
    // Use bold Nunito to match UI
    const text = this.add.text(px, py, '+30s', {
      fontFamily: 'Nunito, sans-serif',
      fontSize: `${Math.round(24 * s)}px`,
      fontStyle: '900',
      color: '#ff4d4d',
      stroke: '#000000',
      strokeThickness: 3 * s,
    });
    text.setOrigin(0.5);
    text.setDepth(100);
    text.setScale(0);

    // Sequence: Pop -> Float & Fade
    this.tweens.add({
      targets: text,
      scale: 1.2,
      y: py - 25 * s,
      duration: 400,
      ease: 'Back.out',
      onComplete: () => {
        this.tweens.add({
          targets: text,
          y: py - 40 * s,
          alpha: 0,
          scale: 0.8,
          duration: 600,
          ease: 'Sine.easeIn',
          onComplete: () => {
            text.destroy();
          }
        });
      }
    });
  }

  private handleGameOver() {
    this.isPlaying = false;
    this.gameState.isComplete = true;
    this.gameState.endTime = Date.now(); // Timer continues until end

    // Emit state update immediately so UI stops timer right away
    emitGameEvent('stateUpdate', { ...this.gameState });

    // Hide player
    this.player.setVisible(false);

    // Final intense flash and shake
    this.cameras.main.shake(400, 0.015);
    this.flashOverlay.setAlpha(0.5);

    if (this.gameOverFlashTween) {
      this.gameOverFlashTween.stop();
      this.gameOverFlashTween = null;
    }

    // Linger the flash then fade
    this.gameOverFlashTween = this.tweens.add({
      targets: this.flashOverlay,
      alpha: 0,
      duration: 600,
      delay: 200, // Linger for 200ms before fading
      ease: 'Quad.easeOut',
      onComplete: () => {
        this.gameOverFlashTween = null;
        if (!this.gameState.isComplete) return;

        emitGameEvent('gameComplete', {
          moveCount: this.gameState.moveCount,
          timeMs: ((this.gameState.endTime ?? this.gameState.startTime) - this.gameState.startTime) + this.gameState.penaltyTimeMs,
          optimalMoves: this.puzzle.optimalMoves,
          failed: true,
          attempts: this.gameState.attempts,
          solutionPath: this.puzzle.solutionPath,
        });
      }
    });
  }

  private drawEndGameAnalysis(onComplete?: () => void) {
    if (!this.puzzle.solutionPath) {
      onComplete?.();
      return;
    }

    // Prevent replaying when completed or double-starting while running
    if (this.analysisCompleted || this.analysisInProgress) {
      if (this.analysisCompleted) {
        onComplete?.();
      }
      return;
    }

    // Clear previous analysis if any (this also resets analysis flags)
    this.clearAnalysis();
    this.analysisInProgress = true;

    // Crossfade discovery hints smoothly instead of flashing them off in one frame
    const hadVisibleHints = this.hintTileContainers.length > 0;
    this.fadeOutHintOverlays(320);

    const path = this.puzzle.solutionPath;
    const s = TILE_SIZE / 32;
    const moveDelay = 150; // ms per move

    // Create ghost sprite (semi-transparent version of player)
    const ghostStartX = this.offsetX + path[0].x * TILE_SIZE + TILE_SIZE / 2;
    const ghostStartY = this.offsetY + path[0].y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;

    const ghost = this.add.container(ghostStartX, ghostStartY);
    ghost.setAlpha(hadVisibleHints ? 0 : 0.6);
    ghost.setDepth(15); // Above hint tiles, below UI
    this.analysisObjects.push(ghost);

    if (hadVisibleHints) {
      const ghostFadeTween = this.tweens.add({
        targets: ghost,
        alpha: 0.6,
        duration: 220,
        ease: 'Quad.easeOut',
      });
      if (this.gameState.isPaused) {
        ghostFadeTween.pause();
      }
      this.analysisTweens.push(ghostFadeTween);
    }

    // Draw ghost body (same as player but tinted)
    const body = this.add.graphics();
    body.fillStyle(0x000000, 0.25);
    body.fillEllipse(0, 8 * s, 16 * s, 6 * s);
    body.fillStyle(COLORS.HINT_TILE_FACE); // Green tint
    body.fillRoundedRect(-8 * s, -10 * s, 16 * s, 18 * s, 3 * s);
    body.lineStyle(1.25 * s, COLORS.HINT_TILE_EDGE);
    body.strokeRoundedRect(-8 * s, -10 * s, 16 * s, 18 * s, 3 * s);
    body.fillStyle(0xffffff);
    body.fillCircle(-3 * s, -4 * s, 3 * s);
    body.fillCircle(3 * s, -4 * s, 3 * s);
    body.fillStyle(0x000000);
    body.fillCircle(-2 * s, -4 * s, 1.5 * s);
    body.fillCircle(4 * s, -4 * s, 1.5 * s);
    ghost.add(body);

    // Track which tiles have been revealed (stopping tiles only)
    const revealedStoppingTiles: Set<string> = new Set();
    // Track intermediate tile containers so we can remove them if a stopping tile needs that spot
    const intermediateTileContainers: Map<string, Phaser.GameObjects.Container> = new Map();

    // Function to reveal a tile with green overlay and number
    const revealTile = (pos: Position, moveNumber: number) => {
      const key = positionKey(pos);
      if (revealedStoppingTiles.has(key)) return;
      revealedStoppingTiles.add(key);

      // If there's an intermediate tile at this position, remove it
      const existingIntermediate = intermediateTileContainers.get(key);
      if (existingIntermediate) {
        existingIntermediate.destroy();
        intermediateTileContainers.delete(key);
        // Also remove from analysisObjects array
        const idx = this.analysisObjects.indexOf(existingIntermediate);
        if (idx !== -1) {
          this.analysisObjects.splice(idx, 1);
        }
      }

      const px = this.offsetX + pos.x * TILE_SIZE;
      const py = this.offsetY + pos.y * TILE_SIZE;

      // Create tile overlay container
      const container = this.add.container(px + TILE_SIZE / 2, py + TILE_SIZE / 2);
      container.setDepth(5);
      container.setAlpha(0);
      this.analysisObjects.push(container);

      // Draw green tile overlay
      const tileG = this.add.graphics();
      const tile = this.puzzle.tiles[pos.y][pos.x];
      this.drawAnalysisTileGraphics(tileG, tile);
      container.add(tileG);

      // Add move number in top-left corner (skip 0 for start tile, skip goal tile)
      const isGoal = pos.x === this.puzzle.goal.x && pos.y === this.puzzle.goal.y;
      if (moveNumber > 0 && !isGoal) {
        const numSprite = this.createNumberSprite(
          -TILE_SIZE / 2 + 5 * s,
          -TILE_SIZE / 2 + 5 * s - this.tileFaceLift,
          moveNumber,
          'white',
          0,
          0
        );
        container.add(numSprite);
      }

      // Fade in the tile
      const tween = this.tweens.add({
        targets: container,
        alpha: 1,
        duration: 200,
        ease: 'Quad.easeOut',
      });
      if (this.gameState.isPaused) {
        tween.pause();
      }
      this.analysisTweens.push(tween);
    };

    // Reveal intermediate tiles between two points - stepping stone style (one at a time, ahead of ghost)
    const revealIntermediateTiles = (from: Position, to: Position, moveDuration: number, ghostStartDelay: number) => {
      const dx = Math.sign(to.x - from.x);
      const dy = Math.sign(to.y - from.y);

      // Collect all intermediate positions
      const positions: Position[] = [];
      let cx = from.x + dx;
      let cy = from.y + dy;
      while (cx !== to.x || cy !== to.y) {
        positions.push({ x: cx, y: cy });
        cx += dx;
        cy += dy;
      }

      if (positions.length === 0) return;

      const totalDist = positions.length + 1; // +1 for the final stopping tile
      const LEAD_TIME = 140; // Tiles appear this many ms before ghost arrives

      positions.forEach((pos, idx) => {
        const key = positionKey(pos);
        if (revealedStoppingTiles.has(key) || intermediateTileContainers.has(key)) return;

        // Calculate exact time ghost will arrive at this tile
        // Ghost uses Quad.easeOut: p(t) = 2t - t^2
        // Inverse (time to reach progress p): t = 1 - sqrt(1 - p)
        const tileDist = idx + 1;
        const progress = tileDist / totalDist;
        const easeTime = 1 - Math.sqrt(1 - progress);
        const ghostArrivalTime = ghostStartDelay + (moveDuration * easeTime);

        // Schedule reveal relative to ghost arrival
        const delay = Math.max(0, ghostArrivalTime - LEAD_TIME);

        const timer = this.time.delayedCall(delay, () => {
          if (revealedStoppingTiles.has(key) || intermediateTileContainers.has(key)) return;

          const px = this.offsetX + pos.x * TILE_SIZE;
          const py = this.offsetY + pos.y * TILE_SIZE;

          const container = this.add.container(px + TILE_SIZE / 2, py + TILE_SIZE / 2);
          container.setDepth(4);
          container.setAlpha(0);
          container.setScale(0.7);
          this.analysisObjects.push(container);
          intermediateTileContainers.set(key, container);

          const tileG = this.add.graphics();
          const tile = this.puzzle.tiles[pos.y][pos.x];
          this.drawAnalysisTileGraphics(tileG, tile, true);
          container.add(tileG);

          const tween = this.tweens.add({
            targets: container,
            alpha: 1,
            scale: 1,
            duration: 80,
            ease: 'Back.easeOut',
          });
          this.analysisTweens.push(tween);
        });
        this.analysisTimers.push(timer);
      });
    };

    // Chain ghost movements using tween callbacks instead of pre-scheduled timers
    // This ensures each animation waits for the previous one to complete
    const animateStep = (stepIndex: number) => {
      if (stepIndex >= path.length) {
        // All moves complete - fade out ghost and show attempt paths
        const timer = this.time.delayedCall(300, () => {
          const fadeOutTween = this.tweens.add({
            targets: ghost,
            alpha: 0,
            duration: 300,
            ease: 'Quad.easeOut',
          });
          this.analysisTweens.push(fadeOutTween);
          this.drawUserAttemptPaths();
          // Mark analysis as completed so it won't replay
          this.analysisInProgress = false;
          this.analysisCompleted = true;
          // Emit event so UI can show replay button
          emitGameEvent('analysisComplete', {});
          // Notify when analysis is fully complete (after attempt paths fade in)
          if (onComplete) {
            const completeTimer = this.time.delayedCall(400, onComplete);
            this.analysisTimers.push(completeTimer);
          }
        });
        this.analysisTimers.push(timer);
        return;
      }

      const from = path[stepIndex - 1];
      const to = path[stepIndex];
      const targetX = this.offsetX + to.x * TILE_SIZE + TILE_SIZE / 2;
      const targetY = this.offsetY + to.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;

      // Calculate distance for duration scaling
      const dist = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
      // Standard moveDelay for first tile, then much faster (60ms) for subsequent tiles in a slide
      const duration = moveDelay + (Math.max(dist, 1) - 1) * 80;

      const GHOST_START_DELAY = 150; // Fixed start delay for consistent "chase" feel

      // Reveal intermediate tiles FIRST (stepping stone effect)
      // We sync this perfectly with the ghost's Quad.easeOut movement
      revealIntermediateTiles(from, to, duration, GHOST_START_DELAY);

      // Delay ghost start so tiles appear ahead
      const ghostStartTimer = this.time.delayedCall(GHOST_START_DELAY, () => {
        const moveTween = this.tweens.add({
          targets: ghost,
          x: targetX,
          y: targetY,
          duration,
          ease: dist > 1 ? 'Quad.easeOut' : 'Quad.easeInOut',
          onComplete: () => {
            // Reveal stopping tile when ghost arrives
            revealTile(to, stepIndex);

            // Small gap before next move, then continue chain
            const gapTimer = this.time.delayedCall(50, () => {
              animateStep(stepIndex + 1);
            });
            this.analysisTimers.push(gapTimer);
          },
        });
        this.analysisTweens.push(moveTween);
      });
      this.analysisTimers.push(ghostStartTimer);
    };

    if (hadVisibleHints) {
      const startRevealTimer = this.time.delayedCall(120, () => {
        revealTile(path[0], 0);
      });
      const startStepTimer = this.time.delayedCall(180, () => {
        animateStep(1);
      });
      this.analysisTimers.push(startRevealTimer, startStepTimer);
    } else {
      // Reveal start tile immediately
      revealTile(path[0], 0);
      // Start the animation chain from step 1 (step 0 is the start tile, already revealed)
      animateStep(1);
    }
  }

  // Draw a tile for analysis overlay (similar to hint tiles but no shake)
  private drawAnalysisTileGraphics(g: Phaser.GameObjects.Graphics, tile: TileType, isIntermediate = false) {
    this.drawFlatTint(g, tile, isIntermediate ? COLORS.HINT_PATH_FACE : COLORS.HINT_TILE_FACE);

  }

  // Draw dead character markers at failure points with attempt numbers
  private drawUserAttemptPaths(onComplete?: () => void) {
    if (this.gameState.attempts.length === 0) {
      onComplete?.();
      return;
    }

    let markerCount = 0;
    const s = TILE_SIZE / 32;
    const shape = this.resolveCharacterShape();
    const { face, edge } = this.resolvePlayerColors();

    // Group attempts by failure position
    const failuresByPos = new Map<string, { pos: Position, indices: number[] }>();

    this.gameState.attempts.forEach((attempt, idx) => {
      if (attempt.failedAt) {
        const key = positionKey(attempt.failedAt);
        if (!failuresByPos.has(key)) {
          failuresByPos.set(key, { pos: attempt.failedAt, indices: [] });
        }
        failuresByPos.get(key)!.indices.push(idx + 1); // Store 1-based attempt number
      }
    });

    // Draw one dead character per unique failure position
    failuresByPos.forEach(({ pos, indices }) => {
      const fx = this.offsetX + pos.x * TILE_SIZE + TILE_SIZE / 2;
      const fy = this.offsetY + pos.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;

      // Create container for the failure marker
      const container = this.add.container(fx, fy);
      container.setDepth(22);
      container.setAlpha(0);
      this.analysisObjects.push(container);
      markerCount++;

      // Draw character body (same cosmetics as player, but with X eyes)
      const body = this.add.graphics();
      container.add(body);
      this.drawCharacterGraphic(body, { s, faceColor: face, edgeColor: edge, shape, dead: true }, container);

      // Special SVG skins return before procedural dead-eyes drawing, so add X-eyes overlay here.
      const hasPenguinSprite = !!container.getByName('penguin_sprite');
      const hasObsidianSprite = !!container.getByName('obsidian_sprite');
      if (hasPenguinSprite || hasObsidianSprite) {
        const deadEyes = this.add.graphics();
        if (hasPenguinSprite) {
          // Match requested style: dark eye patches + white X marks.
          this.drawDeadEyesOverlay(deadEyes, s, {
            maskColor: 0x000000,
            xColor: 0xffffff,
            maskRadius: 5.2,
            lineWidth: 1.7,
            eyeYOffset: 0.75 * s,
          });
          // Keep penguin beak visible on top of the dead-eyes treatment.
          this.drawPenguinBeakOverlay(deadEyes, s, 0.35 * s);
        } else {
          this.drawDeadEyesOverlay(deadEyes, s, {
            maskColor: face,
            xColor: 0xffffff,
          });
        }
        container.add(deadEyes);
      }

      // Draw attempt number badges in corners
      // Priority positions: TR, TL, BR, BL, Center
      const positions = [
        { x: 10 * s, y: -12 * s }, // Top-Right
        { x: -10 * s, y: -12 * s }, // Top-Left
        { x: 10 * s, y: 10 * s },   // Bottom-Right
        { x: -10 * s, y: 10 * s },  // Bottom-Left
        { x: 0, y: 0 }              // Center
      ];

      indices.slice(0, 5).forEach((attemptNum, i) => {
        const badgePos = positions[i];

        const badgeG = this.add.graphics();
        badgeG.fillStyle(0xffffff, 1);
        badgeG.fillCircle(badgePos.x, badgePos.y, 6 * s);
        badgeG.lineStyle(1 * s, COLORS.PLAYER_FACE, 1);
        badgeG.strokeCircle(badgePos.x, badgePos.y, 6 * s);
        container.add(badgeG);

        const numSprite = this.createNumberSprite(
          badgePos.x,
          badgePos.y,
          attemptNum,
          'red',
          0.5,
          0.5
        );
        container.add(numSprite);
      });

      // Fade in
      const fadeInTween = this.tweens.add({
        targets: container,
        alpha: 1,
        duration: 400,
        ease: 'Quad.easeOut',
      });
      this.analysisTweens.push(fadeInTween);
    });

    if (markerCount === 0) {
      onComplete?.();
      return;
    }
    if (onComplete) {
      const doneTimer = this.time.delayedCall(420, onComplete);
      this.analysisTimers.push(doneTimer);
    }
  }

  private findDeviationIndex(path: Position[], solution: Position[]): number {
    if (!solution) return -1;

    const len = Math.min(path.length, solution.length);
    for (let i = 0; i < len; i++) {
      if (path[i].x !== solution[i].x || path[i].y !== solution[i].y) {
        return i;
      }
    }

    if (path.length > solution.length) return solution.length;

    return -1;
  }

  private updateGameStateAndCheckLives(newPos: Position, path: Position[], onComplete: () => void) {
    this.isAnimating = true;
    this.gameState.moveCount++; // Total stats
    this.gameState.currentAttemptMoves++; // Life stats
    this.gameState.playerPos = newPos;
    this.gameState.moveHistory.push({ ...newPos });

    // Check if reached goal
    const atGoal = newPos.x === this.puzzle.goal.x && newPos.y === this.puzzle.goal.y;

    if (atGoal) {
      // Win!
      emitGameEvent('stateUpdate', { ...this.gameState });
      this.animatePath(path, () => {
        this.isAnimating = false;
        this.handleWin();
      });
      return;
    }

    // Open Trail: no move limit, no lives, no wrong-route failure.
    // The move has already been counted above; just animate and continue.
    if (this.gameMode === 'trail') {
      emitGameEvent('stateUpdate', { ...this.gameState });
      this.animatePath(path, () => {
        this.isAnimating = false;
        onComplete();
      });
      return;
    }

    // Check if life lost
    if (this.gameState.currentAttemptMoves >= this.getAttemptMoveLimit()) {
      // Life lost!
      // Animate the move first, then trigger life lost logic
      this.animatePath(path, () => {
        this.isAnimating = false;
        this.handleLifeLost(newPos);
      });
    } else {
      // Normal continue
      emitGameEvent('stateUpdate', { ...this.gameState });
      this.animatePath(path, () => {
        this.isAnimating = false;
        onComplete();
      });
    }
  }

  private getAttemptMoveLimit(): number {
    return this.puzzle.optimalMoves;
  }

  private handleStandardMove(dir: Direction) {
    const currentPos = { ...this.gameState.playerPos };

    // Use shared movement simulation
    const result = simulateMove(
      this.puzzle.tiles,
      currentPos,
      dir,
      this.puzzle.width,
      this.puzzle.height,
      this.movementConfig
    );

    // If move is invalid, play bump animation
    if (!result.valid) {
      this.playBumpAnimation(dir);
      return;
    }

    const newPos = result.pos;
    const path = result.path ?? [newPos];

    this.recordHintProgress(currentPos, newPos);
    this.updateGameStateAndCheckLives(newPos, path, () => { });
  }

  private animatePath(path: Position[], onComplete: () => void) {
    // "Jelly" Physics Animation
    const finalPos = path[path.length - 1];
    const px = this.offsetX + finalPos.x * TILE_SIZE + TILE_SIZE / 2;
    const py = this.offsetY + finalPos.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;

    const isSliding = path.length > 1;

    // Calculate movement vector
    const dx = px - this.player.x;
    const dy = py - this.player.y;

    // Timing
    const duration = isSliding
      ? 150 + (path.length - 1) * 60
      : 120;

    // 1. Stretch during move (Speed)
    // We maintain this stretch for the entire duration of the move
    let moveScaleX = 1;
    let moveScaleY = 1;

    // More subtle stretch (was 1.25/0.75)
    if (Math.abs(dx) > Math.abs(dy)) {
      // Moving Horizontal
      moveScaleX = 1.15;
      moveScaleY = 0.85;
    } else {
      // Moving Vertical
      moveScaleX = 0.85;
      moveScaleY = 1.15;
    }

    // Apply stretch
    this.tweens.add({
      targets: this.player,
      scaleX: moveScaleX,
      scaleY: moveScaleY,
      duration: 100,
      ease: 'Quad.easeOut'
    });

    // 2. Position Tween
    this.tweens.add({
      targets: this.player,
      x: px,
      y: py,
      duration,
      ease: isSliding ? 'Quad.out' : 'Back.out',
      onComplete: () => {
        // 3. Impact & Snap Back
        // When we stop, we swap the scales to "Squash" against the wall
        // (Conservation of momentum: Length turns into Width)

        // Swap scales for instant impact deformation
        this.player.setScale(moveScaleY, moveScaleX);

        // 4. Elastic Snap Recovery
        this.tweens.add({
          targets: this.player,
          scaleX: 1,
          scaleY: 1,
          duration: 500,
          ease: 'Elastic.out',
          easeParams: [1.2, 0.6] // Tighter elastic snap
        });

        onComplete();
      },
    });
  }

  private playBumpAnimation(dir: Direction) {
    // Jelly Splash Effect
    // Squash against the wall we hit

    let scaleX = 1;
    let scaleY = 1;

    // Impact deformation
    // Hitting a vertical wall (UP/DOWN) -> Squash Y, Stretch X
    if (dir === Direction.UP || dir === Direction.DOWN) {
      scaleY = 0.6;
      scaleX = 1.4;
    }
    // Hitting a horizontal wall (LEFT/RIGHT) -> Squash X, Stretch Y
    else {
      scaleX = 0.6;
      scaleY = 1.4;
    }

    // Tween 1: Impact (Squash)
    this.tweens.add({
      targets: this.player,
      scaleX: scaleX,
      scaleY: scaleY,
      duration: 100,
      yoyo: true, // Go back to normal
      ease: 'Quad.easeOut',
      onComplete: () => {
        // Tween 2: Wiggle/Settle (Elastic recovery)
        this.tweens.add({
          targets: this.player,
          scaleX: 1,
          scaleY: 1,
          duration: 300,
          ease: 'Bounce.easeOut'
        });
      }
    });
  }

  private handleWin() {
    this.isPlaying = false;
    this.gameState.isComplete = true;
    this.gameState.endTime = Date.now();

    // Hide player
    this.player.setVisible(false);

    // Daily/archive keep their post-game route analysis.
    this.drawEndGameAnalysis();

    // Goal burst effect
    const particles = this.add.particles(this.goalSprite.x, this.goalSprite.y, undefined, {
      speed: { min: 50, max: 150 },
      scale: { start: 0.4, end: 0 },
      lifespan: 800,
      quantity: 20,
      emitting: false,
    });

    // Create particle texture
    const particleGraphics = this.add.graphics();
    particleGraphics.fillStyle(COLORS.GOAL_GLOW);
    particleGraphics.fillCircle(4, 4, 4);
    particleGraphics.generateTexture('particle', 8, 8);
    particleGraphics.destroy();

    // Emit state update so UI knows game is complete
    emitGameEvent('stateUpdate', { ...this.gameState });

    // Emit win event
    const winElapsedMs = Math.max(
      0,
      ((this.gameState.endTime ?? this.gameState.startTime) - this.gameState.startTime)
    );
    emitGameEvent('gameComplete', {
      moveCount: this.gameState.moveCount,
      timeMs: winElapsedMs + this.gameState.penaltyTimeMs,
      activeTimeMs: winElapsedMs,
      optimalMoves: this.puzzle.optimalMoves,
      failed: false,
      attempts: this.gameState.attempts,
      solutionPath: this.puzzle.solutionPath,
      mode: this.gameMode,
    });
  }

  public showDeadFigures(attempts: GameState['attempts'], onComplete?: () => void) {
    this.gameState.attempts = attempts || [];
    this.gameState.isComplete = true;
    this.player.setVisible(false);
    this.clearAnalysis();
    this.fadeOutHintOverlays(260);
    this.drawUserAttemptPaths(onComplete);
  }

  // Public method to show analysis (for revisit)
  public showAnalysis(attempts: GameState['attempts']) {
    this.gameState.attempts = attempts || [];
    this.gameState.isComplete = true;
    this.player.setVisible(false);
    this.drawEndGameAnalysis();
  }

  // Public method to force replay the analysis animation
  public replayAnalysis() {
    // Clear existing analysis and reset completed flag
    this.clearAnalysis();
    // Now draw fresh
    this.drawEndGameAnalysis();
  }


  // Public method to trigger a move from external (React) calls
  public movePlayer(dir: Direction) {
    this.handleMove(dir);
  }

  public canAcceptMoveInput() {
    return !(this.gameState.isPaused || this.isAnimating || this.gameState.isComplete || !this.isPlaying);
  }

  public startGame() {
    if (!this.isPlaying && !this.gameState.isComplete) {
      this.isPlaying = true;
      this.gameState.startTime = Date.now();
      emitGameEvent('stateUpdate', { ...this.gameState });
    }
  }

  public setPaused(paused: boolean) {
    if (paused === this.gameState.isPaused) return;

    if (paused) {
      this.pauseStartedAtMs = Date.now();
      this.gameState.isPaused = true;
      this.time.paused = true;
      this.tweens.pauseAll();
      emitGameEvent('stateUpdate', { ...this.gameState });
      return;
    }

    const now = Date.now();
    if (this.pauseStartedAtMs != null && this.gameState.startTime > 0 && !this.gameState.isComplete) {
      const delta = now - this.pauseStartedAtMs;
      this.gameState.startTime += delta;
    }
    this.pauseStartedAtMs = null;
    this.gameState.isPaused = false;
    this.time.paused = false;
    this.tweens.resumeAll();
    emitGameEvent('stateUpdate', { ...this.gameState });
  }

  public setHintsEnabled(enabled: boolean) {
    // Hints are disabled in Open Trail v1.
    if (this.gameMode === 'trail') {
      if (this.hintsEnabled) {
        this.hintsEnabled = false;
        if (this.tileGraphics) this.clearHintOverlays();
      }
      return;
    }
    if (this.hintsEnabled === enabled) return;
    this.hintsEnabled = enabled;

    if (!this.tileGraphics) return;

    if (this.hintsEnabled) {
      this.redrawHintOverlays();
    } else {
      this.clearHintOverlays();
    }
  }

  public setHintMode(mode: HintMode) {
    this.hintMode = mode;
  }

  // Set maximum lives (for dev tools, 3-5)
  public setMaxLives(count: number) {
    const clamped = Math.max(3, Math.min(5, count));
    if (this.maxLives === clamped) return;
    this.maxLives = clamped;
    // Update current lives to match new max if game hasn't started
    if (!this.isPlaying) {
      this.gameState.lives = this.maxLives;
    }
    emitGameEvent('stateUpdate', { ...this.gameState, maxLives: this.maxLives });
  }

  public getMaxLives(): number {
    return this.maxLives;
  }

  /**
   * Switch between Classic and Open Trail on the same board without remounting Phaser.
   * Only called from the start screen (no active run). Resets the board fresh.
   */
  public setGameMode(mode: GameMode) {
    const next: GameMode = mode === 'trail' ? 'trail' : 'classic';
    if (this.gameMode === next) return;
    this.gameMode = next;
    this.hintsEnabled = next === 'trail' ? false : HINTS_ENABLED;
    this.restart();
    if (next === 'trail') {
      // Ensure any previously drawn classic hint overlays are cleared.
      this.clearHintOverlays();
    }
  }

  // Public method to restart the puzzle
  public restart() {
    if (this.gameOverFlashTween) {
      this.gameOverFlashTween.stop();
      this.gameOverFlashTween = null;
    }
    this.flashOverlay?.setAlpha(0);
    this.clearAnalysis();
    this.clearHintOverlays();
    this.isPlaying = false;
    this.gameState = {
      playerPos: { ...this.puzzle.start },
      moveCount: 0,
      currentAttemptMoves: 0,
      currentAttemptCorrectMoves: 0,
      currentAttemptVisitedSolutionTiles: new Set<string>(),
      lives: this.maxLives,
      penaltyTimeMs: 0,
      isPaused: false,
      attempts: [],
      startTime: 0,
      endTime: null,
      isComplete: false,
      isSliding: false,
      moveHistory: [{ ...this.puzzle.start }],
    };
    this.pauseStartedAtMs = null;

    this.unlockedHintTiles = new Set();
    this.unlockedHintEdges = new Set();
    this.unlockedThisLifeTiles = new Set();
    this.unlockedThisLifeEdges = new Set();
    this.sequentialRevealIndex = 0;
    if (this.hintsEnabled) {
      this.redrawHintOverlays();
    }

    // Reset player position and visibility
    const px = this.offsetX + this.puzzle.start.x * TILE_SIZE + TILE_SIZE / 2;
    const py = this.offsetY + this.puzzle.start.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;

    this.player.setVisible(true);
    this.tweens.add({
      targets: this.player,
      x: px,
      y: py,
      duration: 300,
      ease: 'Quad.easeOut',
    });

    emitGameEvent('stateUpdate', { ...this.gameState });
  }

  private indexSolutionPath() {
    const path = this.puzzle.solutionPath;
    if (!path || path.length < 2) {
      this.solutionIndexByKey = null;
      this.solutionNextByKey = null;
      this.solutionPosByKey = null;
      return;
    }

    const indexByKey = new Map<string, number>();
    const nextByKey = new Map<string, string>();
    const posByKey = new Map<string, Position>();

    for (let i = 0; i < path.length; i++) {
      const key = positionKey(path[i]);
      indexByKey.set(key, i);
      posByKey.set(key, { ...path[i] });
      if (i + 1 < path.length) {
        const nextKey = positionKey(path[i + 1]);
        nextByKey.set(key, nextKey);
      }
    }

    this.solutionIndexByKey = indexByKey;
    this.solutionNextByKey = nextByKey;
    this.solutionPosByKey = posByKey;
  }

  private recordHintProgress(fromPos: Position, toPos: Position) {
    if (this.gameMode === 'trail') return;
    if (!this.solutionIndexByKey || !this.solutionNextByKey) return;
    if (this.gameState.isComplete) return;

    const startKey = positionKey(this.puzzle.start);
    const goalKey = positionKey(this.puzzle.goal);

    const fromKey = positionKey(fromPos);
    const toKey = positionKey(toPos);
    const edgeKey = `${fromKey}->${toKey}`;

    // 1) Track unique solution tiles visited (for scoring)
    const toIndex = this.solutionIndexByKey.get(toKey);
    if (toIndex !== undefined && toKey !== startKey && toKey !== goalKey) {
      if (!this.gameState.currentAttemptVisitedSolutionTiles.has(toKey)) {
        this.gameState.currentAttemptVisitedSolutionTiles.add(toKey);
        this.gameState.currentAttemptCorrectMoves = this.gameState.currentAttemptVisitedSolutionTiles.size;
      }
    }

    // Visual hint unlocking (discovery mode only; sequential mode reveals on life loss)
    if (this.hintsEnabled && this.hintMode === 'discovery') {
      // 2) Stopping on an optimal-path tile (landing positions only; not intermediate slide tiles)
      const toIndex = this.solutionIndexByKey.get(toKey);
      if (toIndex !== undefined && toKey !== startKey && toKey !== goalKey) {
        this.unlockedThisLifeTiles.add(toKey);
      }

      // 3) Making a move along the optimal path (consecutive step) - for hint unlocking
      const expectedNextKey = this.solutionNextByKey.get(fromKey);
      if (expectedNextKey === toKey && toKey !== goalKey) {
        this.unlockedThisLifeEdges.add(edgeKey);
        if (fromKey !== startKey && fromKey !== goalKey) this.unlockedThisLifeTiles.add(fromKey);
        if (toKey !== startKey && toKey !== goalKey) this.unlockedThisLifeTiles.add(toKey);
      }
    }
  }

  private mergeHintsForNextLife() {
    for (const key of this.unlockedThisLifeTiles) this.unlockedHintTiles.add(key);
    for (const key of this.unlockedThisLifeEdges) this.unlockedHintEdges.add(key);
    this.unlockedThisLifeTiles = new Set();
    this.unlockedThisLifeEdges = new Set();
  }

  private applyHintsForLifeLost() {
    if (this.hintMode === 'sequential') {
      this.revealNextSolutionStep();
    } else {
      this.mergeHintsForNextLife();
    }
  }

  /**
   * Sequential mode: reveal one more step of the solution path per life lost.
   * Unlocks the segment's edge (drawn with its intermediate slide tiles) and
   * its two stopping tiles, reusing the standard hint overlay rendering.
   */
  private revealNextSolutionStep() {
    const path = this.puzzle.solutionPath;
    if (!path || path.length < 2) return;

    const startKey = positionKey(this.puzzle.start);
    const goalKey = positionKey(this.puzzle.goal);
    const maxSegments = path.length - 1;
    if (this.sequentialRevealIndex >= maxSegments) return;

    const from = path[this.sequentialRevealIndex];
    const to = path[this.sequentialRevealIndex + 1];
    const fromKey = positionKey(from);
    const toKey = positionKey(to);

    this.unlockedHintEdges.add(`${fromKey}->${toKey}`);
    if (fromKey !== startKey && fromKey !== goalKey) this.unlockedHintTiles.add(fromKey);
    if (toKey !== startKey && toKey !== goalKey) this.unlockedHintTiles.add(toKey);
    this.sequentialRevealIndex++;
  }

  private createHintOverlays() {
    // Initial call - no hints exist yet, skip redraw
    // Hints only appear after losing a life, which calls redrawHintOverlays()
  }

  private clearFadingHintOverlays() {
    this.hintFadeTweens.forEach(t => t.stop());
    this.hintFadeTweens = [];
    this.fadingHintContainers.forEach(c => {
      if (c.scene) c.destroy();
    });
    this.fadingHintContainers = [];
  }

  private fadeOutHintOverlays(duration = 320) {
    this.clearFadingHintOverlays();

    this.hintTileTweens.forEach(t => t.stop());
    this.hintTileTweens = [];

    if (this.hintTileContainers.length === 0) return;

    const containers = this.hintTileContainers;
    this.hintTileContainers = [];
    this.fadingHintContainers = containers;

    const fadeTween = this.tweens.add({
      targets: containers,
      alpha: 0,
      duration,
      ease: 'Quad.easeOut',
      onComplete: () => {
        containers.forEach(c => {
          if (c.scene) c.destroy();
        });
        this.fadingHintContainers = this.fadingHintContainers.filter(c => !containers.includes(c));
        this.hintFadeTweens = this.hintFadeTweens.filter(t => t !== fadeTween);
      },
    });
    if (this.gameState.isPaused) {
      fadeTween.pause();
    }
    this.hintFadeTweens.push(fadeTween);
  }

  private clearHintOverlays() {
    this.clearFadingHintOverlays();
    this.hintTileTweens.forEach(t => t.stop());
    this.hintTileTweens = [];
    this.hintTileContainers.forEach(c => c.destroy());
    this.hintTileContainers = [];

  }

  private redrawHintOverlays() {
    // Hints are disabled in Open Trail v1.
    if (this.gameMode === 'trail') {
      this.clearHintOverlays();
      return;
    }
    // Clean up previous hint tile containers and tweens
    this.clearHintOverlays();

    if (!this.hintsEnabled) {
      this.clearHintOverlays();
      return;
    }

    // Skip redraw if no hints to show (avoids unnecessary tile redraw)
    if (this.unlockedHintTiles.size === 0 && this.unlockedHintEdges.size === 0) {
      return;
    }

    // Build set of intermediate path tiles
    const intermediateTiles = new Set<string>();

    if (this.solutionPosByKey) {
      for (const edgeKey of this.unlockedHintEdges) {
        const [fromKey, toKey] = edgeKey.split('->');
        const from = this.solutionPosByKey.get(fromKey);
        const to = this.solutionPosByKey.get(toKey);
        if (!from || !to) continue;

        // Walk from 'from' to 'to' and mark all intermediate tiles
        const dx = Math.sign(to.x - from.x);
        const dy = Math.sign(to.y - from.y);
        let cx = from.x + dx;
        let cy = from.y + dy;

        while (cx !== to.x || cy !== to.y) {
          intermediateTiles.add(positionKey({ x: cx, y: cy }));
          cx += dx;
          cy += dy;
        }
      }
    }

    // Collect hinted tiles to draw separately
    const hintedTileData: { x: number; y: number; tile: TileType; hintLevel: number }[] = [];

    for (let y = 0; y < this.puzzle.height; y++) {
      for (let x = 0; x < this.puzzle.width; x++) {
        const tile = this.puzzle.tiles[y][x];
        const key = positionKey({ x, y });

        // Determine hint level: 2 = stop tile, 1 = intermediate path, 0 = none
        let hintLevel = 0;
        if (this.unlockedHintTiles.has(key)) {
          hintLevel = 2;
        } else if (intermediateTiles.has(key)) {
          hintLevel = 1;
        }

        if (hintLevel > 0) {
          hintedTileData.push({ x, y, tile, hintLevel });
        }
      }
    }

    // Sort so intermediate tiles (hintLevel 1) are drawn first, stopping tiles (hintLevel 2) on top
    hintedTileData.sort((a, b) => a.hintLevel - b.hintLevel);

    // Create animated containers for hinted tiles
    for (const data of hintedTileData) {
      const px = this.offsetX + data.x * TILE_SIZE;
      const py = this.offsetY + data.y * TILE_SIZE;

      // Create a container at tile position
      const container = this.add.container(px + TILE_SIZE / 2, py + TILE_SIZE / 2);
      container.setDepth(1); // Above base tiles, below player/goal

      // Draw the hinted tile into a graphics object centered in container
      const g = this.add.graphics();
      this.drawHintedTileGraphics(g, data.tile, data.hintLevel);
      container.add(g);

      this.hintTileContainers.push(container);

      // Add subtle wiggle animation
      const wiggleAmount = data.hintLevel === 2 ? .6 : .5;
      const duration = data.hintLevel === 2 ? 135 : 110;
      const delay = Math.random() * 50; // Stagger animations

      const tween = this.tweens.add({
        targets: container,
        x: { from: container.x - wiggleAmount, to: container.x + wiggleAmount },
        duration,
        delay,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });

      this.hintTileTweens.push(tween);
    }
  }

  // Draw a hinted tile into a graphics object (centered at 0,0)
  private drawHintedTileGraphics(g: Phaser.GameObjects.Graphics, tile: TileType, hintLevel: number) {
    this.drawFlatTint(g, tile, hintLevel === 2 ? COLORS.HINT_TILE_FACE : COLORS.HINT_PATH_FACE);

  }

  // Show a specific attempt's path (for review mode)
  public showSingleAttemptPath(attemptIndex: number | null) {
    // Clear previous review overlay
    this.reviewTileTweens.forEach(t => t.stop());
    this.reviewTileTweens = [];
    this.reviewTileContainers.forEach(c => c.destroy());
    this.reviewTileContainers = [];

    4    // If clearing (null index) or invalid index, restore solution and stop here
    if (attemptIndex === null || attemptIndex < 0 || !this.gameState.attempts[attemptIndex]) {
      // Restore solution analysis visibility
      this.analysisObjects.forEach(obj => {
        if ('setAlpha' in obj && typeof obj.setAlpha === 'function') {
          obj.setAlpha(1);
        }
      });
      return;
    }

    // Hide solution analysis to show only the failed attempt
    this.analysisObjects.forEach(obj => {
      if ('setAlpha' in obj && typeof obj.setAlpha === 'function') {
        obj.setAlpha(0);
      }
    });

    const attempt = this.gameState.attempts[attemptIndex];
    const path = attempt.path;
    if (!path || path.length === 0) return;

    const s = TILE_SIZE / 32;

    // Identify tiles: stops vs intermediates
    const stopTiles = new Set<string>();
    const intermediateTiles = new Set<string>();
    const moveIndices = new Map<string, number>();

    // Mark stops
    path.forEach((p, i) => {
      const key = positionKey(p);
      stopTiles.add(key);
      if (!moveIndices.has(key)) {
        moveIndices.set(key, i);
      }
    });

    // Calculate intermediates between stops
    for (let i = 0; i < path.length - 1; i++) {
      const from = path[i];
      const to = path[i + 1];

      const dx = Math.sign(to.x - from.x);
      const dy = Math.sign(to.y - from.y);
      let cx = from.x + dx;
      let cy = from.y + dy;

      while (cx !== to.x || cy !== to.y) {
        const key = positionKey({ x: cx, y: cy });
        // Only mark as intermediate if it's not already a stop (though overlapping shouldn't happen in valid slides)
        if (!stopTiles.has(key)) {
          intermediateTiles.add(key);
        }
        cx += dx;
        cy += dy;
      }
    }

    // Prepare data for drawing
    const reviewTileData: { x: number; y: number; tile: TileType; level: number; moveNum?: number }[] = [];

    // We only need to draw tiles that are part of the path
    // Iterate over all map tiles to check matches
    for (let y = 0; y < this.puzzle.height; y++) {
      for (let x = 0; x < this.puzzle.width; x++) {
        const key = positionKey({ x, y });
        let level = 0;
        let moveNum = undefined;

        if (stopTiles.has(key)) {
          level = 2;
          moveNum = moveIndices.get(key);
        } else if (intermediateTiles.has(key)) {
          level = 1;
        }

        if (level > 0) {
          const tile = this.puzzle.tiles[y][x];
          reviewTileData.push({ x, y, tile, level, moveNum });
        }
      }
    }

    // Sort: level 1 first, then level 2
    reviewTileData.sort((a, b) => a.level - b.level);

    // Create containers
    for (const data of reviewTileData) {
      const px = this.offsetX + data.x * TILE_SIZE;
      const py = this.offsetY + data.y * TILE_SIZE;

      const container = this.add.container(px + TILE_SIZE / 2, py + TILE_SIZE / 2);
      container.setDepth(1.5); // Slightly above hints (1.0), below player

      const g = this.add.graphics();
      this.drawReviewTileGraphics(g, data.tile, data.level);
      container.add(g);

      // Add move number for stops (level 2)
      if (data.level === 2 && data.moveNum !== undefined && data.moveNum > 0) {
        const isGoal = data.x === this.puzzle.goal.x && data.y === this.puzzle.goal.y;
        if (!isGoal) {
          const numSprite = this.createNumberSprite(
            -TILE_SIZE / 2 + 5 * s,
            -TILE_SIZE / 2 + 5 * s - this.tileFaceLift,
            data.moveNum,
            'white',
            0,
            0
          );
          container.add(numSprite);
        }
      }

      this.reviewTileContainers.push(container);

      // Animation
      const wiggleAmount = data.level === 2 ? .6 : .5;
      const duration = data.level === 2 ? 135 : 110;
      const delay = Math.random() * 50;

      const tween = this.tweens.add({
        targets: container,
        x: { from: container.x - wiggleAmount, to: container.x + wiggleAmount },
        duration,
        delay,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
      this.reviewTileTweens.push(tween);
    }
  }

  // Same as drawHintedTileGraphics but with ATTEMPT colors
  private drawReviewTileGraphics(g: Phaser.GameObjects.Graphics, tile: TileType, level: number) {
    this.drawFlatTint(g, tile, level === 2 ? COLORS.ATTEMPT_TILE_FACE : COLORS.ATTEMPT_PATH_FACE);

  }

  // Get current game state in serializable format for localStorage persistence
  public getSerializableState(): {
    playerPos: Position;
    lives: number;
    currentAttemptMoves: number;
    currentAttemptCorrectMoves: number;
    currentAttemptVisitedSolutionTiles?: string[];
    moveCount: number;
    elapsedTimeMs: number;
    penaltyTimeMs: number;
    attempts: GameState['attempts'];
    moveHistory: Position[];
    isPlaying: boolean;
    isComplete: boolean;
    unlockedHintTiles?: string[];
    unlockedHintEdges?: string[];
    unlockedThisLifeTiles?: string[];
    unlockedThisLifeEdges?: string[];
    sequentialRevealIndex?: number;
  } {
    // Calculate elapsed time (frozen at current moment)
    const frozenNow = this.gameState.isPaused && this.pauseStartedAtMs != null ? this.pauseStartedAtMs : Date.now();
    const elapsedTimeMs = this.gameState.startTime > 0 ? frozenNow - this.gameState.startTime : 0;

    return {
      playerPos: { ...this.gameState.playerPos },
      lives: this.gameState.lives,
      currentAttemptMoves: this.gameState.currentAttemptMoves,
      currentAttemptCorrectMoves: this.gameState.currentAttemptCorrectMoves,
      currentAttemptVisitedSolutionTiles: this.gameState.currentAttemptVisitedSolutionTiles.size > 0 ? Array.from(this.gameState.currentAttemptVisitedSolutionTiles) : undefined,
      moveCount: this.gameState.moveCount,
      elapsedTimeMs,
      penaltyTimeMs: this.gameState.penaltyTimeMs,
      attempts: this.gameState.attempts.map(a => ({ ...a, path: [...a.path] })),
      moveHistory: [...this.gameState.moveHistory],
      isPlaying: this.isPlaying,
      isComplete: this.gameState.isComplete,
      unlockedHintTiles: this.unlockedHintTiles.size > 0 ? Array.from(this.unlockedHintTiles) : undefined,
      unlockedHintEdges: this.unlockedHintEdges.size > 0 ? Array.from(this.unlockedHintEdges) : undefined,
      unlockedThisLifeTiles: this.unlockedThisLifeTiles.size > 0 ? Array.from(this.unlockedThisLifeTiles) : undefined,
      unlockedThisLifeEdges: this.unlockedThisLifeEdges.size > 0 ? Array.from(this.unlockedThisLifeEdges) : undefined,
      sequentialRevealIndex: this.sequentialRevealIndex > 0 ? this.sequentialRevealIndex : undefined,
    };
  }

  // Restore game state from saved data (for resume after refresh)
  public restoreState(state: {
    playerPos: Position;
    lives: number;
    currentAttemptMoves: number;
    currentAttemptCorrectMoves: number;
    currentAttemptVisitedSolutionTiles?: string[];
    moveCount: number;
    elapsedTimeMs: number;
    penaltyTimeMs: number;
    attempts: GameState['attempts'];
    moveHistory: Position[];
    isPlaying: boolean;
    isComplete?: boolean;
    unlockedHintTiles?: string[];
    unlockedHintEdges?: string[];
    unlockedThisLifeTiles?: string[];
    unlockedThisLifeEdges?: string[];
    sequentialRevealIndex?: number;
  }) {
    // Restore game state
    this.gameState.playerPos = { ...state.playerPos };
    this.gameState.lives = state.lives;
    this.gameState.currentAttemptMoves = state.currentAttemptMoves;
    this.gameState.currentAttemptCorrectMoves = state.currentAttemptCorrectMoves;
    this.gameState.currentAttemptVisitedSolutionTiles = new Set(state.currentAttemptVisitedSolutionTiles ?? []);
    this.gameState.moveCount = state.moveCount;
    this.gameState.penaltyTimeMs = state.penaltyTimeMs;
    this.gameState.attempts = state.attempts.map(a => ({ ...a, path: [...a.path] }));
    this.gameState.moveHistory = [...state.moveHistory];

    // Restore start time calculated from saved elapsed time
    // This makes the timer continue from where it was
    if (state.isPlaying) {
      this.gameState.startTime = Date.now() - (state.elapsedTimeMs ?? 0);
    }
    this.gameState.isComplete = state.isComplete ?? false;
    this.gameState.isPaused = false;
    this.pauseStartedAtMs = null;

    // Restore hint state
    this.unlockedHintTiles = new Set(state.unlockedHintTiles ?? []);
    this.unlockedHintEdges = new Set(state.unlockedHintEdges ?? []);
    this.unlockedThisLifeTiles = new Set(state.unlockedThisLifeTiles ?? []);
    this.unlockedThisLifeEdges = new Set(state.unlockedThisLifeEdges ?? []);
    this.sequentialRevealIndex = state.sequentialRevealIndex ?? 0;
    // Redraw hint overlays if any hints were restored
    if (this.hintsEnabled && this.gameMode !== 'trail' && (state.unlockedHintTiles?.length || state.unlockedHintEdges?.length)) {
      this.redrawHintOverlays();
    }

    // Move player to restored position
    const px = this.offsetX + state.playerPos.x * TILE_SIZE + TILE_SIZE / 2;
    const py = this.offsetY + state.playerPos.y * TILE_SIZE + TILE_SIZE / 2 - this.tileFaceLift;
    this.player.setPosition(px, py);
    this.player.setVisible(true);

    // Set playing state
    this.isPlaying = state.isPlaying;

    // Emit state update for UI
    emitGameEvent('stateUpdate', { ...this.gameState });
  }

  private clearAnalysis() {
    this.clearFadingHintOverlays();

    // Cancel all scheduled timers (delayedCalls) for analysis animations
    this.analysisTimers.forEach(timer => timer.destroy());
    this.analysisTimers = [];

    // Stop all running tweens for analysis objects
    this.analysisTweens.forEach(tween => tween.stop());
    this.analysisTweens = [];

    // Destroy all analysis game objects
    this.analysisObjects.forEach(obj => obj.destroy());
    this.analysisObjects = [];

    // Reset flags so interrupted animations can be replayed
    this.analysisInProgress = false;
    this.analysisCompleted = false;
  }
}
