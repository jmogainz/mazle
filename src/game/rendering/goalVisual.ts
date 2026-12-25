import type * as Phaser from 'phaser';
import { WALL_DEPTH } from './shallowBoard';
import { createBeveledStarCanvas, GOAL_SIZE } from './beveledStar';

export function createGoalVisual(scene: Phaser.Scene, x: number, y: number) {
  const container = scene.add.container(x, y);
  container.setDepth(10); // Above hint tiles

  const textureKey = 'mazle-beveled-goal-v1';
  if (!scene.textures.exists(textureKey)) scene.textures.addCanvas(textureKey, createBeveledStarCanvas());
  const face = scene.add.image(0, 0, textureKey).setDisplaySize(GOAL_SIZE, GOAL_SIZE);
  container.add(face);

  return { container, face, restScale: face.scaleX };
}

export function startGoalIdle(
  scene: Phaser.Scene,
  face: Phaser.GameObjects.Image,
  restScale: number,
  shouldRun: () => boolean = () => true
) {
  const timer = scene.time.addEvent({
    delay: 2400,
    loop: true,
    callback: () => {
      if (!shouldRun() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

      spinGoal(scene, face, restScale, 1.15, 1000);
    },
  });

  const reset = () => {
    scene.tweens.killTweensOf(face);
    face.angle = 0;
    face.setScale(restScale);
  };
  return {
    reset,
    stop() {
      timer.remove(false);
      reset();
    },
  };
}

/** Share the star's spin and pulse between its idle loop and the last slide. */
function spinGoal(
  scene: Phaser.Scene,
  target: Phaser.GameObjects.Image | Phaser.GameObjects.Container,
  restScale: number,
  peak: number,
  duration: number,
  onComplete?: () => void
) {
  scene.tweens.add({
    targets: target, angle: 360, duration, ease: 'Cubic.easeInOut',
    onComplete: () => {
      target.angle = 0;
      onComplete?.();
    },
  });
  scene.tweens.add({
    targets: target, scale: restScale * peak, duration: duration / 2,
    yoyo: true, ease: 'Sine.easeInOut',
  });
}

/** Finish on the star and open the result as soon as it settles. */
export function playGoalFinish(scene: Phaser.Scene, star: Phaser.GameObjects.Container, onComplete?: () => void) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    onComplete?.();
    return;
  }

  const restingDepth = star.depth;
  star.setDepth(WALL_DEPTH + 1);
  const rays = scene.add.graphics().setPosition(star.x, star.y).setDepth(star.depth + 1);
  rays.lineStyle(GOAL_SIZE * 0.1, 0xffbf29, 1);
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const x = Math.cos(angle) * GOAL_SIZE;
    const y = Math.sin(angle) * GOAL_SIZE;
    rays.lineBetween(x * 0.75, y * 0.75, x * 1.1, y * 1.1);
  }
  scene.tweens.add({
    targets: rays, scale: 1.8, alpha: 0, duration: 460, ease: 'Quad.easeOut',
    onComplete: () => rays.destroy(),
  });
  spinGoal(scene, star, 1, 1.75, 560, () => {
    star.setDepth(restingDepth);
    onComplete?.();
  });

  return () => {
    scene.tweens.killTweensOf(star);
    star.setDepth(restingDepth).setAngle(0).setScale(1);
    if (rays.scene) {
      scene.tweens.killTweensOf(rays);
      rays.destroy();
    }
  };
}
