'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { Header, GameUI, ShareCard, StatsModal, HelpModal, ErrorBoundary, Loader, DevTools, AdSlot } from '@/components';
import ResultCharacter from '@/components/ResultCharacter';
import type { StatsModalMeData, StatsHistoryEntry } from '@/components/StatsModal';
import LeaderboardFallback from '@/components/LeaderboardFallback';
import UiDevModal from '@/components/UiDevModal';
import { HELP_MENU_HASH } from '@/components/helpMenuHash';
import MoreMenuModal from '@/components/MoreMenuModal';
import OverlayShell from '@/components/OverlayShell';
import AccountView from '@/components/AccountView';
import ArchiveScoreHistory, { archiveScores } from '@/components/ArchiveScoreHistory';
import ArchiveView from '@/components/ArchiveView';
import HallOfFameView from '@/components/HallOfFameView';

// Lazy load LeaderboardView for faster modal open
const LeaderboardView = dynamic(() => import('@/components/LeaderboardView'), {
  ssr: false,
  loading: () => <LeaderboardFallback />,
});
import { api } from '@/lib/api';
import type { ResultsAttempt } from '@/lib/api/types';
import {
  cachedApi,
  fetchMeFresh,
  getCachedArchivePuzzle,
  getCachedResultsHistory,
  invalidateMeCache,
  publishArchiveResult,
  prefetchAccount,
  prefetchArchiveMonthAndPuzzles,
  prefetchHallOfFame,
  prefetchLeaderboard,
  readCachedArchivePuzzle,
  readCachedMe,
} from '@/lib/api/cached';
import { addDays, monthEnd, monthIdFromDate, monthStart } from '@/lib/date';
import { isArchiveDate } from '@/lib/archive';
import { getPrefs } from '@/lib/prefs';
import { clearLegacyPlayModePreference, readDevPlayMode, writeDevPlayMode, IS_DEV_PLAY_MODE_ENV } from '@/lib/playMode';
import {
  CHEAT_TIMEOUT_MS,
  CHEAT_CODE_LENGTH,
  TAP_COUNT_THRESHOLD,
  TAP_WINDOW_MS,
  GAME_BUFFER_PX,
  STORAGE_KEYS,
  isCheatCode,
  CLOSENESS_THRESHOLD_DEV,
  CLOSENESS_THRESHOLD_PROD,
  DEFAULT_LIVES,
} from '@/constants';
import {
  getPuzzleNumber,
  getPuzzleNumberFromNyDateString,
  getNewYorkDateString,
  onGameEvent,
  emitGameEvent,
  PuzzleData,
  generatePuzzleParallel,
  cancelRustRequest,
  cancelWasmRequest,
  fetchDailyPuzzle,
  getDailySeed,
  GenerationProgress,
  GeneratorBackend,
  preloadWasm,
  TILE_SIZE,
  DEFAULT_HINT_MODE,
} from '@/game';
import { LAUNCH_DATE_NY } from '@/game/puzzleGenerator';
import {
  getPlayerStats,
  getAllPlayerStats,
  mergePlayerStats,
  savePlayerStats,
  saveTodaysResult,
  saveTodaysResultForMode,
  upsertTodaysResult,
  upsertTodaysResultForMode,
  getTodaysResult,
  getTodaysResultForMode,
  getStorageScope,
  getCachedPuzzle,
  cachePuzzle,
  saveInProgressState,
  saveTrailInProgressState,
  getInProgressState,
  clearInProgressState,
  recordLeaderboardRank,
  recordTrailLeaderboardRanks,
  setTodaysResultForDev,
  setStorageScope,
  getTodaysTrailResult,
  saveTodaysTrailResult,
  toTrailResult,
  clearTrailInProgressState,
  getArchiveBestResult,
  hasGenuineArchiveScore,
  saveArchiveBestResult,
} from '@/utils/storage';
import { useBoardInput, type SceneInput } from '@/lib/measurement/useBoardInput';
import { useSurfaceMeasurement } from '@/lib/measurement/useSurfaceMeasurement';
import { useGameMeasurement, useOpenMeasurement } from '@/lib/measurement/useGameMeasurement';
import type { Context } from '@/lib/measurement/events';
import { track } from '@/lib/measurement/client';
import { useAdConsent } from '@/utils/consent';
import { buildMazeMaskDataUrl } from '@/utils/mazeMask';
import type { PlayerStats, DailyStats, GameState, Direction, Position, HintMode, GameMode, TrailResult } from '@/game/types';
import type { GameControls } from '@/game/PhaserGame';
import { useGlobalSwipeMoves } from '@/game/useGlobalSwipeMoves';
import { formatTime } from '@/utils/storage';
import styles from '@/app/page.module.css';

// Calculate time until next puzzle (midnight ET)
function getTimeUntilMidnightET(): { hours: number; minutes: number; seconds: number; totalMs: number } {
  const now = new Date();
  // Get current time in ET
  const etString = now.toLocaleString('en-US', { timeZone: 'America/New_York' });
  const etNow = new Date(etString);

  // Calculate midnight ET
  const midnightET = new Date(etNow);
  midnightET.setHours(24, 0, 0, 0);

  const totalMs = midnightET.getTime() - etNow.getTime();
  const totalSeconds = Math.floor(totalMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return { hours, minutes, seconds, totalMs };
}

function formatCountdown(time: { hours: number; minutes: number; seconds: number }): string {
  const h = time.hours;
  const m = time.minutes.toString().padStart(2, '0');
  const s = time.seconds.toString().padStart(2, '0');
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

const GUEST_IMPORT_OWNER_KEY = 'mazle_guest_history_owner_user_v1';

type ServerDailyResult = {
  date: string;
  mode?: GameMode;
  completed: boolean;
  timeMs: number | null;
  moveCount?: number | null;
  par?: number | null;
  cleanPar?: boolean | null;
  attemptsUsed: number | null;
  attemptScores?: number[] | null;
  attempts?: ResultsAttempt[] | null;
  isRecent?: boolean;
};

function readGuestOwner(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(GUEST_IMPORT_OWNER_KEY);
  } catch {
    return null;
  }
}

function canAdoptGuestHistory(userId: string): boolean {
  const owner = readGuestOwner();
  return !owner || owner === userId;
}

function ensureGuestOwner(userId: string): void {
  if (typeof window === 'undefined') return;
  const owner = readGuestOwner();
  if (owner && owner !== userId) return;
  try {
    localStorage.setItem(GUEST_IMPORT_OWNER_KEY, userId);
  } catch {
    // ignore
  }
}

function resolveAttemptsUsed(result: DailyStats): number | null {
  if (!result) return null;
  if (typeof result.attemptsUsed === 'number' && Number.isFinite(result.attemptsUsed)) {
    return Math.min(DEFAULT_LIVES, Math.max(1, Math.floor(result.attemptsUsed)));
  }
  const failedAttempts = result.attempts?.length ?? 0;
  return Math.min(DEFAULT_LIVES, Math.max(1, failedAttempts + 1));
}

function buildPlaceholderAttempts(attemptsUsed: number | null | undefined): Array<{ moveCount: number; path: Position[] }> {
  if (!attemptsUsed || attemptsUsed <= 1) return [];
  return Array.from({ length: Math.max(0, attemptsUsed - 1) }, () => ({ moveCount: 0, path: [] }));
}

function resolveAttemptScore(attempt: any): number {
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
}

function getAttemptScores(attempts: any[] | undefined): number[] | null {
  if (!Array.isArray(attempts) || attempts.length === 0) return null;
  return attempts.map(resolveAttemptScore);
}

function buildDailyStatsFromServer(result: ServerDailyResult, fallbackMode: GameMode = 'classic'): DailyStats {
  const mode: GameMode = result.mode === 'trail' ? 'trail' : result.mode === 'classic' ? 'classic' : fallbackMode;
  const timeMs = typeof result.timeMs === 'number' && Number.isFinite(result.timeMs) ? Math.max(0, Math.round(result.timeMs)) : 0;
  const puzzleNumber = getPuzzleNumberFromNyDateString(result.date);

  if (mode === 'trail') {
    const rawMoveCount = typeof result.moveCount === 'number' && Number.isFinite(result.moveCount) ? Math.max(1, Math.round(result.moveCount)) : 0;
    const rawPar = typeof result.par === 'number' && Number.isFinite(result.par) ? Math.max(1, Math.round(result.par)) : 0;
    return {
      date: result.date,
      mode: 'trail',
      completed: true,
      isRecent: result.isRecent,
      timeMs,
      moveCount: rawMoveCount,
      puzzleNumber,
      optimalMoves: rawPar || undefined,
      par: rawPar || undefined,
      cleanPar: result.cleanPar ?? (rawMoveCount > 0 && rawPar > 0 ? rawMoveCount === rawPar : undefined),
      attemptsUsed: undefined,
    };
  }

  const completed = !!result.completed;
  const attemptsUsed = typeof result.attemptsUsed === 'number' ? result.attemptsUsed : undefined;
  const serverAttempts =
    Array.isArray(result.attempts) && result.attempts.length > 0
      ? result.attempts.map((attempt) => ({
          moveCount: typeof attempt.moveCount === 'number' && Number.isFinite(attempt.moveCount) ? Math.round(attempt.moveCount) : 0,
          correctMoves:
            typeof attempt.correctMoves === 'number' && Number.isFinite(attempt.correctMoves)
              ? Math.round(attempt.correctMoves)
              : undefined,
          deviationIndex:
            typeof attempt.deviationIndex === 'number' && Number.isFinite(attempt.deviationIndex)
              ? Math.round(attempt.deviationIndex)
              : undefined,
          failedAt: attempt.failedAt ?? undefined,
          path: Array.isArray(attempt.path) ? attempt.path : [],
        }))
      : null;
  const attemptsFromScores =
    Array.isArray(result.attemptScores) && result.attemptScores.length > 0
      ? result.attemptScores.map((score) => ({ moveCount: score, path: [] as Position[] }))
      : null;
  return {
    date: result.date,
    mode: 'classic',
    completed,
    failed: !completed,
    timeMs,
    moveCount: 0,
    puzzleNumber,
    attemptsUsed,
    attempts: serverAttempts ?? attemptsFromScores ?? buildPlaceholderAttempts(attemptsUsed),
  };
}

function mergeServerResultIntoLocal(server: ServerDailyResult, local: DailyStats | null, fallbackMode: GameMode = 'classic'): DailyStats {
  const base = buildDailyStatsFromServer(server, fallbackMode);
  if (!local || local.date !== server.date) return base;

  const next: DailyStats = { ...base };
  if (base.mode === 'trail') {
    if (!next.moveCount && typeof local.moveCount === 'number' && local.moveCount > 0) {
      next.moveCount = local.moveCount;
    }
    const localPar = local.par ?? local.optimalMoves;
    if (!next.par && typeof localPar === 'number' && localPar > 0) {
      next.par = localPar;
      next.optimalMoves = localPar;
    }
    if (next.cleanPar == null) {
      next.cleanPar = local.cleanPar ?? (next.moveCount > 0 && (next.par ?? 0) > 0 ? next.moveCount === next.par : undefined);
    }
    if (!next.seed && local.seed) next.seed = local.seed;
    if (!next.leaderboardRanks && local.leaderboardRanks) next.leaderboardRanks = local.leaderboardRanks;
    if (next.timeMs <= 0 && typeof local.timeMs === 'number' && Number.isFinite(local.timeMs) && local.timeMs > 0) {
      next.timeMs = local.timeMs;
    }
    if (typeof local.puzzleNumber === 'number' && Number.isFinite(local.puzzleNumber) && local.puzzleNumber > 0) {
      next.puzzleNumber = local.puzzleNumber;
    }
    return next;
  }

  if (typeof local.puzzleNumber === 'number' && Number.isFinite(local.puzzleNumber)) {
    next.puzzleNumber = local.puzzleNumber;
  }
  if (typeof local.moveCount === 'number' && Number.isFinite(local.moveCount) && local.moveCount > 0) {
    next.moveCount = local.moveCount;
  }
  if (typeof local.optimalMoves === 'number' && Number.isFinite(local.optimalMoves) && local.optimalMoves > 0) {
    next.optimalMoves = local.optimalMoves;
  }
  if (typeof local.par === 'number' && Number.isFinite(local.par) && local.par > 0) {
    next.par = local.par;
  }

  const serverHasAttempts = Array.isArray(base.attempts) && base.attempts.length > 0;
  const localHasAttempts = Array.isArray(local.attempts) && local.attempts.length > 0;

  if (!serverHasAttempts && localHasAttempts) {
    next.attempts = local.attempts;
  }
  if ((next.timeMs ?? 0) <= 0 && typeof local.timeMs === 'number' && Number.isFinite(local.timeMs) && local.timeMs > 0) {
    next.timeMs = local.timeMs;
  }
  if (next.attemptsUsed == null && typeof local.attemptsUsed === 'number') {
    next.attemptsUsed = local.attemptsUsed;
  }
  if (local.leaderboardRank != null && next.leaderboardRank == null) {
    next.leaderboardRank = local.leaderboardRank;
  }

  return next;
}

// Dynamic import for Phaser (client-side only)
const PhaserGame = dynamic(() => import('@/game/PhaserGame'), {
  ssr: false,
  loading: () => null,
});

// Keep for potential future use (e.g., auto-enable in dev builds)
const _DEVTOOLS_BUILD_FLAG =
  process.env.NEXT_PUBLIC_DEVTOOLS_ENABLED === 'true';

const LEADERBOARD_LIMIT = 200;
const UI_DEV_CODE = 'uiuiuiui';

function isDateSeedString(seed: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(seed.trim());
}

function readSeedParamFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('seed');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 120) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

function buildShareUrl(seed: string): string {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://mazle.io';
  const trimmed = seed.trim();
  return trimmed ? `${origin}/?seed=${encodeURIComponent(trimmed)}` : origin;
}

function buildArchiveShareUrl(date: string): string {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://mazle.io';
  const trimmed = date.trim();
  return trimmed ? `${origin}/play/${encodeURIComponent(trimmed)}` : origin;
}

function clearSeedParamFromUrl(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('seed')) return;
  url.searchParams.delete('seed');
  const next = `${url.pathname}${url.search ? url.search : ''}${url.hash}`;
  window.history.replaceState(null, '', next);
}

function formatSeedLabel(seed: string): string {
  return `SEED ${seed.length > 18 ? `${seed.slice(0, 18)}…` : seed}`;
}

function formatArchiveHeaderDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
  const d = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!, 12, 0, 0));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

const IS_UI_DEV_ENV = process.env.NEXT_PUBLIC_ENV === 'dev' || process.env.NEXT_PUBLIC_ENV === 'dev-test';

const IS_PROD = process.env.NEXT_PUBLIC_ENV === 'prod';
const HELP_SEEN_KEY = `mazle_seen_help_${HELP_MENU_HASH}`;
// Ads disabled temporarily - flip to true and restore env var logic to re-enable
const ADS_ENABLED = false;
const ADSENSE_TOP_SLOT = ADS_ENABLED ? (process.env.NEXT_PUBLIC_ADSENSE_SLOT_MOBILE_TOP ?? '') : '';
const ADSENSE_BOTTOM_SLOT = ADS_ENABLED ? (process.env.NEXT_PUBLIC_ADSENSE_SLOT_BOTTOM ?? '') : '';
const AD_BANNER_HEIGHT = 50;

type ArchiveLoadError = {
  kind: 'invalid' | 'locked' | 'missing' | 'unknown';
  message: string;
  date?: string;
};

export interface MazleHomeProps {
  fromChallenge?: boolean;
  initialArchiveDate?: string;
}

export default function MazleHome({ initialArchiveDate, fromChallenge = false }: MazleHomeProps = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const todayNy = useMemo(() => getNewYorkDateString(), []);
  const normalizedInitialArchiveDate = useMemo(() => {
    if (!initialArchiveDate) return null;
    const trimmed = initialArchiveDate.trim();
    return trimmed || null;
  }, [initialArchiveDate]);
  const [puzzle, setPuzzle] = useState<PuzzleData | null>(null);
  const [puzzleNumber, setPuzzleNumber] = useState(0);
  const [puzzleLabel, setPuzzleLabel] = useState<string | null>(null);
  const [puzzleMode, setPuzzleMode] = useState<'daily' | 'archive' | 'seed'>(
    normalizedInitialArchiveDate ? 'archive' : 'daily'
  );
  const [archiveDate, setArchiveDate] = useState<string | null>(normalizedInitialArchiveDate);
  const [archiveLoadError, setArchiveLoadError] = useState<ArchiveLoadError | null>(null);
  const [archivePaywallDate, setArchivePaywallDate] = useState<string | null>(null);
  const [archiveScoreRecord, setArchiveScoreRecord] = useState<DailyStats | null>(null);
  const [playMode, setPlayMode] = useState<GameMode>('classic');
  const [trailResult, setTrailResult] = useState<TrailResult | null>(null);
  const [trailRunResult, setTrailRunResult] = useState<TrailResult | null>(null);
  const isScoredDaily = puzzleMode === 'daily' && !puzzleLabel;
  const [activeSeed, setActiveSeed] = useState('');
  const [seedInput, setSeedInput] = useState('');
  const [renderKey, setRenderKey] = useState(0);
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [statsMe, setStatsMe] = useState<StatsModalMeData | null>(() => readCachedMe(playMode) as StatsModalMeData | null);
  const [statsAccountHistory, setStatsAccountHistory] = useState<StatsHistoryEntry[] | null>(null);
  const [accountMe, setAccountMe] = useState<Awaited<ReturnType<typeof cachedApi.me>> | null>(() => readCachedMe(playMode));
  const [showShareCard, setShowShareCard] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showDevTools, setShowDevTools] = useState(false);
  const [showUiDevModal, setShowUiDevModal] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [showHallOfFame, setShowHallOfFame] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [accountSignInCallbackUrl, setAccountSignInCallbackUrl] = useState<string | undefined>(undefined);
  const [showArchive, setShowArchive] = useState(false);
  const [selectedBackend, setSelectedBackend] = useState<GeneratorBackend>('auto');
  const [lastUsedBackend, setLastUsedBackend] = useState<'rust-backend' | 'wasm' | null>(null);
  const [gameResult, setGameResult] = useState<{ moveCount: number; timeMs: number; failed?: boolean; attempts?: any[] } | null>(null);
  const [previousResult, setPreviousResult] = useState<DailyStats | null>(null);
  const [isGameReady, setIsGameReady] = useState(false);
  const [isMobileDevice, setIsMobileDevice] = useState(false);
  const [adsReady, setAdsReady] = useState(false);
  const { consentReady } = useAdConsent();
  const [isPlaying, setIsPlaying] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState<GenerationProgress | null>(null);
  const [showInlineResult, setShowInlineResult] = useState(false);
  const [isFreshCompletion, setIsFreshCompletion] = useState(false); // True when game completed this session (not loaded from storage)
  const [hintsEnabled, setHintsEnabled] = useState(true);
  const [hintMode, setHintMode] = useState<HintMode>(DEFAULT_HINT_MODE);
  const [devMaxLives, setDevMaxLives] = useState(DEFAULT_LIVES);
  const [lifeFlash, setLifeFlash] = useState(false);
  const [nextPuzzleCountdown, setNextPuzzleCountdown] = useState(() => getTimeUntilMidnightET());
  const [hasPendingRestore, setHasPendingRestore] = useState(false);
  const [initialStats, setInitialStats] = useState<{
    lives?: number;
    currentAttemptMoves?: number;
    moveCount?: number;
    elapsedTimeMs?: number;
    penaltyTimeMs?: number;
    maxLives?: number;
  } | null>(null);
  const [startBatchInput, setStartBatchInput] = useState('');
  const [closenessThreshold, setClosenessThreshold] = useState<number>(
    IS_PROD ? CLOSENESS_THRESHOLD_PROD : CLOSENESS_THRESHOLD_DEV
  );
  const [adStatus, setAdStatus] = useState<{ top: 'filled' | 'unfilled' | null; bottom: 'filled' | 'unfilled' | null }>({
    top: null,
    bottom: null,
  });
  const gameControlsRef = useRef<GameControls | null>(null);
  const generationAbortRef = useRef<AbortController | null>(null);
  const inFlightSeedRef = useRef<string | null>(null);
  const debugModeRef = useRef(false);
  const cheatBufferRef = useRef('');
  const wakeLockRef = useRef<any>(null);
  const cheatTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const gameFrameRef = useRef<HTMLDivElement | null>(null);
  const gameStageRef = useRef<HTMLDivElement | null>(null);
  const adTopRef = useRef<HTMLDivElement | null>(null);
  const adBottomRef = useRef<HTMLDivElement | null>(null);
  const adsReadyTimeoutRef = useRef<number | null>(null);
  const adTimeoutsRef = useRef<{ top?: number; bottom?: number }>({});
  const lifeFlashTimerRef = useRef<number | null>(null);
  const solutionRevealKeyRef = useRef('');
  const deadFiguresShownRef = useRef(false);
  const pendingFailedCompletionRef = useRef<{ result: { moveCount: number; timeMs: number; optimalMoves: number; failed?: boolean; attempts?: any[] } } | null>(null);
  const penaltySettledRef = useRef(false);
  const penaltyFallbackTimerRef = useRef<number | null>(null);
  const hintsPrefLoadedRef = useRef(false);
  const tapTimestampsRef = useRef<number[]>([]);
  const lastDevToolsTouchTsRef = useRef<number>(0);
  const devToolsTapTargetRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingRestoreRef = useRef<Parameters<GameControls['restoreState']>[0] | null>(null);
  const pendingUrlSeedRef = useRef<string | null>(null);
  const puzzleModeRef = useRef<'daily' | 'archive' | 'seed'>(
    normalizedInitialArchiveDate ? 'archive' : 'daily'
  );
  const archiveDateRef = useRef<string | null>(normalizedInitialArchiveDate);
  const archiveLoadSeqRef = useRef(0);
  const archiveCompletionSavedRef = useRef(false);
  const playModeRef = useRef<GameMode>('classic');
  const puzzleRef = useRef<PuzzleData | null>(null);
  const puzzleNumberRef = useRef(0);
  const hintsEnabledRef = useRef(hintsEnabled);
  const hintModeRef = useRef(hintMode);
  const devMaxLivesRef = useRef(devMaxLives);
  const isPlayingRef = useRef(isPlaying);
  const wakeLockRequestInFlightRef = useRef(false);
  const wakeLockReleaseHandlerRef = useRef<((ev: Event) => void) | null>(null);
  const analyticsStartSentRef = useRef(false);
  const analyticsViewSentRef = useRef<string | null>(null);
  const [liveAttempts, setLiveAttempts] = useState<GameState['attempts']>([]);
  const [reviewAttemptIndex, setReviewAttemptIndex] = useState<number | null>(null);
  const [showReplayButton, setShowReplayButton] = useState(false);
  const [analysisAnimationComplete, setAnalysisAnimationComplete] = useState(false);
  const [solutionShown, setSolutionShown] = useState(false);
  const [mazeMaskUrl, setMazeMaskUrl] = useState<string | null>(null);
  const [replayHeld, setReplayHeld] = useState(false);
  const replayHeldTimer = useRef<number>(0);
  const [tapToPlayHeld, setTapToPlayHeld] = useState(false);
  const tapToPlayHeldTimer = useRef<number>(0);
  const [isIdentityChecked, setIsIdentityChecked] = useState(false);
  const identitySyncEpochRef = useRef(0);
  const trailSubmitKeysRef = useRef<Set<string>>(new Set());
  const classicSubmitKeysRef = useRef<Set<string>>(new Set());
  const isArchiveMode = puzzleMode === 'archive';
  const effectivePlayMode: GameMode = isArchiveMode ? 'classic' : playMode;
  const getEffectivePlayMode = useCallback(
    (): GameMode => (puzzleModeRef.current === 'archive' ? 'classic' : playModeRef.current),
    []
  );

  const measurementScope = isScoredDaily ? 'daily' : puzzleMode === 'archive' ? 'archive' : 'practice';
  const measurement = useMemo<Context>(() => ({
    date: archiveDate && measurementScope === 'archive' ? archiveDate : todayNy,
    mode: effectivePlayMode,
    scope: measurementScope,
  }), [measurementScope, effectivePlayMode, archiveDate, todayNy]);
  useGameMeasurement(measurement, !!puzzle && isGameReady, showHelp, false, isIdentityChecked);
  useOpenMeasurement('stats_open', showStats, measurement);
  useOpenMeasurement('leaderboard_open', showLeaderboard, measurement);

  const solutionRevealKey = useMemo(() => {
    if (effectivePlayMode !== 'classic') return '';
    const seed =
      activeSeed ||
      (puzzleMode === 'daily' ? todayNy : puzzleMode === 'archive' ? (archiveDate ?? '') : '') ||
      `p${puzzleNumber}`;
    return `mazle_solution_shown_v2:${seed}:${getStorageScope()}`;
  }, [effectivePlayMode, puzzleMode, todayNy, activeSeed, archiveDate, puzzleNumber, accountMe?.userId]);

  useEffect(() => {
    solutionRevealKeyRef.current = solutionRevealKey;
  }, [solutionRevealKey]);

  const hasPersistedSolutionShown = useCallback(() => {
    const key = solutionRevealKeyRef.current;
    if (!key) return false;
    try {
      return localStorage.getItem(key) === 'true';
    } catch {
      return false;
    }
  }, []);

  const markSolutionShown = useCallback(() => {
    setSolutionShown(true);
    const key = solutionRevealKeyRef.current;
    if (!key) return;
    try {
      localStorage.setItem(key, 'true');
    } catch {
      // Ignore storage errors (private mode).
    }
  }, []);

  useEffect(() => {
    if (!puzzle || effectivePlayMode !== 'classic') {
      setSolutionShown(false);
      return;
    }
    if (!gameResult && !previousResult) {
      setSolutionShown(false);
      return;
    }
    try {
      setSolutionShown(Boolean(solutionRevealKey && localStorage.getItem(solutionRevealKey) === 'true'));
    } catch {
      setSolutionShown(false);
    }
  }, [puzzle, effectivePlayMode, solutionRevealKey, gameResult, previousResult]);

  useEffect(() => {
    if (!puzzle) {
      setMazeMaskUrl(null);
      return;
    }
    setMazeMaskUrl(buildMazeMaskDataUrl(puzzle));
  }, [puzzle]);

  const resetSolutionFlowState = useCallback(() => {
    if (penaltyFallbackTimerRef.current !== null) {
      window.clearTimeout(penaltyFallbackTimerRef.current);
      penaltyFallbackTimerRef.current = null;
    }
    pendingFailedCompletionRef.current = null;
    penaltySettledRef.current = false;
    deadFiguresShownRef.current = false;
  }, []);

  const finalizePendingFailedShare = useCallback(() => {
    const pending = pendingFailedCompletionRef.current;
    if (!pending) return;
    if (penaltyFallbackTimerRef.current !== null) {
      window.clearTimeout(penaltyFallbackTimerRef.current);
      penaltyFallbackTimerRef.current = null;
    }
    // Both the scene flash and the clock flight have settled. Let the
    // markers finish fading in before the modal obscures the board.
    const openResult = () => {
      if (pendingFailedCompletionRef.current !== pending) return;
      pendingFailedCompletionRef.current = null;
      setIsPlaying(false);
      setInitialStats({
        lives: 0,
        currentAttemptMoves: pending.result.optimalMoves,
        elapsedTimeMs: pending.result.timeMs,
        penaltyTimeMs: 0,
      });
      setShowShareCard(true);
    };
    const controls = gameControlsRef.current;
    if (!controls) return openResult();
    deadFiguresShownRef.current = true;
    controls.showDeadFigures(pending.result.attempts ?? [], openResult);
  }, []);

  useEffect(() => {
    const unsubscribe = onGameEvent('penaltyAnimationComplete', (data) => {
      if (!(data as { final?: boolean } | null)?.final) return;
      penaltySettledRef.current = true;
      finalizePendingFailedShare();
    });
    return () => {
      unsubscribe();
      if (penaltyFallbackTimerRef.current !== null) {
        window.clearTimeout(penaltyFallbackTimerRef.current);
        penaltyFallbackTimerRef.current = null;
      }
    };
  }, [finalizePendingFailedShare]);

  // Keep devMaxLivesRef in sync
  useEffect(() => {
    devMaxLivesRef.current = devMaxLives;
  }, [devMaxLives]);

  // Production always boots into the default internal mode (classic). Only
  // dev/dev-test builds may restore an internal Open Trail session choice.
  useEffect(() => {
    clearLegacyPlayModePreference();
    const initial = readDevPlayMode();
    playModeRef.current = initial;
    setPlayMode(initial);
  }, []);

  useEffect(() => {
    playModeRef.current = playMode;
  }, [playMode]);

  useEffect(() => {
    puzzleRef.current = puzzle;
  }, [puzzle]);

  useEffect(() => {
    puzzleNumberRef.current = puzzleNumber;
  }, [puzzleNumber]);

  // Sync archive first/best score record (Classic-only) per signed-in account, or guest-local scope for free recent puzzles
  useEffect(() => {
    if (puzzleMode !== 'archive' || !archiveDate || !isArchiveDate(archiveDate)) {
      setArchiveScoreRecord(null);
      return;
    }
    const isUser = accountMe?.mode === 'user' && !!accountMe.userId;
    const scope = isUser ? `user:${accountMe.userId}` : 'guest';
    const localBest = getArchiveBestResult(archiveDate, scope, 'classic');
    setArchiveScoreRecord(localBest && hasGenuineArchiveScore(localBest) ? localBest : null);

    if (!isUser) return;
    let cancelled = false;
    getCachedResultsHistory('classic')
      .then((res) => {
        if (cancelled) return;
        const row = res.history.find((h) => h.date === archiveDate && (h.mode ?? 'classic') === 'classic');
        if (!row) return;
        const attemptsFromScores =
          Array.isArray(row.attemptScores) && row.attemptScores.length > 0
            ? row.attemptScores.map((score) => ({ moveCount: score, path: [] }))
            : undefined;
        const serverEntry: DailyStats = {
          date: row.date,
          mode: 'classic',
          completed: row.completed,
          failed: !row.completed,
          isRecent: row.isRecent,
          timeMs: row.timeMs ?? 0,
          moveCount: row.moveCount ?? 0,
          puzzleNumber: getPuzzleNumberFromNyDateString(row.date),
          attemptsUsed: row.attemptsUsed ?? undefined,
          attempts: attemptsFromScores,
          firstResult: row.firstResult ?? undefined,
        };
        if (!hasGenuineArchiveScore(serverEntry)) return;
        if (row.isRecent) {
          setArchiveScoreRecord(saveArchiveBestResult(serverEntry, scope, 'server').best);
        } else {
          setArchiveScoreRecord(serverEntry);
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [puzzleMode, archiveDate, accountMe?.mode, accountMe?.userId]);

  useEffect(() => {
    puzzleModeRef.current = puzzleMode;
  }, [puzzleMode]);

  useEffect(() => {
    archiveDateRef.current = archiveDate;
  }, [archiveDate]);

  // Prefetch stats modal data (me + history) so modal opens instantly
  const refreshStatsData = useCallback(() => {
    const mode = playModeRef.current;
    setStats(getPlayerStats(undefined, undefined, mode));
    fetchMeFresh(mode)
      .then((me) => {
        setStatsMe(me as StatsModalMeData | null);
        if (me?.mode === 'user' && me?.userId) {
          const history = getStorageScope() === `user:${me.userId}`
            ? getCachedResultsHistory(mode, true)
            : api.resultsHistory(mode);
          history
            .then((res) => {
              const mapped = res.history
                .map((row) => ({
                  date: row.date,
                  mode: row.mode ?? mode,
                  completed: row.completed,
                  timeMs: row.timeMs ?? null,
                  moveCount: row.moveCount ?? null,
                  par: row.par ?? null,
                  cleanPar: row.cleanPar ?? null,
                  attemptsUsed: row.attemptsUsed ?? null,
                  attemptScores: row.attemptScores ?? null,
                  isRecent: row.isRecent,
                  puzzleNumber: getPuzzleNumberFromNyDateString(row.date),
                }))
                .sort((a: StatsHistoryEntry, b: StatsHistoryEntry) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
              setStatsAccountHistory(mapped);
            })
            .catch(() => setStatsAccountHistory([]));
        } else {
          setStatsAccountHistory(null);
        }
      })
      .catch(() => null);
  }, []);

  useEffect(() => {
    const runPrefetch = () => {
      prefetchAccount(playMode);
      prefetchLeaderboard(todayNy, LEADERBOARD_LIMIT);
      // Prefetch hall of fame for yesterday (default view) ± 2 days
      const yesterday = addDays(todayNy, -1);
      const hofDates: string[] = [];
      for (let i = -2; i <= 2; i++) {
        hofDates.push(addDays(yesterday, i));
      }
      prefetchHallOfFame(hofDates, playMode);
      const archiveMonth = monthIdFromDate(yesterday);
      const rawFrom = monthStart(archiveMonth);
      const rawTo = monthEnd(archiveMonth);
      const archiveFrom = rawFrom < LAUNCH_DATE_NY ? LAUNCH_DATE_NY : rawFrom > yesterday ? yesterday : rawFrom;
      const archiveTo = rawTo < LAUNCH_DATE_NY ? LAUNCH_DATE_NY : rawTo > yesterday ? yesterday : rawTo;
      if (archiveFrom <= archiveTo) {
        prefetchArchiveMonthAndPuzzles(archiveFrom, archiveTo, todayNy, (href) => router.prefetch(href));
      }
      // Prefetch stats modal data
      refreshStatsData();
    };

    const ric = (window as any).requestIdleCallback as ((cb: IdleRequestCallback, opts?: { timeout: number }) => number) | undefined;
    const cic = (window as any).cancelIdleCallback as ((id: number) => void) | undefined;
    if (typeof ric === 'function') {
      const id = ric(runPrefetch, { timeout: 500 });
      return () => cic?.(id);
    }

    const id = window.setTimeout(runPrefetch, 250);
    return () => window.clearTimeout(id);
  }, [todayNy, playMode]);

  // Refresh stats data when modal opens (catches results saved after gameComplete prefetch)
  useEffect(() => {
    if (showStats) {
      refreshStatsData();
    }
  }, [showStats, refreshStatsData]);

  // Reset first-move analytics when the active puzzle or internal mode changes.
  useEffect(() => {
    analyticsStartSentRef.current = false;
  }, [activeSeed, playMode]);

  useEffect(() => {
    const key = `${playMode}:${todayNy}`;
    if (analyticsViewSentRef.current === key) return;
    analyticsViewSentRef.current = key;
    api.analyticsView({ date: todayNy, mode: playMode }).catch(() => null);
  }, [todayNy, playMode]);

  const applyStoredResult = useCallback((result: DailyStats | null) => {
    if (isPlayingRef.current) return;
    if (result && result.date !== todayNy) return;

    if (debugModeRef.current) return;

    if (!result) {
      setPreviousResult(null);
      setGameResult(null);
      setInitialStats(null);
      return;
    }

    setPreviousResult(result);
    setGameResult({
      moveCount: result.moveCount,
      timeMs: result.timeMs,
      attempts: result.attempts,
      failed: result.failed ?? !result.completed,
    });
    deadFiguresShownRef.current = false;
    setShowShareCard(false);
    setShowInlineResult(false);
    setIsPlaying(false);
    setIsFreshCompletion(false);
    pendingRestoreRef.current = null;
    setHasPendingRestore(false);
    clearInProgressState();

    // initialStats will be set by the effect below when puzzle becomes available
  }, [todayNy, clearInProgressState]);

  useEffect(() => {
    if (!puzzle) return;
    if (playMode === 'trail') {
      // Trail result counter: show the locked daily trail moves frozen on the board.
      if (trailResult && puzzleMode === 'daily' && !puzzleLabel) {
        setInitialStats({
          lives: DEFAULT_LIVES,
          moveCount: trailResult.moveCount,
          currentAttemptMoves: trailResult.moveCount,
          elapsedTimeMs: 0,
          penaltyTimeMs: 0,
        });
      }
      return;
    }
    if (!previousResult) return;
    const failed = previousResult.failed ?? !previousResult.completed;
    // A fresh loss is persisted before its final +30s lands. The live HUD
    // owns that increment until the result opens.
    if (failed && isPlayingRef.current) return;
    const failedAttempts = previousResult.attempts?.length ?? 0;
    const livesRemaining = failed ? 0 : DEFAULT_LIVES - failedAttempts;
    setInitialStats({
      lives: livesRemaining,
      currentAttemptMoves: puzzle.optimalMoves,
      elapsedTimeMs: previousResult.timeMs,
      penaltyTimeMs: 0,
    });
  }, [previousResult, puzzle, playMode, trailResult, puzzleMode, puzzleLabel]);

  useEffect(() => {
    let cancelled = false;
    setIsIdentityChecked(false);
    const epoch = identitySyncEpochRef.current + 1;
    identitySyncEpochRef.current = epoch;

    const run = async () => {
      let meError = false;
      let me = null as Awaited<ReturnType<typeof cachedApi.me>> | null;
      const requestedMode = playModeRef.current;
      try {
        me = await cachedApi.me(requestedMode);
        setAccountMe(me);
        setStatsMe(me as StatsModalMeData | null);
      } catch {
        meError = true;
        me = null;
        setAccountMe(null);
        setStatsMe(null);
      }
      if (cancelled || identitySyncEpochRef.current !== epoch) return;

      const userId = me?.mode === 'user' ? me.userId : null;
      const fallbackScope = meError ? getStorageScope() : 'guest';
      const scope = userId ? `user:${userId}` : fallbackScope;
      setStorageScope(scope);

      if (!userId) {
        const activeMode = playModeRef.current;
        const localTrail = getTodaysTrailResult(scope);
        setStats(getPlayerStats(scope, me?.provider, activeMode));
        setTrailResult(localTrail);
        setTrailRunResult(null);

        // Check if we have a pending shared seed or are viewing an archive puzzle
        if (pendingUrlSeedRef.current || puzzleModeRef.current !== 'daily') {
          setIsIdentityChecked(true);
          return;
        }

        if (activeMode === 'classic') {
          const localClassic = getTodaysResultForMode('classic', scope);
          applyStoredResult(localClassic);
          if (!localClassic && !debugModeRef.current) {
            // Classic internal: If no completed result, check for in-progress state to restore
            const todaySeed = getDailySeed(new Date());
            const inProgressState = getInProgressState(todaySeed, scope, 'classic');
            if (inProgressState) {
              console.log('[RESUME] Found in-progress state (guest), will restore after game ready');
              pendingRestoreRef.current = inProgressState;
              setHasPendingRestore(true);
              setInitialStats({
                lives: inProgressState.lives,
                currentAttemptMoves: inProgressState.currentAttemptMoves,
                elapsedTimeMs: inProgressState.elapsedTimeMs,
                penaltyTimeMs: inProgressState.penaltyTimeMs,
              });
            }
          }
        } else if (!localTrail && !debugModeRef.current) {
          // Production trail: restore trail in-progress if today's daily is not locked.
          // Never apply/clear classic state or classic in-progress as a side effect.
          const todaySeed = getDailySeed(new Date());
          const trailInProgressState = getInProgressState(todaySeed, scope, 'trail');
          if (trailInProgressState) {
            console.log('[RESUME] Found trail in-progress state (guest), will restore after game ready');
            pendingRestoreRef.current = trailInProgressState;
            setHasPendingRestore(true);
            setInitialStats({
              lives: DEFAULT_LIVES,
              moveCount: trailInProgressState.moveCount,
              currentAttemptMoves: trailInProgressState.currentAttemptMoves,
              elapsedTimeMs: trailInProgressState.elapsedTimeMs,
              penaltyTimeMs: trailInProgressState.penaltyTimeMs,
            });
          }
        }
        setIsIdentityChecked(true);
        return;
      }

      const userScope = `user:${userId}`;
      const guestScope = 'guest';
      const canAdopt = canAdoptGuestHistory(userId);
      const activeMode = playModeRef.current;

      // Check if we have a pending shared seed or are viewing an archive puzzle
      if (pendingUrlSeedRef.current || puzzleModeRef.current !== 'daily') {
        const pendingTrail = getTodaysTrailResult(userScope);
        setTrailResult(pendingTrail);
        setTrailRunResult(null);
        setStats(getPlayerStats(userScope, me?.provider, activeMode));
        setIsIdentityChecked(true);
        return;
      }

      if (canAdopt) {
        const userStats = getAllPlayerStats(userScope, me?.provider);
        const guestStats = getAllPlayerStats(guestScope, me?.provider);
        if (guestStats.history.length > 0) {
          const merged = mergePlayerStats(userStats, guestStats);
          if (
            merged.history.length !== userStats.history.length ||
            merged.totalGamesPlayed !== userStats.totalGamesPlayed ||
            merged.totalGamesWon !== userStats.totalGamesWon
          ) {
            ensureGuestOwner(userId);
            savePlayerStats(merged, userScope);
          }
        }
      }

      const maybeAutoSubmit = async (mode: GameMode, result: DailyStats | null) => {
        if (!result || result.date !== todayNy || !result.completed) return;
        if (!getPrefs().leaderboardAutoSubmitWins) return;
        const submitKey = `${userId}:${todayNy}:${mode}`;
        if (mode === 'trail') {
          const localTrail = getTodaysTrailResult(userScope);
          if (localTrail?.leaderboardRanks) return;
          if (trailSubmitKeysRef.current.has(submitKey)) return;
          trailSubmitKeysRef.current.add(submitKey);
          try {
            const res = await api.trailLeaderboardSubmit({ date: todayNy });
            if (res?.ranks) {
              recordTrailLeaderboardRanks(todayNy, res.ranks, userScope);
            }
          } catch {
            trailSubmitKeysRef.current.delete(submitKey);
          }
          return;
        }
        if (result.leaderboardRank != null) return;
        if (classicSubmitKeysRef.current.has(submitKey)) return;
        classicSubmitKeysRef.current.add(submitKey);
        try {
          const res = await api.leaderboardSubmit({ date: todayNy });
          if (res?.rank != null) {
            recordLeaderboardRank(todayNy, res.rank, userScope, 'classic');
          }
        } catch {
          classicSubmitKeysRef.current.delete(submitKey);
        }
      };

      const syncClassic = async (): Promise<DailyStats | null> => {
        const localUser = getTodaysResultForMode('classic', userScope);
        const localGuest = canAdopt ? getTodaysResultForMode('classic', guestScope) : null;
        let serverResult: ServerDailyResult | null = null;
        try {
          const res = await api.resultsDay(todayNy, 'classic');
          serverResult = res.result ?? null;
        } catch {
          serverResult = null;
        }
        if (serverResult) {
          const merged = mergeServerResultIntoLocal(serverResult, localUser ?? localGuest ?? null, 'classic');
          upsertTodaysResultForMode('classic', merged, userScope);
          invalidateMeCache();
          await maybeAutoSubmit('classic', merged);
          return merged;
        }
        let candidate = localUser ?? localGuest;
        if (candidate && candidate.date === todayNy) {
          if (!localUser && localGuest && canAdopt) {
            ensureGuestOwner(userId);
            saveTodaysResult(candidate, userScope);
          }
          const attemptsUsed = resolveAttemptsUsed(candidate);
          const attemptScores = getAttemptScores(candidate.attempts);
          const attemptsPayload = candidate.attempts;
          try {
            const recordRes = await api.resultsRecord({
              date: todayNy,
              mode: 'classic',
              completed: candidate.completed,
              timeMs: candidate.timeMs,
              attemptsUsed: attemptsUsed ?? undefined,
              attemptScores: attemptScores ?? undefined,
              attempts: attemptsPayload ?? undefined,
            });
            if (recordRes?.result) {
              const merged = mergeServerResultIntoLocal(recordRes.result, candidate, 'classic');
              upsertTodaysResultForMode('classic', merged, userScope);
              candidate = merged;
            }
            invalidateMeCache();
          } catch {
            // ignore record failures; local state is still valid
          }
          await maybeAutoSubmit('classic', candidate);
          return candidate;
        }
        return null;
      };

      const syncTrail = async (): Promise<DailyStats | null> => {
        const localUser = getTodaysResultForMode('trail', userScope);
        const localGuest = canAdopt ? getTodaysResultForMode('trail', guestScope) : null;
        let serverResult: ServerDailyResult | null = null;
        try {
          const res = await api.resultsDay(todayNy, 'trail');
          serverResult = res.result ?? null;
        } catch {
          serverResult = null;
        }
        if (serverResult) {
          const merged = mergeServerResultIntoLocal(serverResult, localUser ?? localGuest ?? null, 'trail');
          upsertTodaysResultForMode('trail', merged, userScope);
          invalidateMeCache();
          await maybeAutoSubmit('trail', merged);
          return merged;
        }
        let candidate = localUser ?? localGuest;
        if (candidate && candidate.date === todayNy) {
          if (!localUser && localGuest && canAdopt) {
            ensureGuestOwner(userId);
            saveTodaysTrailResult(toTrailResult(localGuest), userScope);
          }
          try {
            const recordRes = await api.resultsRecord({
              date: todayNy,
              mode: 'trail',
              completed: true,
              timeMs: candidate.timeMs,
              activeTimeMs: candidate.timeMs,
              moveCount: candidate.moveCount,
              par: candidate.par ?? candidate.optimalMoves ?? 10,
              cleanPar: candidate.cleanPar,
              puzzleNumber: candidate.puzzleNumber,
              seed: candidate.seed,
            });
            if (recordRes?.result) {
              const merged = mergeServerResultIntoLocal(recordRes.result, candidate, 'trail');
              if (merged.moveCount > 0 && (merged.par ?? 0) > 0) {
                upsertTodaysResultForMode('trail', merged, userScope);
                candidate = merged;
              }
            }
            invalidateMeCache();
          } catch {
            // ignore record failures; local lock is source of truth and retries on load
          }
          await maybeAutoSubmit('trail', candidate);
          return candidate;
        }
        return null;
      };

      // In production trail mode, preserve classic data untouched: only sync /
      // auto-record / auto-submit Classic when internal Classic mode is active.
      const classicResult = activeMode === 'classic' ? await syncClassic() : null;
      if (activeMode === 'classic' && (cancelled || identitySyncEpochRef.current !== epoch)) return;
      const trailSynced = await syncTrail();
      if (cancelled || identitySyncEpochRef.current !== epoch) return;

      fetchMeFresh(playModeRef.current).then((freshMe) => {
        if (cancelled || identitySyncEpochRef.current !== epoch) return;
        setAccountMe(freshMe);
        setStatsMe(freshMe as StatsModalMeData | null);
      }).catch(() => null);

      setStats(getPlayerStats(userScope, me?.provider, activeMode));
      if (activeMode === 'classic') {
        applyStoredResult(classicResult);
      } else {
        // Trail boot: leave classic UI state empty; do not touch classic in-progress.
        setPreviousResult(null);
        setGameResult(null);
      }
      setTrailResult(trailSynced ? toTrailResult(trailSynced) : null);
      setTrailRunResult(null);

      if (pendingUrlSeedRef.current || puzzleModeRef.current !== 'daily') {
        setIsIdentityChecked(true);
        return;
      }

      // Restore in-progress state for the active mode when today's daily is not locked.
      if (activeMode === 'trail') {
        const hasLocked = !!trailSynced;
        if (!hasLocked && !debugModeRef.current) {
          const todaySeed = getDailySeed(new Date());
          let trailInProgressState = getInProgressState(todaySeed, userScope, 'trail');
          if (!trailInProgressState && canAdopt) {
            trailInProgressState = getInProgressState(todaySeed, guestScope, 'trail');
          }
          if (trailInProgressState) {
            console.log('[RESUME] Found trail in-progress state, will restore after game ready');
            pendingRestoreRef.current = trailInProgressState;
            setHasPendingRestore(true);
            setInitialStats({
              lives: DEFAULT_LIVES,
              moveCount: trailInProgressState.moveCount,
              currentAttemptMoves: trailInProgressState.currentAttemptMoves,
              elapsedTimeMs: trailInProgressState.elapsedTimeMs,
              penaltyTimeMs: trailInProgressState.penaltyTimeMs,
            });
          }
        }
      } else if (!classicResult && !debugModeRef.current) {
        const todaySeed = getDailySeed(new Date());
        let inProgressState = getInProgressState(todaySeed, userScope, 'classic');
        if (!inProgressState && canAdopt) {
          inProgressState = getInProgressState(todaySeed, guestScope, 'classic');
        }
        if (inProgressState) {
          console.log('[RESUME] Found in-progress state, will restore after game ready');
          pendingRestoreRef.current = inProgressState;
          setHasPendingRestore(true);
          setInitialStats({
            lives: inProgressState.lives,
            currentAttemptMoves: inProgressState.currentAttemptMoves,
            elapsedTimeMs: inProgressState.elapsedTimeMs,
            penaltyTimeMs: inProgressState.penaltyTimeMs,
          });
        }
      }
      refreshStatsData();
      setIsIdentityChecked(true);
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [todayNy, applyStoredResult, playMode]);

  useEffect(() => {
    if (!showShareCard && !showLeaderboard) return;
    prefetchLeaderboard(todayNy, 20);
    prefetchLeaderboard(todayNy, LEADERBOARD_LIMIT);
  }, [showShareCard, showLeaderboard, todayNy]);

  // Prefetch hall of fame when share card or hall of fame modal is shown
  useEffect(() => {
    if (!showShareCard && !showHallOfFame) return;
    const yesterday = addDays(todayNy, -1);
    const hofDates: string[] = [];
    for (let i = -2; i <= 2; i++) {
      hofDates.push(addDays(yesterday, i));
    }
    prefetchHallOfFame(hofDates, playMode);
  }, [showShareCard, showHallOfFame, todayNy, playMode]);

  // Update countdown timer every second when showing results
  useEffect(() => {
    const hasLockedTrail = puzzleMode === 'daily' && !puzzleLabel && !!trailResult;
    if (!previousResult && !showShareCard && !hasLockedTrail) return;

    const interval = setInterval(() => {
      setNextPuzzleCountdown(getTimeUntilMidnightET());
    }, 1000);

    return () => clearInterval(interval);
  }, [previousResult, showShareCard, puzzleMode, puzzleLabel, trailResult]);

  // Sync CSS custom property to the real visual viewport height (iOS-safe)
  useEffect(() => {
    function setVH() {
      const vh = window.visualViewport?.height || window.innerHeight;
      document.documentElement.style.setProperty('--vh', `${vh}px`);
    }

    window.visualViewport?.addEventListener('resize', setVH);
    window.visualViewport?.addEventListener('scroll', setVH);
    window.addEventListener('resize', setVH);
    setVH();

    return () => {
      window.visualViewport?.removeEventListener('resize', setVH);
      window.visualViewport?.removeEventListener('scroll', setVH);
      window.removeEventListener('resize', setVH);
    };
  }, []);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
    const ua = navigator.userAgent || '';
    const uaMobile = /Android|iPhone|iPad|iPod|IEMobile|BlackBerry|Opera Mini|Mobi/i.test(ua);
    const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;

    setIsMobileDevice(Boolean(uaData?.mobile) || uaMobile || coarsePointer);
  }, []);

  useEffect(() => {
    if (!isGameReady) {
      setAdsReady(false);
      if (adsReadyTimeoutRef.current !== null) {
        window.clearTimeout(adsReadyTimeoutRef.current);
        adsReadyTimeoutRef.current = null;
      }
      return;
    }

    if (adsReady) return;
    adsReadyTimeoutRef.current = window.setTimeout(() => {
      setAdsReady(true);
      adsReadyTimeoutRef.current = null;
    }, 1000);

    return () => {
      if (adsReadyTimeoutRef.current !== null) {
        window.clearTimeout(adsReadyTimeoutRef.current);
        adsReadyTimeoutRef.current = null;
      }
    };
  }, [isGameReady, adsReady]);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEYS.HINTS_ENABLED);
    if (stored !== null) {
      const enabled = stored === '1';
      hintsEnabledRef.current = enabled;
      setHintsEnabled(enabled);
    }
    const storedMode = localStorage.getItem(STORAGE_KEYS.HINT_MODE);
    if (process.env.NODE_ENV !== 'production' && (storedMode === 'discovery' || storedMode === 'sequential')) {
      setHintMode(storedMode);
    }
    hintsPrefLoadedRef.current = true;
  }, []);

  useEffect(() => {
    if (!hintsPrefLoadedRef.current) return;
    hintsEnabledRef.current = hintsEnabled;
    localStorage.setItem(STORAGE_KEYS.HINTS_ENABLED, hintsEnabled ? '1' : '0');
    gameControlsRef.current?.setHintsEnabled?.(hintsEnabled);
  }, [hintsEnabled]);

  useEffect(() => {
    if (!hintsPrefLoadedRef.current) return;
    hintModeRef.current = hintMode;
    localStorage.setItem(STORAGE_KEYS.HINT_MODE, hintMode);
    gameControlsRef.current?.setHintMode?.(hintMode);
  }, [hintMode]);

  const puzzleWidth = puzzle?.width ?? 15;
  const puzzleHeight = puzzle?.height ?? 15;
  const baseWidth = puzzleWidth * TILE_SIZE; // No buffer
  const baseHeight = puzzleHeight * TILE_SIZE; // No buffer
  const showTopAd = !!ADSENSE_TOP_SLOT;
  const showBottomAd = !!ADSENSE_BOTTOM_SLOT;
  const canRequestAds = adsReady && consentReady;

  const isPlayPath =
    pathname === '/' ||
    (puzzleMode === 'archive' && archiveDate != null && pathname === `/play/${archiveDate}`) ||
    (puzzleMode === 'archive' && normalizedInitialArchiveDate != null && pathname === `/play/${normalizedInitialArchiveDate}`);
  const isRouteOverlayOpen = !isPlayPath;
  const isModalOpen =
    showHelp ||
    showStats ||
    showShareCard ||
    showDevTools ||
    showUiDevModal ||
    showMenu ||
    showLeaderboard ||
    showHallOfFame ||
    showAccount ||
    showArchive;
  const shouldPause = isRouteOverlayOpen || isModalOpen;

  useEffect(() => {
    gameControlsRef.current?.setPaused?.(shouldPause);
  }, [shouldPause]);

  useEffect(() => {
    const targets: Record<'top' | 'bottom', boolean> = {
      top: adsReady && showTopAd,
      bottom: adsReady && showBottomAd,
    };

    const clearTimeoutFor = (key: keyof typeof targets) => {
      const timeoutId = adTimeoutsRef.current[key];
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
        adTimeoutsRef.current[key] = undefined;
      }
    };

    const ensureTimeout = (key: keyof typeof targets) => {
      if (adTimeoutsRef.current[key] !== undefined) return;
      adTimeoutsRef.current[key] = window.setTimeout(() => {
        setAdStatus((prev) => {
          if (prev[key] !== null) return prev;
          return { ...prev, [key]: 'unfilled' };
        });
        adTimeoutsRef.current[key] = undefined;
      }, 2000);
    };

    (Object.keys(targets) as Array<keyof typeof targets>).forEach((key) => {
      const shouldTrack = targets[key];
      if (!shouldTrack || adStatus[key] !== null) {
        clearTimeoutFor(key);
        return;
      }
      ensureTimeout(key);
    });
  }, [
    adsReady,
    showTopAd,
    showBottomAd,
    adStatus,
  ]);

  // Secret cheat code listener (hash-based, code not in plain text)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if user is typing in an input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      // Only track single character keys
      if (e.key.length !== 1) return;

      // Clear timeout and reset buffer after delay
      if (cheatTimeoutRef.current) {
        clearTimeout(cheatTimeoutRef.current);
      }
      cheatTimeoutRef.current = setTimeout(() => {
        cheatBufferRef.current = '';
      }, CHEAT_TIMEOUT_MS);

      // Add key to buffer
      cheatBufferRef.current += e.key.toLowerCase();

      // Keep buffer at reasonable length
      if (cheatBufferRef.current.length > 20) {
        cheatBufferRef.current = cheatBufferRef.current.slice(-20);
      }

      // Check if cheat code was entered (hash comparison)
      if (isCheatCode(cheatBufferRef.current)) {
        cheatBufferRef.current = '';
        setShowDevTools(prev => !prev);
      }

      // UI Dev modal cheat (plain text)
      if (IS_UI_DEV_ENV && cheatBufferRef.current.endsWith(UI_DEV_CODE)) {
        cheatBufferRef.current = '';
        setShowUiDevModal((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (cheatTimeoutRef.current) {
        clearTimeout(cheatTimeoutRef.current);
      }
    };
  }, []);

  const applyTodayResultForUiDev = useCallback((kind: 'clear' | 'win' | 'loss') => {
    if (!IS_UI_DEV_ENV) return;
    const todayDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const scope = getStorageScope();
    const provider = accountMe?.provider;

    if (playModeRef.current === 'trail') {
      if (kind === 'loss') return;
      if (kind === 'clear') {
        setTodaysResultForDev(null, scope, 'trail');
        clearTrailInProgressState(scope);
        setStats(getPlayerStats(scope, provider, 'trail'));
        setTrailResult(null);
        setTrailRunResult(null);
        setPreviousResult(null);
        setGameResult(null);
        setShowShareCard(false);
        setShowInlineResult(false);
        setReviewAttemptIndex(null);
        setIsFreshCompletion(false);
        setIsPlaying(false);
        setInitialStats(null);
        return;
      }

      const par = puzzle?.optimalMoves ?? 10;
      const activeTimeMs = 45_000 + Math.floor(Math.random() * 60_000);
      const moveCount = par;
      const seed = activeSeed || getDailySeed(new Date());
      const canonical: DailyStats = {
        date: todayDateStr,
        mode: 'trail',
        completed: true,
        timeMs: activeTimeMs,
        moveCount,
        puzzleNumber: puzzleNumber || getPuzzleNumberFromNyDateString(todayDateStr),
        optimalMoves: par,
        par,
        cleanPar: true,
        seed,
      };
      setTodaysResultForDev(canonical, scope, 'trail');
      clearTrailInProgressState(scope);
      const effective = toTrailResult(canonical);
      const scoredDailyContext = puzzleMode === 'daily' && !puzzleLabel;

      if (accountMe?.mode === 'user') {
        api.resultsRecord({
          date: todayDateStr,
          mode: 'trail',
          completed: true,
          timeMs: activeTimeMs,
          activeTimeMs,
          moveCount,
          par,
          cleanPar: true,
          puzzleNumber: canonical.puzzleNumber,
          seed,
        }).then((res) => {
          invalidateMeCache();
          fetchMeFresh('trail').then(setAccountMe).catch(() => null);
          if (
            res?.result &&
            res.result.timeMs != null &&
            typeof res.result.moveCount === 'number' &&
            typeof res.result.par === 'number' &&
            (res.created === false || res.result.timeMs !== activeTimeMs || res.result.moveCount !== moveCount)
          ) {
            const serverTrail: TrailResult = {
              date: todayDateStr,
              completed: true,
              activeTimeMs: res.result.timeMs,
              moveCount: res.result.moveCount,
              par: res.result.par,
              puzzleNumber: canonical.puzzleNumber,
              cleanPar: res.result.cleanPar ?? res.result.moveCount === res.result.par,
              seed,
            };
            setTodaysResultForDev(
              {
                ...canonical,
                timeMs: serverTrail.activeTimeMs,
                moveCount: serverTrail.moveCount,
                par: serverTrail.par,
                optimalMoves: serverTrail.par,
                cleanPar: serverTrail.cleanPar,
              },
              scope,
              'trail'
            );
            setTrailResult(serverTrail);
            if (!scoredDailyContext) setTrailRunResult(serverTrail);
            setStats(getPlayerStats(scope, provider, 'trail'));
          }
          refreshStatsData();
          emitGameEvent('leaderboardRefresh', {});
        }).catch(() => null);
      }

      setStats(getPlayerStats(scope, provider, 'trail'));
      setTrailResult(effective);
      setTrailRunResult(scoredDailyContext ? null : effective);
      setPreviousResult(null);
      setGameResult(null);
      setInitialStats({
        lives: DEFAULT_LIVES,
        moveCount: effective.moveCount,
        currentAttemptMoves: effective.moveCount,
        elapsedTimeMs: 0,
        penaltyTimeMs: 0,
      });
      setIsPlaying(false);
      setIsFreshCompletion(true);
      setShowInlineResult(false);
      setShowReplayButton(false);
      setAnalysisAnimationComplete(false);
      setShowShareCard(true);
      setReviewAttemptIndex(null);
      pendingRestoreRef.current = null;
      setHasPendingRestore(false);
      refreshStatsData();
      return;
    }

    if (kind === 'clear') {
      setTodaysResultForDev(null, scope, 'classic');
      clearInProgressState(scope, 'classic');
      setStats(getPlayerStats(scope, provider, 'classic'));
      setPreviousResult(null);
      setGameResult(null);
      setShowShareCard(false);
      setShowInlineResult(false);
      setReviewAttemptIndex(null);
      setIsFreshCompletion(false);
      setIsPlaying(false);
      setInitialStats(null);
      refreshStatsData();
      return;
    }

    const failed = kind === 'loss';
    const optimalMoves = puzzle?.optimalMoves ?? 10;
    const baseTimeMs = 55_000 + Math.floor(Math.random() * 65_000);
    const timeMs = failed ? baseTimeMs + 30_000 : baseTimeMs;

    const nextResult: DailyStats = {
      date: todayDateStr,
      mode: 'classic',
      completed: !failed,
      failed,
      moveCount: failed ? Math.max(optimalMoves, optimalMoves + 4) : optimalMoves,
      timeMs,
      puzzleNumber: puzzleNumber || getPuzzleNumberFromNyDateString(todayDateStr),
      optimalMoves,
      attemptsUsed: failed ? undefined : 1,
      attempts: [],
    };

    setTodaysResultForDev(nextResult, scope, 'classic');
    clearInProgressState(scope, 'classic');
    setStats(getPlayerStats(scope, provider, 'classic'));
    setPreviousResult(nextResult);
    setGameResult({
      moveCount: nextResult.moveCount,
      timeMs: nextResult.timeMs,
      attempts: nextResult.attempts,
      failed,
    });

    if (accountMe?.mode === 'user') {
      api.resultsRecord({
        date: todayDateStr,
        mode: 'classic',
        completed: !failed,
        timeMs,
        attemptsUsed: nextResult.attemptsUsed,
        attempts: nextResult.attempts,
      }).then(() => {
        invalidateMeCache();
        fetchMeFresh('classic').then(setAccountMe).catch(() => null);
        refreshStatsData();
      }).catch(() => null);
    }

    setInitialStats({
      lives: failed ? 0 : DEFAULT_LIVES,
      currentAttemptMoves: optimalMoves,
      elapsedTimeMs: timeMs,
      penaltyTimeMs: 0,
      maxLives: devMaxLivesRef.current,
    });

    setIsPlaying(false);
    setIsFreshCompletion(true);
    setShowInlineResult(true);
    setShowShareCard(true);
    refreshStatsData();
  }, [accountMe?.mode, accountMe?.provider, activeSeed, puzzle?.optimalMoves, puzzleLabel, puzzleMode, puzzleNumber, refreshStatsData]);

  // Mobile tap-to-open dev tools (10 taps in 2 seconds on the scoreboard)
  const handleDevToolsTap = useCallback(() => {
    const now = Date.now();

    // Filter out taps older than the window
    tapTimestampsRef.current = tapTimestampsRef.current.filter(
      (ts) => now - ts < TAP_WINDOW_MS
    );

    // Add current tap
    tapTimestampsRef.current.push(now);

    // Check if threshold reached
    if (tapTimestampsRef.current.length >= TAP_COUNT_THRESHOLD) {
      tapTimestampsRef.current = []; // Reset
      setShowDevTools(true);
    }
  }, []);

  // Robust mobile activation: use native event listeners in capture phase.
  // This avoids React/pointer-event edge cases with global `touch-action: none`.
  useEffect(() => {
    const isInsideTapTarget = (eventTarget: EventTarget | null) => {
      const node = eventTarget as Node | null;
      return !!node && !!devToolsTapTargetRef.current && devToolsTapTargetRef.current.contains(node);
    };

    const onTouchEndCapture = (e: TouchEvent) => {
      if (!isInsideTapTarget(e.target)) return;
      lastDevToolsTouchTsRef.current = Date.now();
      handleDevToolsTap();
    };

    // Some browsers may still deliver pointer events; keep as a non-invasive fallback.
    const onPointerUpCapture = (e: PointerEvent) => {
      if (!isInsideTapTarget(e.target)) return;
      // If we've just processed a touch, ignore the follow-up pointer event.
      if (Date.now() - lastDevToolsTouchTsRef.current < 700) return;
      handleDevToolsTap();
    };

    const onClickCapture = (e: MouseEvent) => {
      if (!isInsideTapTarget(e.target)) return;
      if (Date.now() - lastDevToolsTouchTsRef.current < 700) return;
      handleDevToolsTap();
    };

    document.addEventListener('touchend', onTouchEndCapture, { capture: true });
    document.addEventListener('pointerup', onPointerUpCapture, { capture: true });
    document.addEventListener('click', onClickCapture, { capture: true });
    return () => {
      document.removeEventListener('touchend', onTouchEndCapture, { capture: true } as any);
      document.removeEventListener('pointerup', onPointerUpCapture, { capture: true } as any);
      document.removeEventListener('click', onClickCapture, { capture: true } as any);
    };
  }, [handleDevToolsTap]);

  const canAcceptMove = useCallback(() => gameControlsRef.current?.canAcceptMoveInput?.() ?? false, []);
  const onMove = useCallback((dir: Direction) => gameControlsRef.current?.movePlayer(dir), []);

  const loadDailyPuzzle = useCallback(async () => {
    const today = new Date();
    const todayNumber = getPuzzleNumber(today);
    const todaySeed = getDailySeed(today);

    // Set puzzle-specific state immediately so UI renders
    // NOTE: We do NOT set previousResult, stats, gameResult, or initialStats here.
    // These depend on user identity (storage scope) which may not be resolved yet.
    // The identity sync effect handles loading these with the correct scope.
    debugModeRef.current = false;
    setPuzzleNumber(todayNumber);
    setPuzzleLabel(null);
    setActiveSeed(todaySeed);
    setSeedInput('');
    setShowShareCard(false);
    setShowInlineResult(false);
    setIsFreshCompletion(false); // Reset - will be set true only by gameComplete event

    // Check localStorage cache first for instant loading (same-day revisit)
    const cachedPuzzle = getCachedPuzzle(todaySeed);
    if (cachedPuzzle) {
      setPuzzle(cachedPuzzle);
      setRenderKey((prev) => prev + 1);
      return;
    }

    // Fetch daily puzzle: KV (pre-generated) → Rust → WASM fallback
    // setIsGenerating(true); // Don't show progress bar for initial KV check
    setGenerationProgress(null);

    try {
      const { puzzle: todayPuzzle, source } = await fetchDailyPuzzle(todaySeed, (progress) => {
        // Only show generating state if we are actually generating (not checking cache)
        if (progress.phase !== 'kv') {
          setIsGenerating(true);
        }
        setGenerationProgress(progress);
        setLastUsedBackend(progress.phase === 'kv' ? null : progress.phase);
      });

      console.log(`[Daily] Loaded puzzle from ${source}`);
      setPuzzle(todayPuzzle);
      // Note: initialStats is set by the effect watching previousResult + puzzle
      setRenderKey((prev) => prev + 1);

      // Cache in localStorage for same-day revisits
      cachePuzzle(todaySeed, todayPuzzle);
    } finally {
      setIsGenerating(false);
      setGenerationProgress(null);
    }
  }, []);

  const returnToDaily = useCallback((opts?: { historyMode?: 'push' | 'replace' | 'none' }) => {
    archiveLoadSeqRef.current += 1;
    archiveCompletionSavedRef.current = false;
    pendingUrlSeedRef.current = null;
    if (typeof window !== 'undefined') {
      const historyMode = opts?.historyMode ?? 'push';
      if (historyMode === 'push' && window.location.pathname !== '/') {
        window.history.pushState(null, '', '/');
      } else if (historyMode === 'replace' && window.location.pathname !== '/') {
        window.history.replaceState(null, '', '/');
      }
    }
    clearSeedParamFromUrl();
    debugModeRef.current = false;
    setPuzzleMode('daily');
    puzzleModeRef.current = 'daily';
    setArchiveDate(null);
    archiveDateRef.current = null;
    setArchiveLoadError(null);
    setArchivePaywallDate(null);
    setPuzzleLabel(null);
    resetSolutionFlowState();
    setSolutionShown(false);
    setShowShareCard(false);
    setShowInlineResult(false);
    setIsFreshCompletion(false);
    setGameResult(null);
    setPreviousResult(null);
    setInitialStats(null);
    setIsPlaying(false);
    setReviewAttemptIndex(null);
    setShowReplayButton(false);
    setAnalysisAnimationComplete(false);
    setShowSwipeHint(false);
    setTrailRunResult(null);
    pendingRestoreRef.current = null;
    setHasPendingRestore(false);
    const hasCachedDaily = !!getCachedPuzzle(getDailySeed(new Date()));
    if (!hasCachedDaily) {
      setPuzzle(null);
      setIsGameReady(false);
    }

    loadDailyPuzzle();
    const scope = getStorageScope();
    const activeMode = playModeRef.current;
    const storedTrail = getTodaysTrailResult(scope);
    setTrailResult(storedTrail);
    setStats(getPlayerStats(scope, accountMe?.provider, activeMode));

    if (activeMode === 'classic') {
      const stored = getTodaysResultForMode('classic', scope);
      applyStoredResult(stored);
      if (!stored) {
        const todaySeed = getDailySeed(new Date());
        const inProgressState = getInProgressState(todaySeed, scope, 'classic');
        if (inProgressState) {
          pendingRestoreRef.current = inProgressState;
          setHasPendingRestore(true);
          setInitialStats({
            lives: inProgressState.lives,
            currentAttemptMoves: inProgressState.currentAttemptMoves,
            elapsedTimeMs: inProgressState.elapsedTimeMs,
            penaltyTimeMs: inProgressState.penaltyTimeMs,
          });
        }
      }
    } else if (!storedTrail) {
      // Production trail: restore trail in-progress only; classic state/in-progress untouched.
      const todaySeed = getDailySeed(new Date());
      const trailInProgressState = getInProgressState(todaySeed, scope, 'trail');
      if (trailInProgressState) {
        pendingRestoreRef.current = trailInProgressState;
        setHasPendingRestore(true);
        setInitialStats({
          lives: DEFAULT_LIVES,
          moveCount: trailInProgressState.moveCount,
          currentAttemptMoves: trailInProgressState.currentAttemptMoves,
          elapsedTimeMs: trailInProgressState.elapsedTimeMs,
          penaltyTimeMs: trailInProgressState.penaltyTimeMs,
        });
      }
    }
  }, [loadDailyPuzzle, applyStoredResult, accountMe?.provider, resetSolutionFlowState]);

  const loadArchivePuzzle = useCallback(async (date: string, opts?: { historyMode?: 'push' | 'replace' | 'none' }) => {
    const trimmed = date.trim();
    if (trimmed === todayNy) {
      returnToDaily({ historyMode: opts?.historyMode ?? 'push' });
      return;
    }

    const seq = ++archiveLoadSeqRef.current;
    if (generationAbortRef.current && !generationAbortRef.current.signal.aborted) {
      generationAbortRef.current.abort();
    }
    generationAbortRef.current = null;
    inFlightSeedRef.current = null;
    setIsGenerating(false);
    setGenerationProgress(null);

    setShowArchive(false);
    setArchivePaywallDate(null);

    if (typeof window !== 'undefined') {
      const targetUrl = `/play/${encodeURIComponent(trimmed)}`;
      const historyMode = opts?.historyMode ?? 'push';
      if (historyMode === 'push' && window.location.pathname !== targetUrl) {
        window.history.pushState({ mazleArchiveDate: trimmed }, '', targetUrl);
      } else if (historyMode === 'replace' && window.location.pathname !== targetUrl) {
        window.history.replaceState({ mazleArchiveDate: trimmed }, '', targetUrl);
      }
    }
    clearSeedParamFromUrl();

    debugModeRef.current = true;
    archiveCompletionSavedRef.current = false;
    setPuzzleMode('archive');
    puzzleModeRef.current = 'archive';
    setArchiveDate(trimmed);
    archiveDateRef.current = trimmed;
    setPuzzleLabel(null);
    setActiveSeed(trimmed);
    setSeedInput('');
    resetSolutionFlowState();
    setSolutionShown(false);
    setShowShareCard(false);
    setShowInlineResult(false);
    setIsFreshCompletion(false);
    setGameResult(null);
    setPreviousResult(null);
    setIsPlaying(false);
    setReviewAttemptIndex(null);
    setShowReplayButton(false);
    setAnalysisAnimationComplete(false);
    setShowSwipeHint(false);
    setTrailRunResult(null);
    pendingRestoreRef.current = null;
    setHasPendingRestore(false);
    setInitialStats(null);

    if (!isArchiveDate(trimmed) || trimmed < LAUNCH_DATE_NY || trimmed >= todayNy) {
      setArchiveLoadError({ kind: 'invalid', message: 'Invalid date.', date: trimmed });
      setPuzzleNumber(0);
      setPuzzle(null);
      setIsGameReady(false);
      return;
    }

    setArchiveLoadError(null);
    setPuzzleNumber(getPuzzleNumberFromNyDateString(trimmed));

    const cached = readCachedArchivePuzzle(trimmed);
    if (cached) {
      setPuzzle(cached.puzzle);
      setPuzzleNumber(cached.puzzleNumber);
      setIsGameReady(false);
      setRenderKey((prev) => prev + 1);
      return;
    }

    setPuzzle(null);
    setIsGameReady(false);

    try {
      const res = await getCachedArchivePuzzle(trimmed);
      if (archiveLoadSeqRef.current !== seq) return;
      setPuzzle(res.puzzle);
      setPuzzleNumber(res.puzzleNumber);
      setRenderKey((prev) => prev + 1);
    } catch (err) {
      if (archiveLoadSeqRef.current !== seq) return;
      const errorCode = err && typeof err === 'object' ? (err as { errorCode?: string }).errorCode : null;
      const status = err && typeof err === 'object' ? (err as { status?: number }).status : undefined;
      if (errorCode === 'ENTITLEMENT_REQUIRED') {
        setArchiveLoadError({
          kind: 'locked',
          message: 'This day is locked. Unlock the archive to play past puzzles.',
          date: trimmed,
        });
      } else if (status === 404) {
        setArchiveLoadError({
          kind: 'missing',
          message: 'That puzzle is not available.',
          date: trimmed,
        });
      } else {
        setArchiveLoadError({
          kind: 'unknown',
          message: 'Failed to load puzzle.',
          date: trimmed,
        });
      }
    }
  }, [todayNy, returnToDaily, resetSolutionFlowState]);

  // Track if we've already initiated loading (prevent React Strict Mode double-call)
  const loadInitiatedRef = useRef(false);

  // Initialize puzzle on mount without waiting for identity check (which involves API calls)
  useEffect(() => {
    // Prevent duplicate calls from React Strict Mode
    if (loadInitiatedRef.current) return;
    loadInitiatedRef.current = true;

    if (normalizedInitialArchiveDate) {
      preloadWasm();
      loadArchivePuzzle(normalizedInitialArchiveDate, { historyMode: 'none' });
      return;
    }

    // A shared seed link takes precedence over daily/resume state.
    const urlSeed = readSeedParamFromUrl();
    if (urlSeed) {
      if (isDateSeedString(urlSeed)) {
        const today = getNewYorkDateString();
        if (isArchiveDate(urlSeed) && urlSeed >= LAUNCH_DATE_NY && urlSeed < today) {
          preloadWasm();
          loadArchivePuzzle(urlSeed, { historyMode: 'replace' });
          return;
        }
        // Today's date links go through the normal scored daily; older/future dates are ignored.
        clearSeedParamFromUrl();
      } else {
        pendingUrlSeedRef.current = urlSeed;
        preloadWasm();
        return;
      }
    } else if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('seed')) {
      clearSeedParamFromUrl();
    }

    // Load daily puzzle immediately (skip double rAF when already cached for snappy return from Archive)
    preloadWasm();
    if (getCachedPuzzle(getDailySeed(new Date()))) {
      loadDailyPuzzle();
      return;
    }

    // Ensure the loading UI renders before starting heavy computation
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        loadDailyPuzzle();
      });
    });
  }, [loadDailyPuzzle, loadArchivePuzzle, normalizedInitialArchiveDate]);

  // Sync browser Back/Forward seamlessly between Today (/) and Archive (/play/[date]) in-app
  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      if (path === '/') {
        if (puzzleModeRef.current !== 'daily') {
          returnToDaily({ historyMode: 'none' });
        }
        return;
      }
      const match = path.match(/^\/play\/([^/]+)$/);
      if (match && match[1]) {
        let decoded = match[1];
        try {
          decoded = decodeURIComponent(match[1]);
        } catch {
          // leave raw segment
        }
        if (puzzleModeRef.current !== 'archive' || archiveDateRef.current !== decoded) {
          loadArchivePuzzle(decoded, { historyMode: 'none' });
        }
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [returnToDaily, loadArchivePuzzle]);


  // Listen for game completion
  useEffect(() => {
    const unsubscribeComplete = onGameEvent('gameComplete', (data) => {
      const result = data as { moveCount: number; timeMs: number; activeTimeMs?: number; optimalMoves: number; failed?: boolean; attempts?: any[]; mode?: GameMode };

      if (getEffectivePlayMode() === 'trail') {
        const currentPuzzle = puzzleRef.current;
        const par = typeof result.optimalMoves === 'number' && result.optimalMoves > 0
          ? Math.round(result.optimalMoves)
          : (currentPuzzle?.optimalMoves ?? 10);
        const moveCount = Math.max(1, Math.round(result.moveCount ?? 0));
        const activeTimeMs = Math.max(
          0,
          Math.round(
            typeof result.activeTimeMs === 'number' && Number.isFinite(result.activeTimeMs)
              ? result.activeTimeMs
              : (result.timeMs ?? 0)
          )
        );
        const todayDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
        const resultDate = todayDateStr;
        const scored = puzzleModeRef.current === 'daily' && !debugModeRef.current;
        const candidate: TrailResult = {
          date: resultDate,
          completed: true,
          activeTimeMs,
          moveCount,
          par,
          puzzleNumber: puzzleNumberRef.current || getPuzzleNumberFromNyDateString(resultDate),
          cleanPar: moveCount === par,
          seed: activeSeed || undefined,
        };
        const scope = getStorageScope();
        const provider = accountMe?.provider;
        let finalMoveCount = moveCount;

        if (scored) {
          const locked = saveTodaysTrailResult(candidate, scope);
          finalMoveCount = locked.moveCount;
          clearTrailInProgressState(scope);
          setTrailResult(locked);
          setTrailRunResult(null);
          setStats(getPlayerStats(scope, provider, 'trail'));

          prefetchLeaderboard(todayNy, 20);
          prefetchLeaderboard(todayNy, LEADERBOARD_LIMIT);
          emitGameEvent('leaderboardRefresh', {});
          refreshStatsData();

          const recordPromise = api
            .resultsRecord({
              date: locked.date,
              mode: 'trail',
              completed: true,
              timeMs: locked.activeTimeMs,
              activeTimeMs: locked.activeTimeMs,
              moveCount: locked.moveCount,
              par: locked.par,
              cleanPar: locked.cleanPar,
              puzzleNumber: locked.puzzleNumber,
              seed: locked.seed,
            })
            .then((res) => {
              invalidateMeCache();
              fetchMeFresh('trail').then(setAccountMe).catch(() => null);
              if (res?.result && typeof res.result.moveCount === 'number' && typeof res.result.par === 'number') {
                const localLocked = getTodaysResultForMode('trail', scope);
                const merged = mergeServerResultIntoLocal(res.result, localLocked, 'trail');
                if (merged.moveCount > 0 && (merged.par ?? 0) > 0) {
                  upsertTodaysResultForMode('trail', merged, scope);
                  setTrailResult(getTodaysTrailResult(scope));
                }
              }
              refreshStatsData();
              return res;
            })
            .catch((err) => {
              console.warn('[results record failed]', err);
              return null;
            });

          if (accountMe?.mode === 'user' && accountMe.userId) {
            const submitKey = `${accountMe.userId}:${locked.date}`;
            recordPromise.then((recordRes) => {
              if (!recordRes) return;
              if (!getPrefs().leaderboardAutoSubmitWins) return;
              if (trailSubmitKeysRef.current.has(submitKey)) return;
              trailSubmitKeysRef.current.add(submitKey);
              api
                .trailLeaderboardSubmit({ date: locked.date })
                .then((res) => {
                  if (res?.ranks) {
                    recordTrailLeaderboardRanks(locked.date, res.ranks, scope);
                    setTrailResult(getTodaysTrailResult(scope));
                    setStats(getPlayerStats(scope, provider, 'trail'));
                  }
                  emitGameEvent('leaderboardRefresh', {});
                  refreshStatsData();
                })
                .catch((err) => {
                  console.warn('[trail leaderboard submit failed]', err);
                  trailSubmitKeysRef.current.delete(submitKey);
                });
            });
          }
        } else {
          setTrailRunResult(candidate);
        }

        setShowReplayButton(false);
        setAnalysisAnimationComplete(false);
        setShowShareCard(true);
        setIsPlaying(false);
        setIsFreshCompletion(true);
        setShowInlineResult(false);
        pendingRestoreRef.current = null;
        setHasPendingRestore(false);
        setReviewAttemptIndex(null);
        setInitialStats({
          lives: DEFAULT_LIVES,
          moveCount: finalMoveCount,
          currentAttemptMoves: finalMoveCount,
          elapsedTimeMs: 0,
          penaltyTimeMs: 0,
        });
        return;
      }

      setGameResult(result);
      if (puzzleModeRef.current === 'daily') {
        prefetchLeaderboard(todayNy, 20);
        prefetchLeaderboard(todayNy, LEADERBOARD_LIMIT);
        // Notify LeaderboardView to refresh with latest data
        emitGameEvent('leaderboardRefresh', {});
      }
      setShowReplayButton(false);
      setAnalysisAnimationComplete(false);
      setIsFreshCompletion(true); // Mark as fresh completion (not loaded from storage)
      setShowInlineResult(false);
      setReviewAttemptIndex(null);

      if (result.failed) {
        pendingFailedCompletionRef.current = { result };
        refreshStatsData();
        if (penaltySettledRef.current) {
          finalizePendingFailedShare();
        } else {
          if (penaltyFallbackTimerRef.current !== null) {
            window.clearTimeout(penaltyFallbackTimerRef.current);
          }
          penaltyFallbackTimerRef.current = window.setTimeout(finalizePendingFailedShare, 2500);
        }
        return;
      }

      setShowShareCard(true);
      setIsPlaying(false); // Ensure game is marked as not playing to show blocked state

      // Set initialStats so scoreboard stays frozen at completion state
      const failedAttempts = result.attempts?.length ?? 0;
      const livesRemaining = DEFAULT_LIVES - failedAttempts;
      setInitialStats({
        lives: livesRemaining,
        currentAttemptMoves: result.optimalMoves, // 0 moves remaining
        elapsedTimeMs: result.timeMs,
        penaltyTimeMs: 0, // Already included in timeMs
      });

      // Result is already saved in stateUpdate handler when isComplete becomes true
      // This handler now only triggers UI updates after animation completes

      // Refresh stats data so modal opens instantly with updated data
      refreshStatsData();
    });

    const unsubscribeLifeLost = onGameEvent('lifeLost', (data) => {
      if (getEffectivePlayMode() === 'trail') return;
      const { lives } = data as { lives: number; penaltyMs: number };
      if (lives === 0) {
        penaltySettledRef.current = false;
      }
      // Let GameScene handle the final life flash to avoid double-flashing.
      if (lives > 0) {
        if (lifeFlashTimerRef.current !== null) {
          window.clearTimeout(lifeFlashTimerRef.current);
        }
        setLifeFlash(true);
        lifeFlashTimerRef.current = window.setTimeout(() => {
          setLifeFlash(false);
          lifeFlashTimerRef.current = null;
        }, 500);
      }
    });

    // Save in-progress state on each state update (for resume after refresh)
    const persistInProgressState = (data: any) => {
      const state = data as GameState;
      setLiveAttempts(state.attempts);

      if (getEffectivePlayMode() === 'trail') {
        const isDaily = puzzleModeRef.current === 'daily';
        if (!isDaily) return;
        if (debugModeRef.current) return;
        const serializableState = gameControlsRef.current?.getSerializableState();
        if (!serializableState) return;
        if (serializableState.isComplete) {
          clearTrailInProgressState();
          return;
        }
        if (getTodaysTrailResult()) return;
        if (serializableState.isPlaying && activeSeed) {
          saveTrailInProgressState(activeSeed, serializableState);
        }
        return;
      }

      const isDaily = puzzleModeRef.current === 'daily';
      const isArchive = puzzleModeRef.current === 'archive';

      // Skip for dev seeds (not daily or archive)
      if (!isDaily && !isArchive) return;
      // Skip if daily already completed
      if (isDaily && previousResult) return;

      const serializableState = gameControlsRef.current?.getSerializableState();
      if (serializableState && activeSeed) {
        // Don't update isPlaying when game completes - let gameComplete handler do it
        // after the solution animation finishes
        if (!serializableState.isComplete) {
          setIsPlaying(serializableState.isPlaying);
        }

        if (isArchive) {
          const currentArchiveDate = archiveDateRef.current;
          if (serializableState.isComplete && currentArchiveDate && !archiveCompletionSavedRef.current) {
            archiveCompletionSavedRef.current = true;
            const failed = serializableState.lives === 0;
            const timeMs = serializableState.elapsedTimeMs + serializableState.penaltyTimeMs;
            const failedAttempts = serializableState.attempts?.length ?? 0;
            const attemptsUsed = Math.min(DEFAULT_LIVES, Math.max(1, failedAttempts + 1));
            const attemptScores = getAttemptScores(serializableState.attempts);
            const attemptsPayload = serializableState.attempts;
            const isUser = accountMe?.mode === 'user' && !!accountMe.userId;
            const targetScope = isUser ? `user:${accountMe.userId}` : 'guest';
            const savedLocal = saveArchiveBestResult(
              {
                date: currentArchiveDate,
                mode: 'classic',
                completed: !failed,
                failed,
                isRecent: true,
                moveCount: serializableState.moveCount,
                timeMs,
                puzzleNumber: puzzleNumberRef.current,
                optimalMoves: puzzleRef.current?.optimalMoves,
                attempts: serializableState.attempts,
                attemptsUsed,
              },
              targetScope
            );
            publishArchiveResult(targetScope, savedLocal.best);
            setArchiveScoreRecord(savedLocal.best);
            setStats(getPlayerStats(targetScope, accountMe?.provider, 'classic'));

            if (isUser) {
              api
                .resultsRecord({
                  date: currentArchiveDate,
                  mode: 'classic',
                  completed: !failed,
                  timeMs,
                  attemptsUsed,
                  attemptScores: attemptScores ?? undefined,
                  attempts: attemptsPayload ?? undefined,
                  isArchive: true,
                })
                .then((res) => {
                  const row = res.result;
                  if (row.date !== currentArchiveDate || row.mode === 'trail') return;
                  const serverEntry: DailyStats = {
                    date: row.date,
                    mode: 'classic',
                    completed: row.completed,
                    failed: !row.completed,
                    isRecent: row.isRecent ?? true,
                    moveCount: row.moveCount ?? savedLocal.best.moveCount,
                    timeMs: row.timeMs ?? 0,
                    puzzleNumber: savedLocal.best.puzzleNumber,
                    optimalMoves: savedLocal.best.optimalMoves,
                    attemptsUsed: row.attemptsUsed ?? undefined,
                    firstResult: row.firstResult ?? savedLocal.best.firstResult,
                  };
                  if (!hasGenuineArchiveScore(serverEntry)) return;
                  // Persist even after navigating away. A newer replay may already have improved the best.
                  const best = serverEntry.isRecent
                    ? saveArchiveBestResult(serverEntry, targetScope, 'server').best
                    : serverEntry;
                  publishArchiveResult(targetScope, best);
                  if (archiveDateRef.current === currentArchiveDate && getStorageScope() === targetScope) {
                    setArchiveScoreRecord(best);
                  }
                })
                .catch(() => null);
            }
          }
          return;
        }

        if (serializableState.isComplete) {
          // Game just completed - save result immediately (before animation)
          clearInProgressState();

          const failed = serializableState.lives === 0;
          const timeMs = serializableState.elapsedTimeMs + serializableState.penaltyTimeMs;
          const failedAttempts = serializableState.attempts?.length ?? 0;
          const attemptsUsed = Math.min(DEFAULT_LIVES, Math.max(1, failedAttempts + 1));
          const attemptScores = getAttemptScores(serializableState.attempts);
          const attemptsPayload = serializableState.attempts;

          // Daily puzzle - full save with server record
          const todayDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

          const dailyResult: DailyStats = {
            date: todayDateStr,
            completed: !failed,
            moveCount: serializableState.moveCount,
            timeMs,
            puzzleNumber,
            optimalMoves: puzzle?.optimalMoves,
            attempts: serializableState.attempts,
            attemptsUsed,
            failed,
          };

          saveTodaysResult(dailyResult);
          setStats(getPlayerStats(undefined, accountMe?.provider, 'classic'));
          setPreviousResult(dailyResult);
          console.log('[SAVE] Result saved immediately on completion');

          const recordPromise = api
            .resultsRecord(
              failed
                ? {
                  date: todayDateStr,
                  mode: 'classic',
                  completed: false,
                  timeMs,
                  attemptsUsed,
                  attemptScores: attemptScores ?? undefined,
                  attempts: attemptsPayload ?? undefined,
                }
                : {
                  date: todayDateStr,
                  mode: 'classic',
                  completed: true,
                  timeMs,
                  attemptsUsed,
                  attemptScores: attemptScores ?? undefined,
                  attempts: attemptsPayload ?? undefined,
                }
            )
            .then((res) => {
              invalidateMeCache();
              fetchMeFresh('classic').then(setAccountMe).catch(() => null);
              return res;
            })
            .catch(() => null);

          if (!failed && getPrefs().leaderboardAutoSubmitWins) {
            recordPromise
              .then(() => api.leaderboardSubmit({ date: todayDateStr }))
              .then((res) => {
                if (res.rank != null) {
                  recordLeaderboardRank(todayDateStr, res.rank, undefined, 'classic');
                  setStats(getPlayerStats(undefined, accountMe?.provider, 'classic'));
                }
              })
              .catch(() => {
                // Ignore: manual submit remains available via the leaderboard overlay.
              });
          }
        } else if (serializableState.isPlaying) {
          saveInProgressState(activeSeed, serializableState);
        }
      }
    };
    const unsubscribeStateUpdate = onGameEvent('stateUpdate', persistInProgressState);

    // Also persist while idle and when backgrounding/unloading so elapsed time doesn't jump backwards.
    const persistIdleState = () => {
      // We can't access state directly here easily without ref, but getSerializableState works
      const state = gameControlsRef.current?.getSerializableState();
      if (!state || !state.isPlaying || !activeSeed) return;

      if (getEffectivePlayMode() === 'trail') {
        if (state.isComplete || !activeSeed) return;
        const isDaily = puzzleModeRef.current === 'daily';
        if (!isDaily) return;
        if (debugModeRef.current) return;
        if (getTodaysTrailResult()) return;
        saveTrailInProgressState(activeSeed, state);
        return;
      }

      if (puzzleModeRef.current === 'daily' && !previousResult) {
        saveInProgressState(activeSeed, state);
      }
    };

    const intervalId = window.setInterval(persistIdleState, 5000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistIdleState();
      }
    };
    const handlePageHide = () => {
      persistIdleState();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      unsubscribeComplete();
      unsubscribeLifeLost();
      unsubscribeStateUpdate();
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [puzzleNumber, previousResult, activeSeed, todayNy, accountMe]);

  useEffect(() => {
    return () => {
      if (lifeFlashTimerRef.current !== null) {
        window.clearTimeout(lifeFlashTimerRef.current);
        lifeFlashTimerRef.current = null;
      }
    };
  }, []);

  // Listen for analysis completion to show replay button
  useEffect(() => {
    const unsubscribe = onGameEvent('analysisComplete', () => {
      setShowReplayButton(true);
      setAnalysisAnimationComplete(true);
      markSolutionShown();
    });
    return unsubscribe;
  }, [markSolutionShown]);

  // Listen for openAccount event (Leaderboard "Sign in to submit" and Archive paywall "Sign in to unlock")
  useEffect(() => {
    const unsubscribe = onGameEvent('openAccount', (data) => {
      // The intercepted/standalone /archive routes host their own Account overlay.
      if (pathname === '/archive') return;
      let callbackUrl: string | undefined;
      if (data && typeof data === 'object' && 'callbackUrl' in data) {
        const value = (data as { callbackUrl?: unknown }).callbackUrl;
        if (typeof value === 'string' && (value === '/archive' || value.startsWith('/archive?'))) {
          callbackUrl = value;
        }
      }
      setAccountSignInCallbackUrl(callbackUrl);
      setShowAccount(true);
    });
    return unsubscribe;
  }, [pathname]);

  const requestWakeLock = useCallback(async () => {
    try {
      const wakeLock = (navigator as any)?.wakeLock;
      if (!wakeLock?.request) return;
      const existing = wakeLockRef.current;
      if (existing && existing.released === false) return;
      if (wakeLockRequestInFlightRef.current) return;
      wakeLockRequestInFlightRef.current = true;

      if (existing && wakeLockReleaseHandlerRef.current) {
        try {
          existing.removeEventListener?.('release', wakeLockReleaseHandlerRef.current);
        } catch {
          // Ignore
        }
      }
      wakeLockReleaseHandlerRef.current = null;
      wakeLockRef.current = null;
      await existing?.release?.();

      const sentinel = await wakeLock.request('screen');
      if (!isPlayingRef.current || document.visibilityState !== 'visible') {
        try {
          await sentinel.release?.();
        } catch {
          // Ignore
        }
        return;
      }

      wakeLockRef.current = sentinel;
      const handleRelease = () => {
        if (wakeLockRef.current === sentinel) {
          wakeLockRef.current = null;
          wakeLockReleaseHandlerRef.current = null;
        }
        if (isPlayingRef.current && document.visibilityState === 'visible') {
          requestWakeLock();
        }
      };
      wakeLockReleaseHandlerRef.current = handleRelease;
      sentinel.addEventListener?.('release', handleRelease);
    } catch {
      // Ignore - wake lock is best-effort and not supported on all browsers.
    } finally {
      wakeLockRequestInFlightRef.current = false;
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      const sentinel = wakeLockRef.current;
      if (sentinel && wakeLockReleaseHandlerRef.current) {
        try {
          sentinel.removeEventListener?.('release', wakeLockReleaseHandlerRef.current);
        } catch {
          // Ignore
        }
      }
      wakeLockReleaseHandlerRef.current = null;
      await sentinel?.release?.();
    } catch {
      // Ignore
    } finally {
      wakeLockRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isPlaying) {
      releaseWakeLock();
    }
  }, [isPlaying, releaseWakeLock]);

  useEffect(() => {
    if (isPlaying && document.visibilityState === 'visible') {
      requestWakeLock();
    }
  }, [isPlaying, requestWakeLock]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isPlaying) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [isPlaying, requestWakeLock]);

  // Reset review mode when hints are enabled
  useEffect(() => {
    if (hintsEnabled) {
      setReviewAttemptIndex(null);
    }
  }, [hintsEnabled]);

  // Apply review path when index changes
  useEffect(() => {
    gameControlsRef.current?.showSingleAttemptPath(reviewAttemptIndex);
  }, [reviewAttemptIndex]);

  const handleRestart = useCallback(() => {
    if (lifeFlashTimerRef.current !== null) {
      window.clearTimeout(lifeFlashTimerRef.current);
      lifeFlashTimerRef.current = null;
    }
    setLifeFlash(false);
    setIsPlaying(false);
    gameControlsRef.current?.restart();
    resetSolutionFlowState();
    setShowShareCard(false);
    setShowInlineResult(false);
    setShowReplayButton(false);
    setAnalysisAnimationComplete(false);
    setSolutionShown(false);
    setLiveAttempts([]);
    setReviewAttemptIndex(null);
  }, [resetSolutionFlowState]);

  const [showSwipeHint, setShowSwipeHint] = useState(false);

  const handleBegin = useCallback(() => {
    if (getEffectivePlayMode() === 'trail') {
      // Daily production run is a single scored run: once locked, Begin is not available.
      if (puzzleMode === 'daily' && !puzzleLabel && trailResult && !debugModeRef.current) return;
      gameControlsRef.current?.setHintsEnabled?.(false);
    }
    if (puzzleMode === 'daily' && !puzzleLabel && !analyticsStartSentRef.current) {
      analyticsStartSentRef.current = true;
      api.analyticsStart({ date: todayNy, mode: playModeRef.current }).catch(() => null);
    }
    setIsPlaying(true);
    requestWakeLock();
    gameControlsRef.current?.start();
    setLiveAttempts([]);
    setReviewAttemptIndex(null);
    // Mount hint after 500ms delay - animation handles full lifecycle
    // Only show on mobile (desktop has display:none which prevents onAnimationEnd)
    setShowSwipeHint(false);
    setTimeout(() => {
      const isMobile = window.innerWidth < 769;
      if (isMobile) {
        setShowSwipeHint(true);
      }
    }, 500);
  }, [puzzleMode, puzzleLabel, trailResult, requestWakeLock, todayNy]);

  const handleDevModeChange = useCallback((nextMode: GameMode) => {
    if (!IS_DEV_PLAY_MODE_ENV) return;
    if (nextMode === playModeRef.current) return;
    // Never switch modes mid-run.
    if (isPlayingRef.current) return;

    playModeRef.current = nextMode;
    writeDevPlayMode(nextMode);
    setPlayMode(nextMode);

    // Reset transient UI state for the target mode's start screen.
    setShowShareCard(false);
    setShowInlineResult(false);
    setTrailRunResult(null);
    setReviewAttemptIndex(null);
    if (lifeFlashTimerRef.current !== null) {
      window.clearTimeout(lifeFlashTimerRef.current);
      lifeFlashTimerRef.current = null;
    }
    setLifeFlash(false);
    resetSolutionFlowState();
    setSolutionShown(false);
    setShowReplayButton(false);
    setAnalysisAnimationComplete(false);
    setShowSwipeHint(false);
    pendingRestoreRef.current = null;
    setHasPendingRestore(false);
    setLiveAttempts([]);
    setInitialStats(null);
    setIsFreshCompletion(false);
    setIsPlaying(false);

    const scope = getStorageScope();
    const scoredDailyContext = puzzleModeRef.current === 'daily' && !puzzleLabel;
    if (scoredDailyContext) {
      if (nextMode === 'trail') {
        const storedTrail = getTodaysTrailResult(scope);
        setTrailResult(storedTrail);
        setTrailRunResult(null);
        setPreviousResult(null);
        setGameResult(null);
        if (storedTrail) {
          setInitialStats({
            lives: DEFAULT_LIVES,
            moveCount: storedTrail.moveCount,
            currentAttemptMoves: storedTrail.moveCount,
            elapsedTimeMs: 0,
            penaltyTimeMs: 0,
          });
        }
      } else {
        const storedClassic = getTodaysResultForMode('classic', scope);
        setTrailResult(getTodaysTrailResult(scope));
        setTrailRunResult(null);
        applyStoredResult(storedClassic);
      }
    } else {
      // Dev seed or archive puzzle: clear any locked result attached to the loaded board.
      archiveCompletionSavedRef.current = false;
      setPreviousResult(null);
      setGameResult(null);
      setTrailResult(getTodaysTrailResult(scope));
    }

    setStats(getPlayerStats(scope, accountMe?.provider, nextMode));
    fetchMeFresh(nextMode)
      .then((freshMe) => {
        setAccountMe(freshMe);
        setStatsMe(freshMe as StatsModalMeData | null);
        setStats(getPlayerStats(scope, freshMe?.provider, nextMode));
        refreshStatsData();
      })
      .catch(() => null);

    // Reset the existing Phaser scene to the fresh board in the new mode (never switch active archive off Classic).
    const sceneMode: GameMode = puzzleModeRef.current === 'archive' ? 'classic' : nextMode;
    gameControlsRef.current?.setGameMode?.(sceneMode);
    gameControlsRef.current?.setHintsEnabled?.(sceneMode === 'classic' ? hintsEnabledRef.current : false);
    gameControlsRef.current?.setHintMode?.(hintModeRef.current);
    if (sceneMode === 'classic') {
      gameControlsRef.current?.setMaxLives?.(devMaxLivesRef.current);
    }
  }, [accountMe?.provider, applyStoredResult, puzzleLabel, refreshStatsData, resetSolutionFlowState]);

  const handleDevSeedGenerate = useCallback(
    async (rawSeed?: string) => {
      const trimmed = rawSeed?.trim() ?? '';
      const isDateSeed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
      const startBatch = startBatchInput ? parseInt(startBatchInput, 10) : undefined;
      const abortController = new AbortController();

      // Abort any previous in-flight generation to avoid duplicate work
      if (generationAbortRef.current && !generationAbortRef.current.signal.aborted) {
        generationAbortRef.current.abort();
      }
      generationAbortRef.current = abortController;

      // Track which seed this request is for (used by Stop button)
      const requestSeed = isDateSeed
        ? trimmed
        : (trimmed ||
          `dev-${Date.now()}-${Math.floor(Math.random() * 10000)
            .toString()
            .padStart(4, '0')}`);
      inFlightSeedRef.current = requestSeed;

      const progressHandler = (progress: GenerationProgress) => {
        setGenerationProgress(progress);
        setLastUsedBackend(progress.phase === 'kv' ? null : progress.phase);
      };

      if (isDateSeed) {
        setIsGenerating(true);
        setGenerationProgress(null);

        const dailySeed = requestSeed;
        const puzzleNumberForDate = getPuzzleNumberFromNyDateString(dailySeed);

        try {
          const datedPuzzle = await generatePuzzleParallel(
            dailySeed,
            progressHandler,
            selectedBackend,
            startBatch,
            abortController,
            closenessThreshold
          );
          debugModeRef.current = true;
          setPuzzle(datedPuzzle);
          setPuzzleNumber(puzzleNumberForDate);
          setPuzzleLabel(`DATE ${trimmed}`);
          setActiveSeed(dailySeed);
          setSeedInput(trimmed);
          setGameResult(null);
          setShowShareCard(false);
          setShowInlineResult(false);
          setTrailRunResult(null);
          setPreviousResult(null);
          setInitialStats(null);
          setIsPlaying(false);
          setReviewAttemptIndex(null);
        } catch (error) {
          if (abortController.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
            console.log('[Dev] Generation cancelled by user');
            return;
          }
          throw error;
        } finally {
          setIsGenerating(false);
          setGenerationProgress(null);
          generationAbortRef.current = null;
          inFlightSeedRef.current = null;
        }
        return;
      }

      const newSeed =
        trimmed ||
        `dev-${Date.now()}-${Math.floor(Math.random() * 10000)
          .toString()
          .padStart(4, '0')}`;

      setIsGenerating(true);
      setGenerationProgress(null);

      try {
        const newPuzzle = await generatePuzzleParallel(
          requestSeed,
          progressHandler,
          selectedBackend,
          startBatch,
          abortController,
          closenessThreshold
        );
        debugModeRef.current = true;
        setPuzzle(newPuzzle);
        setPuzzleLabel(`DEV ${requestSeed}`);
        setActiveSeed(requestSeed);
        setSeedInput(requestSeed);
        setRenderKey((prev) => prev + 1);
        setGameResult(null);
        setShowShareCard(false);
        setShowInlineResult(false);
        setTrailRunResult(null);
        setPreviousResult(null);
        setInitialStats(null);
        setIsPlaying(false);
        setReviewAttemptIndex(null);
      } catch (error) {
        if (abortController.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
          console.log('[Dev] Generation cancelled by user');
          return;
        }
        throw error;
      } finally {
        setIsGenerating(false);
        setGenerationProgress(null);
        generationAbortRef.current = null;
        inFlightSeedRef.current = null;
      }
    },
    [selectedBackend, startBatchInput, closenessThreshold],
  );

  const handleLoadDaily = useCallback(() => {
    archiveLoadSeqRef.current += 1;
    archiveCompletionSavedRef.current = false;
    pendingUrlSeedRef.current = null;
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.pushState(null, '', '/');
    }
    clearSeedParamFromUrl();
    resetSolutionFlowState();
    setSolutionShown(false);
    setPuzzleMode('daily');
    puzzleModeRef.current = 'daily';
    setArchiveDate(null);
    archiveDateRef.current = null;
    setArchiveLoadError(null);
    setArchivePaywallDate(null);
    const activeMode = playModeRef.current;
    loadDailyPuzzle();
    if (activeMode === 'classic') {
      applyStoredResult(getTodaysResultForMode('classic'));
    } else {
      // Production trail: never touch classic locks/in-progress or apply classic state.
      setPreviousResult(null);
      setGameResult(null);
      setShowShareCard(false);
      setShowInlineResult(false);
      setIsPlaying(false);
      setIsFreshCompletion(false);
      pendingRestoreRef.current = null;
      setHasPendingRestore(false);
      setInitialStats(null);
    }
    setTrailResult(getTodaysTrailResult());
    setTrailRunResult(null);
    setStats(getPlayerStats(undefined, undefined, activeMode));
  }, [loadDailyPuzzle, applyStoredResult, resetSolutionFlowState]);

  const loadSeedPuzzle = useCallback(
    async (rawSeed: string) => {
      const seed = rawSeed.trim();
      if (!seed) return;

      if (generationAbortRef.current && !generationAbortRef.current.signal.aborted) {
        generationAbortRef.current.abort();
      }
      const abortController = new AbortController();
      generationAbortRef.current = abortController;
      inFlightSeedRef.current = seed;

      debugModeRef.current = true;
      setPuzzleMode('seed');
      setPuzzleNumber(0);
      setPuzzleLabel(formatSeedLabel(seed));
      setActiveSeed(seed);
      setSeedInput(seed);
      resetSolutionFlowState();
      setSolutionShown(false);
      setShowShareCard(false);
      setShowInlineResult(false);
      setIsFreshCompletion(false);
      setGameResult(null);
      setPreviousResult(null);
      setIsPlaying(false);
      setReviewAttemptIndex(null);
      setShowReplayButton(false);
      setAnalysisAnimationComplete(false);
      setShowSwipeHint(false);
      setTrailRunResult(null);
      pendingRestoreRef.current = null;
      setHasPendingRestore(false);
      setInitialStats(null);
      setPuzzle(null);
      setIsGameReady(false);
      setGenerationProgress(null);

      const cachedPuzzle = getCachedPuzzle(seed);
      if (cachedPuzzle) {
        setPuzzle(cachedPuzzle);
        setRenderKey((prev) => prev + 1);
        setIsGenerating(false);
        setGenerationProgress(null);
        generationAbortRef.current = null;
        inFlightSeedRef.current = null;
        return;
      }

      setIsGenerating(true);
      try {
        const progressHandler = (progress: GenerationProgress) => {
          setGenerationProgress(progress);
          setLastUsedBackend(progress.phase === 'kv' ? null : progress.phase);
        };
        const sharedPuzzle = await generatePuzzleParallel(
          seed,
          progressHandler,
          'auto',
          undefined,
          abortController,
          closenessThreshold
        );
        if (abortController.signal.aborted) return;
        setPuzzle(sharedPuzzle);
        setRenderKey((prev) => prev + 1);
        cachePuzzle(seed, sharedPuzzle);
      } catch (error) {
        if (abortController.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
          return;
        }
        console.error('[Seed link] generation failed', error);
        clearSeedParamFromUrl();
        setPuzzleMode('daily');
        debugModeRef.current = false;
        setPuzzleLabel(null);
        setSeedInput('');
        await loadDailyPuzzle();
      } finally {
        if (generationAbortRef.current === abortController) {
          generationAbortRef.current = null;
          inFlightSeedRef.current = null;
        }
        setIsGenerating(false);
        setGenerationProgress(null);
      }
    },
    [closenessThreshold, loadDailyPuzzle],
  );

  // Load pending shared seed after identity check completes
  useEffect(() => {
    if (!isIdentityChecked) return;
    const pendingUrlSeed = pendingUrlSeedRef.current;
    if (pendingUrlSeed) {
      pendingUrlSeedRef.current = null;
      loadSeedPuzzle(pendingUrlSeed);
    }
  }, [isIdentityChecked, loadSeedPuzzle]);

  const handleReplayArchive = useCallback(() => {
    archiveCompletionSavedRef.current = false;
    setGameResult(null);
    setTrailRunResult(null);
    setInitialStats(null);
    setIsFreshCompletion(false);
    handleRestart();
  }, [handleRestart]);

  const showAnalysis = useCallback(() => {
    if (getEffectivePlayMode() === 'trail') {
      gameControlsRef.current?.showAnalysis([]);
      return;
    }
    const attempts = gameResult?.attempts ?? previousResult?.attempts;
    if (attempts && gameControlsRef.current) {
      deadFiguresShownRef.current = false;
      gameControlsRef.current.showAnalysis(attempts);
    }
  }, [gameResult?.attempts, previousResult?.attempts, getEffectivePlayMode]);

  const showDefaultResultView = useCallback((forceDeadFigures = false) => {
    if (getEffectivePlayMode() === 'trail') {
      showAnalysis();
      return;
    }
    const failed = gameResult?.failed ?? (previousResult ? (previousResult.failed ?? !previousResult.completed) : false);
    const attempts = gameResult?.attempts ?? previousResult?.attempts ?? liveAttempts ?? [];
    if (!failed) {
      setShowReplayButton(false);
      setAnalysisAnimationComplete(false);
      showAnalysis();
      return;
    }
    const alreadyRevealed = solutionShown || hasPersistedSolutionShown();
    if (!forceDeadFigures && alreadyRevealed) {
      setSolutionShown(true);
      setShowReplayButton(false);
      setAnalysisAnimationComplete(false);
      showAnalysis();
      return;
    }
    setSolutionShown(alreadyRevealed);
    setAnalysisAnimationComplete(false);
    setShowReplayButton(true);
    if (!deadFiguresShownRef.current) {
      gameControlsRef.current?.showDeadFigures(attempts);
      deadFiguresShownRef.current = true;
    }
  }, [showAnalysis, gameResult, previousResult, liveAttempts, solutionShown, hasPersistedSolutionShown]);

  const handleReplayAnalysis = useCallback(() => {
    if (!solutionShown) {
      markSolutionShown();
    }
    setShowReplayButton(false); // Hide button while replaying
    setAnalysisAnimationComplete(false); // Reset animation state
    deadFiguresShownRef.current = false;
    gameControlsRef.current?.replayAnalysis();
    // Blur active element to clear any stuck hover/focus state on mobile
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [solutionShown, markSolutionShown]);

  const handleGameReady = useCallback((controls: GameControls) => {
    gameControlsRef.current = controls;
    setIsGameReady(true);
    const activeSceneMode = getEffectivePlayMode();
    const isTrailMode = activeSceneMode === 'trail';
    controls.setGameMode?.(activeSceneMode);
    controls.setHintsEnabled(isTrailMode ? false : hintsEnabledRef.current);
    controls.setHintMode(hintModeRef.current);

    const me = readCachedMe();
    emitGameEvent('cosmeticsUpdate', me?.mode === 'user' && me.profile ? me.profile : { characterId: 'default', skinId: 'default' });

    // Sync dev tools maxLives setting if not default
    if (!isTrailMode && devMaxLivesRef.current !== DEFAULT_LIVES) {
      controls.setMaxLives(devMaxLivesRef.current);
    }

    controls.setPaused(shouldPause);

    // Restore in-progress state if we have one (mid-game refresh resume)
    if (pendingRestoreRef.current) {
      console.log('[RESUME] Restoring in-progress state');
      try {
        controls.restoreState(pendingRestoreRef.current);
        setIsPlaying(pendingRestoreRef.current.isPlaying);
        pendingRestoreRef.current = null;
        setHasPendingRestore(false);
        return;
      } catch (error) {
        console.warn('[RESUME] Failed to restore in-progress state, clearing it', error);
        clearInProgressState(undefined, playModeRef.current);
        pendingRestoreRef.current = null;
        setHasPendingRestore(false);
        setInitialStats(null);
      }
    }

    // If inline results are already visible (e.g., post-game), re-sync the result view
    if (showInlineResult) {
      deadFiguresShownRef.current = false;
      showDefaultResultView();
      setIsPlaying(false);
    }
  }, [showDefaultResultView, showInlineResult, shouldPause]);

  // If in-progress state is discovered after the game is ready, restore it here.
  useEffect(() => {
    if (!isGameReady || !hasPendingRestore) return;
    const pending = pendingRestoreRef.current;
    const controls = gameControlsRef.current;
    if (!pending || !controls) return;

    console.log('[RESUME] Restoring late in-progress state');
    try {
      controls.restoreState(pending);
      setIsPlaying(pending.isPlaying);
      pendingRestoreRef.current = null;
      setHasPendingRestore(false);
      return;
    } catch (error) {
      console.warn('[RESUME] Failed to restore late in-progress state, clearing it', error);
      clearInProgressState(undefined, playModeRef.current);
      pendingRestoreRef.current = null;
      setHasPendingRestore(false);
      setInitialStats(null);
    }
  }, [isGameReady, hasPendingRestore, clearInProgressState]);

  // Show help on first visit - wait for full loading to complete
  const hasShownFirstVisitHelpRef = useRef(false);
  useEffect(() => {
    if (!isGameReady || !isIdentityChecked || hasShownFirstVisitHelpRef.current) return;
    hasShownFirstVisitHelpRef.current = true;

    try {
      let seenPreviousHelp = false;
      // Clean up old help keys
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (key.startsWith('mazle_seen_help') && key !== HELP_SEEN_KEY) {
          if (localStorage.getItem(key) === 'true') seenPreviousHelp = true;
          localStorage.removeItem(key);
        }
      }
      if (localStorage.getItem(HELP_SEEN_KEY)) return;
      localStorage.setItem(HELP_SEEN_KEY, 'true');
      if (seenPreviousHelp) return;
    } catch {
      // Ignore storage access errors (e.g., private mode)
    }

    if (!fromChallenge) setShowHelp(true);
  }, [isGameReady, isIdentityChecked, fromChallenge]);

  const handleViewResult = useCallback(() => {
    track('result_open', measurement);
    setShowInlineResult(true);
    setIsPlaying(false);
    setShowShareCard(false);
    deadFiguresShownRef.current = false;
    showDefaultResultView();
  }, [showDefaultResultView, measurement]);

  const handleShowShareCard = useCallback(() => {
    setIsPlaying(false);
    setShowShareCard(true);
  }, []);

  const handleStopGeneration = useCallback(() => {
    const controller = generationAbortRef.current;
    const seedToCancel = inFlightSeedRef.current || activeSeed;
    if (!controller || !seedToCancel) {
      return;
    }

    // Only cancel if no other same-seed requests are in-flight (handled in wasmGenerator)
    const didCancelWasm = cancelWasmRequest(seedToCancel);
    const didCancelRust = cancelRustRequest(seedToCancel);
    const didCancel = didCancelWasm || didCancelRust;

    if (didCancel) {
      console.log('[Dev] Stopping generation request (client abort)');
      controller.abort();

      if (didCancelRust) {
        // Ask backend to cancel compute if we're the only waiter
        fetch(`/api/generate/${encodeURIComponent(seedToCancel)}/cancel`, {
          method: 'POST',
        }).catch((err) => console.warn('[Dev] Backend cancel request failed', err));
      }

      setIsGenerating(false);
      setGenerationProgress(null);
      generationAbortRef.current = null;
    } else {
      console.log('[Dev] Cancel skipped; another request for this seed is in-flight');
    }
  }, [activeSeed]);

  const handleMaxLivesChange = useCallback((count: number) => {
    setDevMaxLives(count);
    gameControlsRef.current?.setMaxLives(count);
  }, []);

  const handleCloseShareCard = useCallback(() => {
    setShowShareCard(false);
    setReviewAttemptIndex(null);

    // Only transition to inline result view if:
    // 1. Already in inline result view, OR
    // 2. This is a fresh game completion (not just returning to a previous result)
    if (showInlineResult || isFreshCompletion) {
      setShowInlineResult(true);
      setIsPlaying(false);
      showDefaultResultView(true);
    }
    // Otherwise, return to "View Result" overlay state
  }, [showDefaultResultView, showInlineResult, isFreshCompletion]);

  const handleResultNavigation = () => {
    if (isArchiveMode || isSeedMode) {
      returnToDaily();
      return;
    }
    handleCloseShareCard();
    setShowArchive(true);
  };

  // Calculate progress percentage (works for both loading screen and dev tools)
  const progressPercent = generationProgress
    ? Math.round((generationProgress.workersComplete / generationProgress.totalWorkers) * 100)
    : 0;

  // Helper for ad visibility
  const isAdVisible = (status: 'filled' | 'unfilled' | null) => canRequestAds && status === 'filled';

  // Derived state
  const isSeedMode = puzzleMode === 'seed';
  const isUnscoredMode = isArchiveMode || isSeedMode;
  const hasPuzzle = Boolean(puzzle);
  // Loading text priority: generating > no puzzle > puzzle loading/waiting
  const loadingText = isGenerating
    ? (isSeedMode ? 'Generating shared puzzle...' : 'Generating daily puzzle...')
    : !hasPuzzle
      ? 'Loading Mazle...'
      : 'Loading puzzle...';
  const displayOptimalMoves = puzzle?.optimalMoves ?? 10;
  const trailLocked = isScoredDaily && !!trailResult;
  const classicLocked = isScoredDaily && !!previousResult;
  const activeLocked = effectivePlayMode === 'trail' ? trailLocked : classicLocked;
  const activeTrailResult: TrailResult | null = isScoredDaily ? trailResult : trailRunResult;
  const isPostGame = hasPuzzle && !isPlaying && (
    effectivePlayMode === 'trail' ? (!!activeTrailResult || showShareCard) : (!!gameResult || !!previousResult)
  );
  const shouldBlur =
    showShareCard ||
    showHelp ||
    showStats ||
    showUiDevModal ||
    showMenu ||
    showLeaderboard ||
    showHallOfFame ||
    showAccount ||
    showArchive ||
    showDevTools ||
    (hasPuzzle && !isPlaying && !showInlineResult && !hasPendingRestore);
  const showLoader = !hasPuzzle || !isGameReady || !isIdentityChecked;
  const showControlsRow = showInlineResult && !showSwipeHint && !showShareCard;

  const surface = isArchiveMode ? 'archive' : 'daily';
  const observeInput = measurementScope !== 'practice' && !shouldPause && !isPostGame && !activeLocked && !showInlineResult;
  const lockedPanel = activeLocked && !isPlaying && !showInlineResult && !showLoader && !showShareCard && !shouldPause;
  const showPlaySurface = observeInput && !showLoader && !hasPendingRestore;
  const display = lockedPanel ? 'locked' : showPlaySurface ? (isPlaying ? 'board' : 'start') : null;
  useSurfaceMeasurement(gameFrameRef, measurement, surface, display);
  const boardInput = useBoardInput(measurement, surface);
  useEffect(() => {
    if (!observeInput) return;
    return onGameEvent('boardInput', data => {
      const { input, outcome, step, attempt } = data as SceneInput;
      boardInput(input, outcome, step, attempt);
    });
  }, [boardInput, observeInput]);

  useGlobalSwipeMoves({
    enabled: isGameReady && isPlaying,
    blocked: shouldPause,
    baseWidth,
    baseHeight,
    gameFrameRef,
    canAcceptMove,
    onMove,
    onMiss: observeInput ? boardInput : undefined,
  });

  const beginFromChallenge = useRef(fromChallenge);
  useEffect(() => {
    if (!beginFromChallenge.current || showLoader || shouldPause) return;
    beginFromChallenge.current = false;
    if (isScoredDaily && !isPlaying && !activeLocked && !isPostGame && !hasPendingRestore && !showInlineResult) {
      handleBegin();
    }
  }, [showLoader, shouldPause, isScoredDaily, isPlaying, activeLocked, isPostGame, hasPendingRestore, showInlineResult, handleBegin]);

  // Clear preload hint once puzzle loading completes (React now controls visibility)
  useEffect(() => {
    if (hasPuzzle && isIdentityChecked) {
      delete document.documentElement.dataset.puzzlePlayed;
    }
  }, [hasPuzzle, isIdentityChecked]);

  const archivePuzzleInfo =
    isArchiveMode && archiveDate && isArchiveDate(archiveDate) && puzzleNumber > 0
      ? `#${puzzleNumber} · ${formatArchiveHeaderDate(archiveDate)}`
      : null;
  const scores = isArchiveMode ? archiveScores(archiveScoreRecord) : null;

  return (
    <ErrorBoundary>
      <main className={`${styles.main} bg-pattern`}>
        {showTopAd && (
          <div
            ref={adTopRef}
            className={`${styles.adBanner} ${styles.adBannerTop} ${adStatus.top === 'unfilled' ? styles.adCollapsed : (!isAdVisible(adStatus.top) ? styles.adHidden : '')}`}
            role="complementary"
            aria-label="Advertisement"
          >
            <AdSlot
              slot={ADSENSE_TOP_SLOT}
              className={styles.adBannerSlot}
              format="horizontal"
              responsive={true}
              enabled={canRequestAds}
              onSlotStatus={(status) =>
                setAdStatus((prev) => (prev.top === status ? prev : { ...prev, top: status }))
              }
            />
          </div>
        )}

        <Header
          streak={accountMe?.mode === 'user' && accountMe.stats ? accountMe.stats.playedStreak : (stats?.currentStreak ?? 0)}
          puzzleInfo={puzzleLabel ?? archivePuzzleInfo ?? (puzzleNumber > 0 ? `#${puzzleNumber}` : undefined)}
          puzzleInfoLoading={isGenerating || (!puzzle && !gameResult && !archivePuzzleInfo && !archiveLoadError)}
          onHelpClick={() => setShowHelp(true)}
          onMenuClick={() => setShowMenu(!showMenu)}
          logoRef={devToolsTapTargetRef}
          logoClassName={styles.devToolsTapTarget}
          isMenuOpen={showMenu}
          menuButtonRef={menuButtonRef}
          showThemeToggle={false}
        />

        <div className={styles.gameWrapper}>
          {showDevTools && puzzle && (
            <DevTools
              puzzle={puzzle}
              puzzleNumber={puzzleNumber}
              puzzleLabel={puzzleLabel}
              activeSeed={activeSeed}
              seedInput={seedInput}
              onSeedInputChange={setSeedInput}
              startBatchInput={startBatchInput}
              onStartBatchInputChange={setStartBatchInput}
              selectedBackend={selectedBackend}
              onBackendChange={setSelectedBackend}
              lastUsedBackend={lastUsedBackend}
              hintsEnabled={hintsEnabled}
              onHintsToggle={setHintsEnabled}
              hintMode={hintMode}
              onHintModeChange={setHintMode}
              maxLives={devMaxLives}
              onMaxLivesChange={handleMaxLivesChange}
              isGenerating={isGenerating}
              generationProgress={generationProgress}
              onGenerate={handleDevSeedGenerate}
              onLoadDaily={handleLoadDaily}
              onStopGeneration={handleStopGeneration}
              onClose={() => setShowDevTools(false)}
              canStopGeneration={!!generationAbortRef.current}
              closenessThreshold={closenessThreshold}
              onClosenessThresholdChange={setClosenessThreshold}
              playMode={playMode}
              onPlayModeChange={handleDevModeChange}
              playModeSwitchDisabled={isPlaying}
              playModeDisabledReason="Finish or reset the current run to switch modes."
            />
          )}

          {archiveLoadError ? (
            <div className={styles.archiveErrorCard}>
              <div className={styles.archiveErrorTitle}>
                {archiveLoadError.kind === 'locked'
                  ? 'Locked day'
                  : archiveLoadError.kind === 'invalid'
                    ? 'Invalid date'
                    : 'Unavailable'}
              </div>
              <div className={styles.archiveErrorText}>{archiveLoadError.message}</div>
              <div className={styles.archiveErrorActions}>
                <button
                  type="button"
                  className={styles.archiveErrorSecondary}
                  onClick={() => {
                    setArchivePaywallDate(null);
                    setShowArchive(true);
                  }}
                >
                  Back to Archive
                </button>
                <button
                  type="button"
                  className={styles.archiveErrorSecondary}
                  onClick={() => returnToDaily()}
                >
                  ← Today
                </button>
                {archiveLoadError.kind === 'locked' && (
                  <button
                    type="button"
                    className={styles.archiveErrorPrimary}
                    onClick={() => {
                      setArchivePaywallDate(archiveLoadError.date ?? null);
                      setShowArchive(true);
                    }}
                  >
                    Unlock Archive
                  </button>
                )}
              </div>
            </div>
          ) : (
          <div className={styles.gameCluster} data-archive-play={isArchiveMode || undefined}>
            {isArchiveMode && (
              <div className={`${styles.archiveScoreSlot} ${showMenu ? styles.blurred : ''}`}>
                {scores && <ArchiveScoreHistory {...scores} />}
              </div>
            )}
            {/* GameUI - hidden on locked start card, frozen in inline result */}
            <div className={`${styles.gameUiWrapper} ${(activeLocked && !isPlaying && !showInlineResult && !showShareCard) ? styles.gameUiHidden : ''} ${showMenu ? styles.blurred : ''}`}>
              <GameUI
                key={effectivePlayMode}
                mode={effectivePlayMode}
                puzzleNumber={puzzleNumber}
                puzzleLabel={puzzleLabel ?? undefined}
                optimalMoves={displayOptimalMoves}
                variant="header"
                hidePuzzleNumber={true}
                initialState={initialStats ?? undefined}
                frozen={isPostGame || !hasPuzzle}
                maxLives={devMaxLives}
                hintsEnabled={effectivePlayMode === 'classic' ? hintsEnabled : false}
                onReviewAttempt={effectivePlayMode === 'classic' ? setReviewAttemptIndex : undefined}
                reviewAttemptIndex={effectivePlayMode === 'classic' ? reviewAttemptIndex : null}
                loading={
                  effectivePlayMode === 'trail'
                    ? ((!hasPuzzle && !initialStats) || !isIdentityChecked || (trailLocked && !initialStats))
                    : ((!hasPuzzle && !initialStats) || !isIdentityChecked || (!!previousResult && !isPlaying && !initialStats))
                }
                analysisAnimationComplete={analysisAnimationComplete}
                isResultModalActive={showShareCard}
              />
            </div>

            <div ref={gameStageRef} className={styles.gameArea}>
              <div
                ref={gameFrameRef}
                className={`${styles.gameFrame} ${shouldBlur ? styles.gameFrameBlurred : ''} ${showLoader ? styles.gameFrameLoading : ''}`}
              >
                {puzzle && (
                  <PhaserGame
                    key={renderKey}
                    puzzle={puzzle}
                    mode={effectivePlayMode}
                    viewportWidth={baseWidth}
                    viewportHeight={baseHeight}
                    onReady={handleGameReady}
                  />
                )}

                {/* Loading Overlay */}
                {showLoader && (
                  <div className={`${styles.frameLoader} ${showMenu ? styles.blurred : ''}`}>
                    <Loader
                      text={loadingText}
                      progress={isGenerating ? progressPercent : undefined}
                    />
                  </div>
                )}

                {/* Keep darkOverlay mounted steadily under frameLoader so first reveal never pops */}
                {hasPuzzle && mazeMaskUrl && (
                  <div
                    className={`${styles.darkOverlay} ${shouldBlur ? styles.darkOverlayVisible : ''}`}
                    style={{ '--maze-mask': `url(${mazeMaskUrl})` } as CSSProperties}
                  />
                )}

                {/* Game overlays - only shown when game is ready and loader is hidden */}
                {puzzle && isGameReady && isIdentityChecked && (
                  <>
                    {lifeFlash && <div className={styles.lifeFlash} />}
                    {!isPlaying && !showInlineResult && !showShareCard && (
                      <div
                        className={`${styles.startOverlay} ${showMenu ? styles.blurred : ''}`}
                        onClick={
                          effectivePlayMode === 'trail'
                            ? (trailLocked ? handleViewResult : undefined)
                            : (previousResult ? handleViewResult : undefined)
                        }
                      >
                        {effectivePlayMode === 'trail' && trailLocked && trailResult ? (
                          <div data-mazle-locked="" className={styles.previousResult} onClick={(e) => e.stopPropagation()}>
                            <p className={styles.previousResultTitle}>
                              {'You solved today’s maze'}
                            </p>
                            <div className={styles.previousResultStats}>
                              <div className={styles.previousResultAttempts}>
                                <span className={styles.previousResultAttemptsValue}>
                                  {trailResult.moveCount}/{trailResult.par}
                                </span>
                                <span className={styles.previousResultAttemptsLabel}>
                                  {trailResult.cleanPar ? 'Clean par' : 'Moves / par'}
                                </span>
                              </div>
                              <div className={styles.previousResultCharacter}>
                                <ResultCharacter completed />
                              </div>
                              <div className={styles.previousResultTimeBlock}>
                                <span className={styles.previousResultTimeValue}>
                                  {formatTime(trailResult.activeTimeMs ?? 0)}
                                </span>
                                <span className={styles.previousResultTimeLabel}>Time</span>
                              </div>
                            </div>
                            <div className={styles.previousResultActions}>
                              <button onClick={handleViewResult} className={styles.viewResultButtonFull}>
                                View result
                              </button>
                              <button
                                onClick={handleShowShareCard}
                                className={styles.shareButton}
                              >
                                Share
                              </button>
                            </div>
                            <p className={styles.previousResultCountdown}>
                              Next puzzle in {formatCountdown(nextPuzzleCountdown)}
                            </p>
                          </div>
                        ) : effectivePlayMode === 'classic' && previousResult ? (
                          <div data-mazle-locked="" className={styles.previousResult} onClick={(e) => e.stopPropagation()}>
                            <p className={styles.previousResultTitle}>
                              {previousResult.completed
                                ? 'You solved today’s maze'
                                : 'Already played today'}
                            </p>
                            <div className={styles.previousResultStats}>
                              <div className={styles.previousResultAttempts}>
                                <span className={styles.previousResultAttemptsValue}>
                                  {previousResult.failed
                                    ? 'DNF'
                                    : `${previousResult.attemptsUsed ?? (previousResult.attempts?.length ?? 0) + 1}/${devMaxLives}`}
                                </span>
                                <span className={styles.previousResultAttemptsLabel}>{previousResult.failed ? 'Result' : 'Tries'}</span>
                              </div>
                              <div className={styles.previousResultCharacter}>
                                <ResultCharacter completed={previousResult.completed} />
                              </div>
                              <div className={styles.previousResultTimeBlock}>
                                <span className={styles.previousResultTimeValue}>
                                  {formatTime(previousResult.timeMs ?? 0)}
                                </span>
                                <span className={styles.previousResultTimeLabel}>Time</span>
                              </div>
                            </div>
                            <div className={styles.previousResultActions}>
                              <button onClick={handleViewResult} className={styles.viewResultButtonFull}>
                                View result
                              </button>
                              <button
                                onClick={handleShowShareCard}
                                className={styles.shareButton}
                              >
                                Share
                              </button>
                            </div>
                            <p className={styles.previousResultCountdown}>
                              Next puzzle in {formatCountdown(nextPuzzleCountdown)}
                            </p>
                          </div>
                        ) : (
                          <button
                            data-mazle-start=""
                            className={`${styles.tapToPlayOverlay} ${tapToPlayHeld ? styles.tapToPlayHeld : ''}`}
                            onClick={handleBegin}
                            onPointerDown={() => {
                              tapToPlayHeldTimer.current = window.setTimeout(() => setTapToPlayHeld(true), 120);
                            }}
                            onPointerUp={() => {
                              clearTimeout(tapToPlayHeldTimer.current);
                              setTapToPlayHeld(false);
                            }}
                            onPointerCancel={() => {
                              clearTimeout(tapToPlayHeldTimer.current);
                              setTapToPlayHeld(false);
                            }}
                          >
                            Tap to Play
                          </button>
                        )}
                      </div>
                    )}
                    {/* Replay Solution overlay button - fades in after analysis completes */}
                    {showInlineResult && showReplayButton && !showShareCard && !showMenu && reviewAttemptIndex === null && (
                      <button
                        className={`${styles.replaySolutionOverlay} ${replayHeld ? styles.replaySolutionHeld : ''}`}
                        onClick={handleReplayAnalysis}
                        onPointerDown={() => {
                          replayHeldTimer.current = window.setTimeout(() => setReplayHeld(true), 120);
                        }}
                        onPointerUp={() => {
                          clearTimeout(replayHeldTimer.current);
                          setReplayHeld(false);
                        }}
                        onPointerCancel={() => {
                          clearTimeout(replayHeldTimer.current);
                          setReplayHeld(false);
                        }}
                      >
                        {solutionShown ? 'Replay Solution' : 'Show Solution'}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className={`${styles.controlsArea} ${showMenu ? styles.blurred : ''}`}>
              {/* Controls row - for daily (post-game) or archive/seed mode (always) */}
              {(showControlsRow || isUnscoredMode) && !showShareCard && (
                <div
                  className={`${
                    isUnscoredMode
                      ? (isArchiveMode && showControlsRow ? styles.archiveControlsRowComplete : styles.archiveControlsRow)
                      : styles.controlsRow
                  } ${styles.controlsRowVisible}`}
                >
                  {isUnscoredMode ? (
                    isArchiveMode && showControlsRow ? (
                      <>
                        <button
                          className={styles.shareButton}
                          onClick={handleShowShareCard}
                        >
                          Share
                        </button>
                        <button
                          className={styles.backToDailyButton}
                          onClick={handleReplayArchive}
                        >
                          Replay
                        </button>
                        <button
                          className={styles.backToDailyButton}
                          onClick={() => setShowArchive(true)}
                        >
                          Archive
                        </button>
                        <button
                          className={styles.backToDailyButton}
                          onClick={() => returnToDaily()}
                        >
                          ← Today
                        </button>
                      </>
                    ) : (
                      <>
                        {!isPlaying && !hasPendingRestore && (
                          <>
                            <button
                              className={styles.backToDailyButton}
                              onClick={() => returnToDaily()}
                            >
                              ← Today
                            </button>
                            {isArchiveMode && (
                              <button
                                className={styles.backToDailyButton}
                                onClick={() => setShowArchive(true)}
                              >
                                Archive
                              </button>
                            )}
                          </>
                        )}
                        {showControlsRow && (
                          <button
                            className={styles.shareButton}
                            onClick={handleShowShareCard}
                          >
                            Share
                          </button>
                        )}
                      </>
                    )
                  ) : (
                    <>
                      <button
                        className={styles.iconButton}
                        onClick={() => setShowLeaderboard(true)}
                        aria-label="Leaderboard"
                        title="Leaderboard"
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 21V10h6V3h6v4h6v14H3zM9 10v11M15 7v14" />
                        </svg>
                      </button>
                      <button
                        className={styles.shareButton}
                        onClick={handleShowShareCard}
                      >
                        Share
                      </button>
                      <button
                        className={styles.iconButton}
                        onClick={() => {
                          setStats(getPlayerStats(undefined, undefined, playModeRef.current));
                          setShowStats(true);
                        }}
                        aria-label="Statistics"
                        title="Statistics"
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 3v18h18" />
                          <path d="M18 17V9" />
                          <path d="M13 17V5" />
                          <path d="M8 17v-3" />
                        </svg>
                      </button>
                    </>
                  )}
                </div>
              )}
              {showSwipeHint && (
                <div className={styles.swipeHint} onAnimationEnd={() => setShowSwipeHint(false)}>
                  Swipe anywhere to move
                </div>
              )}
            </div>
          </div>
          )}

          {isPostGame && <AdSlot placement="postGame" />}
        </div>

        {showBottomAd && (
          <div
            ref={adBottomRef}
            className={`${styles.adBanner} ${styles.adBannerBottom} ${adStatus.bottom === 'unfilled' ? styles.adCollapsed : (!isAdVisible(adStatus.bottom) ? styles.adHidden : '')}`}
            role="complementary"
            aria-label="Advertisement"
          >
            <AdSlot
              slot={ADSENSE_BOTTOM_SLOT}
              className={styles.adBannerSlot}
              format="horizontal"
              responsive={true}
              enabled={canRequestAds}
              onSlotStatus={(status) =>
                setAdStatus((prev) => (prev.bottom === status ? prev : { ...prev, bottom: status }))
              }
            />
          </div>
        )}

        <footer className={styles.footer}>
          <p>
            <span className={styles.footerTextDesktop}>Use arrow keys or swipe to move</span>
          </p>
          <p className={styles.footerLinks}>
            <a href="/about">About</a>
            <span>·</span>
            <a href="/privacy">Privacy</a>
          </p>
        </footer>

        {/* Modals */}
        <MoreMenuModal
          open={showMenu}
          onClose={() => setShowMenu(false)}
          onOpenStats={() => {
            setStats(getPlayerStats(undefined, undefined, playModeRef.current));
            setShowStats(true);
          }}
          onOpenLeaderboard={() => setShowLeaderboard(true)}
          onOpenHallOfFame={() => setShowHallOfFame(true)}
          onOpenAccount={() => {
            setAccountSignInCallbackUrl(undefined);
            setShowAccount(true);
          }}
          onOpenArchive={() => setShowArchive(true)}
          triggerButtonRef={menuButtonRef}
        />

        <OverlayShell
          title="Leaderboard"
          variant="overlay"
          onClose={() => setShowLeaderboard(false)}
          open={showLeaderboard}
        >
          <LeaderboardView initialSurface={playMode} />
          <AdSlot placement="leaderboard" />
        </OverlayShell>

        <ArchiveView
          presentation="overlay"
          initialTodayNy={todayNy}
          activeDate={isArchiveMode && archiveDate ? archiveDate : todayNy}
          initialDate={isArchiveMode && archiveDate ? archiveDate : null}
          initialPaywallDate={archivePaywallDate}
          onPaywallClose={() => setArchivePaywallDate(null)}
          mode="classic"
          open={showArchive}
          accountOpen={showAccount}
          onClose={() => {
            setShowArchive(false);
            setArchivePaywallDate(null);
          }}
          onSelectDate={(selected) => {
            if (selected === todayNy) {
              returnToDaily();
            } else {
              loadArchivePuzzle(selected);
            }
          }}
        />

        {showHallOfFame && (
          <OverlayShell
            title="Hall of Fame"
            subtitle="Podium history"
            variant="overlay"
            onClose={() => setShowHallOfFame(false)}
          >
            <HallOfFameView mode={playMode} />
            <AdSlot placement="leaderboard" />
          </OverlayShell>
        )}

        {showAccount && (
          <OverlayShell
            title="Account"
            // subtitle="Name, sign-in, settings"
            variant="overlay"
            onClose={() => {
              setShowAccount(false);
              setAccountSignInCallbackUrl(undefined);
            }}
          >
            <AccountView mode={playMode} signInCallbackUrl={accountSignInCallbackUrl} />
            <AdSlot placement="account" />
          </OverlayShell>
        )}

        {showShareCard && puzzle && effectivePlayMode === 'trail' && activeTrailResult && (
          <ShareCard
            puzzleNumber={puzzleNumber}
            puzzleLabel={puzzleLabel ?? undefined}
            shareUrl={isArchiveMode && archiveDate ? buildArchiveShareUrl(archiveDate) : buildShareUrl(activeSeed)}
            analyticsDate={isUnscoredMode ? undefined : todayNy}
            measurement={measurement}
            mode="trail"
            trailResult={activeTrailResult}
            timeMs={activeTrailResult.activeTimeMs}
            optimalMoves={activeTrailResult.par}
            onClose={handleCloseShareCard}
            countdownText={isUnscoredMode ? undefined : `Next puzzle in ${formatCountdown(nextPuzzleCountdown)}`}
            secondaryActionLabel={isUnscoredMode ? 'Back to Today' : 'Archive'}
            onSecondaryAction={handleResultNavigation}
            footerText={
              isUnscoredMode
                ? 'Today’s puzzle is waiting.'
                : 'Pick another day in the Archive.'
            }
          />
        )}

        {showShareCard && gameResult && puzzle && effectivePlayMode === 'classic' && (
          <ShareCard
            puzzleNumber={puzzleNumber}
            puzzleLabel={puzzleLabel ?? undefined}
            shareUrl={isArchiveMode && archiveDate ? buildArchiveShareUrl(archiveDate) : buildShareUrl(activeSeed)}
            analyticsDate={isUnscoredMode ? undefined : todayNy}
            measurement={measurement}
            mode="classic"
            timeMs={gameResult.timeMs}
            optimalMoves={puzzle.optimalMoves}
            failed={gameResult.failed}
            attempts={gameResult.attempts}
            maxLives={devMaxLives}
            onClose={handleCloseShareCard}
            countdownText={isUnscoredMode ? undefined : `Next puzzle in ${formatCountdown(nextPuzzleCountdown)}`}
            secondaryActionLabel={isUnscoredMode ? 'Back to Today' : 'Archive'}
            onSecondaryAction={handleResultNavigation}
            footerText={
              isUnscoredMode
                ? 'Today’s puzzle is waiting.'
                : 'Pick another day in the Archive.'
            }
          />
        )}

        {IS_UI_DEV_ENV && (
          <UiDevModal
            open={showUiDevModal}
            onClose={() => setShowUiDevModal(false)}
            onOpenStats={() => {
              setStats(getPlayerStats(undefined, undefined, playModeRef.current));
              setShowStats(true);
              setShowUiDevModal(false);
            }}
            onOpenAccount={() => {
              setAccountSignInCallbackUrl(undefined);
              setShowAccount(true);
              setShowUiDevModal(false);
            }}
            onOpenLeaderboard={() => {
              setShowLeaderboard(true);
              setShowUiDevModal(false);
            }}
            onOpenHallOfFame={() => {
              setShowHallOfFame(true);
              setShowUiDevModal(false);
            }}
            onApplyTodayResult={(kind) => applyTodayResultForUiDev(kind)}
            playMode={playMode}
            onPlayModeChange={handleDevModeChange}
            playModeSwitchDisabled={isPlaying}
            playModeDisabledReason="Finish or reset the current run to switch modes."
          />
        )}

        {showStats && stats && (
          <StatsModal stats={stats} me={statsMe} accountHistory={statsAccountHistory} mode={playMode} onClose={() => setShowStats(false)} />
        )}

        {(showHelp || (hasPuzzle && isIdentityChecked)) && (
          <HelpModal
            open={showHelp}
            onClose={() => setShowHelp(false)}
            mode={effectivePlayMode}
            skinId={accountMe?.mode === 'user' ? accountMe.profile?.skinId : undefined}
          />
        )}
      </main>
    </ErrorBoundary>
  );
}
