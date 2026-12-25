import { useEffect, type RefObject } from 'react';
import { track } from './client';
import { WAIT_MS } from './journey';
import type { Context, Surface } from './events';

/** Require a foreground document, at least half the surface in view and an unobstructed center. */
export function inView(frame: HTMLElement, target: HTMLElement) {
  if (document.hidden || !target.isConnected) return false;
  const { left, top, right, bottom, width, height } = target.getBoundingClientRect();
  if (width <= 0 || height <= 0) return false;
  const w = Math.min(innerWidth, right) - Math.max(0, left);
  const h = Math.min(innerHeight, bottom) - Math.max(0, top);
  if (w <= 0 || h <= 0 || w * h < width * height / 2) return false;
  if (target.checkVisibility && !target.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const style = getComputedStyle(target);
  if (style.visibility !== 'visible' || style.opacity === '0') return false;
  const hit = document.elementFromPoint(left + width / 2, top + height / 2);
  return !!hit && frame.contains(hit);
}

/** A renderer signal and two visible frames distinguish board exposure from game initialization.
 * The hint overlays use pointer-events:none, so the hit target may be the surrounding frame.
 */
export function useSurfaceMeasurement(
  ref: RefObject<HTMLElement>, { date, mode, scope }: Context,
  surface: Surface, display: 'start' | 'board' | 'locked' | null,
) {
  useEffect(() => {
    const frame = ref.current;
    if (!frame || !display) return;
    const ctx = { date, mode, scope };
    const selector = display !== 'board' ? `[data-mazle-${display}]` :
      surface === 'lesson' ? '[data-mazle-rendered="true"] canvas' : 'canvas[data-mazle-rendered="true"]';
    let visible = false;
    let raf = 0;
    let timer = 0;
    let complete = false;
    const target = () => frame.querySelector<HTMLElement>(selector);
    const check = () => {
      const element = target();
      return !!element && inView(frame, element);
    };
    const confirm = () => {
      if (!check()) return;
      visible = true;
      track(`${display}_visible`, ctx, { surface });
      if (display !== 'board') {
        complete = true;
        return;
      }
      const since = performance.now();
      timer = window.setTimeout(() => {
        if (!check()) {
          visible = false;
          return;
        }
        track('board_wait', ctx, { surface, time_ms: Math.round(performance.now() - since) });
        complete = true;
      }, WAIT_MS);
    };
    const inspect = () => {
      if (complete) return;
      cancelAnimationFrame(raf);
      if (document.hidden) {
        visible = false;
        window.clearTimeout(timer);
        return;
      }
      raf = requestAnimationFrame(() => {
        if (!check()) {
          visible = false;
          window.clearTimeout(timer);
        } else if (!visible) {
          raf = requestAnimationFrame(confirm);
        }
      });
    };
    const render = new MutationObserver(inspect);
    render.observe(frame, { childList: true, attributes: true, subtree: true,
      attributeFilter: ['data-mazle-rendered', 'data-mazle-start', 'data-mazle-locked'] });
    const viewport = typeof IntersectionObserver === 'function' ?
      new IntersectionObserver(inspect, { threshold: [0, 0.5, 1] }) : undefined;
    viewport?.observe(frame);
    window.addEventListener('resize', inspect);
    document.addEventListener('visibilitychange', inspect);
    frame.addEventListener('transitionend', inspect);
    inspect();
    return () => {
      render.disconnect();
      viewport?.disconnect();
      window.removeEventListener('resize', inspect);
      document.removeEventListener('visibilitychange', inspect);
      frame.removeEventListener('transitionend', inspect);
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [ref, date, mode, scope, surface, display]);
}
