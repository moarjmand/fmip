/**
 * Lite mode for slow connections (T-1387, D-205): no images, no web fonts
 * (the device's own), compact lists and fewer live updates.
 *
 * The preference is kept the way the appearance preferences are (T-602,
 * T-621): a cookie the locale layout reads and renders on <html> as
 * `data-lite`, so the first paint is already lite and no image or font is
 * requested before a script could stop it. Unlike them it is this browser's
 * alone and never goes to the account: a connection belongs to a device --
 * the same member is on a train's 3G with one and on fibre with another --
 * and a guest keeps it in a cookie anyway (D-205: no migration).
 *
 *   auto  (default) on when the connection is slow, off otherwise
 *   on    always lite
 *   off   never lite, however slow the connection
 *
 * "Slow" is what the browser itself reports, never a guess from timing: the
 * `Save-Data: on` request header (the reader asked the browser to save data),
 * which the server sees on the first request, and the Network Information
 * API's `saveData` or an `effectiveType` of `slow-2g` or `2g`, which only a
 * script sees. `3g` alone is not enough (T-2019, D-489; T-2129): Chromium
 * reports it from a round-trip time of about 270 ms, which an ordinary
 * Iranian mobile or home connection has to the nearest Cloudflare edge while
 * it fetches an 800 kB page in under 100 ms. A `3g` counts as slow only when
 * the browser also reports a downlink under 0.7 Mbps and a round trip over
 * 400 ms; any other `3g` is "slowish": lite mode is not switched on, but
 * offered once through the banner (T-2129). What a script sees is written to
 * a second, short-lived cookie (`fmip_slow`), so the next page is rendered
 * lite -- or with the offer -- by the server.
 *
 * Pure, so both sides share it and the rules are unit-tested.
 */

export const LITE_PREFERENCES = ['auto', 'on', 'off'] as const;
export type LitePreference = (typeof LITE_PREFERENCES)[number];

export const DEFAULT_LITE: LitePreference = 'auto';

/** The reader's choice: server-read, set by a form post, a year (like the theme). */
export const LITE_COOKIE = 'fmip_lite';

/**
 * What a script saw of the connection, for the server's next render: `1`
 * slow, `offer` slowish (offer lite mode, T-2129). Readable and written by the page's script; a week, and re-checked on
 * every page load where the browser can tell, so it follows the connection.
 */
export const SLOW_COOKIE = 'fmip_slow';
export const SLOW_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** The `effectiveType` values that are slow enough on their own. */
export const SLOW_EFFECTIVE_TYPES: readonly string[] = ['slow-2g', '2g'];

/** The hint cookie's values: a slow connection, and a slowish one (offer lite mode). */
export const SLOW_HINT = '1';
export const OFFER_HINT = 'offer';

/**
 * `3g` is slow only below this downlink (Mbps) and above this round trip (ms)
 * together (T-2019, D-489, revised by the maintainer 2026-12-13 in T-2129).
 * The downlink line is the Network Information API's own `3g` band edge:
 * Chromium calls a link `3g` from a round trip of about 270 ms *or* a
 * downlink under about 0.7 Mbps, so under 0.7 the bandwidth itself is in the
 * band, not only the latency. The round-trip line sits above the 300-400 ms
 * QA measured on fast Iranian links to a Cloudflare edge (805 kB in 60-80 ms
 * while the browser said `3g`, rtt 350-400, downlink 0.4), so that link stays
 * out. Any other `3g` is offered lite mode instead of given it.
 */
export const SLOW_3G_DOWNLINK_MBPS = 0.7;
export const SLOW_3G_RTT_MS = 400;

/**
 * The offer was made (T-2129): set when the offer banner is drawn, a year,
 * like the reader's choice, so a slowish connection is offered lite mode once.
 */
export const LITE_OFFER_COOKIE = 'fmip_lite_offered';
export const LITE_OFFER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * In lite mode a live surface does not hold a stream open: it takes one
 * snapshot, closes, and asks again after this long. Its freshness line
 * still says when it last checked (rule 4).
 */
export const LITE_POLL_MS = 60_000;

/** The words the banner, its switch and the footnote use, resolved by the layout. */
export const LITE_BANNER_KEYS = [
  'lite.banner.slow',
  'lite.banner.chosen',
  'lite.switch',
  'lite.footnote',
  'lite.offer.text',
  'lite.offer.accept',
  'lite.offer.dismiss',
] as const;

/** A value from a cookie or a form: one of the three, or `undefined`. */
export function parseLite(raw: unknown): LitePreference | undefined {
  return LITE_PREFERENCES.find((value) => value === raw);
}

/** What the layout renders with: the choice, or `auto` when there is none. */
export function litePreferenceOf(raw: unknown): LitePreference {
  return parseLite(raw) ?? DEFAULT_LITE;
}

/** `Save-Data: on` (the header's one defined value; case and spaces aside). */
export function saveDataRequested(header: string | null | undefined): boolean {
  return typeof header === 'string' && header.trim().toLowerCase() === 'on';
}

/** The part of `navigator.connection` this reads. */
export interface ConnectionHints {
  saveData?: boolean;
  effectiveType?: string;
  /** Estimated bandwidth, Mbps (rounded by the browser). */
  downlink?: number;
  /** Estimated round-trip time, ms (rounded by the browser). */
  rtt?: number;
}

/**
 * How slow the browser says the connection is (T-2129): `slow` turns lite
 * mode on by itself under `auto`; `slowish` -- a `3g` that is not both low
 * in bandwidth and long in round trip -- only offers it; `fast` neither.
 * `undefined` when it cannot say (no Network Information API, as in Safari
 * and Firefox) -- which is not the same as fast, so the caller leaves what
 * it knew alone.
 */
export type ConnectionSpeed = 'slow' | 'slowish' | 'fast';

export function connectionSpeed(
  connection: ConnectionHints | null | undefined,
): ConnectionSpeed | undefined {
  if (connection === null || connection === undefined) return undefined;
  if (connection.saveData === true) return 'slow';
  if (typeof connection.effectiveType === 'string') {
    if (connection.effectiveType === '3g') return slow3g(connection) ? 'slow' : 'slowish';
    return SLOW_EFFECTIVE_TYPES.includes(connection.effectiveType) ? 'slow' : 'fast';
  }
  return connection.saveData === false ? 'fast' : undefined;
}

/** Whether the browser reports a slow connection: `true`, `false`, or `undefined` when it cannot say. */
export function slowConnection(
  connection: ConnectionHints | null | undefined,
): boolean | undefined {
  const speed = connectionSpeed(connection);
  return speed === undefined ? undefined : speed === 'slow';
}

/** A `3g` that is really slow: both figures reported, and both past the line. */
function slow3g({ downlink, rtt }: ConnectionHints): boolean {
  return (
    typeof downlink === 'number' &&
    typeof rtt === 'number' &&
    downlink < SLOW_3G_DOWNLINK_MBPS &&
    rtt > SLOW_3G_RTT_MS
  );
}

/** The hint cookie's value read back: only `1` is slow. */
export function slowHint(raw: unknown): boolean {
  return raw === SLOW_HINT;
}

/**
 * Whether the server draws the offer (T-2129): only under `auto`, only when
 * lite mode is not already on, only when a script saw a slowish connection,
 * and only if the offer was never made in this browser.
 */
export function liteOffer(
  preference: LitePreference,
  slow: boolean,
  hint: unknown,
  offered: unknown,
): boolean {
  return preference === 'auto' && !slow && hint === OFFER_HINT && offered === undefined;
}

/** The offer-made cookie as the page's script writes it when the offer is drawn. */
export function liteOfferedCookieString(secure: boolean): string {
  return `${LITE_OFFER_COOKIE}=1; max-age=${LITE_OFFER_COOKIE_MAX_AGE}; path=/; samesite=lax${secure ? '; secure' : ''}`;
}

/** One cookie's value out of `document.cookie`, or `undefined`. */
export function cookieValue(cookies: string, name: string): string | undefined {
  for (const part of cookies.split(';')) {
    const at = part.indexOf('=');
    if (at !== -1 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/**
 * Why lite mode is on, which the banner says: the reader chose it, or `auto`
 * found a slow connection. `null` when it is off.
 */
export type LiteReason = 'chosen' | 'slow';

export interface LiteMode {
  on: boolean;
  reason: LiteReason | null;
}

/** On when chosen, or on `auto` with a slow connection; never on `off`. */
export function liteMode(preference: LitePreference, slow: boolean): LiteMode {
  if (preference === 'on') return { on: true, reason: 'chosen' };
  if (preference === 'auto' && slow) return { on: true, reason: 'slow' };
  return { on: false, reason: null };
}

/**
 * The hint cookie as the page's script writes it (`document.cookie`): a value
 * (`1` slow, `offer` slowish) is kept for a week, `null` clears it. Readable
 * by a script on purpose -- it is a hint about the connection, not a choice,
 * and holds nothing personal.
 */
export function hintCookieString(value: string | null, secure: boolean): string {
  const tail = `; path=/; samesite=lax${secure ? '; secure' : ''}`;
  return value === null
    ? `${SLOW_COOKIE}=; max-age=0${tail}`
    : `${SLOW_COOKIE}=${value}; max-age=${SLOW_COOKIE_MAX_AGE}${tail}`;
}

/** Slow sets the hint for a week, fast clears it. */
export function slowCookieString(slow: boolean, secure: boolean): string {
  return hintCookieString(slow ? SLOW_HINT : null, secure);
}

/**
 * What the slow-connection hint cookie should become, or `null` to leave it
 * (T-2027, finding biz-2026-12-06-02). The hint exists only to serve the
 * `auto` choice: a reader who chose lite mode on or off has said what they
 * want, so no hint is written for them and an old one is cleared -- the
 * cookie notice's "choose on or off in Settings" is then true. Under `auto`:
 * a slow connection is remembered, a slowish one is remembered as an offer
 * until the offer has been made (T-2129), a fast one clears an old hint, and
 * where the browser cannot say nothing changes. Pure.
 */
export function slowCookieUpdate(
  preference: LitePreference,
  seen: ConnectionSpeed | undefined,
  hint: string | undefined,
  secure: boolean,
  offered = false,
): string | null {
  const has = hint === SLOW_HINT || hint === OFFER_HINT;
  if (preference !== 'auto') return has ? hintCookieString(null, secure) : null;
  if (seen === undefined) return null;
  const want = seen === 'slow' ? SLOW_HINT : seen === 'slowish' && !offered ? OFFER_HINT : null;
  if (want !== null) return hintCookieString(want, secure);
  return has ? hintCookieString(null, secure) : null;
}
