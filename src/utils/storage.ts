import { PlayerStats, DailyStats, FirstScoreSnapshot, PuzzleData, TileType, Position, GameMode, TrailResult, TrailLeaderboardRanks } from '@/game/types';
import { addDays } from '@/lib/date';
import { getPuzzleNumberFromNyDateString, LAUNCH_DATE_NY } from '@/game/puzzleGenerator';
import { DEFAULT_LIVES, RECENT_PUZZLE_DAYS } from '@/constants/game';

const STATS_KEY = 'mazle_stats';
const DAILY_KEY = 'mazle_daily';
const TRAIL_DAILY_KEY = 'mazle_trail_daily_v1';
const PUZZLE_CACHE_KEY = 'mazle_puzzle_cache_v1';
const IN_PROGRESS_KEY = 'mazle_in_progress_v1';
const TRAIL_IN_PROGRESS_KEY = 'mazle_trail_in_progress_v1';
const DEV_STATS_SEEDED_KEY = 'mazle_dev_seeded_stats_v1';
const GUEST_NAME_KEY = 'mazle_guest_display_name_v1';
const STORAGE_SCOPE_KEY = 'mazle_storage_scope_v1';
const STORAGE_SCOPE_CHANGED_EVENT = 'mazle_storage_scope_changed_v1';
const RECENT_PUZZLES_KEY = 'mazle_recent_puzzles_v1';
const ARCHIVE_VIEW_MODE_SCOPED_KEY = 'mazle_archive_view_mode_v2';
const LEGACY_ARCHIVE_VIEW_MODE_KEY = 'mazle_archive_view_mode_v1';
const DEFAULT_SCOPE = 'guest';

export type StorageScope = string;

export function normalizeGameMode(mode: unknown): GameMode {
  return mode === 'trail' ? 'trail' : 'classic';
}

function entryMode(entry: { mode?: GameMode } | null | undefined): GameMode {
  return entry?.mode === 'trail' ? 'trail' : 'classic';
}

function historyEntryKey(entry: { date: string; mode?: GameMode }): string {
  return `${entry.date}|${entryMode(entry)}`;
}

function resolveScope(scope?: StorageScope): StorageScope {
  if (scope && typeof scope === 'string') return scope;
  if (typeof window === 'undefined') return DEFAULT_SCOPE;
  try {
    const stored = localStorage.getItem(STORAGE_SCOPE_KEY);
    if (stored && typeof stored === 'string') return stored;
  } catch {
    // ignore
  }
  return DEFAULT_SCOPE;
}

function scopedKey(base: string, scope?: StorageScope): string {
  return `${base}:${resolveScope(scope)}`;
}

function readRaw(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function removeRaw(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function getGuestDisplayName(): string | null {
  const raw = readRaw(GUEST_NAME_KEY);
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function setGuestDisplayName(name: string | null): void {
  if (typeof window === 'undefined') return;
  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    removeRaw(GUEST_NAME_KEY);
    return;
  }
  writeRaw(GUEST_NAME_KEY, name.trim());
}

function readScopedJson<T>(base: string, scope?: StorageScope): T | null {
  if (typeof window === 'undefined') return null;
  const resolved = resolveScope(scope);
  const key = scopedKey(base, resolved);
  const raw = readRaw(key);
  if (raw) {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  // Legacy fallback only for guest scope
  if (resolved !== DEFAULT_SCOPE) return null;
  const legacyRaw = readRaw(base);
  if (!legacyRaw) return null;
  try {
    const parsed = JSON.parse(legacyRaw) as T;
    writeRaw(key, legacyRaw);
    removeRaw(base);
    return parsed;
  } catch {
    return null;
  }
}

function writeScopedJson(base: string, value: unknown, scope?: StorageScope): void {
  if (typeof window === 'undefined') return;
  const key = scopedKey(base, scope);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function removeScoped(base: string, scope?: StorageScope): void {
  removeRaw(scopedKey(base, scope));
}

export function getStorageScope(): StorageScope {
  return resolveScope();
}

export function setStorageScope(scope: StorageScope): void {
  if (typeof window === 'undefined') return;
  const next = scope || DEFAULT_SCOPE;
  let prev: string | null = null;
  try {
    prev = localStorage.getItem(STORAGE_SCOPE_KEY);
  } catch {
    prev = null;
  }
  if (prev === next) return;
  try {
    localStorage.setItem(STORAGE_SCOPE_KEY, next);
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new Event(STORAGE_SCOPE_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

export function onStorageScopeChanged(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler);
  return () => window.removeEventListener(STORAGE_SCOPE_CHANGED_EVENT, handler);
}

function isValidNyDateString(value: string | null): value is string {
  if (!value) return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function getRecentPuzzlePlays(scope?: StorageScope): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = readScopedJson<string[]>(RECENT_PUZZLES_KEY, scope);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter((date) => typeof date === 'string' && isValidNyDateString(date));
    const unique = Array.from(new Set(cleaned));
    if (unique.length !== parsed.length) {
      writeScopedJson(RECENT_PUZZLES_KEY, unique, scope);
    }
    return unique;
  } catch {
    return [];
  }
}

export function markRecentPuzzlePlayed(date: string, scope?: StorageScope): void {
  if (typeof window === 'undefined') return;
  if (!isValidNyDateString(date)) return;
  try {
    const existing = getRecentPuzzlePlays(scope);
    if (existing.includes(date)) return;
    const next = [...existing, date].slice(-2000);
    writeScopedJson(RECENT_PUZZLES_KEY, next, scope);
  } catch {
    // ignore
  }
}

// In-progress game state for resume after refresh
export interface InProgressState {
  date: string;                    // For validating same-day (or recent puzzle date)
  seed: string;                    // For validating same puzzle
  playerPos: Position;
  lives: number;
  currentAttemptMoves: number;
  currentAttemptCorrectMoves: number;
  moveCount: number;
  elapsedTimeMs: number;           // Frozen time at save
  penaltyTimeMs: number;
  attempts: {
    moveCount: number;
    correctMoves: number;
    path: Position[];
    failedAt?: Position;
    deviationIndex?: number;
  }[];
  moveHistory: Position[];
  boulderPositions?: string[];     // Legacy field for backward compatibility
  isPlaying: boolean;
  // Hint state
  unlockedHintTiles?: string[];
  unlockedHintEdges?: string[];
  // Per-life hint progress (used to merge into unlockedHint* on life loss)
  unlockedThisLifeTiles?: string[];
  unlockedThisLifeEdges?: string[];
  // Recent puzzle support
  isRecent?: boolean;              // True if this is a recent puzzle (not today's daily)
}


// Get default player stats
function getDefaultStats(): PlayerStats {
  return {
    currentStreak: 0,
    maxStreak: 0,
    totalGamesPlayed: 0,
    totalGamesWon: 0,
    lastPlayedDate: null,
    history: [],
  };
}

function isUiDevEnv(): boolean {
  return process.env.NEXT_PUBLIC_ENV === 'dev' || process.env.NEXT_PUBLIC_ENV === 'dev-test';
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function devRandomInt(min: number, max: number): number {
  return clampInt(min + Math.random() * (max - min + 1), min, max);
}

function seedDevStatsIfNeeded(scope?: StorageScope, provider?: string | null): void {
  // Dev stats seeding is disabled; use server-side dev seeding for Apple accounts instead.
  void scope;
  void provider;
}

function readRawPlayerStats(scope?: StorageScope, provider?: string | null): PlayerStats {
  if (typeof window === 'undefined') return getDefaultStats();

  seedDevStatsIfNeeded(scope, provider);

  try {
    const parsed = readScopedJson<PlayerStats>(STATS_KEY, scope);
    if (parsed) {
      if (!parsed || typeof parsed !== 'object') return getDefaultStats();
      if (!Array.isArray(parsed.history)) {
        const next: PlayerStats = { ...getDefaultStats(), ...parsed, history: [] };
        savePlayerStats(next, scope);
        return next;
      }

      // Sanitize legacy entries that stored full attempt paths in history (can get large).
      // Keep the daily result fields, but drop attempts payloads (keep attemptsUsed count).
      let changed = false;
      const sanitizedHistory: DailyStats[] = [];
      for (const raw of parsed.history) {
        if (!raw || typeof raw !== 'object') continue;
        const entry = raw as DailyStats & { attempts?: unknown[] };
        const { attempts, ...rest } = entry as any;
        // Compute attemptsUsed from attempts array if not already set (classic legacy only)
        if (rest.attemptsUsed === undefined && Array.isArray(attempts) && rest.mode !== 'trail') {
          rest.attemptsUsed = Math.min(DEFAULT_LIVES, Math.max(1, attempts.length + 1));
          changed = true;
        }
        if (attempts != null) changed = true;
        if (rest.mode !== 'classic' && rest.mode !== 'trail') {
          rest.mode = 'classic';
          changed = true;
        }
        sanitizedHistory.push(rest as DailyStats);
      }

      if (changed) {
        const next: PlayerStats = { ...parsed, history: sanitizedHistory };
        savePlayerStats(next, scope);
        return next;
      }

      return parsed;
    }
  } catch {
    console.error('Failed to load stats');
  }

  return getDefaultStats();
}

// Get player stats from localStorage, scoped to one internal mode.
// Legacy entries without a mode tag count as classic.
export function getPlayerStats(scope?: StorageScope, provider?: string | null, mode: GameMode = 'classic'): PlayerStats {
  if (typeof window === 'undefined') return getDefaultStats();
  const raw = readRawPlayerStats(scope, provider);
  const activeMode = normalizeGameMode(mode);
  const history = raw.history.filter((entry) => entryMode(entry) === activeMode);
  return recomputeStatsFromHistory(history);
}

// Get unfiltered stats (all modes) for cross-mode adoption/merge operations.
export function getAllPlayerStats(scope?: StorageScope, provider?: string | null): PlayerStats {
  if (typeof window === 'undefined') return getDefaultStats();
  const raw = readRawPlayerStats(scope, provider);
  return recomputeStatsFromHistory(raw.history);
}

// Save player stats to localStorage
export function savePlayerStats(stats: PlayerStats, scope?: StorageScope): void {
  if (typeof window === 'undefined') return;

  try {
    writeScopedJson(STATS_KEY, stats, scope);
  } catch {
    console.error('Failed to save stats');
  }
}

// Get today's date string in New York timezone
// This ensures daily puzzle tracking matches the puzzle rollover time
function getTodayString(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

function isRecentPuzzleDateValid(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  if (date < LAUNCH_DATE_NY) return false;
  const today = getTodayString();
  if (date >= today) return false;
  const recentStart = addDays(today, -RECENT_PUZZLE_DAYS);
  return date >= recentStart;
}

function sortByDateAsc<T extends { date: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function recomputeStatsFromHistory(history: DailyStats[]): PlayerStats {
  const sorted = sortByDateAsc(history);
  const totalGamesPlayed = sorted.length;
  const totalGamesWon = sorted.filter((h) => h.completed).length;
  const daily = sorted.filter((h) => !h.isRecent);
  const lastPlayedDate = daily.length > 0 ? daily[daily.length - 1]!.date : null;

  // Max streak over all time (played days).
  let maxStreak = 0;
  let currentRun = 0;
  let prevPlayedDate: string | null = null;
  for (const entry of daily) {
    if (prevPlayedDate && entry.date === addDays(prevPlayedDate, 1)) {
      currentRun += 1;
    } else {
      currentRun = 1;
    }
    prevPlayedDate = entry.date;
    maxStreak = Math.max(maxStreak, currentRun);
  }

  // Current streak (played days), only if last played is today or yesterday.
  const today = getTodayString();
  const yesterday = addDays(today, -1);
  let currentStreak = 0;
  if (lastPlayedDate === today || lastPlayedDate === yesterday) {
    // Walk backwards in date order and count consecutive plays.
    const desc = [...daily].reverse();
    for (let i = 0; i < desc.length; i += 1) {
      const row = desc[i]!;
      if (i === 0) {
        currentStreak = 1;
        continue;
      }
      const prev = desc[i - 1]!;
      if (row.date !== addDays(prev.date, -1)) break;
      currentStreak += 1;
    }
  }

  return {
    currentStreak,
    maxStreak,
    totalGamesPlayed,
    totalGamesWon,
    lastPlayedDate,
    history: sorted,
  };
}

export function mergePlayerStats(primary: PlayerStats, secondary: PlayerStats): PlayerStats {
  const mergedByKey = new Map<string, DailyStats>();
  for (const entry of secondary.history) {
    if (!entry?.date) continue;
    const tagged: DailyStats = { ...entry, mode: entryMode(entry) };
    mergedByKey.set(historyEntryKey(tagged), tagged);
  }
  for (const entry of primary.history) {
    if (!entry?.date) continue;
    const tagged: DailyStats = { ...entry, mode: entryMode(entry) };
    mergedByKey.set(historyEntryKey(tagged), tagged);
  }
  let merged = Array.from(mergedByKey.values()).sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return entryMode(a) < entryMode(b) ? -1 : entryMode(a) > entryMode(b) ? 1 : 0;
  });
  if (merged.length > 2000) {
    merged = merged.slice(-2000);
  }
  return recomputeStatsFromHistory(merged);
}

function upsertHistoryEntry(entry: DailyStats, scope?: StorageScope): void {
  try {
    const raw = readRawPlayerStats(scope);
    const tagged: DailyStats = { ...entry, mode: entryMode(entry) };
    const key = historyEntryKey(tagged);
    let history = raw.history.filter((h) => historyEntryKey(h) !== key);
    history.push(tagged);
    history.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return entryMode(a) < entryMode(b) ? -1 : entryMode(a) > entryMode(b) ? 1 : 0;
    });
    if (history.length > 2000) history = history.slice(-2000);
    savePlayerStats(recomputeStatsFromHistory(history), scope);
  } catch {
    // ignore
  }
}

function normalizeTrailResult(raw: (TrailResult & { timeMs?: number; optimalMoves?: number }) | null): TrailResult | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return null;
  const rawActiveTime = (raw as any).activeTimeMs ?? (raw as any).timeMs;
  if (typeof raw.moveCount !== 'number' || !Number.isFinite(raw.moveCount)) return null;
  const rawPar = (raw as any).par ?? (raw as any).optimalMoves;
  if (typeof rawPar !== 'number' || !Number.isFinite(rawPar)) return null;
  if (typeof rawActiveTime !== 'number' || !Number.isFinite(rawActiveTime)) return null;
  const moveCount = Math.max(1, Math.round(raw.moveCount));
  const par = Math.max(1, Math.round(rawPar));
  const activeTimeMs = Math.max(0, Math.round(rawActiveTime));
  return {
    ...raw,
    date: raw.date,
    activeTimeMs,
    moveCount,
    par,
    puzzleNumber: Number.isFinite(raw.puzzleNumber)
      ? Math.round(raw.puzzleNumber)
      : getPuzzleNumberFromNyDateString(raw.date),
    cleanPar: moveCount === par,
    completed: true,
    leaderboardRanks: raw.leaderboardRanks,
  };
}

function trailResultToDaily(result: TrailResult): DailyStats {
  return {
    date: result.date,
    mode: 'trail',
    completed: true,
    timeMs: result.activeTimeMs,
    moveCount: result.moveCount,
    puzzleNumber: result.puzzleNumber,
    optimalMoves: result.par,
    par: result.par,
    cleanPar: result.cleanPar,
    seed: result.seed,
    leaderboardRanks: result.leaderboardRanks,
  };
}

function dailyToTrailResult(result: DailyStats): TrailResult {
  const raw = result as DailyStats & { activeTimeMs?: number };
  const rawTime = raw.activeTimeMs ?? result.timeMs;
  const activeTimeMs = Math.max(0, Math.round(Number.isFinite(rawTime) ? rawTime : 0));
  const moveCount = Math.max(1, Math.round(result.moveCount || 0));
  const rawPar = result.par ?? result.optimalMoves;
  const par = Math.max(1, Math.round(rawPar && Number.isFinite(rawPar) ? rawPar : 10));
  return {
    date: result.date,
    completed: true,
    activeTimeMs,
    moveCount,
    par,
    puzzleNumber: Number.isFinite(result.puzzleNumber)
      ? Math.round(result.puzzleNumber)
      : getPuzzleNumberFromNyDateString(result.date),
    cleanPar: moveCount === par,
    seed: result.seed,
    leaderboardRanks: result.leaderboardRanks,
  };
}

function readTrailResultRaw(scope?: StorageScope): TrailResult | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = readScopedJson<TrailResult & { timeMs?: number }>(TRAIL_DAILY_KEY, scope);
    return normalizeTrailResult(raw);
  } catch {
    return null;
  }
}

function readTodayTrailResultRaw(scope?: StorageScope): TrailResult | null {
  const normalized = readTrailResultRaw(scope);
  if (!normalized || normalized.date !== getTodayString()) return null;
  return normalized;
}

function trailDailyEntryMatches(existing: DailyStats | undefined, canonical: DailyStats): boolean {
  if (!existing || existing.isRecent) return false;
  if (existing.date !== canonical.date || existing.completed !== canonical.completed) return false;
  if (existing.timeMs !== canonical.timeMs || existing.moveCount !== canonical.moveCount) return false;
  if ((existing.par ?? existing.optimalMoves) !== canonical.par) return false;
  if (existing.cleanPar !== canonical.cleanPar) return false;
  if (existing.puzzleNumber !== canonical.puzzleNumber) return false;
  const existingRanks = existing.leaderboardRanks;
  const canonicalRanks = canonical.leaderboardRanks;
  if ((existingRanks?.fastest ?? null) !== (canonicalRanks?.fastest ?? null)) return false;
  if ((existingRanks?.strokes ?? null) !== (canonicalRanks?.strokes ?? null)) return false;
  return true;
}

/**
 * Backfill the canonical mode-tagged trail history entry for a valid today
 * trail lock. Older experimental trail locks (or pre-migration local state)
 * could exist in `mazle_trail_daily_v1` without a matching `mazle_stats`
 * history row; reading the lock should heal stats/streak/archive without
 * changing lock semantics or the HUD. Idempotent: no write when already in sync.
 */
function backfillTrailHistoryFromLock(result: TrailResult, scope?: StorageScope): void {
  if (typeof window === 'undefined') return;
  try {
    const canonical = trailResultToDaily(result);
    const raw = readRawPlayerStats(scope);
    const key = historyEntryKey(canonical);
    const existing = raw.history.find((h) => historyEntryKey(h) === key);
    if (trailDailyEntryMatches(existing, canonical)) return;
    upsertHistoryEntry(canonical, scope);
  } catch {
    // Never let stats backfill break reading a locked daily result.
  }
}

function readTodayTrailResultWithBackfill(scope?: StorageScope): TrailResult | null {
  const result = readTodayTrailResultRaw(scope);
  if (!result) return null;
  backfillTrailHistoryFromLock(result, scope);
  return result;
}

function writeTrailResultRaw(result: TrailResult, scope?: StorageScope): void {
  const canonical = {
    ...result,
    mode: 'trail',
    timeMs: result.activeTimeMs,
    optimalMoves: result.par,
  };
  writeScopedJson(TRAIL_DAILY_KEY, canonical, scope);
}

function lockTodayTrailResult(result: TrailResult, scope?: StorageScope): TrailResult {
  const existing = readTodayTrailResultWithBackfill(scope);
  if (existing) return existing;
  const normalized = normalizeTrailResult(result) as TrailResult;
  writeTrailResultRaw(normalized, scope);
  upsertHistoryEntry(trailResultToDaily(normalized), scope);
  return normalized;
}

export function getTodaysResultForMode(mode: GameMode, scope?: StorageScope): DailyStats | null {
  if (typeof window === 'undefined') return null;
  if (normalizeGameMode(mode) === 'trail') {
    const trail = readTodayTrailResultWithBackfill(scope);
    return trail ? trailResultToDaily(trail) : null;
  }
  try {
    const daily = readScopedJson<DailyStats>(DAILY_KEY, scope);
    if (daily && daily.date === getTodayString()) {
      return { ...daily, mode: 'classic' };
    }
  } catch {
    console.error('Failed to get daily result');
  }
  return null;
}

export function saveTodaysResultForMode(mode: GameMode, result: DailyStats, scope?: StorageScope): DailyStats {
  if (normalizeGameMode(mode) === 'trail') {
    const locked = lockTodayTrailResult(dailyToTrailResult(result), scope);
    return trailResultToDaily(locked);
  }
  saveTodaysResult({ ...result, mode: 'classic' }, scope);
  return getTodaysResultForMode('classic', scope) ?? { ...result, mode: 'classic' };
}

export function upsertTodaysResultForMode(mode: GameMode, result: DailyStats, scope?: StorageScope): void {
  if (typeof window === 'undefined') return;
  const activeMode = normalizeGameMode(mode);
  try {
    if (activeMode === 'trail') {
      const trail = dailyToTrailResult(result);
      writeTrailResultRaw(trail, scope);
      upsertHistoryEntry(trailResultToDaily(trail), scope);
      return;
    }
    writeScopedJson(DAILY_KEY, { ...result, mode: 'classic' }, scope);
    upsertHistoryEntry({ ...result, mode: 'classic' }, scope);
  } catch {
    console.error('Failed to upsert daily result');
  }
}

export function setTodaysResultForDev(result: DailyStats | null, scope?: StorageScope, mode: GameMode = 'classic'): void {
  if (typeof window === 'undefined') return;
  if (!isUiDevEnv()) return;
  const activeMode = normalizeGameMode(mode);
  const today = getTodayString();

  try {
    if (result == null) {
      removeScoped(activeMode === 'trail' ? TRAIL_DAILY_KEY : DAILY_KEY, scope);
      try {
        const raw = readRawPlayerStats(scope);
        const filtered = raw.history.filter((h) => !(h.date === today && entryMode(h) === activeMode));
        savePlayerStats(recomputeStatsFromHistory(filtered), scope);
      } catch {
        // ignore
      }
    } else {
      const tagged = { ...result, date: result.date || today, mode: activeMode };
      upsertTodaysResultForMode(activeMode, tagged, scope);
    }
  } catch {
    // ignore
  }

  try {
    writeRaw(scopedKey(DEV_STATS_SEEDED_KEY, scope), '1');
  } catch {
    // ignore
  }
}

// Check if player has played today
export function hasPlayedToday(scope?: StorageScope, mode: GameMode = 'classic'): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return !!getTodaysResultForMode(mode, scope);
  } catch {
    console.error('Failed to check daily status');
  }
  return false;
}

// Get today's result if already played (classic compat default; pass mode for trail)
export function getTodaysResult(scope?: StorageScope, mode: GameMode = 'classic'): DailyStats | null {
  return getTodaysResultForMode(mode, scope);
}

// Save today's result (classic compat path)
export function saveTodaysResult(result: DailyStats, scope?: StorageScope): void {
  if (typeof window === 'undefined') return;

  try {
    writeScopedJson(DAILY_KEY, { ...result, mode: 'classic' }, scope);

    const stats = readRawPlayerStats(scope);
    const tagged: DailyStats = { ...result, mode: 'classic' };
    const key = historyEntryKey(tagged);
    let nextHistory = stats.history.filter((h) => historyEntryKey(h) !== key);
    if (stats.history.some((h) => historyEntryKey(h) === key)) {
      // Already recorded for this date/mode: keep lock key update but don't duplicate history.
      return;
    }
    const { attempts, ...rest } = tagged as any;
    nextHistory.push(rest as DailyStats);
    nextHistory.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (nextHistory.length > 2000) {
      nextHistory = nextHistory.slice(-2000);
    }
    savePlayerStats(recomputeStatsFromHistory(nextHistory), scope);
  } catch {
    console.error('Failed to save daily result');
  }
}

// Save a historical result (for recent puzzles played retroactively)
// Does NOT affect streak or today's result - only adds to history and updates totals
export function saveHistoricalResult(result: DailyStats, scope?: StorageScope): void {
  if (typeof window === 'undefined') return;

  try {
    const tagged: DailyStats = { ...result, mode: entryMode(result) };
    const raw = readRawPlayerStats(scope);
    const key = historyEntryKey(tagged);
    if (raw.history.some((h) => historyEntryKey(h) === key)) return;
    const { attempts, ...rest } = tagged as any;
    let history = [...raw.history.filter((h) => historyEntryKey(h) !== key), rest as DailyStats];
    history.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (history.length > 2000) history = history.slice(-2000);
    savePlayerStats(recomputeStatsFromHistory(history), scope);
  } catch {
    console.error('Failed to save historical result');
  }
}

export function getArchiveViewMode(scope?: StorageScope): 'calendar' | 'list' {
  if (typeof window === 'undefined') return 'calendar';
  try {
    const stored = readScopedJson<string>(ARCHIVE_VIEW_MODE_SCOPED_KEY, scope);
    if (stored === 'calendar' || stored === 'list') return stored;
    const legacy = localStorage.getItem(LEGACY_ARCHIVE_VIEW_MODE_KEY);
    if (legacy === 'calendar' || legacy === 'list') {
      writeScopedJson(ARCHIVE_VIEW_MODE_SCOPED_KEY, legacy, scope);
      return legacy;
    }
  } catch {
    // ignore
  }
  return 'calendar';
}

export function setArchiveViewMode(mode: 'calendar' | 'list', scope?: StorageScope): void {
  if (typeof window === 'undefined') return;
  try {
    writeScopedJson(ARCHIVE_VIEW_MODE_SCOPED_KEY, mode, scope);
  } catch {
    // ignore
  }
}

export function isBetterTrailBest(
  candidate: { moveCount: number; timeMs: number },
  existing: { moveCount?: number | null; timeMs?: number | null }
): boolean {
  const existingMoves = typeof existing.moveCount === 'number' && existing.moveCount > 0 ? existing.moveCount : null;
  if (existingMoves === null) return true;
  if (candidate.moveCount < existingMoves) return true;
  if (candidate.moveCount > existingMoves) return false;
  const existingTime = typeof existing.timeMs === 'number' && existing.timeMs >= 0 ? existing.timeMs : null;
  if (existingTime === null) return true;
  return candidate.timeMs < existingTime;
}

export function isBetterClassicBest(
  candidate: { completed: boolean; attemptsUsed?: number | null; timeMs?: number | null },
  existing: { completed?: boolean; attemptsUsed?: number | null; timeMs?: number | null }
): boolean {
  if (candidate.completed && !existing.completed) return true;
  if (!candidate.completed && existing.completed) return false;
  if (!candidate.completed && !existing.completed) return false;
  const candAttempts = typeof candidate.attemptsUsed === 'number' && candidate.attemptsUsed > 0 ? candidate.attemptsUsed : null;
  const existingAttempts = typeof existing.attemptsUsed === 'number' && existing.attemptsUsed > 0 ? existing.attemptsUsed : null;
  if (candAttempts !== null && existingAttempts !== null) {
    if (candAttempts < existingAttempts) return true;
    if (candAttempts > existingAttempts) return false;
  } else if (candAttempts !== null && existingAttempts === null) {
    return true;
  } else if (candAttempts === null && existingAttempts !== null) {
    return false;
  }
  const candTime = typeof candidate.timeMs === 'number' && candidate.timeMs > 0 ? candidate.timeMs : null;
  const existingTime = typeof existing.timeMs === 'number' && existing.timeMs > 0 ? existing.timeMs : null;
  if (candTime !== null && existingTime !== null) {
    return candTime < existingTime;
  }
  return candTime !== null && existingTime === null;
}

function isGenuineFirstScoreSnapshot(
  f: FirstScoreSnapshot | null | undefined,
  mode: GameMode
): f is FirstScoreSnapshot {
  if (!f || typeof f !== 'object' || typeof f.completed !== 'boolean') return false;
  if (mode === 'trail') {
    return f.completed === true && typeof f.moveCount === 'number' && f.moveCount > 0;
  }
  return (
    f.completed === true ||
    (typeof f.attemptsUsed === 'number' && f.attemptsUsed > 0) ||
    (typeof f.timeMs === 'number' && f.timeMs > 0)
  );
}

export function hasGenuineArchiveScore(entry: DailyStats | null | undefined): boolean {
  if (!entry) return false;
  const activeMode = entryMode(entry);
  if (activeMode === 'trail') {
    return (
      (entry.completed === true && typeof entry.moveCount === 'number' && entry.moveCount > 0) ||
      isGenuineFirstScoreSnapshot(entry.firstResult, 'trail')
    );
  }
  if (entry.completed === true) return true;
  if (typeof entry.attemptsUsed === 'number' && entry.attemptsUsed > 0) return true;
  if (typeof entry.timeMs === 'number' && entry.timeMs > 0) return true;
  if (Array.isArray(entry.attempts) && entry.attempts.length > 0) return true;
  if (isGenuineFirstScoreSnapshot(entry.firstResult, 'classic')) return true;
  return false;
}

export function extractFirstScore(entry: DailyStats): FirstScoreSnapshot {
  const mode = entryMode(entry);
  if (isGenuineFirstScoreSnapshot(entry.firstResult, mode)) {
    const f = entry.firstResult;
    return {
      completed: f.completed,
      timeMs: typeof f.timeMs === 'number' && Number.isFinite(f.timeMs) ? f.timeMs : null,
      attemptsUsed:
        typeof f.attemptsUsed === 'number' && Number.isFinite(f.attemptsUsed)
          ? f.attemptsUsed
          : null,
      moveCount:
        typeof f.moveCount === 'number' && Number.isFinite(f.moveCount)
          ? f.moveCount
          : null,
      par:
        typeof f.par === 'number' && Number.isFinite(f.par)
          ? f.par
          : null,
      cleanPar: typeof f.cleanPar === 'boolean' ? f.cleanPar : null,
    };
  }
  const parVal = entry.par ?? entry.optimalMoves;
  return {
    completed: !!entry.completed,
    timeMs: typeof entry.timeMs === 'number' && Number.isFinite(entry.timeMs) ? entry.timeMs : null,
    attemptsUsed: typeof entry.attemptsUsed === 'number' && Number.isFinite(entry.attemptsUsed) ? entry.attemptsUsed : null,
    moveCount: typeof entry.moveCount === 'number' && Number.isFinite(entry.moveCount) && entry.moveCount > 0 ? entry.moveCount : null,
    par: typeof parVal === 'number' && Number.isFinite(parVal) && parVal > 0 ? parVal : null,
    cleanPar: typeof entry.cleanPar === 'boolean' ? entry.cleanPar : null,
  };
}

export function isSameArchiveScore(
  a: FirstScoreSnapshot,
  b: FirstScoreSnapshot,
  mode: GameMode
): boolean {
  if (mode === 'trail') {
    const aMoves = typeof a.moveCount === 'number' && a.moveCount > 0 ? a.moveCount : null;
    const bMoves = typeof b.moveCount === 'number' && b.moveCount > 0 ? b.moveCount : null;
    const aTime = typeof a.timeMs === 'number' && a.timeMs >= 0 ? a.timeMs : null;
    const bTime = typeof b.timeMs === 'number' && b.timeMs >= 0 ? b.timeMs : null;
    return aMoves === bMoves && aTime === bTime;
  }
  if (!!a.completed !== !!b.completed) return false;
  if (!a.completed && !b.completed) return true;
  const aAttempts = typeof a.attemptsUsed === 'number' && a.attemptsUsed > 0 ? a.attemptsUsed : null;
  const bAttempts = typeof b.attemptsUsed === 'number' && b.attemptsUsed > 0 ? b.attemptsUsed : null;
  const aTime = typeof a.timeMs === 'number' && a.timeMs > 0 ? a.timeMs : null;
  const bTime = typeof b.timeMs === 'number' && b.timeMs > 0 ? b.timeMs : null;
  return aAttempts === bAttempts && aTime === bTime;
}

export function getArchiveBestResult(date: string, scope?: StorageScope, mode: GameMode = 'classic'): DailyStats | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = readRawPlayerStats(scope);
    const activeMode = normalizeGameMode(mode);
    const match = raw.history.find((h) => h.date === date && entryMode(h) === activeMode);
    return match ?? null;
  } catch {
    return null;
  }
}

export function saveArchiveBestResult(
  result: DailyStats,
  scope?: StorageScope,
  source: 'local' | 'server' = 'local'
): { best: DailyStats; improved: boolean } {
  const activeMode = entryMode(result);
  const completed = activeMode === 'trail' ? true : !!result.completed;
  const tagged: DailyStats = {
    ...result,
    mode: activeMode,
    completed,
    failed: activeMode === 'classic' ? !completed : false,
    isRecent: true,
  };
  if (!hasGenuineArchiveScore(tagged)) {
    return { best: tagged, improved: false };
  }
  if (typeof window === 'undefined') {
    return { best: { ...tagged, firstResult: tagged.firstResult ?? extractFirstScore(tagged) }, improved: false };
  }

  try {
    const raw = readRawPlayerStats(scope);
    const key = historyEntryKey(tagged);
    const existing = raw.history.find((h) => historyEntryKey(h) === key);
    if (existing && hasGenuineArchiveScore(existing)) {
      // A server replay can reveal an earlier first run from another device.
      const preservedFirst = source === 'server' && isGenuineFirstScoreSnapshot(tagged.firstResult, activeMode)
        ? tagged.firstResult
        : extractFirstScore(existing);
      // Never overwrite an immutable scored daily run.
      if (!existing.isRecent) {
        return { best: { ...existing, firstResult: preservedFirst }, improved: false };
      }
      const improved =
        activeMode === 'trail'
          ? isBetterTrailBest({ moveCount: tagged.moveCount, timeMs: tagged.timeMs }, existing)
          : isBetterClassicBest(
              { completed: tagged.completed, attemptsUsed: tagged.attemptsUsed, timeMs: tagged.timeMs },
              existing
            );
      if (!improved) {
        if (!isGenuineFirstScoreSnapshot(existing.firstResult, activeMode) ||
            !isSameArchiveScore(existing.firstResult, preservedFirst, activeMode)) {
          const backfilled: DailyStats = { ...existing, firstResult: preservedFirst };
          let history = [...raw.history.filter((h) => historyEntryKey(h) !== key), backfilled];
          history.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
          if (history.length > 2000) history = history.slice(-2000);
          savePlayerStats(recomputeStatsFromHistory(history), scope);
          return { best: backfilled, improved: false };
        }
        return { best: { ...existing, firstResult: preservedFirst }, improved: false };
      }
      const { attempts: _attempts, ...rest } = tagged as DailyStats & { attempts?: unknown };
      const savedEntry: DailyStats = { ...(rest as DailyStats), firstResult: preservedFirst };
      let history = [...raw.history.filter((h) => historyEntryKey(h) !== key), savedEntry];
      history.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      if (history.length > 2000) history = history.slice(-2000);
      savePlayerStats(recomputeStatsFromHistory(history), scope);
      return { best: savedEntry, improved: true };
    }
    const { attempts: _attempts, ...rest } = tagged as DailyStats & { attempts?: unknown };
    const firstEntry: DailyStats = {
      ...(rest as DailyStats),
      firstResult: tagged.firstResult ?? extractFirstScore(tagged),
    };
    let history = [...raw.history.filter((h) => historyEntryKey(h) !== key), firstEntry];
    history.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (history.length > 2000) history = history.slice(-2000);
    savePlayerStats(recomputeStatsFromHistory(history), scope);
    return { best: firstEntry, improved: true };
  } catch {
    console.error('Failed to save archive best result');
    return { best: { ...tagged, firstResult: tagged.firstResult ?? extractFirstScore(tagged) }, improved: false };
  }
}

export function upsertTodaysResult(result: DailyStats, scope?: StorageScope): void {
  upsertTodaysResultForMode(entryMode(result), result, scope);
}

export function recordLeaderboardRank(date: string, rank: number, scope?: StorageScope, mode: GameMode = 'classic'): void {
  if (typeof window === 'undefined') return;
  if (!Number.isFinite(rank) || rank < 1) return;
  const normalizedRank = Math.floor(rank);
  const activeMode = normalizeGameMode(mode);

  try {
    if (activeMode === 'classic') {
      const daily = readScopedJson<DailyStats>(DAILY_KEY, scope);
      if (daily?.date === date) {
        const next: DailyStats = { ...daily, mode: 'classic', leaderboardRank: normalizedRank };
        writeScopedJson(DAILY_KEY, next, scope);
      }
    }
  } catch {
    // Ignore localStorage update failures
  }

  try {
    const raw = readRawPlayerStats(scope);
    let changed = false;
    for (const entry of raw.history) {
      if (entry.date !== date || entryMode(entry) !== activeMode) continue;
      if (entry.leaderboardRank !== normalizedRank) {
        entry.leaderboardRank = normalizedRank;
        changed = true;
      }
      break;
    }
    if (changed) savePlayerStats(raw, scope);
  } catch {
    // Ignore localStorage update failures
  }
}

export function recordTrailLeaderboardRanks(
  date: string,
  ranks: TrailLeaderboardRanks,
  scope?: StorageScope
): void {
  if (typeof window === 'undefined') return;
  const normalized: TrailLeaderboardRanks = {
    fastest: typeof ranks?.fastest === 'number' && Number.isFinite(ranks.fastest) ? Math.floor(ranks.fastest) : null,
    strokes: typeof ranks?.strokes === 'number' && Number.isFinite(ranks.strokes) ? Math.floor(ranks.strokes) : null,
  };

  try {
    const trail = readTrailResultRaw(scope);
    if (trail && trail.date === date) {
      writeTrailResultRaw({ ...trail, leaderboardRanks: normalized }, scope);
    }
  } catch {
    // ignore
  }

  try {
    const raw = readRawPlayerStats(scope);
    let changed = false;
    for (const entry of raw.history) {
      if (entry.date !== date || entryMode(entry) !== 'trail') continue;
      entry.leaderboardRanks = normalized;
      changed = true;
      break;
    }
    if (changed) savePlayerStats(raw, scope);
  } catch {
    // ignore
  }
}

export function toTrailResult(result: DailyStats): TrailResult {
  return dailyToTrailResult(result);
}

export function getGuestHistoryForAccountImport(): Array<{
  date: string;
  mode: GameMode;
  completed: boolean;
  timeMs: number | null;
  moveCount?: number | null;
  par?: number | null;
  optimalMoves?: number | null;
  cleanPar?: boolean | null;
  attemptsUsed: number | null;
  attemptScores?: number[] | null;
  attempts?: DailyStats['attempts'];
  isRecent?: boolean;
}> {
  const stats = getAllPlayerStats(DEFAULT_SCOPE);
  const byKey = new Map<string, DailyStats>();
  for (const entry of stats.history) {
    if (!entry?.date || typeof entry.date !== 'string') continue;
    const tagged: DailyStats = { ...entry, mode: entryMode(entry) };
    const key = historyEntryKey(tagged);
    if (!byKey.has(key)) byKey.set(key, tagged);
  }

  const today = getTodayString();
  const classicToday = getTodaysResultForMode('classic', DEFAULT_SCOPE);
  if (classicToday && classicToday.date === today) {
    byKey.set(historyEntryKey(classicToday), classicToday);
  }
  const trailToday = getTodaysResultForMode('trail', DEFAULT_SCOPE);
  if (trailToday && trailToday.date === today) {
    byKey.set(historyEntryKey(trailToday), trailToday);
  }

  const rows = Array.from(byKey.values());
  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return entryMode(a) < entryMode(b) ? -1 : entryMode(a) > entryMode(b) ? 1 : 0;
  });

  return rows.map((r) => {
    const mode = entryMode(r);
    const completed = mode === 'trail' ? true : !!r.completed;
    const rawTime = typeof r.timeMs === 'number' && Number.isFinite(r.timeMs) ? r.timeMs : null;
    const timeMs = mode === 'trail'
      ? (rawTime != null ? Math.max(0, Math.round(rawTime)) : null)
      : (rawTime != null && rawTime > 0 ? Math.round(rawTime) : null);

    if (mode === 'trail') {
      const moveCount = typeof r.moveCount === 'number' && Number.isFinite(r.moveCount) ? Math.max(1, Math.round(r.moveCount)) : null;
      const rawPar = r.par ?? r.optimalMoves;
      const par = typeof rawPar === 'number' && Number.isFinite(rawPar) ? Math.max(1, Math.round(rawPar)) : null;
      return {
        date: r.date,
        mode: 'trail' as GameMode,
        completed: true,
        timeMs,
        moveCount,
        par,
        optimalMoves: par,
        cleanPar: moveCount != null && par != null ? moveCount === par : (r.cleanPar ?? null),
        attemptsUsed: null,
        isRecent: r.isRecent ?? undefined,
      };
    }

    const rawAttempts = (r as any).attempts as DailyStats['attempts'] | undefined;
    const attemptsUsed = (() => {
      if (!Array.isArray(rawAttempts)) return typeof r.attemptsUsed === 'number' ? r.attemptsUsed : null;
      const failedAttempts = rawAttempts.length ?? 0;
      return Math.min(DEFAULT_LIVES, Math.max(1, failedAttempts + 1));
    })();
    const attemptScores = Array.isArray(rawAttempts)
      ? rawAttempts.map((attempt) => {
          if (typeof attempt?.correctMoves === 'number' && Number.isFinite(attempt.correctMoves)) {
            return Math.max(0, Math.round(attempt.correctMoves));
          }
          if (typeof attempt?.deviationIndex === 'number' && attempt.deviationIndex >= 0) {
            return Math.max(0, Math.round(attempt.deviationIndex - 1));
          }
          if (typeof attempt?.moveCount === 'number' && Number.isFinite(attempt.moveCount)) {
            return Math.max(0, Math.round(attempt.moveCount));
          }
          return 0;
        })
      : null;

    return {
      date: r.date,
      mode: 'classic' as GameMode,
      completed,
      timeMs,
      moveCount: typeof r.moveCount === 'number' ? r.moveCount : null,
      par: r.par ?? r.optimalMoves ?? null,
      optimalMoves: r.optimalMoves ?? r.par ?? null,
      cleanPar: null,
      attemptsUsed,
      attemptScores: attemptScores ?? undefined,
      attempts: rawAttempts ?? undefined,
      isRecent: r.isRecent ?? undefined,
    };
  });
}

// Format time for display (mm:ss)
export function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

// Format time with milliseconds (m:ss.xxx)
export function formatTimeMs(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const millis = ms % 1000;
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

// Format time with tenths (mm:ss.m)
export function formatTimeDetailed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const millis = ms % 1000;
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${Math.floor(millis / 100)}`;
}

interface CachedPuzzle {
  seed: string;
  puzzle: PuzzleData;
  generatedAt: number;
}

function isPuzzleData(value: unknown): value is PuzzleData {
  if (!value || typeof value !== 'object') return false;
  const puzzle = value as PuzzleData;
  if (typeof puzzle.width !== 'number' || typeof puzzle.height !== 'number') return false;
  if (!Array.isArray(puzzle.tiles) || puzzle.tiles.length === 0) return false;
  if (typeof puzzle.start?.x !== 'number' || typeof puzzle.start?.y !== 'number') return false;
  if (typeof puzzle.goal?.x !== 'number' || typeof puzzle.goal?.y !== 'number') return false;

  // Spot check a tile to make sure it looks like serialized enum values
  const firstRow = puzzle.tiles[0];
  if (!Array.isArray(firstRow) || firstRow.length === 0) return false;
  const firstTile = firstRow[0];
  if (typeof firstTile !== 'number' || firstTile < TileType.GROUND || firstTile > TileType.LEDGE_RIGHT) {
    return false;
  }

  return true;
}

// Get cached puzzle if it matches the seed
export function getCachedPuzzle(seed: string): PuzzleData | null {
  if (typeof window === 'undefined') return null;

  try {
    const stored = localStorage.getItem(PUZZLE_CACHE_KEY);
    if (!stored) return null;

    const cached = JSON.parse(stored) as CachedPuzzle;
    if (cached.seed !== seed) {
      return null;
    }

    if (!isPuzzleData(cached.puzzle)) {
      // Corrupted cache, clear it so we don't keep returning bad data
      localStorage.removeItem(PUZZLE_CACHE_KEY);
      return null;
    }

    return cached.puzzle;
  } catch (error) {
    console.error('Failed to load cached puzzle', error);
    return null;
  }
}

// Save puzzle to cache (overwrites previous seed)
export function cachePuzzle(seed: string, puzzle: PuzzleData): void {
  if (typeof window === 'undefined') return;

  try {
    const cached: CachedPuzzle = {
      seed,
      puzzle,
      generatedAt: Date.now(),
    };
    localStorage.setItem(PUZZLE_CACHE_KEY, JSON.stringify(cached));
  } catch (error) {
    console.error('Failed to cache puzzle', error);
  }
}

// Save in-progress game state for resume after refresh
export function saveInProgressState(
  seed: string,
  state: Omit<InProgressState, 'date' | 'seed'>,
  scope?: StorageScope,
  recentDate?: string,
  mode: GameMode = 'classic'
): void {
  if (typeof window === 'undefined') return;

  try {
    const isRecent = !!recentDate && isRecentPuzzleDateValid(recentDate);
    const fullState: InProgressState = {
      ...state,
      date: recentDate ?? getTodayString(),
      seed,
      isRecent,
    };
    writeScopedJson(mode === 'trail' ? TRAIL_IN_PROGRESS_KEY : IN_PROGRESS_KEY, fullState, scope);
  } catch (error) {
    console.error('Failed to save in-progress state', error);
  }
}

// Get in-progress game state if it matches today's date and seed (or recent puzzle seed)
export function getInProgressState(seed: string, scope?: StorageScope, mode: GameMode = 'classic'): InProgressState | null {
  if (typeof window === 'undefined') return null;
  const key = mode === 'trail' ? TRAIL_IN_PROGRESS_KEY : IN_PROGRESS_KEY;

  try {
    const state = readScopedJson<InProgressState>(key, scope);
    if (!state) return null;

    // For daily puzzles, validate it's for today
    if (!state.isRecent && state.date !== getTodayString()) {
      // Stale daily state, clear it
      removeScoped(key, scope);
      return null;
    }

    if (state.isRecent && !isRecentPuzzleDateValid(state.date)) {
      removeScoped(key, scope);
      return null;
    }

    // Validate the seed matches
    if (state.seed !== seed) {
      // Different puzzle - for daily this means stale, for recent it's just different
      if (!state.isRecent) {
        removeScoped(key, scope);
      }
      return null;
    }

    // Basic validation
    if (typeof state.playerPos?.x !== 'number' || typeof state.playerPos?.y !== 'number') {
      removeScoped(key, scope);
      return null;
    }

    return state;
  } catch (error) {
    console.error('Failed to get in-progress state', error);
    return null;
  }
}

// Get any in-progress state (for checking on page load which puzzle to restore)
export function getAnyInProgressState(scope?: StorageScope, mode: GameMode = 'classic'): InProgressState | null {
  if (typeof window === 'undefined') return null;
  const key = mode === 'trail' ? TRAIL_IN_PROGRESS_KEY : IN_PROGRESS_KEY;

  try {
    const state = readScopedJson<InProgressState>(key, scope);
    if (!state) return null;

    // For daily puzzles, validate it's for today
    if (!state.isRecent && state.date !== getTodayString()) {
      removeScoped(key, scope);
      return null;
    }

    if (state.isRecent && !isRecentPuzzleDateValid(state.date)) {
      removeScoped(key, scope);
      return null;
    }

    // Basic validation
    if (typeof state.playerPos?.x !== 'number' || typeof state.playerPos?.y !== 'number') {
      removeScoped(key, scope);
      return null;
    }

    return state;
  } catch (error) {
    console.error('Failed to get in-progress state', error);
    return null;
  }
}

// Clear in-progress state (called on game complete)
export function clearInProgressState(scope?: StorageScope, mode: GameMode = 'classic'): void {
  if (typeof window === 'undefined') return;

  try {
    removeScoped(mode === 'trail' ? TRAIL_IN_PROGRESS_KEY : IN_PROGRESS_KEY, scope);
  } catch (error) {
    console.error('Failed to clear in-progress state', error);
  }
}

// ---------------------------------------------------------------------------
// Trail (production) storage helpers — kept separate from Classic daily results
// ---------------------------------------------------------------------------

export function getTodaysTrailResult(scope?: StorageScope): TrailResult | null {
  if (typeof window === 'undefined') return null;
  try {
    return readTodayTrailResultWithBackfill(scope);
  } catch {
    return null;
  }
}

/**
 * Persist today's production result. The first completed run of the day locks
 * the result locally; later calls return the existing locked result unchanged.
 * Also upserts the mode-tagged history entry so local stats/streak stay aligned.
 */
export function saveTodaysTrailResult(result: TrailResult, scope?: StorageScope): TrailResult {
  if (typeof window === 'undefined') return result;
  try {
    return lockTodayTrailResult(result, scope);
  } catch {
    return result;
  }
}

export function saveTrailInProgressState(
  seed: string,
  state: Omit<InProgressState, 'date' | 'seed'>,
  scope?: StorageScope,
  recentDate?: string
): void {
  saveInProgressState(seed, state, scope, recentDate, 'trail');
}

export function getTrailInProgressState(seed: string, scope?: StorageScope): InProgressState | null {
  return getInProgressState(seed, scope, 'trail');
}

export function clearTrailInProgressState(scope?: StorageScope): void {
  clearInProgressState(scope, 'trail');
}
