import { LITE_POLL_MS } from '@/lib/lite';

/**
 * The first poll after a refused stream comes this soon, spread at random so
 * the pages refused in one burst do not all ask again in the same second
 * (T-2045, D-494); the polls after it come every `LITE_POLL_MS`.
 */
export const FALLBACK_FIRST_POLL_MS = { min: 5_000, max: 20_000 } as const;

/**
 * A page that fell back to polling tries the held stream again this long
 * after it was refused, spread by up to a fifth at random (rev-2026-12-07,
 * minor 4): a peak or a deploy's restart passes, and the page should not stay
 * on a minute's delay for the rest of the match. Refused again, it polls again.
 */
export const STREAM_RETRY_MS = 10 * 60_000;

/**
 * Refused polls in a row wait twice as long each time, up to this: a match
 * that is gone (404) or an api that is down is not asked every minute for
 * the page's whole life. EventSource cannot tell a 404 from a 503, so both
 * back off, as does a poll answered `stale` (a match removed since the page
 * was drawn answers `stale` `gone`); one snapshot puts the poll back on its
 * minute.
 */
export const POLL_BACKOFF_MAX_MS = 8 * LITE_POLL_MS;

/** The stream's address asked as a poll: one snapshot, then the server closes. */
export function pollUrl(url: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}poll=1`;
}

/**
 * A live surface's connection to its stream (T-032, T-034), and how lite mode
 * makes fewer live updates (T-1387, D-205).
 *
 * Normally the EventSource stays open: a snapshot on connect, then every
 * change and a heartbeat every 15 s. In lite mode it is a poll instead: the
 * stream's first event is always a full snapshot (D-027), so the source is
 * asked with `poll=1` (the server answers that snapshot and closes, T-2045),
 * closed as soon as the snapshot arrives and opened again `LITE_POLL_MS`
 * later. A reader on a slow connection gets the same complete picture once a
 * minute and holds no connection in between; the freshness line keeps saying
 * when it last checked (rule 4), judged against `LITE_STALE_AFTER_MS`.
 *
 * A refused stream (T-2045, D-494): the API answers 503 when it holds its
 * ceiling of streams, or when it cannot be reached, and an EventSource given
 * any answer other than a 200 stream gives up for good (`CLOSED`) instead of
 * reconnecting. The surface then falls back to the same poll -- a first one
 * after a short random wait, then one a minute -- and `onMode(true)` tells it
 * to judge freshness by the poll's threshold. About `STREAM_RETRY_MS` later
 * the held stream is tried again (`onMode(false)` once it opens); refused, the
 * poll resumes. Refused polls in a row back off to `POLL_BACKOFF_MAX_MS`. A
 * dropped connection (`CONNECTING`) is left to the browser's own reconnect.
 *
 * `attach` adds the surface's own listeners to each new source; this adds the
 * poll's after them, so the snapshot is handled before the source closes.
 * Returns the cleanup for an effect.
 */
export function openLiveSource(
  url: string,
  lite: boolean,
  attach: (source: EventSource) => void,
  onMode?: (polling: boolean) => void,
  random: () => number = Math.random,
): () => void {
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  /** Polling now: always in lite mode, else after a refusal. */
  let polling = lite;
  /** When a fallen-back page tries the held stream again; null in lite mode or while held. */
  let retryStreamAt: number | null = null;
  /** Refused polls in a row. */
  let refusedPolls = 0;

  const schedule = (ms: number): void => {
    if (!stopped && timer === null) timer = setTimeout(open, ms);
  };

  function open(): void {
    timer = null;
    if (!lite && polling && retryStreamAt !== null && Date.now() >= retryStreamAt) {
      polling = false;
      retryStreamAt = null;
    }
    const held = !polling;
    const current = new EventSource(held ? url : pollUrl(url));
    source = current;
    attach(current);
    current.addEventListener('error', () => {
      // Refused or unreachable: the browser will not try again by itself.
      if (current.readyState !== EventSource.CLOSED) return;
      if (source === current) source = null;
      if (held) {
        polling = true;
        retryStreamAt = Date.now() + STREAM_RETRY_MS + Math.floor(random() * (STREAM_RETRY_MS / 5));
        onMode?.(true);
        const { min, max } = FALLBACK_FIRST_POLL_MS;
        schedule(min + Math.floor(random() * (max - min)));
        return;
      }
      refusedPolls += 1;
      schedule(Math.min(LITE_POLL_MS * 2 ** (refusedPolls - 1), POLL_BACKOFF_MAX_MS));
    });
    if (held) {
      // Back on the held stream after a fallback: judged as a stream again.
      if (!lite) current.addEventListener('open', () => onMode?.(false));
      return;
    }
    current.addEventListener('snapshot', () => {
      refusedPolls = 0;
      current.close();
      if (source === current) source = null;
      schedule(LITE_POLL_MS);
    });
    // A poll answered `stale` -- the match is gone, or the read failed -- is a
    // failed poll and backs off like a refused one (rev-2026-12-07-12): the
    // server ends the response, and the browser would otherwise reconnect.
    current.addEventListener('stale', () => {
      current.close();
      if (source === current) source = null;
      refusedPolls += 1;
      schedule(Math.min(LITE_POLL_MS * 2 ** (refusedPolls - 1), POLL_BACKOFF_MAX_MS));
    });
  }

  // A new source (filters, language, lite mode changed) starts as a stream:
  // whatever the previous one fell back to is not carried over.
  onMode?.(false);
  open();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    source?.close();
  };
}
