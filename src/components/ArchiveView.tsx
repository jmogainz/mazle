'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { track } from '@/lib/measurement/client';
import { api } from '@/lib/api';
import type { ArchiveDaysResponse, ArchiveViewMode } from '@/lib/api/types';
import {
  cachedApi,
  fetchMeFresh,
  getCachedArchiveDays,
  getCachedArchiveOffer,
  getCachedResultsHistory,
  invalidateArchiveCache,
  onArchiveResult,
  patchCachedMeSettings,
  prefetchArchivePuzzle,
  readCachedArchiveDays,
  readCachedArchiveOffer,
  readCachedMe,
  readCachedResultsHistory,
  readSessionArchiveResults,
} from '@/lib/api/cached';
import { LAUNCH_DATE_NY, getPuzzleNumberFromNyDateString } from '@/game/puzzleGenerator';
import { RECENT_PUZZLE_DAYS } from '@/constants';
import type { DailyStats, GameMode } from '@/game/types';
import {
  extractFirstScore,
  getAllPlayerStats,
  getArchiveViewMode,
  getStorageScope,
  hasGenuineArchiveScore,
  isBetterClassicBest,
  setArchiveViewMode,
  setStorageScope,
} from '@/utils/storage';
import {
  addDays,
  daysInMonth,
  monthEnd,
  monthIdFromDate,
  monthLabel,
  monthStart,
  shiftMonth,
  weekdayIndexOfDate,
} from '@/lib/date';
import { archiveLocked, isArchiveDate } from '@/lib/archive';
import ArchiveScoreHistory, { archiveScores } from './ArchiveScoreHistory';
import AdSlot from './AdSlot';
import styles from './ArchiveView.module.css';

type LoadState<T> =
  | { status: 'loading' }
  | { status: 'loaded'; data: T }
  | { status: 'error'; message: string };

function LockIcon() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25">
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

function formatDateNice(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatRelativeDate(dateStr: string, todayStr: string): string {
  const daysAgo = Math.round(
    (new Date(`${todayStr}T00:00:00Z`).getTime() - new Date(`${dateStr}T00:00:00Z`).getTime()) /
      (24 * 60 * 60 * 1000)
  );
  if (daysAgo === 0) return 'Today';
  if (daysAgo === 1) return 'Yesterday';
  if (daysAgo > 1 && daysAgo <= 7) return `${daysAgo} days ago`;
  return formatDateNice(dateStr);
}

function clampDateToBounds(date: string, min: string, max: string): string {
  if (date < min) return min;
  if (date > max) return max;
  return date;
}

function monthIdToDate(monthId: string, day: number): string {
  const dd = day.toString().padStart(2, '0');
  return `${monthId}-${dd}`;
}

function buildAllMonths(minMonthId: string, maxMonthId: string): string[] {
  const list: string[] = [];
  let cursor = minMonthId;
  let guard = 0;
  while (cursor <= maxMonthId && guard++ < 120) {
    list.push(cursor);
    cursor = shiftMonth(cursor, 1);
  }
  return list;
}

const ARCHIVE_MODE: GameMode = 'classic';

function buildHistoryMap(
  rows: Awaited<ReturnType<typeof api.resultsHistory>>['history']
): Map<string, DailyStats> {
  const map = new Map<string, DailyStats>();
  for (const row of rows) {
    if (!row?.date) continue;
    // Archive is strictly Classic-only; ignore Trail rows entirely.
    if (row.mode === 'trail') continue;
    const attemptsFromScores =
      Array.isArray(row.attemptScores) && row.attemptScores.length > 0
        ? row.attemptScores.map((score) => ({ moveCount: score, path: [] }))
        : undefined;
    const entry: DailyStats = {
      date: row.date,
      mode: 'classic',
      completed: row.completed,
      failed: !row.completed,
      timeMs: row.timeMs ?? 0,
      moveCount: row.moveCount ?? 0,
      puzzleNumber: getPuzzleNumberFromNyDateString(row.date),
      attemptsUsed: row.attemptsUsed ?? undefined,
      attempts: attemptsFromScores,
      isRecent: row.isRecent,
      firstResult: row.firstResult ?? undefined,
    };
    if (!hasGenuineArchiveScore(entry)) continue;
    map.set(`${row.date}|classic`, entry);
  }
  return map;
}

function mergeBestEntries(
  localHistory: DailyStats[],
  serverMap: Map<string, DailyStats>
): Map<string, DailyStats> {
  const merged = new Map<string, DailyStats>(serverMap);
  for (const entry of localHistory) {
    if (!entry?.date) continue;
    // Archive is strictly Classic-only; ignore Trail entries entirely.
    if (entry.mode === 'trail') continue;
    if (!hasGenuineArchiveScore(entry)) continue;
    const key = `${entry.date}|classic`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...entry, mode: 'classic' });
      continue;
    }
    const preservedFirst = existing.firstResult ?? entry.firstResult ?? extractFirstScore(existing);
    if (isBetterClassicBest(entry, existing)) {
      merged.set(key, { ...entry, mode: 'classic', firstResult: preservedFirst });
    } else if (!existing.firstResult && preservedFirst) {
      merged.set(key, { ...existing, firstResult: preservedFirst });
    }
  }
  return merged;
}

function resolveDisplayHistory(
  date: string,
  mergedByKey: Map<string, DailyStats>
): DailyStats | null {
  return mergedByKey.get(`${date}|classic`) ?? null;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

type ArchiveViewProps = {
  presentation?: 'overlay' | 'page';
  initialTodayNy: string;
  mode?: GameMode;
  onClose?: () => void;
  onSelectDate?: (date: string) => void;
  open?: boolean;
  activeDate?: string | null;
  initialDate?: string | null;
  initialPaywallDate?: string | null;
  initialCheckout?: string | null;
  onPaywallClose?: () => void;
};

function ArchiveView({
  presentation = 'overlay',
  initialTodayNy,
  mode: _ignoredMode,
  onClose,
  onSelectDate,
  open,
  activeDate = null,
  initialDate = null,
  initialPaywallDate = null,
  initialCheckout = null,
  onPaywallClose,
}: ArchiveViewProps) {
  const router = useRouter();
  const pathname = usePathname();
  const isArchiveRoute = pathname === '/archive';
  const isOpen = open !== false;
  // Archive is unconditionally Classic-only regardless of hidden dev play mode.
  const effectiveMode: GameMode = ARCHIVE_MODE;

  const hasBeenOpenedRef = useRef(open ?? true);
  if (open) hasBeenOpenedRef.current = true;

  const [hasMounted, setHasMounted] = useState(false);
  useLayoutEffect(() => {
    setHasMounted(true);
  }, []);

  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const userToggledViewRef = useRef(false);
  const prevEffectiveDateRef = useRef<string | null>(null);
  const pendingMonthScrollRef = useRef<'instant' | 'smooth' | null>(null);
  const unlockPollSeqRef = useRef(0);
  const previousScope = useRef<string | null>(null);
  const [historyScope, setHistoryScope] = useState<string | null>(null);

  const todayNy = initialTodayNy;
  const yesterdayNy = useMemo(() => addDays(todayNy, -1), [todayNy]);
  const fallbackLockedDate = useMemo(() => {
    const candidate = addDays(todayNy, -(RECENT_PUZZLE_DAYS + 1));
    return candidate >= LAUNCH_DATE_NY ? candidate : LAUNCH_DATE_NY;
  }, [todayNy]);

  const minMonthId = useMemo(() => monthIdFromDate(LAUNCH_DATE_NY), []);
  const maxMonthId = useMemo(() => monthIdFromDate(todayNy), [todayNy]);
  const allMonths = useMemo(() => buildAllMonths(minMonthId, maxMonthId), [minMonthId, maxMonthId]);

  const requestedDate = useMemo(
    () => (isArchiveDate(initialDate) ? clampDateToBounds(initialDate, LAUNCH_DATE_NY, todayNy) : null),
    [initialDate, todayNy]
  );
  const effectiveActiveDate = useMemo(() => {
    const candidate = activeDate ?? requestedDate ?? (pathname === '/' ? todayNy : null);
    return isArchiveDate(candidate) ? clampDateToBounds(candidate, LAUNCH_DATE_NY, todayNy) : null;
  }, [activeDate, requestedDate, pathname, todayNy]);

  const [selectedDate, setSelectedDate] = useState<string | null>(effectiveActiveDate);
  const initialMonthId = useMemo(() => {
    const seedDate = effectiveActiveDate ?? yesterdayNy;
    return clampDateToBounds(monthIdFromDate(seedDate), minMonthId, maxMonthId);
  }, [effectiveActiveDate, yesterdayNy, minMonthId, maxMonthId]);

  const [monthId, setMonthId] = useState(initialMonthId);
  const visibleIndex = allMonths.indexOf(monthId);

  // Deterministic SSR-safe initial state (no client cache / localStorage reads during render/hydration).
  const [meState, setMeState] = useState<LoadState<Awaited<ReturnType<typeof api.me>>>>({ status: 'loading' });
  const [daysByMonth, setDaysByMonth] = useState<Record<string, LoadState<ArchiveDaysResponse>>>({});
  const [offerState, setOfferState] = useState<LoadState<Awaited<ReturnType<typeof api.archiveOffer>>>>({ status: 'loading' });

  const normalizePaywallDate = useCallback(
    (raw: string | null | undefined): string | null => {
      if (!isArchiveDate(raw)) return null;
      const clamped = clampDateToBounds(raw, LAUNCH_DATE_NY, todayNy);
      return archiveLocked(clamped, todayNy, false) ? clamped : null;
    },
    [todayNy]
  );

  const [paywallDate, setPaywallDate] = useState<string | null>(() => normalizePaywallDate(initialPaywallDate));
  const [paywallBusy, setPaywallBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [checkoutState, setCheckoutState] = useState<'idle' | 'unlocking' | 'pending'>('idle');
  const [checkoutError, setCheckoutError] = useState(false);
  const selectedPlan = offerState.status === 'loaded' ? offerState.data.plans.find((p) => p.id === 'lifetime') : null;

  const [viewMode, setViewMode] = useState<ArchiveViewMode>('calendar');
  const [localHistory, setLocalHistory] = useState<DailyStats[]>([]);
  const [serverHistoryMap, setServerHistoryMap] = useState<Map<string, DailyStats>>(() => new Map());

  const entitled = meState.status === 'loaded' ? meState.data.entitlements.archiveAccess : false;
  const isSignedIn = meState.status === 'loaded' && meState.data.mode === 'user';
  const activeUserId = meState.status === 'loaded' && meState.data.mode === 'user' ? (meState.data.userId ?? null) : null;

  const accountScope = meState.status !== 'loaded' ? null : activeUserId ? `user:${activeUserId}` : 'guest';
  const sessionResults = useSyncExternalStore(
    onArchiveResult,
    () => readSessionArchiveResults(accountScope),
    () => null
  );
  const mergedHistoryByKey = useMemo(() => {
    const merged = mergeBestEntries(localHistory, serverHistoryMap);
    // A record response may correct First without changing Best.
    sessionResults?.forEach((best, date) => {
      const key = `${date}|classic`;
      const existing = merged.get(key);
      if (!existing || !isBetterClassicBest(existing, best)) merged.set(key, best);
    });
    return merged;
  }, [localHistory, serverHistoryMap, sessionResults]);

  const paywallOpen = hasMounted && !!paywallDate && archiveLocked(paywallDate, todayNy, false);
  const checkoutParam = initialCheckout ?? null;

  // Remember the most recent locked available day across loaded months so the Unlock banner stays stable everywhere.
  const latestLockedDateRef = useRef<string>(fallbackLockedDate);
  const unlockTargetDate = useMemo(() => {
    const allLocked: string[] = [];
    for (const m of allMonths) {
      const st = daysByMonth[m];
      if (st?.status !== 'loaded') continue;
      for (const d of st.data.days) {
        if (d.available && archiveLocked(d.date, todayNy, entitled)) {
          allLocked.push(d.date);
        }
      }
    }
    if (allLocked.length > 0) {
      allLocked.sort();
      const latest = allLocked[allLocked.length - 1]!;
      latestLockedDateRef.current = latest;
      return latest;
    }
    return latestLockedDateRef.current;
  }, [allMonths, daysByMonth, todayNy, entitled]);

  // Sync selected date & month when opening on a new activeDate (e.g., switching archive puzzle pages)
  useEffect(() => {
    if (!effectiveActiveDate) return;
    setSelectedDate(effectiveActiveDate);
    if (prevEffectiveDateRef.current === effectiveActiveDate) return;
    prevEffectiveDateRef.current = effectiveActiveDate;
    const targetMonth = clampDateToBounds(monthIdFromDate(effectiveActiveDate), minMonthId, maxMonthId);
    setMonthId((prev) => {
      if (prev === targetMonth) return prev;
      pendingMonthScrollRef.current = 'instant';
      return targetMonth;
    });
  }, [effectiveActiveDate, minMonthId, maxMonthId]);

  useEffect(() => {
    setPaywallDate(normalizePaywallDate(initialPaywallDate));
  }, [initialPaywallDate, normalizePaywallDate]);

  useEffect(() => {
    if (open === false) {
      setPaywallDate(null);
      setCheckoutError(false);
    }
  }, [open]);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
      return;
    }
    if (presentation === 'overlay') {
      router.back();
      return;
    }
    router.push('/');
  }, [onClose, presentation, router]);

  // Focus close button on open and restore previous connected focus on close
  useEffect(() => {
    const rendered = open === undefined || hasBeenOpenedRef.current;
    if (isOpen && rendered) {
      if (!wasOpenRef.current) {
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        wasOpenRef.current = true;
      }
      closeButtonRef.current?.focus({ preventScroll: true });
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
      previousFocusRef.current = null;
    }
  }, [isOpen, open]);

  // Escape handler: paywall/checkout first (capture), then Archive dialog
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (checkoutState === 'pending') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        unlockPollSeqRef.current += 1;
        setCheckoutState('idle');
        return;
      }
      if (paywallOpen) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        setCheckoutError(false);
        setPaywallDate(null);
        onPaywallClose?.();
        if (isArchiveRoute) {
          window.history.replaceState(null, '', '/archive');
        }
        return;
      }
      handleClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, checkoutState, paywallOpen, onPaywallClose, isArchiveRoute, handleClose]);

  // Read client caches before paint, after the deterministic server render.
  useLayoutEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const classicMe = readCachedMe(effectiveMode);
    // Identity, entitlement and the archive preference are shared across play modes.
    const cached = classicMe ?? readCachedMe();
    const scope = getStorageScope();
    const valid = cached && (cached.mode === 'user' && cached.userId ? `user:${cached.userId}` : 'guest') === scope;
    if (valid) {
      setMeState({ status: 'loaded', data: cached });
    } else {
      setMeState({ status: 'loading' });
      setViewMode(getArchiveViewMode(scope));
    }
    const request = classicMe ? fetchMeFresh(effectiveMode) : cachedApi.me(effectiveMode);
    request.then(me => {
      if (cancelled) return;
      const nextScope = me.mode === 'user' && me.userId ? `user:${me.userId}` : 'guest';
      setStorageScope(nextScope);
      setMeState({ status: 'loaded', data: me });
    }).catch(() => {
      if (cancelled || valid) return;
      setMeState({ status: 'error', message: 'Could not load your account. Please try again.' });
    });
    return () => { cancelled = true; };
  }, [isOpen, effectiveMode]);

  const preferredView = meState.status === 'loaded' ? meState.data.settings?.archiveViewMode : undefined;
  useLayoutEffect(() => {
    if (!isOpen || !accountScope || accountScope !== getStorageScope()) return;
    const switched = previousScope.current !== accountScope;
    previousScope.current = accountScope;
    if (switched) {
      userToggledViewRef.current = false;
      setDaysByMonth({});
      setServerHistoryMap(new Map());
      setHistoryScope(null);
    }
    if (!userToggledViewRef.current) setViewMode(preferredView ?? getArchiveViewMode(accountScope));
    setLocalHistory(getAllPlayerStats(accountScope).history);

    let cancelled = false;
    const cached = isSignedIn ? readCachedResultsHistory('classic') : null;
    if (cached) {
      setServerHistoryMap(buildHistoryMap(cached.history));
      setHistoryScope(accountScope);
    }
    if (isSignedIn) {
      getCachedResultsHistory('classic', true).then(res => {
        if (cancelled) return;
        const latest = readCachedResultsHistory('classic') ?? res;
        setServerHistoryMap(buildHistoryMap(latest.history));
      }).catch(() => null).finally(() => {
        if (!cancelled) setHistoryScope(accountScope);
      });
    }
    return () => { cancelled = true; };
  }, [isOpen, accountScope, isSignedIn, preferredView]);

  // Keep loaded months visible while refreshing. Ignore late responses after a scope change.
  useLayoutEffect(() => {
    if (!isOpen || !accountScope || accountScope !== getStorageScope()) return;
    let cancelled = false;
    const loadMonth = (month: string, refresh: boolean) => {
      const from = clampDateToBounds(monthStart(month), LAUNCH_DATE_NY, yesterdayNy);
      const to = clampDateToBounds(monthEnd(month), LAUNCH_DATE_NY, yesterdayNy);
      const cached = readCachedArchiveDays(from, to);
      if (cached) {
        setDaysByMonth(prev => ({ ...prev, [month]: { status: 'loaded', data: cached } }));
        if (!refresh) return;
      }
      getCachedArchiveDays(from, to, refresh).then(data => {
        if (cancelled) return;
        setDaysByMonth(prev => ({ ...prev, [month]: { status: 'loaded', data } }));
      }).catch(() => {
        if (cancelled) return;
        setDaysByMonth(prev => prev[month]?.status === 'loaded' ? prev : {
          ...prev, [month]: { status: 'error', message: 'Unable to load saved puzzles.' },
        });
      });
    };
    loadMonth(monthId, true);
    const raf = requestAnimationFrame(() => {
      if (monthId > minMonthId) loadMonth(shiftMonth(monthId, -1), false);
      if (monthId < maxMonthId) loadMonth(shiftMonth(monthId, 1), false);
      if (pathname !== '/') router.prefetch('/');
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [accountScope, entitled, isOpen, monthId, yesterdayNy, minMonthId, maxMonthId, pathname, router]);

  // Prefetch up to 4 most recent unlocked days in current month after open frame
  const currentMonthState = daysByMonth[monthId];
  useEffect(() => {
    if (!hasMounted || !isOpen || currentMonthState?.status !== 'loaded') return;
    const raf = requestAnimationFrame(() => {
      const recentUnlocked = currentMonthState.data.days
        .filter((d) => d.available && !archiveLocked(d.date, todayNy, entitled) && d.date !== todayNy)
        .slice(-4);
      for (const day of recentUnlocked) {
        router.prefetch(`/play/${encodeURIComponent(day.date)}`);
        prefetchArchivePuzzle(day.date);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [hasMounted, isOpen, currentMonthState, router, todayNy, entitled]);

  // Keep the cached price visible during an offer refresh.
  useLayoutEffect(() => {
    if (entitled || !isOpen) return;
    const cachedOffer = readCachedArchiveOffer();
    if (cachedOffer) {
      setOfferState({ status: 'loaded', data: cachedOffer });
    }
    let cancelled = false;
    getCachedArchiveOffer(true)
      .then((offer) => {
        if (!cancelled) setOfferState({ status: 'loaded', data: offer });
      })
      .catch((err) => {
        if (cancelled || cachedOffer) return;
        console.warn('[archive] failed to load offer', err);
        setOfferState({ status: 'error', message: 'Could not load pricing. Please try again later.' });
      });
    return () => {
      cancelled = true;
    };
  }, [entitled, isOpen]);

  const finishUnlockedCheckout = useCallback(
    (me: Awaited<ReturnType<typeof api.me>>) => {
      invalidateArchiveCache();
      setMeState({ status: 'loaded', data: me });
      if (requestedDate) {
        if (onSelectDate) {
          onClose?.();
          onSelectDate(requestedDate);
          setCheckoutState('idle');
          return;
        }
        const href = `/play/${encodeURIComponent(requestedDate)}`;
        if (presentation === 'overlay') onClose?.();
        router.replace(href);
        return;
      }
      setToast('Archive unlocked.');
      if (isArchiveRoute) window.history.replaceState(null, '', '/archive');
      setCheckoutState('idle');
    },
    [isArchiveRoute, onClose, onSelectDate, presentation, requestedDate, router]
  );

  const pollForUnlock = useCallback(async () => {
    const seq = ++unlockPollSeqRef.current;
    setCheckoutState('unlocking');
    const startedAt = Date.now();
    const delays = [400, 650, 1000, 1500, 2000, 2500, 3000];
    let step = 0;

    while (unlockPollSeqRef.current === seq && Date.now() - startedAt < 45_000) {
      const me = await fetchMeFresh(effectiveMode).catch(() => null);
      if (unlockPollSeqRef.current !== seq) return;
      if (me) {
        setMeState({ status: 'loaded', data: me });
        if (me.entitlements.archiveAccess) {
          finishUnlockedCheckout(me);
          return;
        }
      }
      const delayMs = delays[Math.min(step, delays.length - 1)]!;
      step += 1;
      await new Promise((r) => setTimeout(r, delayMs));
    }
    if (unlockPollSeqRef.current === seq) {
      setCheckoutState('pending');
    }
  }, [effectiveMode, finishUnlockedCheckout]);

  // Stripe checkout return handler (gated on hasMounted to avoid SSR/hydration flash)
  useEffect(() => {
    if (!hasMounted || !checkoutParam) return;
    if (checkoutParam === 'canceled') {
      setToast('Checkout canceled.');
      if (isArchiveRoute) window.history.replaceState(null, '', '/archive');
      return;
    }
    if (checkoutParam !== 'success') return;
    void pollForUnlock();
    return () => {
      unlockPollSeqRef.current += 1;
    };
  }, [hasMounted, checkoutParam, isArchiveRoute, pollForUnlock]);

  // Immediately re-check fresh /api/me on focus / visibility while unlock is confirming
  useEffect(() => {
    if (checkoutState !== 'unlocking' && checkoutState !== 'pending') return;
    const recheckNow = () => {
      if (document.visibilityState === 'hidden') return;
      fetchMeFresh(effectiveMode)
        .then((me) => {
          setMeState({ status: 'loaded', data: me });
          if (me.entitlements.archiveAccess) {
            unlockPollSeqRef.current += 1;
            finishUnlockedCheckout(me);
          }
        })
        .catch(() => null);
    };
    window.addEventListener('focus', recheckNow);
    document.addEventListener('visibilitychange', recheckNow);
    return () => {
      window.removeEventListener('focus', recheckNow);
      document.removeEventListener('visibilitychange', recheckNow);
    };
  }, [checkoutState, effectiveMode, finishUnlockedCheckout]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  // Position horizontal slide track without flash on first open, route change, or resize
  const syncTrackPosition = useCallback(
    (behavior: 'instant' | 'smooth' = 'instant') => {
      const track = trackRef.current;
      if (!track || visibleIndex < 0) return;
      const width = track.offsetWidth;
      if (!width) return;
      const targetLeft = visibleIndex * width;
      if (Math.abs(track.scrollLeft - targetLeft) < 2) return;
      if (behavior === 'smooth' && !prefersReducedMotion()) {
        isProgrammaticScrollRef.current = true;
        track.scrollTo({ left: targetLeft, behavior: 'smooth' });
        window.setTimeout(() => {
          isProgrammaticScrollRef.current = false;
        }, 420);
      } else {
        track.scrollLeft = targetLeft;
      }
    },
    [visibleIndex]
  );

  useLayoutEffect(() => {
    if (!isOpen) return;
    const modeBehavior = pendingMonthScrollRef.current ?? 'instant';
    pendingMonthScrollRef.current = null;
    syncTrackPosition(modeBehavior);
  }, [isOpen, hasMounted, visibleIndex, syncTrackPosition]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      syncTrackPosition('instant');
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, [syncTrackPosition]);

  const handleTrackScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current) return;
    const track = trackRef.current;
    if (!track) return;
    const width = track.offsetWidth;
    if (!width) return;
    const idx = Math.round(track.scrollLeft / width);
    const scrolledMonth = allMonths[idx];
    if (scrolledMonth && scrolledMonth !== monthId) {
      setMonthId(scrolledMonth);
    }
  }, [allMonths, monthId]);

  const canPrev = monthId > minMonthId;
  const canNext = monthId < maxMonthId;

  const navPrev = useCallback(() => {
    if (!canPrev || visibleIndex <= 0) return;
    const targetMonth = allMonths[visibleIndex - 1]!;
    pendingMonthScrollRef.current = 'smooth';
    setMonthId(targetMonth);
  }, [allMonths, canPrev, visibleIndex]);

  const navNext = useCallback(() => {
    if (!canNext || visibleIndex < 0 || visibleIndex >= allMonths.length - 1) return;
    const targetMonth = allMonths[visibleIndex + 1]!;
    pendingMonthScrollRef.current = 'smooth';
    setMonthId(targetMonth);
  }, [allMonths, canNext, visibleIndex]);

  const prefetchDay = useCallback(
    (date: string, disabled: boolean, locked: boolean) => {
      if (disabled || locked) return;
      if (date === todayNy) {
        if (pathname !== '/') router.prefetch('/');
        return;
      }
      router.prefetch(`/play/${encodeURIComponent(date)}`);
      prefetchArchivePuzzle(date);
    },
    [pathname, router, todayNy]
  );

  const openPaywallForDate = useCallback(
    (date: string) => {
      setCheckoutError(false);
      setPaywallDate(date);
      if (isArchiveRoute) {
        window.history.replaceState(null, '', `/archive?paywall=1&d=${encodeURIComponent(date)}`);
      }
    },
    [isArchiveRoute]
  );

  const measured = useRef(false);
  useEffect(() => {
    if (open === false) {
      measured.current = false;
      return;
    }
    if (!measured.current) track('archive_open', { mode: effectiveMode, date: todayNy, scope: 'archive' });
    measured.current = true;
  }, [open, todayNy, effectiveMode]);

  const onDayClick = useCallback(
    (date: string) => {
      track('archive_select', { date, mode: effectiveMode, scope: 'archive' });
      setSelectedDate(date);
      if (date !== todayNy && archiveLocked(date, todayNy, entitled)) {
        openPaywallForDate(date);
        return;
      }

      if (onSelectDate) {
        onClose?.();
        onSelectDate(date);
        return;
      }

      if (date === todayNy) {
        onClose?.();
        if (pathname !== '/') router.push('/');
        return;
      }

      const href = `/play/${encodeURIComponent(date)}`;
      if (pathname === href) {
        onClose?.();
        return;
      }
      onClose?.();
      router.push(href);
    },
    [entitled, effectiveMode, onClose, onSelectDate, openPaywallForDate, pathname, router, todayNy]
  );

  const setViewModeAndPersist = useCallback(
    (next: ArchiveViewMode) => {
      userToggledViewRef.current = true;
      setViewMode(next);
      if (!accountScope) return;
      setArchiveViewMode(next, accountScope);
      if (isSignedIn) {
        patchCachedMeSettings({ archiveViewMode: next });
        api.settingsUpdate({ archiveViewMode: next }).catch(() => null);
      }
    },
    [accountScope, isSignedIn]
  );

  const closePaywall = useCallback(() => {
    setCheckoutError(false);
    setPaywallDate(null);
    onPaywallClose?.();
    if (isArchiveRoute) {
      window.history.replaceState(null, '', '/archive');
    }
  }, [isArchiveRoute, onPaywallClose]);

  const handleSignIn = useCallback(
    (provider: 'google' | 'apple') => {
      const targetDate = paywallDate ?? requestedDate;
      const callbackUrl = targetDate
        ? `/archive?paywall=1&d=${encodeURIComponent(targetDate)}`
        : '/archive?paywall=1';
      signIn(provider, { callbackUrl });
    },
    [paywallDate, requestedDate]
  );

  const handleCheckout = useCallback(async () => {
    const targetDate = paywallDate ?? requestedDate;
    if (!targetDate) return;
    if (offerState.status !== 'loaded') return;
    if (!selectedPlan) {
      setToast('Unable to load plans.');
      return;
    }

    setCheckoutError(false);
    setPaywallBusy(true);
    try {
      const { url, alreadyOwned } = await api.createCheckout({ priceId: selectedPlan.priceId, date: targetDate });
      if (alreadyOwned) {
        setToast('Archive already unlocked.');
        invalidateArchiveCache();
        setMeState({ status: 'loaded', data: await fetchMeFresh(effectiveMode) });
        setPaywallDate(null);
        onPaywallClose?.();
        if (isArchiveRoute) window.history.replaceState(null, '', '/archive');
        return;
      }
      if (!url) throw new Error('Missing Checkout URL');
      window.location.href = url;
    } catch {
      setCheckoutError(true);
    } finally {
      setPaywallBusy(false);
    }
  }, [isArchiveRoute, offerState, onPaywallClose, paywallDate, effectiveMode, requestedDate, selectedPlan]);

  // Don't mount keep-mounted modal until first open
  if (open !== undefined && !hasBeenOpenedRef.current) {
    return null;
  }

  const subtitle = (() => {
    if (!hasMounted) return `Last ${RECENT_PUZZLE_DAYS} days free`;
    if (entitled) return 'All saved mazes unlocked';
    if (currentMonthState?.status === 'loaded') {
      const freeCount = currentMonthState.data.days.filter((d) => d.available && !archiveLocked(d.date, todayNy, entitled) && d.date !== todayNy).length;
      if (freeCount > 0) return `${freeCount} free puzzle${freeCount === 1 ? '' : 's'} this month`;
    }
    return `Last ${RECENT_PUZZLE_DAYS} days free`;
  })();

  const renderMonthPanel = (panelMonthId: string, index: number) => {
    // Window heavy cell/row DOM to nearby months for instant mount & smooth sliding
    if (!hasMounted && index !== visibleIndex) return null;
    if (Math.abs(index - visibleIndex) > 2) {
      return <div key={panelMonthId} className={styles.monthPanel} aria-hidden="true" />;
    }

    const state = daysByMonth[panelMonthId];
    const loading = meState.status === 'loading' ||
      (meState.status === 'loaded' && ((isSignedIn && historyScope !== accountScope) || !state || state.status === 'loading'));
    const available = new Set(
      state?.status === 'loaded' ? state.data.days.filter((d) => d.available).map((d) => d.date) : []
    );
    if (meState.status === 'error') {
      return <div key={panelMonthId} className={styles.monthPanel}>
        <p className={styles.monthError} role="alert">{meState.message}</p>
      </div>;
    }
    // Reveal played dates immediately, even if other dates still need their first fetch.
    if (state?.status !== 'loaded' && sessionResults) {
      for (const date of sessionResults.keys()) {
        if (monthIdFromDate(date) === panelMonthId) available.add(date);
      }
    }
    const count = daysInMonth(panelMonthId);
    const leadingBlankDays = weekdayIndexOfDate(monthStart(panelMonthId));
    const hasLockedInMonth = [...available].some((date) => archiveLocked(date, todayNy, entitled));
    const hasFreeInMonth = [...available].some((date) => date !== todayNy && !archiveLocked(date, todayNy, entitled));

    if (viewMode === 'calendar') {
      const cells: Array<{ kind: 'blank' } | { kind: 'day'; date: string; dayNumber: number; disabled: boolean; locked: boolean; isToday: boolean; solved: boolean; selected: boolean }> = [];
      for (let i = 0; i < leadingBlankDays; i++) cells.push({ kind: 'blank' });
      for (let day = 1; day <= count; day++) {
        const date = monthIdToDate(panelMonthId, day);
        const isToday = date === todayNy;
        const inBounds = date >= LAUNCH_DATE_NY && date <= todayNy;
        const locked = inBounds && available.has(date) && archiveLocked(date, todayNy, entitled);
        const disabled = !inBounds || (!isToday && !available.has(date));
        const hist = hasMounted ? resolveDisplayHistory(date, mergedHistoryByKey) : null;
        const solved = !!hist && hasGenuineArchiveScore(hist) && !!hist.completed;
        const selected = selectedDate === date;
        cells.push({ kind: 'day', date, dayNumber: day, disabled, locked, isToday, solved, selected });
      }
      while (cells.length % 7 !== 0) cells.push({ kind: 'blank' });

      return (
        <div key={panelMonthId} className={styles.monthPanel} aria-busy={loading}>
          <div className={styles.weekdays}>
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <div key={`${panelMonthId}-w-${i}`} className={styles.weekday}>{d}</div>
            ))}
          </div>
          <div className={styles.grid}>
            {cells.map((cell, idx) => {
              if (cell.kind === 'blank') return <div key={`${panelMonthId}-b-${idx}`} className={styles.cell} />;
              if (loading && !sessionResults?.has(cell.date)) {
                return <div key={cell.date} aria-hidden="true" className={styles.skeletonCell} />;
              }
              return (
                <div
                  key={cell.date}
                  className={`${styles.cell} ${cell.isToday ? styles.todayCell : ''}`.trim()}
                  data-selected={cell.selected ? 'true' : undefined}
                >
                  <button
                    type="button"
                    className={styles.dayButton}
                    data-locked={cell.locked}
                    aria-description={cell.solved ? 'Solved' : undefined}
                    aria-current={cell.isToday ? 'date' : undefined}
                    aria-pressed={cell.selected ? true : undefined}
                    onClick={() => onDayClick(cell.date)}
                    onPointerEnter={() => prefetchDay(cell.date, cell.disabled, cell.locked)}
                    onFocus={() => prefetchDay(cell.date, cell.disabled, cell.locked)}
                    onTouchStart={() => prefetchDay(cell.date, cell.disabled, cell.locked)}
                    disabled={cell.disabled}
                    aria-label={
                      cell.disabled
                        ? `Unavailable ${cell.date}`
                        : cell.locked
                          ? `Locked day ${cell.date}`
                          : `Play ${cell.date}`
                    }
                  >
                    {cell.dayNumber}
                  </button>
                  {cell.locked && <span className={styles.lockedBadge}><LockIcon /></span>}
                  {cell.solved && <span className={styles.solvedBadge}><CheckIcon /></span>}
                </div>
              );
            })}
          </div>
          <div className={styles.legend}>
            {panelMonthId === maxMonthId && <span><i className={styles.todaySwatch} />Today</span>}
            {hasFreeInMonth && <span><i />{entitled ? 'Available' : 'Free'}</span>}
            {!entitled && hasLockedInMonth && <span><LockIcon />Locked</span>}
            {selectedDate && monthIdFromDate(selectedDate) === panelMonthId && (
              <span><span className={styles.legendSelectedSwatch} aria-hidden="true" />Selected</span>
            )}
          </div>
          {state?.status === 'error' && <p className={styles.monthError} role="alert">{state.message}</p>}
        </div>
      );
    }

    // List view (exact RecentPuzzlesModal row anatomy)
    const rows: Array<{
      date: string;
      puzzleNumber: number;
      isToday: boolean;
      disabled: boolean;
      locked: boolean;
      selected: boolean;
      history: DailyStats | null;
    }> = [];
    for (let day = count; day >= 1; day -= 1) {
      const date = monthIdToDate(panelMonthId, day);
      if (date < LAUNCH_DATE_NY || date > todayNy) continue;
      const isToday = date === todayNy;
      const locked = available.has(date) && archiveLocked(date, todayNy, entitled);
      const disabled = !isToday && !available.has(date);
      const selected = selectedDate === date;
      const history = hasMounted ? resolveDisplayHistory(date, mergedHistoryByKey) : null;
      rows.push({
        date,
        puzzleNumber: getPuzzleNumberFromNyDateString(date),
        isToday,
        disabled,
        locked,
        selected,
        history,
      });
    }

    return (
      <div key={panelMonthId} className={styles.monthPanel} aria-busy={loading}>
        {state?.status === 'error' && <p className={styles.monthError} role="alert">{state.message}</p>}
        {rows.length === 0 ? (
          <div className={styles.emptyState}>No saved puzzles in this month.</div>
        ) : (
          <div className={styles.puzzleList}>
            {rows.map((row) => {
              if (loading && !sessionResults?.has(row.date)) return (
                <div key={row.date} className={styles.puzzleCard} aria-hidden="true">
                  <span className={styles.skeletonNumber} />
                  <div className={styles.skeletonDetails}>
                    <span className={styles.skeletonText} />
                    <span className={styles.skeletonText} />
                  </div>
                  <span className={styles.skeletonAction} />
                </div>
              );
              const genuineHistory = row.history && hasGenuineArchiveScore(row.history) ? row.history : null;
              const solved = !!genuineHistory?.completed;
              const scores = archiveScores(genuineHistory);
              const scoreSummary = scores && <ArchiveScoreHistory {...scores} compact />;
              const relative = formatRelativeDate(row.date, todayNy);
              const absolute = formatDateNice(row.date);
              const showAbsolute = relative !== absolute;
              const cardClass = [
                styles.puzzleCard,
                row.isToday ? styles.puzzleCardToday : '',
                solved ? styles.puzzleCardCompleted : '',
                row.locked ? styles.puzzleCardLocked : '',
                row.disabled ? styles.puzzleCardUnavailable : '',
                row.selected ? styles.puzzleCardSelected : '',
                !row.disabled ? styles.puzzleCardInteractive : '',
              ].filter(Boolean).join(' ');

              return (
                <div
                  key={row.date}
                  className={cardClass}
                  data-selected={row.selected ? 'true' : undefined}
                >
                  <div className={styles.puzzleInfo}>
                    <div className={styles.puzzleNumber}>#{row.puzzleNumber}</div>
                    <div className={styles.puzzleDates}>
                      <span className={styles.relativeDate}>
                        {scoreSummary && !row.isToday ? absolute : relative}
                      </span>
                      {scoreSummary || (
                        <span className={styles.absoluteDate}>
                          {showAbsolute ? absolute : row.disabled ? 'Unavailable' : row.locked ? 'Locked' : row.isToday ? 'Daily puzzle' : 'Unplayed'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={styles.puzzleAction}>
                    {solved && (
                      <span className={styles.completedBadge} role="img" aria-label="Solved">
                        <CheckIcon className={styles.checkIcon} />
                      </span>
                    )}
                    {row.disabled ? (
                      <span className={styles.unavailableText}>—</span>
                    ) : row.locked ? (
                      <button
                        type="button"
                        className={styles.replayButton}
                        onClick={() => onDayClick(row.date)}
                        aria-label={`Locked day ${row.date}`}
                      >
                        <LockIcon />
                        <span>Unlock</span>
                      </button>
                    ) : solved ? (
                      <button
                        type="button"
                        className={styles.replayButton}
                        onClick={() => onDayClick(row.date)}
                        onPointerEnter={() => prefetchDay(row.date, row.disabled, row.locked)}
                        onFocus={() => prefetchDay(row.date, row.disabled, row.locked)}
                        onTouchStart={() => prefetchDay(row.date, row.disabled, row.locked)}
                        aria-label={`Play ${row.date}`}
                      >
                        {row.isToday ? 'Open' : 'Replay'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.playButton}
                        onClick={() => onDayClick(row.date)}
                        onPointerEnter={() => prefetchDay(row.date, row.disabled, row.locked)}
                        onFocus={() => prefetchDay(row.date, row.disabled, row.locked)}
                        onTouchStart={() => prefetchDay(row.date, row.disabled, row.locked)}
                        aria-label={`Play ${row.date}`}
                      >
                        <span>Play</span>
                        <svg viewBox="0 0 24 24" className={styles.playIcon} aria-hidden="true">
                          <path d="M5 3l14 9-14 9V3z" fill="currentColor" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const containerClass = presentation === 'overlay'
    ? `${styles.overlay} ${!isOpen ? styles.overlayHidden : ''}`
    : styles.page;
  const cardClass = presentation === 'overlay' ? styles.card : `${styles.card} ${styles.cardPage}`;

  return (
    <div
      className={containerClass}
      role="dialog"
      aria-modal={presentation === 'overlay' ? 'true' : undefined}
      aria-label="Archive"
      aria-hidden={!isOpen}
      onClick={presentation === 'overlay' && isOpen ? handleClose : undefined}
    >
      <div className={cardClass} onClick={(e) => e.stopPropagation()}>
        <button
          ref={closeButtonRef}
          type="button"
          className={styles.closeButton}
          onClick={handleClose}
          aria-label="Close"
          tabIndex={isOpen ? 0 : -1}
        >
          <svg viewBox="0 0 24 24" className={styles.closeIcon} aria-hidden="true">
            <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>

        {/* Header matching RecentPuzzlesModal */}
        <div className={styles.header}>
          <div className={styles.iconContainer}>
            <svg viewBox="0 0 24 24" className={styles.headerIcon} fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <path d="M16 2v4M8 2v4M3 10h18" />
              <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
            </svg>
          </div>
          <div className={styles.headerText}>
            <h2 className={styles.title}>Archive</h2>
            <p className={styles.subtitle}>
              {meState.status === 'loading' ? <span className={styles.skeletonText} /> : subtitle}
            </p>
          </div>
        </div>

        {toast && <div className={styles.banner}>{toast}</div>}

        {/* Pinned controls */}
        <div className={styles.controlsBar} aria-label="Archive controls" role="group">
          <div className={styles.actionRow}>
            <button
              type="button"
              className={styles.todayButton}
              onClick={() => onDayClick(todayNy)}
            >
              Today
            </button>

            <div className={styles.viewToggle} role="group" aria-label="Archive view mode">
              <button
                type="button"
                className={`${styles.viewToggleButton} ${viewMode === 'calendar' ? styles.viewToggleButtonActive : ''}`}
                disabled={!accountScope}
                onClick={() => setViewModeAndPersist('calendar')}
                aria-pressed={viewMode === 'calendar'}
                aria-label="Calendar view"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4.5" width="18" height="16" rx="2" />
                  <path d="M16 3v3M8 3v3M3 9h18" />
                  <path d="M7 13h3M7 17h3M14 13h3M14 17h3" />
                </svg>
              </button>
              <button
                type="button"
                className={`${styles.viewToggleButton} ${viewMode === 'list' ? styles.viewToggleButtonActive : ''}`}
                disabled={!accountScope}
                onClick={() => setViewModeAndPersist('list')}
                aria-pressed={viewMode === 'list'}
                aria-label="List view"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 6h12M9 12h12M9 18h12" />
                  <path d="M4 6h.01M4 12h.01M4 18h.01" />
                </svg>
              </button>
            </div>
          </div>

          <div className={styles.navRow}>
            <button
              type="button"
              className={styles.navButton}
              onClick={navPrev}
              disabled={!canPrev}
              aria-label="Previous month"
            >
              <svg width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M13 1L6 8l7 7" />
              </svg>
            </button>

            <div className={styles.monthTitleMain} aria-live="polite">{monthLabel(monthId)}</div>

            <button
              type="button"
              className={styles.navButton}
              onClick={navNext}
              disabled={!canNext}
              aria-label="Next month"
            >
              <svg width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 1l7 7-7 7" />
              </svg>
            </button>
          </div>
        </div>

        {/* Horizontal slide track modeled on HallOfFameView */}
        <div className={styles.track} ref={trackRef} onScroll={handleTrackScroll}>
          {allMonths.map((m, idx) => renderMonthPanel(m, idx))}
        </div>

        {/* Stable pinned bottom footer / unlock banner */}
        <div className={styles.footerArea}>
          {meState.status === 'loading' ? (
            <div className={styles.hintBar} aria-hidden="true">
              <span className={styles.skeletonText} />
              <span className={styles.skeletonAction} />
            </div>
          ) : !entitled ? (
            <div className={styles.hintBar}>
              <div>
                <div className={styles.hintTitle}>Full archive</div>
                <div className={styles.subtle}>Pay once. Keep access.</div>
              </div>
              <button
                type="button"
                className={styles.hintButton}
                onClick={() => openPaywallForDate(unlockTargetDate)}
              >
                {selectedPlan ? `Unlock · ${selectedPlan.formattedPrice}` : 'Unlock'}
              </button>
            </div>
          ) : (
            <div className={styles.footerUnlocked}>All saved mazes unlocked</div>
          )}
        </div>

        <AdSlot placement="archive" />
      </div>

      {paywallOpen && (
        <div className={styles.paywallBackdrop} role="dialog" aria-modal="true" aria-label="Unlock archive" onClick={(e) => { e.stopPropagation(); closePaywall(); }}>
          <div className={styles.paywallCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.paywallTitle}>Unlock the archive</div>
            <div className={styles.paywallSubtitle}>
              Play all saved mazes, including each new daily puzzle as it enters the archive. No subscription.
            </div>
            <div className={styles.paywallActions}>
              {entitled ? (
                <button type="button" className={styles.primary} disabled>
                  Owned
                </button>
              ) : (
                <>
                  {meState.status === 'error' ? (
                    <div role="alert" className={styles.inlineNotice}>{meState.message}</div>
                  ) : offerState.status === 'loaded' && meState.status === 'loaded' ? (
                    <div>
                      <div className={styles.paywallPrice}>{selectedPlan?.formattedPrice} USD · one time</div>
                      {isSignedIn ? (
                        <button type="button" className={styles.primary} onClick={handleCheckout} disabled={paywallBusy || !selectedPlan}>
                          {paywallBusy ? 'Opening checkout…' : 'Unlock archive'}
                        </button>
                      ) : (
                        <div>
                          <p className={styles.paywallSubtitle}>Sign in to keep access across devices.</p>
                          <button
                            type="button"
                            className={styles.googleButton}
                            onClick={() => handleSignIn('google')}
                            disabled={paywallBusy}
                          >
                            <div className={styles.googleButtonContentWrapper}>
                              <div className={styles.googleButtonIcon}>
                                <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
                                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
                                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
                                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
                                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
                                  <path fill="none" d="M0 0h48v48H0z"></path>
                                </svg>
                              </div>
                              <span className={styles.googleButtonContents}>
                                Continue with Google
                              </span>
                            </div>
                          </button>
                          {(process.env.NEXT_PUBLIC_APPLE_OIDC_ENABLED === '1' || process.env.NEXT_PUBLIC_APPLE_OIDC_ENABLED === 'true') && (
                            <button type="button" className={styles.secondary} onClick={() => handleSignIn('apple')}>
                              Continue with Apple
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <button type="button" className={styles.primary} disabled>
                      {offerState.status === 'error' ? 'Purchases unavailable' : 'Loading price…'}
                    </button>
                  )}
                </>
              )}

              <button type="button" className={styles.notNowButton} onClick={closePaywall} disabled={paywallBusy}>
                Not now
              </button>
            </div>

            {checkoutError && <p role="alert">Checkout unavailable. Try again later.</p>}
            {offerState.status === 'error' && (
              <div className={styles.inlineNotice}>Unable to load price. Try again later.</div>
            )}
          </div>
        </div>
      )}

      {hasMounted && checkoutState === 'unlocking' && (
        <div className={styles.paywallBackdrop} role="dialog" aria-modal="true" aria-label="Unlocking archive" onClick={(e) => e.stopPropagation()}>
          <div className={styles.paywallCard}>
            <div className={styles.paywallTitle}>Unlocking…</div>
            <div className={styles.paywallSubtitle}>Confirming your purchase.</div>
            <div className={styles.inlineNotice}>This usually takes a moment.</div>
          </div>
        </div>
      )}

      {hasMounted && checkoutState === 'pending' && (
        <div className={styles.paywallBackdrop} role="dialog" aria-modal="true" aria-label="Confirming archive unlock" onClick={(e) => { e.stopPropagation(); unlockPollSeqRef.current += 1; setCheckoutState('idle'); }}>
          <div className={styles.paywallCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.paywallTitle}>Confirming your unlock…</div>
            <div className={styles.paywallSubtitle}>Your payment is still processing. You do not need to pay again — check again in a moment.</div>
            <div className={styles.paywallActions}>
              <button
                type="button"
                className={styles.primary}
                onClick={() => void pollForUnlock()}
              >
                Check again
              </button>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  unlockPollSeqRef.current += 1;
                  setCheckoutState('idle');
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(ArchiveView);
