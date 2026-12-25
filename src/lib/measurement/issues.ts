import type { Issue } from './events';

type Sink = (issue: Issue) => void;
const seen = new Set<Issue>();
let sink: Sink | undefined;

/** Keep just the first occurrence of each category for this homepage document. */
export function reportIssue(issue: Issue) {
  if (typeof location === 'undefined' || location.pathname !== '/' || seen.has(issue)) return;
  seen.add(issue);
  sink?.(issue);
}

/** Drain early startup categories when the landing exists, then stream live failures. */
export function observeIssues(send: Sink) {
  if (!sink) seen.forEach(send);
  sink = send;
  return () => { sink = undefined; };
}

/** Only Mazle-owned resource failures count. Third-party scripts can be intentionally blocked. */
export function resourceIssue(tag: string, url: string, origin: string): Issue | undefined {
  try {
    const asset = new URL(url, origin);
    if (asset.origin !== origin) return;
    if (tag === 'SCRIPT') return asset.pathname.startsWith('/_next/') ? 'chunk' : 'script';
    if (tag === 'LINK' || tag === 'IMG') return 'resource';
  } catch { /* An invalid URL has no reliable origin. */ }
}

/** Never retain messages, filenames, DOM nodes, stack traces or rejection reasons. */
export function observeStartupErrors() {
  if (location.pathname !== '/') return;
  window.addEventListener('error', event => {
    const target = event.target;
    if (target instanceof HTMLElement) {
      const url = target.getAttribute('src') || target.getAttribute('href');
      const issue = url && resourceIssue(target.tagName, url, location.origin);
      if (issue) reportIssue(issue);
    } else if (event instanceof ErrorEvent) {
      if (event.filename && !resourceIssue('SCRIPT', event.filename, location.origin)) return;
      reportIssue(event.error?.name === 'ChunkLoadError' ? 'chunk' : 'runtime');
    }
  }, true);
  window.addEventListener('unhandledrejection', () => reportIssue('promise'));
}
