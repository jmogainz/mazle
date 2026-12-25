import type { Context, EventName, Properties, Surface } from './events';
import { observeIssues } from './issues';

export const WAIT_MS = 5000;
type Send = (name: EventName, context: Context, props: Properties) => void;

/** Count only foreground time, including across page cache restores and duplicate browser signals. */
export class Foreground {
  private total = 0;
  private since: number | null;

  constructor(now: number, background: boolean) {
    this.since = background ? null : now;
  }

  elapsed(now: number) {
    return Math.round(this.total + (this.since === null ? 0 : Math.max(0, now - this.since)));
  }

  change(now: number, hidden: boolean) {
    if (hidden === (this.since === null)) return false;
    if (hidden) this.total = this.elapsed(now);
    this.since = hidden ? null : now;
    return true;
  }
}

/** Keep lifecycle state per document. No raw inputs, error details, polling or persistent queue. */
export class Journey {
  private clock: Foreground;
  private firstSurface = false;
  private stalled = false;
  private stage: Properties['stage'] = 'landing';
  private active: Surface;
  private shown = new Set<string>();
  private moved = new Set<Surface>();
  private exposures = new Map<Surface, number>();
  private reportedIssues = new Set<Properties['issue']>();
  private landing: Properties;
  private deadline?: number;

  constructor(entry: 'daily' | 'challenge', now: number, hidden: boolean, ttfb?: number) {
    this.clock = new Foreground(now, hidden);
    this.active = entry;
    this.landing = { journey: 1, entry, background: hidden, time_ms: Math.round(now),
      ttfb_ms: ttfb === undefined ? undefined : Math.round(ttfb) };
  }

  /** Enrich the original event without duplicating the Meta conversion or a consent promotion. */
  measure(name: EventName, ctx: Context, props: Properties, now: number): Properties | null {
    if (name === 'page_view') return this.landing;
    const surface = props.surface ?? (name.startsWith('lesson_') ? 'lesson' :
      ctx.scope === 'daily' || ctx.scope === 'archive' ? ctx.scope : undefined);
    const visible_ms = this.clock.elapsed(now);
    if (name === 'client_error') {
      if (this.reportedIssues.has(props.issue)) return null;
      this.reportedIssues.add(props.issue);
    }
    if (surface) {
      const id = [surface, ctx.date, ctx.mode, name].join('/');
      const shown = name === 'board_visible' || name === 'start_visible' || name === 'locked_visible';
      if (shown || name === 'board_wait') {
        if (this.shown.has(id)) return null;
        if (name === 'board_wait' && this.moved.has(surface)) return null;
        this.shown.add(id);
        this.firstSurface = true;
        if (name === 'board_visible') this.exposures.set(surface, visible_ms);
      }
      if (name === 'game_loaded') this.stage = 'ready';
      if (shown) this.stage = name === 'locked_visible' ? 'result' : 'visible';
      if (name === 'board_input' && !this.moved.has(surface)) this.stage = 'input';
      if (name === 'first_move' || name === 'lesson_start') {
        this.stage = 'moved';
        this.moved.add(surface);
      }
      if (['solve', 'lesson_solve', 'practice_solve', 'practice_failed', 'puzzle_failed'].includes(name)) this.stage = 'result';
      this.active = surface;
    }
    const exposure = surface && this.exposures.get(surface);
    return { ...props, stage: this.stage, visible_ms, surface: surface ?? this.active,
      exposure_ms: exposure == null ? undefined : visible_ms - exposure };
  }

  /** A hide can be temporary. Keep pagehide and restore distinct, and bound noisy tab flips. */
  observe(ctx: Context, send: Send) {
    let flips = 0;
    let away = false;
    const emit = (name: EventName, props: Properties = {}) => {
      if (location.pathname === '/') send(name, ctx, props);
    };
    const arm = () => {
      window.clearTimeout(this.deadline);
      if (this.firstSurface || this.stalled || document.hidden || away) return;
      this.deadline = window.setTimeout(() => {
        if (this.firstSurface || document.hidden || away) return;
        this.stalled = true;
        emit('load_stall');
      }, Math.max(0, WAIT_MS - this.clock.elapsed(performance.now())));
    };
    const visibility = () => {
      if (this.clock.change(performance.now(), document.hidden || away) && !away && flips++ < 12) {
        emit(document.hidden ? 'page_hidden' : 'page_resumed');
      }
      arm();
    };
    const exit = (event: PageTransitionEvent) => {
      if (away) return;
      away = true;
      visibility();
      emit('page_exit', { persisted: event.persisted });
    };
    const restore = () => {
      away = false;
      visibility();
    };
    const stopErrors = observeIssues(issue => emit('client_error', { issue }));
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', exit);
    window.addEventListener('pageshow', restore);
    visibility();
    return () => {
      stopErrors();
      window.clearTimeout(this.deadline);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', exit);
      window.removeEventListener('pageshow', restore);
    };
  }
}
