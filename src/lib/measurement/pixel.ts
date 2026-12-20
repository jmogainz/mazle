type Fbq = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[][];
  push: Fbq;
  loaded: boolean;
  version: string;
};
type PixelWindow = Window & { fbq?: Fbq; _fbq?: Fbq };
let initialized = false;
let failed = false;
let loadResult: Promise<'dispatched' | 'failed' | 'queued'> | undefined;
export function pixelLoadResult() {
  return loadResult;
}

export function pixelConsent(allowed: boolean) {
  if (initialized) (window as PixelWindow).fbq?.('consent', allowed ? 'grant' : 'revoke');
}

// Meta base queue. Only install and fetch the library after the consent gate.
export function dispatchPixel(name: string, eventId: string, pixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID) {
  if (!pixelId || !/^\d+$/.test(pixelId)) return 'not_configured';
  try {
    const w = window as PixelWindow;
    if (!w.fbq) {
      const fbq: Fbq = function (...args: unknown[]) {
        if (fbq.callMethod) fbq.callMethod.apply(fbq, args);
        else fbq.queue.push(args);
      } as Fbq;
      fbq.push = fbq;
      fbq.loaded = true;
      fbq.version = '2.0';
      fbq.queue = [];
      w.fbq = fbq;
      w._fbq ??= fbq;
      const script = document.createElement('script');
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.src = 'https://connect.facebook.net/en_US/fbevents.js';
      loadResult = new Promise(resolve => {
        script.onload = () => resolve(w.fbq?.callMethod ? 'dispatched' : 'queued');
        script.onerror = () => {
          failed = true;
          resolve('failed');
        };
      });
      document.head.appendChild(script);
    }
    if (failed) return 'failed';
    if (!initialized) {
      w.fbq('set', 'autoConfig', false, pixelId);
      w.fbq('init', pixelId);
      initialized = true;
    }
    w.fbq(name === 'PageView' ? 'track' : 'trackCustom', name, {}, { eventID: eventId });
    return w.fbq.callMethod ? 'dispatched' : 'queued';
  } catch {
    return 'failed';
  }
}
