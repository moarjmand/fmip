'use client';

import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  type ConnectionHints,
  type ConnectionSpeed,
  LITE_OFFER_COOKIE,
  type LitePreference,
  type LiteReason,
  SLOW_COOKIE,
  connectionSpeed,
  cookieValue,
  liteMode,
  liteOfferedCookieString,
  slowCookieUpdate,
} from '@/lib/lite';

/**
 * Lite mode on the client (T-1387, D-205).
 *
 * The server already rendered the page lite or not (`data-lite` on <html>,
 * from the choice, `Save-Data` and the hint cookie: `readLite`), and this
 * keeps exactly that, so hydration matches. Then it asks what only a script
 * can: the Network Information API. On `auto`, a slow connection is written
 * to the hint cookie, so the next page is lite from the server's first byte;
 * a fast one clears the hint. Either way this page stays as it was rendered
 * (T-1470, D-247): by the time a script can ask, the HTML has already asked
 * for its images and fonts, so turning lite mode on here saved little and
 * moved the whole page under the reader -- the banner pushed in, the fonts
 * and lists redrawn.
 *
 * A slowish connection (a `3g` that is not really slow, T-2129) is written to
 * the hint as an offer instead: the next page carries the banner's "Turn on
 * Lite mode?" (drawn by the server, so nothing moves), and drawing it marks
 * the offer as made in this browser, so it is made once.
 *
 * `useLite()` is the mode for any client component; `Pictured` is how a
 * server component draws an image only when lite mode is off.
 */

export interface LiteValue {
  on: boolean;
  reason: LiteReason | null;
  preference: LitePreference;
  /** Offer lite mode in the banner (T-2129): a slowish connection, never offered before. */
  offer: boolean;
  /** The reader said "Not now": hide the offer on this page (it is already marked as made). */
  dismissOffer: () => void;
}

const LiteContext = createContext<LiteValue>({
  on: false,
  reason: null,
  preference: 'auto',
  offer: false,
  dismissOffer: () => {},
});

/** Lite mode as this page is drawn now. Off outside a `LiteProvider` (a spec, an error page). */
export function useLite(): LiteValue {
  return useContext(LiteContext);
}

type NetworkInformationLike = ConnectionHints & Partial<EventTarget>;

function connection(): NetworkInformationLike | undefined {
  return (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
}

function subscribe(onChange: () => void): () => void {
  const source = connection();
  source?.addEventListener?.('change', onChange);
  return () => source?.removeEventListener?.('change', onChange);
}

/** `undefined` where the browser cannot say, and always on the server. */
const browserSpeed = (): ConnectionSpeed | undefined => connectionSpeed(connection());
const serverSpeed = (): ConnectionSpeed | undefined => undefined;

export function LiteProvider({
  preference,
  slow,
  offer = false,
  children,
}: {
  /** The reader's choice, from the cookie. */
  preference: LitePreference;
  /** What the server could already tell: `Save-Data`, or the hint an earlier page left. */
  slow: boolean;
  /** Whether the server drew the offer (T-2129): `readLite`'s `offer`. */
  offer?: boolean;
  children: ReactNode;
}) {
  const seen = useSyncExternalStore(subscribe, browserSpeed, serverSpeed);
  const [dismissed, setDismissed] = useState(false);
  // What the server rendered, and only that: `seen` is for the next page.
  const { on, reason } = liteMode(preference, slow);

  // The next page's render: under `auto` a slow connection is remembered for
  // the server and a fast one clears an old hint; a reader's own on or off
  // writes no hint and clears an old one (T-2027). A slowish one asks for the
  // offer until it has been made; drawing the offer marks it made (T-2129).
  useEffect(() => {
    const secure = window.location.protocol === 'https:';
    if (offer) document.cookie = liteOfferedCookieString(secure);
    const update = slowCookieUpdate(
      preference,
      seen,
      cookieValue(document.cookie, SLOW_COOKIE),
      secure,
      offer || cookieValue(document.cookie, LITE_OFFER_COOKIE) !== undefined,
    );
    if (update !== null) document.cookie = update;
  }, [preference, seen, offer]);

  // The fonts and the compact lists follow <html>; kept in step with what the
  // server renders after the reader's own switch (`setLiteAction`).
  useEffect(() => {
    document.documentElement.dataset.lite = on ? 'on' : 'off';
  }, [on]);

  const value = useMemo(
    () => ({
      on,
      reason,
      preference,
      offer: offer && !on && !dismissed,
      dismissOffer: () => setDismissed(true),
    }),
    [on, reason, preference, offer, dismissed],
  );
  return <LiteContext value={value}>{children}</LiteContext>;
}

/**
 * An image only outside lite mode: in lite mode no `<img>` is rendered at all
 * (so nothing is fetched), and `fallback` -- a lettered mark, or nothing --
 * stands in its place. The image itself is rendered by the caller, server or
 * client, and handed in as `children`.
 */
export function Pictured({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return useLite().on ? fallback : children;
}
