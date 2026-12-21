import type * as Phaser from 'phaser';
import type { BumpDirection } from './animation';
import {
  PLAYER_MOTION,
  getBumpScale,
  getMoveStretch,
  getMoveTiming,
} from './animation';

export function animatePlayerPath(
  scene: Phaser.Scene,
  player: Phaser.GameObjects.Container,
  opts: { targetX: number; targetY: number; pathLength: number; onComplete: () => void }
) {
  const { targetX, targetY, pathLength, onComplete } = opts;
  const timing = getMoveTiming(pathLength);
  const stretch = getMoveStretch(targetX - player.x, targetY - player.y);
  const moveScaleX = stretch.scaleX;
  const moveScaleY = stretch.scaleY;

  // Apply stretch during the move (same spec as GameScene).
  scene.tweens.add({
    targets: player,
    scaleX: moveScaleX,
    scaleY: moveScaleY,
    duration: PLAYER_MOTION.stretchMs,
    ease: 'Quad.easeOut',
  });

  scene.tweens.add({
    targets: player,
    x: targetX,
    y: targetY,
    duration: timing.duration,
    ease: timing.isSliding ? 'Quad.out' : 'Back.out',
    onComplete: () => {
      // Impact: swap scales to squash against the wall.
      player.setScale(moveScaleY, moveScaleX);

      scene.tweens.add({
        targets: player,
        scaleX: 1,
        scaleY: 1,
        duration: PLAYER_MOTION.settleMs,
        ease: 'Elastic.out',
        easeParams: [...PLAYER_MOTION.settleEaseParams],
      });

      onComplete();
    },
  });
}

export function playBumpAnimation(
  scene: Phaser.Scene,
  player: Phaser.GameObjects.Container,
  dir: BumpDirection
) {
  const bump = getBumpScale(dir);

  scene.tweens.add({
    targets: player,
    scaleX: bump.scaleX,
    scaleY: bump.scaleY,
    duration: PLAYER_MOTION.bumpMs,
    yoyo: true,
    ease: 'Quad.easeOut',
    onComplete: () => {
      scene.tweens.add({
        targets: player,
        scaleX: 1,
        scaleY: 1,
        duration: PLAYER_MOTION.bumpSettleMs,
        ease: 'Bounce.easeOut',
      });
    },
  });
}
