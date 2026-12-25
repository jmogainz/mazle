import * as Phaser from 'phaser';

type VisibilityCapture = {
  type: string;
  listener: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
};

type PatchableGame = {
  start: (this: unknown, ...args: unknown[]) => unknown;
  isRunning: boolean;
  canvas: HTMLCanvasElement;
  destroy: (removeCanvas?: boolean, noReturn?: boolean) => void;
  loop: { blur?: () => void; focus?: () => void } | null;
  runDestroy?: () => void;
  scene?: unknown;
  renderer?: unknown;
};


function patchedAdd(
  original: typeof document.addEventListener,
  capture: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void
): typeof document.addEventListener {
  return function (
    this: Document,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) {
    capture(type, listener, options);
    return (original as unknown as (
      this: Document,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) => void).call(this, type, listener, options);
  } as typeof document.addEventListener;
}

/**
 * Phaser 3.90's VisibilityHandler overwrites window.onblur/onfocus and adds an
 * anonymous document visibilitychange listener that game.destroy(true) never
 * removes. This wrapper isolates all three for a short-lived Help game and
 * restores the main game's handlers/listeners on cleanup.
 */
export function createIsolatedHelpGame(config: Phaser.Types.Core.GameConfig) {
  // Prior handlers active before Help installs Phaser's VisibilityHandler.
  // For async start these are refreshed immediately before game.start() runs.
  let priorBlur = window.onblur;
  let priorFocus = window.onfocus;
  // Handlers Phaser actually installed for Help (captured after start/constructor).
  let helpBlur: Window['onblur'] = null;
  let helpFocus: Window['onfocus'] = null;
  let haveHelpHandlers = false;
  let visibility: VisibilityCapture | null = null;
  let cleanedUp = false;
  let started = false;

  const capture = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => {
    if (!visibility && type.includes('visibilitychange')) {
      visibility = { type, listener, options };
    }
  };

  const origAdd = document.addEventListener;
  let game: Phaser.Game;
  document.addEventListener = patchedAdd(origAdd, capture);
  try {
    game = new Phaser.Game(config);
  } finally {
    document.addEventListener = origAdd;
  }

  const restorePriorIfOwned = () => {
    if (!haveHelpHandlers) return;
    if (window.onblur === helpBlur) window.onblur = priorBlur;
    if (window.onfocus === helpFocus) window.onfocus = priorFocus;
  };

  const onHelpBlur = () => {
    if (!cleanedUp) game.loop?.blur();
  };
  const onHelpFocus = () => {
    if (!cleanedUp) game.loop?.focus();
  };

  let ownListenersAdded = false;
  const addOwnFocusListeners = () => {
    if (ownListenersAdded || cleanedUp) return;
    ownListenersAdded = true;
    window.addEventListener('blur', onHelpBlur);
    window.addEventListener('focus', onHelpFocus);
  };

  if (game.isRunning) {
    // Sync-start path: VisibilityHandler ran inside the constructor, using the
    // handlers captured just before construction as prior.
    helpBlur = window.onblur;
    helpFocus = window.onfocus;
    haveHelpHandlers = true;
    restorePriorIfOwned();
    started = true;
    addOwnFocusListeners();
  } else {
    const mutable = game as unknown as PatchableGame;
    const protoStart = mutable.start;
    let wrapped = false;
    mutable.start = function (this: unknown, ...args: unknown[]) {
      if (cleanedUp) return;
      if (wrapped) {
        return protoStart.apply(this, args);
      }
      wrapped = true;
      // Capture handlers active immediately before Help installs Phaser's
      // VisibilityHandler (main may have booted after Help construction).
      priorBlur = window.onblur;
      priorFocus = window.onfocus;
      const add = document.addEventListener;
      document.addEventListener = patchedAdd(add, capture);
      let result: unknown;
      try {
        result = protoStart.apply(this, args);
      } finally {
        document.addEventListener = add;
        helpBlur = window.onblur;
        helpFocus = window.onfocus;
        haveHelpHandlers = true;
        started = true;
        restorePriorIfOwned();
      }
      // Keep main's native Phaser handlers; give Help its own focus tracking.
      addOwnFocusListeners();
      return result;
    };
  }

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener('blur', onHelpBlur);
    window.removeEventListener('focus', onHelpFocus);
    if (visibility) {
      document.removeEventListener(visibility.type, visibility.listener, visibility.options);
      visibility = null;
    }
    // Restore only if Help's installed handlers still own window; if main
    // initialized/replaced them during Help's lifetime, leave main's alone.
    restorePriorIfOwned();

    const mutable = game as unknown as PatchableGame;
    const canvas = game.canvas;
    try {
      if ((!game.isRunning || !game.loop.running) && mutable.runDestroy && mutable.scene && mutable.renderer) {
        // destroy() normally runs on the next loop step; when the loop never
        // started (unmount before async start), run cleanup directly.
        game.destroy(true);
        mutable.runDestroy?.();
      } else {
        game.destroy(true);
      }
    } catch {
      // Best-effort teardown; never throw from an unmount path.
    }
    if (canvas?.parentNode) canvas.parentNode.removeChild(canvas);
  };

  return {
    game,
    cleanup,
    isStarted: () => started || game.isRunning,
  };
}
