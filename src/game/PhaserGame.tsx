'use client';

import { useEffect, useRef, useCallback } from 'react';
import * as Phaser from 'phaser';
import { GameScene } from './GameScene';
import { PuzzleData, COLORS, Direction, HintMode, TILE_SIZE, GameMode } from './types';

export interface GameControls {
  restart: () => void;
  movePlayer: (dir: Direction) => void;
  canAcceptMoveInput: () => boolean;
  start: () => void;
  showAnalysis: (attempts: any[]) => void;
  showDeadFigures: (attempts: any[], onComplete?: () => void) => void;
  replayAnalysis: () => void;
  getSerializableState: () => ReturnType<GameScene['getSerializableState']> | null;
  restoreState: (state: Parameters<GameScene['restoreState']>[0]) => void;
  setHintsEnabled: (enabled: boolean) => void;
  setHintMode: (mode: HintMode) => void;
  setMaxLives: (count: number) => void;
  getMaxLives: () => number;
  setGameMode?: (mode: GameMode) => void;
  showSingleAttemptPath: (attemptIndex: number | null) => void;
  setPaused: (paused: boolean) => void;
}

interface PhaserGameProps {
  puzzle: PuzzleData;
  mode?: GameMode;
  viewportWidth?: number;
  viewportHeight?: number;
  onReady?: (controls: GameControls) => void;
}

export interface PhaserGameRef {
  restart: () => void;
  getScene: () => GameScene | null;
  movePlayer: (dir: Direction) => void;
  start: () => void;
}

export default function PhaserGame({ puzzle, mode = 'classic', viewportWidth, viewportHeight, onReady }: PhaserGameProps) {
  const gameContainerRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Phaser.Game | null>(null);
  const onReadyRef = useRef<PhaserGameProps['onReady']>(onReady);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  const baseWidth = viewportWidth ?? (puzzle.width * TILE_SIZE);
  const baseHeight = viewportHeight ?? (puzzle.height * TILE_SIZE);

  const getControls = useCallback((): GameControls => ({
    restart: () => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.restart();
    },
    movePlayer: (dir: Direction) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.movePlayer(dir);
    },
    canAcceptMoveInput: () => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      return scene?.canAcceptMoveInput() ?? false;
    },
    start: () => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.startGame();
    },
    showAnalysis: (attempts: any[]) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.showAnalysis(attempts);
    },
    showDeadFigures: (attempts: any[], onComplete?: () => void) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.showDeadFigures(attempts, onComplete);
    },
    replayAnalysis: () => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.replayAnalysis();
    },
    getSerializableState: () => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      return scene?.getSerializableState() ?? null;
    },
    restoreState: (state) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.restoreState(state);
    },
    setHintsEnabled: (enabled: boolean) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.setHintsEnabled(enabled);
    },
    setHintMode: (mode: HintMode) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.setHintMode(mode);
    },
    setMaxLives: (count: number) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.setMaxLives(count);
    },
    getMaxLives: () => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      return scene?.getMaxLives() ?? 3;
    },
    setGameMode: (mode: GameMode) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.setGameMode(mode);
    },
    showSingleAttemptPath: (attemptIndex: number | null) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.showSingleAttemptPath(attemptIndex);
    },
    setPaused: (paused: boolean) => {
      const scene = gameRef.current?.scene.getScene('GameScene') as GameScene;
      scene?.setPaused(paused);
    },
  }), []);


  useEffect(() => {
    if (!gameContainerRef.current) return;

    // Avoid duplicate initialization
    if (gameRef.current) {
      const game = gameRef.current;
      // Resize the canvas to fit larger puzzles before restarting
      if (game.scale.width !== baseWidth || game.scale.height !== baseHeight) {
        game.scale.resize(baseWidth, baseHeight);
        game.scale.refresh();
      }
      // If game already exists, just restart with new puzzle
      const existingScene = game.scene.getScene('GameScene') as GameScene;
      if (existingScene) {
        existingScene.scene.restart({ puzzle, mode });
      }
      return;
    }

    // Detect mobile devices for renderer selection
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent
    ) || window.innerWidth <= 768;

    const config: Phaser.Types.Core.GameConfig = {
      type: Phaser.CANVAS, // TEST: Force Canvas to debug WebGL performance issue
      parent: gameContainerRef.current,
      transparent: true, // Let CSS background show through for theme support
      audio: {
        noAudio: true,
      },
      scale: {
        mode: Phaser.Scale.NONE, // Don't auto-resize on viewport changes (allows browser zoom)
        width: baseWidth,
        height: baseHeight,
      },
      scene: [], // We'll add scene manually
      // Mobile-specific settings
      input: {
        touch: true,
        keyboard: {
          capture: [], // Don't capture any keys globally - let them propagate to DOM
        },
      },
      // High-Quality Rendering for Smooth Jelly Animations
      render: {
        pixelArt: false,
        antialias: true,
        roundPixels: false, // Enable sub-pixel positioning for smooth ease functions
      },
    };

    const game = new Phaser.Game(config);
    gameRef.current = game;

    // Add scene immediately after game creation, then start it
    game.scene.add('GameScene', GameScene, false);
    game.scene.start('GameScene', {
      puzzle,
      mode,
      onReady: () => {
        game.events.once(Phaser.Core.Events.POST_RENDER, () => {
          if (gameRef.current === game) game.canvas.dataset.mazleRendered = 'true';
        });
        if (gameRef.current === game) onReadyRef.current?.(getControls());
      },
    });

    return () => {
      if (gameRef.current) {
        gameRef.current.destroy(true);
        gameRef.current = null;
      }
    };
  }, [puzzle, mode, getControls, baseWidth, baseHeight]);

  return (
    <div
      ref={gameContainerRef}
      className="game-container"
      style={{
        width: '100%',
        height: '100%',
      }}
    />
  );
}
