'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { track } from '@/lib/measurement/client';
import { api } from '@/lib/api';
import { cachedApi, fetchMeFresh, readCachedMe, readCachedArchiveDays, getCachedArchiveDays } from '@/lib/api/cached';
import { LAUNCH_DATE_NY, getPuzzleNumberFromNyDateString } from '@/game/puzzleGenerator';
import type { GameMode } from '@/game/types';
import { formatTime, getPlayerStats, getStorageScope, setStorageScope } from '@/utils/storage';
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
import styles from './ArchiveView.module.css';

type LoadState<T> =
  | { status: 'loading' }
  | { status: 'loaded'; data: T }
  | { status: 'error'; message: string };

function LockIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25">
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function formatDateDisplay(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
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

type ArchiveViewProps = {
  presentation?: 'overlay' | 'page';
  initialTodayNy: string;
  mode?: GameMode;
  onClose?: () => void;
};

const ARCHIVE_VIEW_MODE_KEY = 'mazle_archive_view_mode_v1';

function ArchiveView({ presentation = 'overlay', initialTodayNy, mode = 'trail', onClose }: ArchiveViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const todayNy = initialTodayNy;
  const yesterdayNy = useMemo(() => addDays(todayNy, -1), [todayNy]);

  const minMonthId = useMemo(() => monthIdFromDate(LAUNCH_DATE_NY), []);
  const maxMonthId = useMemo(() => monthIdFromDate(todayNy), [todayNy]);

  const requestedDateParam = searchParams.get('d');
  const requestedDate = isArchiveDate(requestedDateParam)
    ? clampDateToBounds(requestedDateParam, LAUNCH_DATE_NY, todayNy)
    : null;

  const initialMonthId = useMemo(() => {
    if (requestedDate) return monthIdFromDate(requestedDate);
    return monthIdFromDate(yesterdayNy);
  }, [requestedDate, yesterdayNy]);

  const [monthId, setMonthId] = useState(initialMonthId);
  const cachedMe = useMemo(() => readCachedMe(mode), [mode]);
  const [meState, setMeState] = useState<LoadState<Awaited<ReturnType<typeof api.me>>>>(
    cachedMe ? { status: 'loaded', data: cachedMe } : { status: 'loading' }
  );
  const [daysState, setDaysState] = useState<LoadState<Awaited<ReturnType<typeof api.archiveDays>>>>({ status: 'loading' });
  const [offerState, setOfferState] = useState<LoadState<Awaited<ReturnType<typeof api.archiveOffer>>>>({ status: 'loading' });
  const [paywallBusy, setPaywallBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [checkoutState, setCheckoutState] = useState<'idle' | 'unlocking' | 'failed'>('idle');
  const selectedPlan = offerState.status === 'loaded' ? offerState.data.plans.find(p => p.id === 'lifetime') : null;
  const [checkoutError, setCheckoutError] = useState(false);
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');
  const [localStats, setLocalStats] = useState(() => getPlayerStats(undefined, undefined, mode));
  const [serverHistoryByDate, setServerHistoryByDate] = useState<Map<string, ReturnType<typeof getPlayerStats>['history'][number]>>(new Map());
  const localHistoryByDate = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getPlayerStats>['history'][number]>();
    for (const [date, entry] of serverHistoryByDate) map.set(date, entry);
    for (const entry of localStats.history) map.set(entry.date, entry);
    return map;
  }, [localStats, serverHistoryByDate]);

  // Use cached entitlements immediately so entitled users never see locks
  const entitled = meState.status === 'loaded'
    ? meState.data.entitlements.archiveAccess
    : (cachedMe?.entitlements?.archiveAccess ?? false);
  const isSignedIn = meState.status === 'loaded' ? meState.data.mode === 'user' : false;

  const paywallOpen = searchParams.get('paywall') === '1' && !!requestedDate && archiveLocked(requestedDate, todayNy, false);
  const checkoutParam = searchParams.get('checkout');

  const refreshMe = useCallback(async (silent = false, force = false) => {
    if (!silent) {
      setMeState({ status: 'loading' });
    }
    try {
      const me = force ? await fetchMeFresh(mode) : await cachedApi.me(mode);
      setMeState({ status: 'loaded', data: me });
      return me;
    } catch (err) {
      console.warn('[archive] failed to load account', err);
      setMeState({ status: 'error', message: 'Could not load your account. Please try again.' });
      return null;
    }
  }, [mode]);

  useEffect(() => {
    refreshMe(!!cachedMe);
  }, [refreshMe, cachedMe, mode]);

  useEffect(() => {
    let cancelled = false;
    cachedApi
      .me(mode)
      .then((me) => {
        const scope = me?.mode === 'user' && me.userId ? `user:${me.userId}` : 'guest';
        setStorageScope(scope);
        if (!cancelled) {
          setLocalStats(getPlayerStats(scope, undefined, mode));
        }
        if (!cancelled && me?.mode === 'user') {
          api
            .resultsHistory(mode)
            .then((res) => {
              if (cancelled) return;
              const map = new Map<string, ReturnType<typeof getPlayerStats>['history'][number]>();
              for (const row of res.history) {
                if (!row?.date) continue;
                map.set(row.date, {
                  date: row.date,
                  mode: row.mode ?? mode,
                  completed: row.completed,
                  timeMs: row.timeMs ?? 0,
                  moveCount: row.moveCount ?? 0,
                  puzzleNumber: getPuzzleNumberFromNyDateString(row.date),
                  optimalMoves: row.par ?? undefined,
                  par: row.par ?? undefined,
                  cleanPar: row.cleanPar ?? undefined,
                  attemptsUsed: row.attemptsUsed ?? undefined,
                  isRecent: row.isRecent,
                });
              }
              setServerHistoryByDate(map);
            })
            .catch(() => { if (!cancelled) setServerHistoryByDate(new Map()); });
        }
      })
      .catch(() => {
        const fallbackScope = getStorageScope();
        setStorageScope(fallbackScope);
        if (!cancelled) {
          setLocalStats(getPlayerStats(fallbackScope, undefined, mode));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  useEffect(() => {
    if (!requestedDate) return;
    const nextMonth = monthIdFromDate(requestedDate);
    setMonthId((prev) => (prev === nextMonth ? prev : nextMonth));
  }, [requestedDate]);

  useEffect(() => {
    if (monthId < minMonthId) setMonthId(minMonthId);
    if (monthId > maxMonthId) setMonthId(maxMonthId);
  }, [monthId, minMonthId, maxMonthId]);

  useEffect(() => {
    const from = clampDateToBounds(monthStart(monthId), LAUNCH_DATE_NY, yesterdayNy);
    const to = clampDateToBounds(monthEnd(monthId), LAUNCH_DATE_NY, yesterdayNy);

    // Check cache first to avoid flash
    const cached = readCachedArchiveDays(from, to);
    if (cached) {
      setDaysState({ status: 'loaded', data: cached });
      return;
    }

    let stale = false;
    setDaysState({ status: 'loading' });
    getCachedArchiveDays(from, to)
      .then(data => { if (!stale) setDaysState({ status: 'loaded', data }); })
      .catch(() => { if (!stale) setDaysState({ status: 'error', message: 'Unable to load archive' }); });
    return () => { stale = true; };
  }, [monthId, yesterdayNy]);

  useEffect(() => {
    if (entitled) return;
    setOfferState({ status: 'loading' });
    api
      .archiveOffer()
      .then((offer) => {
        setOfferState({ status: 'loaded', data: offer });
      })
      .catch((err) => {
        console.warn('[archive] failed to load offer', err);
        setOfferState({ status: 'error', message: 'Could not load pricing. Please try again later.' });
      });
  }, [entitled]);

  useEffect(() => {
    if (!checkoutParam) return;

    if (checkoutParam === 'canceled') {
      setToast('Checkout canceled.');
      window.history.replaceState(null, '', '/archive');
      return;
    }

    if (checkoutParam !== 'success') return;

    let cancelled = false;
    const run = async () => {
      setCheckoutState('unlocking');

      const startedAt = Date.now();
      let delayMs = 250;

      while (!cancelled && Date.now() - startedAt < 15_000) {
        const me = await fetchMeFresh(mode).catch(() => null);
        if (me) {
          setMeState({ status: 'loaded', data: me });
          if (me.entitlements.archiveAccess) {
            if (requestedDate) {
              const href = `/play/${requestedDate}`;
              if (presentation === 'overlay') onClose?.();
              router.replace(href);
              return;
            }
            setToast('Archive unlocked.');
            window.history.replaceState(null, '', '/archive');
            setCheckoutState('idle');
            return;
          }
        }

        await new Promise((r) => setTimeout(r, delayMs));
        delayMs = Math.min(2000, Math.round(delayMs * 1.6));
      }

      if (cancelled) return;
      setCheckoutState('failed');
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [checkoutParam, onClose, presentation, requestedDate, router, mode]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(ARCHIVE_VIEW_MODE_KEY);
      if (stored === 'calendar' || stored === 'list') {
        setViewMode(stored);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  const swipe = useRef<{ x: number; y: number } | null>(null);
  const canPrev = monthId > minMonthId;
  const canNext = monthId < maxMonthId;
  const navPrev = () => { if (canPrev) setMonthId(shiftMonth(monthId, -1)); };
  const navNext = () => { if (canNext) setMonthId(shiftMonth(monthId, 1)); };

  const openPaywallForDate = useCallback(
    (date: string) => {
      window.history.replaceState(null, '', `/archive?paywall=1&d=${encodeURIComponent(date)}`);
    },
    [],
  );

  const measured = useRef(false);
  useEffect(() => {
    if (!measured.current) track('archive_open', { mode, date: todayNy, scope: 'archive' });
    measured.current = true;
  }, [todayNy, mode]);

  const onDayClick = useCallback(
    (date: string) => {
      track('archive_select', { date, mode, scope: 'archive' });
      if (date === todayNy) {
        onClose?.();
        router.push('/');
        return;
      }

      const locked = archiveLocked(date, todayNy, entitled);
      if (locked) {
        openPaywallForDate(date);
        return;
      }
      const href = `/play/${encodeURIComponent(date)}`;
      if (presentation === 'overlay' && !onClose) {
        router.push(href);
        return;
      }
      onClose?.();
      if (presentation === 'overlay') {
        requestAnimationFrame(() => router.push(href));
        return;
      }
      router.push(href);
    },
    [entitled, mode, onClose, openPaywallForDate, presentation, router, todayNy],
  );

  const setViewModeAndPersist = useCallback((next: 'calendar' | 'list') => {
    setViewMode(next);
    try {
      localStorage.setItem(ARCHIVE_VIEW_MODE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const closePaywall = useCallback(() => {
    setCheckoutError(false);
    window.history.replaceState(null, '', '/archive');
  }, []);

  const handleSignIn = useCallback((provider: 'google' | 'apple') => {
    const callbackUrl = requestedDate
      ? `/archive?paywall=1&d=${encodeURIComponent(requestedDate)}`
      : '/archive?paywall=1';
    signIn(provider, { callbackUrl });
  }, [requestedDate]);

  const handleCheckout = useCallback(async () => {
    if (!requestedDate) return;
    if (offerState.status !== 'loaded') return;
    if (!selectedPlan) {
      setToast('Unable to load plans.');
      return;
    }

    setCheckoutError(false);
    setPaywallBusy(true);
    try {
      const { url, alreadyOwned } = await api.createCheckout({ priceId: selectedPlan.priceId, date: requestedDate });
      if (alreadyOwned) {
        setToast('Archive already unlocked.');
        await refreshMe(false, true);
        window.history.replaceState(null, '', '/archive');
        return;
      }
      if (!url) throw new Error('Missing Checkout URL');
      window.location.href = url;
    } catch {
      setCheckoutError(true);
    } finally {
      setPaywallBusy(false);
    }
  }, [offerState, requestedDate, refreshMe, selectedPlan]);

  const available = useMemo(() => new Set(
    daysState.status === 'loaded' ? daysState.data.days.filter(d => d.available).map(d => d.date) : []
  ), [daysState]);
  const firstLocked = [...available].reverse().find(date => archiveLocked(date, todayNy, entitled));

  const monthStartDate = monthStart(monthId);
  const leadingBlankDays = weekdayIndexOfDate(monthStartDate);
  const count = daysInMonth(monthId);

  const monthCells = useMemo(() => {
    const cells: Array<{ kind: 'blank' } | { kind: 'day'; date: string; dayNumber: number; disabled: boolean; locked: boolean }> = [];

    for (let i = 0; i < leadingBlankDays; i++) {
      cells.push({ kind: 'blank' });
    }

    for (let day = 1; day <= count; day++) {
      const date = monthIdToDate(monthId, day);
      const isToday = date === todayNy;
      const inBounds = date >= LAUNCH_DATE_NY && date <= todayNy;
      // Today is never locked
      const locked = inBounds && available.has(date) && archiveLocked(date, todayNy, entitled);
      cells.push({
        kind: 'day',
        date,
        dayNumber: day,
        disabled: !inBounds || (!isToday && !available.has(date)),
        locked,
      });
    }

    // Trailing blanks to fill the last row.
    while (cells.length % 7 !== 0) cells.push({ kind: 'blank' });
    return cells;
  }, [count, available, entitled, leadingBlankDays, monthId, todayNy]);

  const monthDaysDesc = useMemo(() => {
    const days: Array<{
      date: string;
      dayNumber: number;
      disabled: boolean;
      locked: boolean;
      isToday: boolean;
      history: ReturnType<typeof getPlayerStats>['history'][number] | null;
    }> = [];

    for (let day = count; day >= 1; day -= 1) {
      const date = monthIdToDate(monthId, day);
      if (date < LAUNCH_DATE_NY || date > todayNy) continue;
      const isToday = date === todayNy;
      const locked = available.has(date) && archiveLocked(date, todayNy, entitled);
      const disabled = !isToday && !available.has(date);
      const history = localHistoryByDate.get(date) ?? null;
      days.push({ date, dayNumber: day, disabled, locked, isToday, history });
    }

    return days;
  }, [count, available, entitled, localHistoryByDate, monthId, todayNy]);

  return (
      <div className={styles.container}>
      {toast && <div className={styles.banner}>{toast}</div>}

      {/* Unified Header */}
      <div aria-label="Archive controls" role="group">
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
              onClick={() => setViewModeAndPersist('calendar')}
              aria-pressed={viewMode === 'calendar'}
              aria-label="Calendar view"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4.5" width="18" height="16" rx="2" />
                <path d="M16 3v3M8 3v3M3 9h18" />
                <path d="M7 13h3M7 17h3M14 13h3M14 17h3" />
              </svg>
            </button>
            <button
              type="button"
              className={`${styles.viewToggleButton} ${viewMode === 'list' ? styles.viewToggleButtonActive : ''}`}
              onClick={() => setViewModeAndPersist('list')}
              aria-pressed={viewMode === 'list'}
              aria-label="List view"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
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
            <svg width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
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
            <svg width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 1l7 7-7 7" />
            </svg>
          </button>
        </div>

      </div>

      {/* Carousel container */}
      <div
        className={styles.carousel}
        onTouchStart={event => {
          const point = event.touches[0];
          swipe.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
        }}
        onTouchEnd={event => {
          const start = swipe.current;
          swipe.current = null;
          if (!start) return;
          const dx = event.changedTouches[0].clientX - start.x;
          const dy = event.changedTouches[0].clientY - start.y;
          if (Math.abs(dx) > Math.max(50, Math.abs(dy) * 1.5)) {
            if (dx > 0) navPrev();
            else navNext();
          }
        }}
      >
        {/* Current month panel */}
        <div key={`${monthId}-${viewMode}`} className={styles.monthPanel}>
          {viewMode === 'calendar' ? (
            <div>
              <div className={styles.weekdays}>
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                  <div key={`cur-${i}`} className={styles.weekday}>{d}</div>
                ))}
              </div>
              <div className={styles.grid}>
                {monthCells.map((cell, idx) => {
                  if (cell.kind === 'blank') {
                    return <div key={`b-${idx}`} className={styles.cell} />;
                  }
                  const isToday = cell.date === todayNy;
                  return (
                    <div key={cell.date} className={`${styles.cell} ${isToday ? styles.todayCell : ''}`.trim()}>
                      <button
                        type="button"
                        className={styles.dayButton}
                        data-locked={cell.locked}
                        aria-current={isToday ? 'date' : undefined}
                        onClick={() => onDayClick(cell.date)}
                        disabled={cell.disabled}
                        aria-label={cell.disabled ? `Unavailable ${cell.date}` : cell.locked ? `Locked day ${cell.date}` : `Play ${cell.date}`}
                      >
                        {cell.dayNumber}
                      </button>
                      {cell.locked && <span className={styles.lockedBadge}><LockIcon /></span>}
                    </div>
                  );
                })}
              </div>
              <div className={styles.legend}>
                {monthId === maxMonthId && <span><i className={styles.todaySwatch} />Today</span>}
                {monthDaysDesc.some(day => !day.isToday && !day.disabled && !day.locked) && (
                  <span><i />{entitled ? 'Available' : 'Free'}</span>
                )}
                {!entitled && firstLocked && <span><LockIcon />Locked</span>}
              </div>
            </div>
          ) : (
            <div>
              {monthDaysDesc.map((day) => {
                const hasHistory = !!day.history;
                const solved = hasHistory && !!day.history?.completed;
                const dnf = hasHistory && !day.history?.completed;

                const statusLabel = day.disabled ? 'Unavailable' : day.locked
                  ? 'Locked'
                  : solved
                    ? 'Solved'
                    : dnf
                      ? 'DNF'
                      : 'Unplayed';

                const timeLabel = solved && day.history ? formatTime(day.history.timeMs) : null;

                return (
                  <button
                    key={day.date}
                    type="button"
                    className={`${styles.listRow} ${day.isToday ? styles.listRowToday : ''}`}
                    onClick={() => onDayClick(day.date)}
                    disabled={day.disabled}
                  >
                    <span aria-hidden="true" className={styles.listTile} data-locked={day.locked}>{day.dayNumber}</span>
                    <div className={styles.listRowLeft}>
                      <div>{day.isToday ? 'Today' : formatDateDisplay(day.date)}</div>
                    </div>

                    <div className={styles.listRowRight}>
                      <span
                        className={`${styles.statusBadge} ${
                          day.locked
                            ? styles.statusLocked
                            : solved
                              ? styles.statusSolved
                              : dnf
                                ? styles.statusDnf
                                : styles.statusUnplayed
                        }`}
                      >
                        {day.locked && <LockIcon />}{statusLabel}
                      </span>
                      {timeLabel && <span className={styles.listRowTime}>{timeLabel}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

      </div>

      {daysState.status === 'error' && <p role="alert">Couldn’t load saved puzzles. Please reload.</p>}
      {!entitled && firstLocked && (
        <div className={styles.hintBar}>
          <div>
            <div className={styles.hintTitle}>Full archive</div>
            <div className={styles.subtle}>Pay once. Keep access.</div>
          </div>
          <button
            type="button"
            className={styles.hintButton}
            onClick={() => openPaywallForDate(firstLocked)}
          >
            {selectedPlan ? `Unlock · ${selectedPlan.formattedPrice}` : 'Unlock'}
          </button>
        </div>
      )}

      {paywallOpen && (
        <div className={styles.paywallBackdrop} role="dialog" aria-modal="true" aria-label="Unlock archive" onClick={closePaywall}>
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
                  {offerState.status === 'loaded' ? (
                    <div>
                      <div className={styles.paywallPrice}>{selectedPlan?.formattedPrice} USD · one time</div>
                      {isSignedIn ? (
                        <button type="button" className={styles.primary} onClick={handleCheckout} disabled={paywallBusy || !selectedPlan}>
                          {paywallBusy ? 'Opening Stripe…' : 'Unlock with Stripe'}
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
                            <div className={styles.googleButtonState}></div>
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
            {meState.status === 'error' && (
              <div className={styles.inlineNotice}>Unable to load account state.</div>
            )}
            {offerState.status === 'error' && (
              <div className={styles.inlineNotice}>Unable to load price. Try again later.</div>
            )}

          </div>
        </div>
      )}

      {checkoutState === 'unlocking' && (
        <div className={styles.paywallBackdrop} role="dialog" aria-modal="true" aria-label="Unlocking archive">
          <div className={styles.paywallCard}>
            <div className={styles.paywallTitle}>Unlocking…</div>
            <div className={styles.paywallSubtitle}>Confirming your purchase.</div>
            <div className={styles.inlineNotice}>This usually takes a second.</div>
          </div>
        </div>
      )}

      {checkoutState === 'failed' && (
        <div className={styles.paywallBackdrop} role="dialog" aria-modal="true" aria-label="Unlock failed" onClick={() => setCheckoutState('idle')}>
          <div className={styles.paywallCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.paywallTitle}>Still unlocking…</div>
            <div className={styles.paywallSubtitle}>Your payment may still be processing. Refresh to check access before paying again.</div>
            <div className={styles.paywallActions}>
              <button
                type="button"
                className={styles.primary}
                onClick={() => window.location.reload()}
              >
                Refresh
              </button>
              <button type="button" className={styles.secondary} onClick={() => setCheckoutState('idle')}>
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
