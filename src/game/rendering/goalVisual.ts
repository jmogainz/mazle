import type * as Phaser from 'phaser';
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
): () => void {
  const timer = scene.time.addEvent({
    delay: 2400,
    loop: true,
    callback: () => {
      if (!shouldRun()) return;

      scene.tweens.add({
        targets: [face],
        angle: 360,
        duration: 1000,
        ease: 'Cubic.easeInOut',
        onComplete: () => {
          face.angle = 0;
        },
      });

      scene.tweens.add({
        targets: [face],
        scale: restScale * 1.15,
        duration: 500,
        yoyo: true,
        ease: 'Sine.easeInOut',
      });
    },
  });

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    timer.remove(false);
    scene.tweens.killTweensOf(face);
    face.angle = 0;
    face.setScale(restScale);
  };
}
