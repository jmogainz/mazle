const utms = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
export type Touch = Partial<Record<typeof utms[number] | 'fbclid', string>> & { at: number };
export type Attribution = { first: Touch; latest: Touch };

export function cleanTouch(input: Partial<Touch>, allowed: boolean, now = Date.now()): Touch {
  const timestamp = input?.at;
  const touch: Touch = {
    at: typeof timestamp === 'number' && Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= now ? timestamp : now,
  };
  for (const key of utms) {
    const value = input?.[key];
    // Ignore free-form query data, URLs, email addresses and IP/phone-like values.
    if (typeof value === 'string' && /^[\p{L}\p{N} _+.~-]{1,120}$/u.test(value) &&
        !/\b(?:\d{1,3}\.){3}\d{1,3}\b|^\+?[\d .-]{7,15}$/.test(value)) {
      if (value.trim()) touch[key] = value.trim();
    }
  }
  if (allowed && typeof input?.fbclid === 'string' && /^[\w-]{1,500}$/.test(input.fbclid)) {
    touch.fbclid = input.fbclid;
  }
  return touch;
}

export function capture(search: string, previous: Attribution | undefined, allowed: boolean, now = Date.now()): Attribution {
  const params = new URLSearchParams(search);
  const incoming = cleanTouch({ ...Object.fromEntries(params), at: now }, allowed, now);
  const fresh = (touch?: Touch): touch is Touch =>
    !!touch && Number.isSafeInteger(touch.at) && now - touch.at < 90 * 86400000 && touch.at <= now;
  const first = fresh(previous?.first) && previous.first.at !== now ? cleanTouch(previous.first, allowed, now) : incoming;
  const latest = Object.keys(incoming).length > 1 || !fresh(previous?.latest)
    ? incoming : cleanTouch(previous.latest, allowed, now);
  return { first, latest };
}

export function metaCookies(cookie: string, latest: Touch) {
  const read = (key: string) => cookie.split(/;\s*/).find(v => v.startsWith(key + '='))?.slice(key.length + 1);
  const fbp = read('_fbp');
  const fbc = read('_fbc');
  return {
    fbp,
    fbc: latest.fbclid && !fbc?.endsWith('.' + latest.fbclid)
      ? 'fb.1.' + latest.at + '.' + latest.fbclid : fbc,
  };
}
