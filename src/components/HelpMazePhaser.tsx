'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as Phaser from 'phaser';
import { lessonPuzzle } from './helpContent';
import {
  FLOOR_ARIA_LABEL,
  type HelpMazePhaserProps,
} from './helpMazeTypes';
import { HelpScene } from '@/game/help/HelpScene';
import { createIsolatedHelpGame } from '@/game/help/helpGame';
import { TILE_SIZE } from '@/game/types';
import styles from './HelpMaze.module.css';

export const HELP_BOOT_WATCHDOG_MS = 4000;

const BOARD_WIDTH = lessonPuzzle.width * TILE_SIZE;
const BOARD_HEIGHT = lessonPuzzle.height * TILE_SIZE;

function setupCanvas(canvas: HTMLCanvasElement | null | undefined) {
  if (!canvas) return;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.tabIndex = -1;
  canvas.style.clipPath = 'none';
  canvas.style.pointerEvents = 'none';
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = 'auto';
}

export default function HelpMazePhaser({
  position,
  motion,
  respawnKey,
  skinId,
  active,
  solved,
  onReady,
  onMotionStart,
  onMoveLand,
  onError,
}: HelpMazePhaserProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Phaser.Game | null>(null);

  const skinIdRef = useRef(skinId);
  skinIdRef.current = skinId;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onMotionStartRef = useRef(onMotionStart);
  onMotionStartRef.current = onMotionStart;
  const onMoveLandRef = useRef(onMoveLand);
  onMoveLandRef.current = onMoveLand;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [sceneReady, setSceneReady] = useState(false);
  const activatedRef = useRef(false);
  const processedMotionIdRef = useRef<number | null>(null);
  const processedRespawnKeyRef = useRef(respawnKey);

  const getScene = useCallback((): HelpScene | null => {
    const game = gameRef.current;
    if (!game) return null;
    try {
      return (game.scene.getScene('HelpScene') as HelpScene | null) ?? null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let destroyed = false;
    let readySent = false;
    let errorSent = false;
    let sceneCreated = false;
    let cleanupDone = false;
    let watchdogId: number | null = null;
    let postRenderEvent: (() => void) | null = null;
    let isolated: ReturnType<typeof createIsolatedHelpGame> | null = null;

    const clearWatchdog = () => {
      if (watchdogId !== null) {
        window.clearTimeout(watchdogId);
        watchdogId = null;
      }
    };

    const fail = () => {
      if (destroyed || errorSent) return;
      errorSent = true;
      clearWatchdog();
      onErrorRef.current?.();
    };

    const cleanup = () => {
      if (cleanupDone) return;
      cleanupDone = true;
      destroyed = true;
      clearWatchdog();
      const game = isolated?.game;
      if (game && postRenderEvent) {
        game.events.off(Phaser.Core.Events.POST_RENDER, postRenderEvent);
      }
      postRenderEvent = null;
      if (game) {
        try {
          (game.scene.getScene('HelpScene') as HelpScene | undefined)?.dispose?.();
        } catch {
          // Scene may not have been created.
        }
      }
      try {
        isolated?.cleanup();
      } catch {
        // Best-effort teardown.
      }
      isolated = null;
      if (gameRef.current === game) gameRef.current = null;
    };

    watchdogId = window.setTimeout(() => fail(), HELP_BOOT_WATCHDOG_MS);

    const config: Phaser.Types.Core.GameConfig = {
      type: Phaser.CANVAS,
      parent: host,
      width: BOARD_WIDTH,
      height: BOARD_HEIGHT,
      transparent: true,
      banner: false,
      autoFocus: false,
      audio: { noAudio: true },
      scale: { mode: Phaser.Scale.NONE, width: BOARD_WIDTH, height: BOARD_HEIGHT },
      render: { pixelArt: false, antialias: true, roundPixels: false },
      input: { keyboard: false, mouse: false, touch: false, gamepad: false },
      scene: [],
    };

    try {
      isolated = createIsolatedHelpGame(config);
      const { game } = isolated;
      gameRef.current = game;
      if (game.canvas) {
        setupCanvas(game.canvas);
      } else {
        game.events.once(Phaser.Core.Events.BOOT, () => {
          if (!destroyed) setupCanvas(game.canvas);
        });
      }

      const onSceneReady = () => {
        if (destroyed || readySent || sceneCreated) return;
        sceneCreated = true;
        postRenderEvent = () => {
          if (destroyed || readySent || errorSent) return;
          readySent = true;
          clearWatchdog();
          if (postRenderEvent) {
            game.events.off(Phaser.Core.Events.POST_RENDER, postRenderEvent);
            postRenderEvent = null;
          }
          setSceneReady(true);
          onReadyRef.current?.();
        };
        game.events.once(Phaser.Core.Events.POST_RENDER, postRenderEvent);
      };

      game.scene.add('HelpScene', HelpScene, false);
      game.scene.start('HelpScene', {
        puzzle: lessonPuzzle,
        skinId: skinIdRef.current,
        onReady: onSceneReady,
        onError: fail,
      });
    } catch {
      fail();
    }

    return cleanup;
  }, []);

  /** Keep the first rendered frame without running a second game loop behind the daily. */
  useLayoutEffect(() => {
    const loop = gameRef.current?.loop;
    if (!sceneReady || !loop) return;
    if (!active) loop.sleep();
    else if (!loop.running) {
      loop.resetDelta();
      loop.wake();
    }
  }, [sceneReady, active]);

  // Sync state without animation while the renderer is not active yet.
  useEffect(() => {
    if (!sceneReady || active) return;
    const scene = getScene();
    if (!scene) return;
    scene.syncInactive({
      position: motion?.kind === 'slide' ? motion.from : position,
      solved,
    });
  }, [sceneReady, active, position, solved, motion, getScene]);

  // Activation: place resting state first, then allow the motion effect below
  // to play any pending motion from its origin.
  useEffect(() => {
    if (!sceneReady || !active) return;
    const scene = getScene();
    if (!scene) return;
    if (!activatedRef.current) {
      activatedRef.current = true;
      processedRespawnKeyRef.current = respawnKey;
      scene.syncInactive({
        position: motion?.kind === 'slide' ? motion.from : position,
        solved,
      });
    }
  }, [sceneReady, active, motion, position, solved, respawnKey, getScene]);

  useEffect(() => {
    if (!sceneReady) return;
    getScene()?.setSolved(solved);
  }, [sceneReady, solved, getScene]);

  useEffect(() => {
    if (!sceneReady) return;
    getScene()?.setSkin(skinId);
  }, [sceneReady, skinId, getScene]);

  useEffect(() => {
    if (!sceneReady) return;
    if (!active) {
      processedRespawnKeyRef.current = respawnKey;
      return;
    }
    if (respawnKey === processedRespawnKeyRef.current) return;
    processedRespawnKeyRef.current = respawnKey;
    getScene()?.respawn(position);
  }, [sceneReady, active, respawnKey, position, getScene]);

  useEffect(() => {
    if (!sceneReady || !active || !motion) return;
    const scene = getScene();
    if (!scene) return;
    if (processedMotionIdRef.current === motion.id) return;
    processedMotionIdRef.current = motion.id;
    if (motion.kind === 'slide') {
      scene.playSlide(
        motion,
        () => onMoveLandRef.current?.(motion.id),
        () => onMotionStartRef.current?.(motion.id)
      );
    } else {
      scene.playBump(motion.direction, () => onMotionStartRef.current?.(motion.id));
    }
  }, [sceneReady, active, motion, getScene]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      if (!sceneReady) return;
      getScene()?.setReducedMotion(media.matches);
    };
    apply();
    const onChange = () => apply();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }, [sceneReady, getScene]);

  return (
    <div
      ref={hostRef}
      className={styles.host}
      role={active ? 'img' : undefined}
      aria-label={active ? FLOOR_ARIA_LABEL : undefined}
      aria-hidden={active ? undefined : true}
    />
  );
}
