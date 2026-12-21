import { api } from './index';
import { setPrefs } from '@/lib/prefs';
import { getStorageScope, setGuestDisplayName } from '@/utils/storage';
import type { DailyStats, GameMode } from '@/game/types';
import type {
  ArchiveDaysResponse,
  ArchiveOfferResponse,
  ArchivePuzzleResponse,
  HallOfFamePodiumResponse,
  LeaderboardAroundResponse,
  LeaderboardMeResponse,
  LeaderboardTopResponse,
  MeResponse,
  ResultsHistoryResponse,
} from './types';

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

const CACHE = new Map<string, CacheEntry<unknown>>();
const INFLIGHT = new Map<string, { promise: Promise<unknown>; epoch: number }>();
const EPOCH = new Map<string, number>();

const ME_TTL_MS = 10 * 60 * 1000; // 10 minutes
const LEADERBOARD_TTL_MS = 5 * 60 * 1000; // 5 minutes (longer for better navigation UX)
const ARCHIVE_DAYS_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ARCHIVE_OFFER_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ARCHIVE_PUZZLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const RESULTS_HISTORY_TTL_MS = 5 * 60 * 1000; // 5 minutes
const HALL_OF_FAME_TTL_MS = 10 * 60 * 1000; // 10 minutes (historical data, rarely changes)

function nowMs(): number {
  return Date.now();
}

function getEpoch(key: string): number {
  return EPOCH.get(key) ?? 0;
}

function bumpEpoch(key: string): number {
  const next = getEpoch(key) + 1;
  EPOCH.set(key, next);
  return next;
}

function readCache<T>(key: string): T | null {
  const entry = CACHE.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs()) {
    CACHE.delete(key);
    return null;
  }
  return entry.value as T;
}

function writeCache<T>(key: string, value: T, ttlMs: number): void {
  CACHE.set(key, { value, expiresAt: nowMs() + ttlMs });
}

async function fetchCached<T>(key: string, fetcher: () => Promise<T>, ttlMs: number, refresh = false): Promise<T> {
  const cached = readCache<T>(key);
  if (!refresh && cached !== null) return cached;

  const epoch = getEpoch(key);
  const existing = INFLIGHT.get(key);
  if (existing && existing.epoch === epoch) {
    return existing.promise as Promise<T>;
  }

  const promise = fetcher()
    .then((value) => {
      if (getEpoch(key) === epoch) {
        writeCache(key, value, ttlMs);
      }
      return value;
    })
    .finally(() => {
      if (INFLIGHT.get(key)?.epoch === epoch) INFLIGHT.delete(key);
    });

  INFLIGHT.set(key, { promise, epoch });
  return promise;
}

async function fetchFresh<T>(key: string, fetcher: () => Promise<T>, ttlMs: number): Promise<T> {
  const epoch = bumpEpoch(key);
  INFLIGHT.delete(key);
  const value = await fetcher();
  if (getEpoch(key) === epoch) {
    writeCache(key, value, ttlMs);
  }
  return value;
}

function primeCache<T>(key: string, fetcher: () => Promise<T>, ttlMs: number): void {
  void fetchCached(key, fetcher, ttlMs).catch(() => null);
}

function leaderboardTopKey(date: string, limit: number, offset: number): string {
  return `lb:top:${date}:${limit}:${offset}`;
}

function leaderboardMeKey(date: string): string {
  return `lb:me:${date}`;
}

function leaderboardAroundKey(date: string, rank: number, window: number): string {
  return `lb:around:${date}:${rank}:${window}`;
}

// Invalidate all leaderboard cache entries for a given date
export function invalidateLeaderboardCache(date: string): void {
  const prefix = `lb:`;
  const datePrefix = `${prefix}top:${date}:`;
  const meKey = `lb:me:${date}`;
  const aroundPrefix = `${prefix}around:${date}:`;

  for (const key of CACHE.keys()) {
    if (key.startsWith(datePrefix) || key === meKey || key.startsWith(aroundPrefix)) {
      CACHE.delete(key);
      bumpEpoch(key); // Invalidate any in-flight requests too
    }
  }
}

function meCacheKey(mode: GameMode): string {
  return `me:${mode}`;
}

let lastMeMode: GameMode = 'trail';

function clearKeysByPrefixes(prefixes: string[]): void {
  for (const key of Array.from(CACHE.keys())) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      CACHE.delete(key);
      bumpEpoch(key);
    }
  }
  for (const key of Array.from(INFLIGHT.keys())) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      INFLIGHT.delete(key);
      bumpEpoch(key);
    }
  }
}

export function invalidateArchiveCache(): void {
  clearKeysByPrefixes(['archive:days:', 'archive:puzzle:']);
}

export function invalidateResultsHistoryCache(): void {
  clearKeysByPrefixes(['results:history:']);
}

export function invalidateMeCache(): void {
  clearKeysByPrefixes(['me:']);
  invalidateArchiveCache();
  invalidateResultsHistoryCache();
}

function archiveDaysKey(from: string, to: string): string {
  return `archive:days:${getStorageScope()}:${from}:${to}`;
}

function archiveOfferKey(): string {
  return 'archive:offer';
}

function archivePuzzleKey(date: string): string {
  return `archive:puzzle:${getStorageScope()}:${date}`;
}

function resultsHistoryKey(mode: GameMode | 'all', scope = getStorageScope()): string {
  return `results:history:${scope}:${mode}`;
}

function hallOfFamePodiumKey(date: string, mode: GameMode): string {
  return `hof:podium:${mode}:${date}`;
}

// Sync server settings to local prefs when user data is available
function syncMeSettingsToPrefs(me: MeResponse): void {
  if (me.mode === 'user' && typeof me.settings?.leaderboardAutoSubmit === 'boolean') {
    setPrefs({ leaderboardAutoSubmitWins: me.settings.leaderboardAutoSubmit });
  }
}

function syncGuestNameToStorage(me: MeResponse): void {
  if (me.mode !== 'guest') return;
  if (typeof me.displayName !== 'string' || me.displayName.length === 0) return;
  setGuestDisplayName(me.displayName);
}

export const cachedApi = {
  me: async (mode: GameMode = 'trail'): Promise<MeResponse> => {
    lastMeMode = mode;
    const me = await fetchCached(meCacheKey(mode), () => api.me(mode), ME_TTL_MS);
    syncMeSettingsToPrefs(me);
    syncGuestNameToStorage(me);
    return me;
  },

  leaderboardTop: async (date: string, limit = 50, offset = 0): Promise<LeaderboardTopResponse> =>
    fetchCached(
      leaderboardTopKey(date, limit, offset),
      () => api.leaderboardTop(date, limit, offset),
      LEADERBOARD_TTL_MS
    ),

  leaderboardMe: async (date: string): Promise<LeaderboardMeResponse> =>
    fetchCached(leaderboardMeKey(date), () => api.leaderboardMe(date), LEADERBOARD_TTL_MS),

  leaderboardAround: async (date: string, rank: number, window = 5): Promise<LeaderboardAroundResponse> =>
    fetchCached(
      leaderboardAroundKey(date, rank, window),
      () => api.leaderboardAround(date, rank, window),
      LEADERBOARD_TTL_MS
    ),

  hallOfFamePodium: async (date: string, mode: GameMode = 'trail'): Promise<HallOfFamePodiumResponse> =>
    fetchCached(
      hallOfFamePodiumKey(date, mode),
      () => api.hallOfFamePodium(date, mode),
      HALL_OF_FAME_TTL_MS
    ),
};

export async function fetchMeFresh(mode: GameMode = 'trail'): Promise<MeResponse> {
  lastMeMode = mode;
  const me = await fetchFresh(meCacheKey(mode), () => api.me(mode, { fresh: true }), ME_TTL_MS);
  syncMeSettingsToPrefs(me);
  syncGuestNameToStorage(me);
  return me;
}

export async function fetchLeaderboardTopFresh(date: string, limit = 50, offset = 0): Promise<LeaderboardTopResponse> {
  return fetchFresh(
    leaderboardTopKey(date, limit, offset),
    () => api.leaderboardTop(date, limit, offset),
    LEADERBOARD_TTL_MS
  );
}

export async function fetchLeaderboardMeFresh(date: string): Promise<LeaderboardMeResponse> {
  return fetchFresh(leaderboardMeKey(date), () => api.leaderboardMe(date), LEADERBOARD_TTL_MS);
}

export async function fetchLeaderboardAroundFresh(date: string, rank: number, window = 5): Promise<LeaderboardAroundResponse> {
  return fetchFresh(
    leaderboardAroundKey(date, rank, window),
    () => api.leaderboardAround(date, rank, window),
    LEADERBOARD_TTL_MS
  );
}

export function readCachedMe(mode?: GameMode): MeResponse | null {
  if (mode) return readCache<MeResponse>(meCacheKey(mode));
  const preferred = readCache<MeResponse>(meCacheKey(lastMeMode));
  if (preferred) return preferred;
  return readCache<MeResponse>(meCacheKey('trail')) ?? readCache<MeResponse>(meCacheKey('classic'));
}

export function patchCachedMeSettings(patch: Partial<NonNullable<MeResponse['settings']>>): void {
  for (const mode of ['trail', 'classic'] as const) {
    const key = meCacheKey(mode);
    const entry = CACHE.get(key);
    if (!entry) continue;
    const me = entry.value as MeResponse;
    if (me.mode !== 'user') continue;
    CACHE.set(key, {
      ...entry,
      value: {
        ...me,
        settings: {
          theme: me.settings?.theme ?? 'light',
          leaderboardAutoSubmit: me.settings?.leaderboardAutoSubmit ?? true,
          ...me.settings,
          ...patch,
        },
      },
    });
  }
}

export function readCachedLeaderboardTop(date: string, limit = 50, offset = 0): LeaderboardTopResponse | null {
  return readCache<LeaderboardTopResponse>(leaderboardTopKey(date, limit, offset));
}

export function readCachedLeaderboardMe(date: string): LeaderboardMeResponse | null {
  return readCache<LeaderboardMeResponse>(leaderboardMeKey(date));
}

export function readCachedLeaderboardAround(date: string, rank: number, window = 5): LeaderboardAroundResponse | null {
  return readCache<LeaderboardAroundResponse>(leaderboardAroundKey(date, rank, window));
}

export function prefetchAccount(mode: GameMode = 'trail'): void {
  lastMeMode = mode;
  primeCache(meCacheKey(mode), () => api.me(mode), ME_TTL_MS);
}

export function prefetchLeaderboard(date: string, limit = 50): void {
  primeCache(leaderboardTopKey(date, limit, 0), () => api.leaderboardTop(date, limit, 0), LEADERBOARD_TTL_MS);
  primeCache(
    leaderboardMeKey(date),
    async () => {
      const me = await api.leaderboardMe(date);
      if (me?.rank) {
        primeCache(
          leaderboardAroundKey(date, me.rank, 5),
          () => api.leaderboardAround(date, me.rank, 5),
          LEADERBOARD_TTL_MS
        );
      }
      return me;
    },
    LEADERBOARD_TTL_MS
  );
}

export function prefetchArchiveDays(from: string, to: string): void {
  primeCache(archiveDaysKey(from, to), () => api.archiveDays(from, to), ARCHIVE_DAYS_TTL_MS);
}

export function readCachedArchiveDays(from: string, to: string): ArchiveDaysResponse | null {
  return readCache<ArchiveDaysResponse>(archiveDaysKey(from, to));
}

export async function getCachedArchiveDays(from: string, to: string, refresh = false): Promise<ArchiveDaysResponse> {
  return fetchCached(archiveDaysKey(from, to), () => api.archiveDays(from, to), ARCHIVE_DAYS_TTL_MS, refresh);
}

export function prefetchArchiveOffer(): void {
  primeCache(archiveOfferKey(), () => api.archiveOffer(), ARCHIVE_OFFER_TTL_MS);
}

export function readCachedArchiveOffer(): ArchiveOfferResponse | null {
  return readCache<ArchiveOfferResponse>(archiveOfferKey());
}

export async function getCachedArchiveOffer(refresh = false): Promise<ArchiveOfferResponse> {
  return fetchCached(archiveOfferKey(), () => api.archiveOffer(), ARCHIVE_OFFER_TTL_MS, refresh);
}

export function prefetchArchivePuzzle(date: string): void {
  primeCache(archivePuzzleKey(date), () => api.archivePuzzle(date), ARCHIVE_PUZZLE_TTL_MS);
}

export function readCachedArchivePuzzle(date: string): ArchivePuzzleResponse | null {
  return readCache<ArchivePuzzleResponse>(archivePuzzleKey(date));
}

export async function getCachedArchivePuzzle(date: string): Promise<ArchivePuzzleResponse> {
  return fetchCached(archivePuzzleKey(date), () => api.archivePuzzle(date), ARCHIVE_PUZZLE_TTL_MS);
}

export function prefetchResultsHistory(mode: GameMode | 'all' = 'trail'): void {
  primeCache(resultsHistoryKey(mode), () => api.resultsHistory(mode), RESULTS_HISTORY_TTL_MS);
}

export function readCachedResultsHistory(mode: GameMode | 'all' = 'trail'): ResultsHistoryResponse | null {
  return readCache<ResultsHistoryResponse>(resultsHistoryKey(mode));
}

export async function getCachedResultsHistory(mode: GameMode | 'all' = 'trail', refresh = false): Promise<ResultsHistoryResponse> {
  return fetchCached(resultsHistoryKey(mode), () => api.resultsHistory(mode), RESULTS_HISTORY_TTL_MS, refresh);
}

// A direct /play visit can finish before either the month or the full history is cached.
const sessionResults = new Map<string, ReadonlyMap<string, DailyStats>>();
const archiveListeners = new Set<() => void>();

export function readSessionArchiveResults(scope: string | null) {
  return scope ? sessionResults.get(scope) ?? null : null;
}

export function onArchiveResult(listener: () => void): () => void {
  archiveListeners.add(listener);
  return () => { archiveListeners.delete(listener); };
}

// History holds scores. Month responses only describe puzzle availability and access.
export function publishArchiveResult(scope: string, best: DailyStats): void {
  for (const mode of ['classic', 'all'] as const) {
    const key = resultsHistoryKey(mode, scope);
    const cached = readCache<ResultsHistoryResponse>(key);
    // Never turn a single optimistic result into a complete history response.
    if (!cached) continue;
    const history = cached.history.filter(row => row.date !== best.date || row.mode === 'trail');
    history.push({
      date: best.date, mode: 'classic', completed: best.completed,
      timeMs: best.timeMs, attemptsUsed: best.attemptsUsed ?? null,
      attemptScores: best.attempts?.map(a => a.correctMoves ?? a.moveCount) ?? null,
      moveCount: best.moveCount, isRecent: !!best.isRecent, firstResult: best.firstResult,
    });
    bumpEpoch(key);
    writeCache(key, { ...cached, history }, RESULTS_HISTORY_TTL_MS);
  }
  for (const [key, entry] of CACHE) {
    if (!key.startsWith(`archive:days:${scope}:`)) continue;
    const month = entry.value as ArchiveDaysResponse;
    if (!month.days.some(day => day.date === best.date && !day.available)) continue;
    const days = month.days.map(day => day.date === best.date ? { ...day, available: true } : day);
    CACHE.set(key, { ...entry, value: { ...month, days } });
  }
  sessionResults.set(scope, new Map(sessionResults.get(scope)).set(best.date, best));
  for (const listener of archiveListeners) listener();
}

export function prefetchArchiveMonthAndPuzzles(
  from: string,
  to: string,
  todayNy: string,
  onPrefetchRoute?: (href: string) => void
): void {
  void getCachedArchiveDays(from, to)
    .then((res) => {
      const unlockedRecent = res.days
        .filter((day) => day.available && !day.locked && day.date !== todayNy)
        .slice(-4);
      for (const day of unlockedRecent) {
        onPrefetchRoute?.(`/play/${encodeURIComponent(day.date)}`);
        prefetchArchivePuzzle(day.date);
      }
    })
    .catch(() => null);
}

export function prefetchHallOfFame(dates: string[], mode: GameMode = 'trail'): void {
  for (const date of dates) {
    primeCache(hallOfFamePodiumKey(date, mode), () => api.hallOfFamePodium(date, mode), HALL_OF_FAME_TTL_MS);
  }
}

export function readCachedHallOfFamePodium(date: string, mode: GameMode = 'trail'): HallOfFamePodiumResponse | null {
  return readCache<HallOfFamePodiumResponse>(hallOfFamePodiumKey(date, mode));
}
