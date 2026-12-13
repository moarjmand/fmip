import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LITE,
  LITE_POLL_MS,
  LITE_OFFER_COOKIE,
  LITE_PREFERENCES,
  OFFER_HINT,
  SLOW_3G_DOWNLINK_MBPS,
  SLOW_3G_RTT_MS,
  SLOW_COOKIE,
  connectionSpeed,
  cookieValue,
  hintCookieString,
  liteMode,
  liteOffer,
  liteOfferedCookieString,
  litePreferenceOf,
  parseLite,
  saveDataRequested,
  slowConnection,
  slowCookieString,
  slowCookieUpdate,
  slowHint,
} from './lite';
import {
  INITIAL_CLOCK,
  LITE_STALE_AFTER_MS,
  STALE_AFTER_MS,
  liveState,
  staleAfterMs,
} from './live';
import { openLiveSource } from './live-source';

/**
 * Lite mode's rules (T-1387, D-205): the preference read from a cookie or a
 * form, what counts as a slow connection on each side, the mode those make,
 * and the poll that replaces the open stream.
 */

describe('the lite preference', () => {
  it('is auto, on or off, exactly, and auto when nothing was chosen', () => {
    expect(LITE_PREFERENCES).toEqual(['auto', 'on', 'off']);
    expect(DEFAULT_LITE).toBe('auto');
    for (const value of LITE_PREFERENCES) expect(parseLite(value)).toBe(value);
    for (const raw of ['On', 'true', '1', '', ' on', undefined, null, 1, true]) {
      expect(parseLite(raw), String(raw)).toBeUndefined();
      expect(litePreferenceOf(raw), String(raw)).toBe('auto');
    }
  });
});

describe('a slow connection', () => {
  it('is `Save-Data: on` on the server, whatever its case and spaces', () => {
    expect(saveDataRequested('on')).toBe(true);
    expect(saveDataRequested(' On ')).toBe(true);
    for (const raw of ['off', '', '1', 'yes', null, undefined]) {
      expect(saveDataRequested(raw), String(raw)).toBe(false);
    }
  });

  it('is saveData, or a 2G or slower effective type, on the client', () => {
    expect(slowConnection({ saveData: true, effectiveType: '4g' })).toBe(true);
    for (const type of ['slow-2g', '2g']) {
      expect(slowConnection({ effectiveType: type }), type).toBe(true);
    }
    expect(slowConnection({ saveData: false, effectiveType: '4g' })).toBe(false);
    expect(slowConnection({ effectiveType: '4g' })).toBe(false);
  });

  // T-2019 / T-2129 (qa-2026-12-04-04, D-489 as revised 2026-12-13): Chromium
  // says `3g` from ~270 ms, which a fast Iranian connection has to the edge.
  it('uses the 3G band edge for downlink and a round trip above the fast links QA measured', () => {
    expect(SLOW_3G_DOWNLINK_MBPS).toBe(0.7);
    expect(SLOW_3G_RTT_MS).toBe(400);
  });

  it('is not slow on 3G alone, nor on the high-latency fast link QA measured', () => {
    expect(slowConnection({ effectiveType: '3g' })).toBe(false);
    // The QA device: 805 kB in 60-80 ms, while the browser said this.
    expect(slowConnection({ effectiveType: '3g', downlink: 0.4, rtt: 350 })).toBe(false);
    expect(slowConnection({ effectiveType: '3g', downlink: 0.4, rtt: 400 })).toBe(false);
    // Wide but long, and short but narrow: either alone is the estimate QA found wrong.
    expect(slowConnection({ effectiveType: '3g', downlink: 1.5, rtt: 900 })).toBe(false);
    expect(slowConnection({ effectiveType: '3g', downlink: 0.7, rtt: 700 })).toBe(false);
    expect(slowConnection({ effectiveType: '3g', downlink: 0.3, rtt: 300 })).toBe(false);
    expect(slowConnection({ effectiveType: '3g', downlink: 0.3 })).toBe(false);
    expect(slowConnection({ effectiveType: '3g', rtt: 900 })).toBe(false);
  });

  it('is slow on a 3G that is really slow: low downlink and a long round trip together', () => {
    expect(slowConnection({ effectiveType: '3g', downlink: 0.65, rtt: 425 })).toBe(true);
    expect(slowConnection({ effectiveType: '3g', downlink: 0.45, rtt: 650 })).toBe(true);
    expect(slowConnection({ effectiveType: '3g', downlink: 0.1, rtt: 1500 })).toBe(true);
    expect(slowConnection({ saveData: true, effectiveType: '3g', downlink: 10, rtt: 50 })).toBe(
      true,
    );
  });

  it('is slow, slowish (offer lite mode) or fast, one branch each (T-2129)', () => {
    // On by itself: saveData, slow-2g, 2g, and the really slow 3G.
    expect(connectionSpeed({ saveData: true, effectiveType: '4g' })).toBe('slow');
    expect(connectionSpeed({ effectiveType: 'slow-2g' })).toBe('slow');
    expect(connectionSpeed({ effectiveType: '2g' })).toBe('slow');
    expect(connectionSpeed({ effectiveType: '3g', downlink: 0.5, rtt: 600 })).toBe('slow');
    // Any other 3G -- where lite mode used to switch on -- is only offered it.
    expect(connectionSpeed({ effectiveType: '3g' })).toBe('slowish');
    expect(connectionSpeed({ effectiveType: '3g', downlink: 0.4, rtt: 400 })).toBe('slowish');
    expect(connectionSpeed({ effectiveType: '3g', downlink: 1.5, rtt: 900 })).toBe('slowish');
    // Neither.
    expect(connectionSpeed({ effectiveType: '4g' })).toBe('fast');
    expect(connectionSpeed({ saveData: false })).toBe('fast');
    expect(connectionSpeed({})).toBeUndefined();
    expect(connectionSpeed(undefined)).toBeUndefined();
  });

  it('is unknown, not fast, where the browser cannot say', () => {
    // Safari and Firefox have no `navigator.connection`.
    expect(slowConnection(undefined)).toBeUndefined();
    expect(slowConnection(null)).toBeUndefined();
    expect(slowConnection({})).toBeUndefined();
    expect(slowConnection({ saveData: false })).toBe(false);
  });

  it('is remembered for the server in a hint cookie: set for a week when slow, cleared when fast', () => {
    expect(slowCookieString(true, true)).toBe(
      `${SLOW_COOKIE}=1; max-age=604800; path=/; samesite=lax; secure`,
    );
    expect(slowCookieString(false, false)).toBe(`${SLOW_COOKIE}=; max-age=0; path=/; samesite=lax`);
    expect(slowHint('1')).toBe(true);
    for (const raw of ['', '0', 'true', undefined]) expect(slowHint(raw), String(raw)).toBe(false);
  });
});

describe('the mode', () => {
  it('is on when chosen, says so, and ignores the connection', () => {
    expect(liteMode('on', false)).toEqual({ on: true, reason: 'chosen' });
    expect(liteMode('on', true)).toEqual({ on: true, reason: 'chosen' });
  });

  it('on auto, follows the connection and says that is why', () => {
    expect(liteMode('auto', true)).toEqual({ on: true, reason: 'slow' });
    expect(liteMode('auto', false)).toEqual({ on: false, reason: null });
  });

  it('is never on when turned off, however slow the connection', () => {
    expect(liteMode('off', true)).toEqual({ on: false, reason: null });
  });
});

describe('fewer live updates', () => {
  it('judge a lite surface stale only after a missed poll plus the same slack', () => {
    expect(staleAfterMs(false)).toBe(STALE_AFTER_MS);
    expect(staleAfterMs(true)).toBe(LITE_POLL_MS + STALE_AFTER_MS);
    const at = 1_000_000;
    const clock = { ...INITIAL_CLOCK, lastEventAt: at, lastSnapshotAt: at };
    const later = at + STALE_AFTER_MS + 1_000;
    expect(liveState(clock, later)).toBe('stale');
    expect(liveState(clock, later, staleAfterMs(true))).toBe('live');
    expect(liveState(clock, at + LITE_STALE_AFTER_MS + 1, staleAfterMs(true))).toBe('stale');
  });

  class FakeSource {
    static opened: FakeSource[] = [];
    closed = false;
    listeners = new Map<string, ((event: unknown) => void)[]>();
    constructor(readonly url: string) {
      FakeSource.opened.push(this);
    }
    addEventListener(type: string, listener: (event: unknown) => void): void {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    emit(type: string): void {
      for (const listener of this.listeners.get(type) ?? []) listener({ data: '{}' });
    }
    close(): void {
      this.closed = true;
    }
  }

  beforeEach(() => {
    FakeSource.opened = [];
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeSource);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keep the stream open when lite mode is off', () => {
    const seen: string[] = [];
    const stop = openLiveSource('/api/scores/stream', false, (source) =>
      source.addEventListener('snapshot', () => seen.push('snapshot')),
    );
    const [source] = FakeSource.opened;
    source!.emit('snapshot');
    source!.emit('snapshot');
    expect(seen).toEqual(['snapshot', 'snapshot']);
    expect(source!.closed).toBe(false);
    vi.advanceTimersByTime(LITE_POLL_MS * 2);
    expect(FakeSource.opened).toHaveLength(1);
    stop();
    expect(source!.closed).toBe(true);
  });

  it('in lite mode, take one snapshot, close, and ask again a minute later', () => {
    const seen: string[] = [];
    const stop = openLiveSource('/api/scores/stream', true, (source) =>
      source.addEventListener('snapshot', () => seen.push('snapshot')),
    );
    const first = FakeSource.opened[0]!;
    first.emit('snapshot');
    // The surface's own listener ran first, then the source closed.
    expect(seen).toEqual(['snapshot']);
    expect(first.closed).toBe(true);
    vi.advanceTimersByTime(LITE_POLL_MS - 1);
    expect(FakeSource.opened).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSource.opened).toHaveLength(2);
    const second = FakeSource.opened[1]!;
    // A poll is asked as one (T-2045): the server answers the snapshot and closes.
    expect(first.url).toBe('/api/scores/stream?poll=1');
    expect(second.url).toBe('/api/scores/stream?poll=1');
    second.emit('snapshot');
    expect(seen).toEqual(['snapshot', 'snapshot']);

    // Cleaning up between polls cancels the next one.
    stop();
    vi.advanceTimersByTime(LITE_POLL_MS * 3);
    expect(FakeSource.opened).toHaveLength(2);
  });
});

describe('the slow-connection hint follows the reader choice (T-2027)', () => {
  const clear = slowCookieString(false, true);
  const set = slowCookieString(true, true);

  it('under auto: remembers slow, clears an old hint when fast, else leaves it', () => {
    expect(slowCookieUpdate('auto', 'slow', undefined, true)).toBe(set);
    expect(slowCookieUpdate('auto', 'slow', '1', true)).toBe(set);
    expect(slowCookieUpdate('auto', 'fast', '1', true)).toBe(clear);
    expect(slowCookieUpdate('auto', 'fast', undefined, true)).toBeNull();
    expect(slowCookieUpdate('auto', undefined, '1', true)).toBeNull();
  });

  it('a reader who chose on or off gets no hint, and an old one is cleared', () => {
    for (const choice of ['on', 'off'] as const) {
      expect(slowCookieUpdate(choice, 'slow', undefined, true)).toBeNull();
      expect(slowCookieUpdate(choice, 'slowish', undefined, true)).toBeNull();
      expect(slowCookieUpdate(choice, undefined, undefined, true)).toBeNull();
      expect(slowCookieUpdate(choice, 'slow', '1', true)).toBe(clear);
      expect(slowCookieUpdate(choice, 'fast', OFFER_HINT, true)).toBe(clear);
    }
  });
});

describe('offering lite mode on a slowish connection (T-2129)', () => {
  const offer = hintCookieString(OFFER_HINT, true);
  const clear = slowCookieString(false, true);

  it('a slowish connection is remembered as an offer until the offer has been made', () => {
    expect(offer).toBe(`${SLOW_COOKIE}=offer; max-age=604800; path=/; samesite=lax; secure`);
    expect(slowCookieUpdate('auto', 'slowish', undefined, true)).toBe(offer);
    expect(slowCookieUpdate('auto', 'slowish', '1', true)).toBe(offer);
    // Made once: no new offer hint, and an old one is cleared.
    expect(slowCookieUpdate('auto', 'slowish', OFFER_HINT, true, true)).toBe(clear);
    expect(slowCookieUpdate('auto', 'slowish', undefined, true, true)).toBeNull();
    // A connection that turned really slow is still lite by itself.
    expect(slowCookieUpdate('auto', 'slow', OFFER_HINT, true, true)).toBe(
      slowCookieString(true, true),
    );
    // An offer hint is not a slow one.
    expect(slowHint(OFFER_HINT)).toBe(false);
  });

  it('is drawn only under auto, lite off, a slowish hint, and never offered before', () => {
    expect(liteOffer('auto', false, OFFER_HINT, undefined)).toBe(true);
    expect(liteOffer('auto', true, OFFER_HINT, undefined)).toBe(false);
    expect(liteOffer('auto', false, OFFER_HINT, '1')).toBe(false);
    expect(liteOffer('auto', false, '1', undefined)).toBe(false);
    expect(liteOffer('auto', false, undefined, undefined)).toBe(false);
    expect(liteOffer('on', false, OFFER_HINT, undefined)).toBe(false);
    expect(liteOffer('off', false, OFFER_HINT, undefined)).toBe(false);
  });

  it('marks the offer as made for a year, and reads cookies back exactly', () => {
    expect(liteOfferedCookieString(false)).toBe(
      `${LITE_OFFER_COOKIE}=1; max-age=31536000; path=/; samesite=lax`,
    );
    const jar = `a=1; ${SLOW_COOKIE}=offer; x${LITE_OFFER_COOKIE}=1`;
    expect(cookieValue(jar, SLOW_COOKIE)).toBe('offer');
    expect(cookieValue(jar, LITE_OFFER_COOKIE)).toBeUndefined();
    expect(cookieValue('', SLOW_COOKIE)).toBeUndefined();
  });
});
