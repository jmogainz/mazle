import type * as Phaser from 'phaser';
import { TILE_SIZE } from '@/game/types';
import { isSkinDisabled, getSkinById } from '@/lib/skins';
import {
  PENGUIN,
  characterColors,
  createOriginalCharacterCanvas,
  drawPlayerShadow,
  originalCharacterFrame,
} from './originalCharacter';

export type PlayerShape = 'cube' | 'cylinder' | 'pyramid';
export type PlayerCosmetics = { characterId: string; skinId: string };

export const DEFAULT_PLAYER_COSMETICS: PlayerCosmetics = {
  characterId: 'default',
  skinId: 'default',
};

export function normalizeCosmetics(
  prev: PlayerCosmetics,
  patch: { characterId?: string | null; skinId?: string | null }
): PlayerCosmetics {
  const characterId = typeof patch.characterId === 'string' ? patch.characterId : prev.characterId;
  const skinId = typeof patch.skinId === 'string' ? patch.skinId : prev.skinId;
  const resolvedSkinId = typeof skinId === 'string' && skinId.length > 0 ? skinId : 'default';
  return {
    characterId: typeof characterId === 'string' && characterId.length > 0 ? characterId : 'default',
    skinId: isSkinDisabled(resolvedSkinId) ? 'default' : resolvedSkinId,
  };
}

export function resolveCharacterShape(cosmetics: PlayerCosmetics): PlayerShape {
  const id = (cosmetics.characterId || 'default').toLowerCase();
  if (id === 'cylinder') return 'cylinder';
  if (id === 'pyramid') return 'pyramid';
  return 'cube';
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

export function resolvePlayerColors(cosmetics: PlayerCosmetics): { face: number; edge: number } {
  const skin = getSkinById(cosmetics.skinId);
  if (skin) return characterColors(skin);

  const hue = fnvHue(`${cosmetics.characterId}:${cosmetics.skinId}`);
  return {
    face: hslToPhaserColor(hue, 0.85, 0.60),
    edge: hslToPhaserColor(hue, 0.85, 0.40),
  };
}

export function drawPlayerGraphic(
  scene: Phaser.Scene,
  targetContainer: Phaser.GameObjects.Container,
  g: Phaser.GameObjects.Graphics,
  opts: {
    s: number;
    faceColor: number;
    edgeColor: number;
    shape: PlayerShape;
    dead: boolean;
    skinId: string;
  }
) {
  const { s, faceColor, edgeColor, shape, dead, skinId } = opts;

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

  drawPlayerShadow(g, s);
  if (skinId === 'obsidian' && scene.textures.exists('obsidian_char')) {
    const sprite = scene.add.image(0, 0, 'obsidian_char');
    sprite.setName('obsidian_sprite');
    sprite.setScale(s);
    targetContainer.add(sprite);
    return;
  }

  if (skinId === 'penguin' && scene.textures.exists('penguin_char')) {
    const sprite = scene.add.image(0, 0, 'penguin_char');
    sprite.setName('penguin_sprite');
    sprite.setScale(s * PENGUIN.scale);
    targetContainer.add(sprite);
    return;
  }

  if (shape === 'cube') {
    const key = `cube-${faceColor}-${edgeColor}-${dead}`;
    if (!scene.textures.exists(key)) scene.textures.addCanvas(key, createOriginalCharacterCanvas(faceColor, edgeColor, dead));
    const { width, height, y } = originalCharacterFrame(s);
    const cube = scene.add.image(0, y, key).setName('cube_sprite');
    cube.setDisplaySize(width, height);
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

export type PlayerVisual = {
  container: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Graphics;
  cosmetics: PlayerCosmetics;
};

export function redrawPlayerVisual(scene: Phaser.Scene, visual: PlayerVisual): void {
  if (!visual.body || !visual.body.scene) return;
  const s = TILE_SIZE / 32;
  const shape = resolveCharacterShape(visual.cosmetics);
  const { face, edge } = resolvePlayerColors(visual.cosmetics);
  drawPlayerGraphic(scene, visual.container, visual.body, {
    s,
    faceColor: face,
    edgeColor: edge,
    shape,
    dead: false,
    skinId: visual.cosmetics.skinId,
  });
}

export function updatePlayerVisual(
  scene: Phaser.Scene,
  visual: PlayerVisual,
  cosmetics: PlayerCosmetics
): void {
  visual.cosmetics = cosmetics;
  redrawPlayerVisual(scene, visual);
}

export function createPlayerVisual(
  scene: Phaser.Scene,
  x: number,
  y: number,
  cosmetics: PlayerCosmetics
): PlayerVisual {
  const container = scene.add.container(x, y);
  const body = scene.add.graphics();
  container.add(body);
  const visual: PlayerVisual = { container, body, cosmetics };
  redrawPlayerVisual(scene, visual);
  return visual;
}

export function preloadPlayerAssets(scene: Phaser.Scene): void {
  scene.load.svg('obsidian_char', '/assets/images/obsidian.svg', { width: 32, height: 32 });
  scene.load.svg('penguin_char', PENGUIN.src, { width: 32, height: 32 });
}
