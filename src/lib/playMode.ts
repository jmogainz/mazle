import type { GameMode } from '../game/types';

/**
 * Hidden internal play-mode plumbing for the devboard.
 *
 * Production players always get the default internal mode (classic). Only
 * dev/dev-test builds may switch to the internal Open Trail mode, and that choice
 * is kept in sessionStorage (per-tab, cleared when the tab closes) so it can
 * never leak into production or survive as a user preference.
 */

/** Dev-only, session-scoped storage key for the internal mode switch. */
export const DEV_PLAY_MODE_STORAGE_KEY = 'mazle_dev_play_mode_v1';

/** Legacy user-facing preference from the experimental selector; cleanup only. */
export const LEGACY_PLAY_MODE_STORAGE_KEY = 'mazle_play_mode';

/** Pure env check — unit-testable without process.env mutation. Explicit `undefined` means "unset" (false), never "read process.env". */
export function isDevPlayModeEnv(env: string | undefined): boolean {
  return env === 'dev' || env === 'dev-test';
}

/** Build-time: only dev/dev-test builds can ever leave the default mode. */
export const IS_DEV_PLAY_MODE_ENV = isDevPlayModeEnv(process.env.NEXT_PUBLIC_ENV);

export interface ResolveInitialPlayModeInput {
  /** True only for dev/dev-test builds. */
  isDevEnv: boolean;
  /** sessionStorage value for DEV_PLAY_MODE_STORAGE_KEY (never localStorage). */
  devStoredMode: string | null;
}

/**
 * Pure resolver. Production ignores all storage and always returns 'classic'.
 * Dev restores only an explicit 'trail' session value; anything else is the
 * default 'classic'.
 */
export function resolveInitialPlayMode(input: ResolveInitialPlayModeInput): GameMode {
  if (!input.isDevEnv) return 'classic';
  return input.devStoredMode === 'trail' ? 'trail' : 'classic';
}

/** Read the dev-session override. Production / SSR always returns 'classic'. */
export function readDevPlayMode(): GameMode {
  if (typeof window === 'undefined' || !IS_DEV_PLAY_MODE_ENV) return 'classic';
  try {
    return resolveInitialPlayMode({
      isDevEnv: true,
      devStoredMode: window.sessionStorage.getItem(DEV_PLAY_MODE_STORAGE_KEY),
    });
  } catch {
    // Private mode / blocked storage: fail closed to the default mode.
    return 'classic';
  }
}

/** Persist the dev-session override (dev/dev-test builds only). */
export function writeDevPlayMode(mode: GameMode): void {
  if (typeof window === 'undefined' || !IS_DEV_PLAY_MODE_ENV) return;
  try {
    window.sessionStorage.setItem(
      DEV_PLAY_MODE_STORAGE_KEY,
      mode === 'trail' ? 'trail' : 'classic'
    );
  } catch {
    // ignore private-mode storage failures
  }
}

export interface LegacyCleanupStorage {
  removeItem(key: string): void;
}

/**
 * Pure cleanup helper: remove only the legacy preference key from a storage
 * implementation. Never reads or writes any other key.
 */
export function clearLegacyPlayModePreferenceInStorage(
  storage: LegacyCleanupStorage | null | undefined
): void {
  if (!storage) return;
  try {
    storage.removeItem(LEGACY_PLAY_MODE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** Remove the old user-facing preference. Safe to call in every env. */
export function clearLegacyPlayModePreference(): void {
  if (typeof window === 'undefined') return;
  try {
    clearLegacyPlayModePreferenceInStorage(window.localStorage);
  } catch {
    // ignore
  }
}
