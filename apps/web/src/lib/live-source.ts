import { LITE_POLL_MS } from '@/lib/lite';

/**
 * The first poll after a refused stream comes this soon, spread at random so
 * the pages refused in one burst do not all ask again in the same second
 * (T-2045, D-494); the polls after it come every `LITE_POLL_MS`.
 */
export const FALLBACK_FIRST_POLL_MS = { min: 5_000, max: 20_000 } as const;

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
 * after a short random wait, then one a minute -- for the rest of the page's
 * life, and `onPolling` tells it so that it judges freshness by the poll's
 * threshold. A dropped connection (`CONNECTING`) is left to the browser's own
 * reconnect, as before.
 *
 * `attach` adds the surface's own listeners to each new source; this adds the
 * poll's after them, so the snapshot is handled before the source closes.
 * Returns the cleanup for an effect.
 */
export function openLiveSource(
  url: string,
  lite: boolean,
  attach: (source: EventSource) => void,
  onPolling?: () => void,
  random: () => number = Math.random,
): () => void {
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let polling = lite;

  const schedule = (ms: number): void => {
    if (!stopped && timer === null) timer = setTimeout(open, ms);
  };

  function open(): void {
    timer = null;
    const current = new EventSource(polling ? pollUrl(url) : url);
    source = current;
    attach(current);
    current.addEventListener('error', () => {
      // Refused or unreachable: the browser will not try again by itself.
      if (current.readyState !== EventSource.CLOSED) return;
      if (source === current) source = null;
      if (!polling) {
        polling = true;
        onPolling?.();
        const { min, max } = FALLBACK_FIRST_POLL_MS;
        schedule(min + Math.floor(random() * (max - min)));
        return;
      }
      schedule(LITE_POLL_MS);
    });
    if (!polling) return;
    current.addEventListener('snapshot', () => {
      current.close();
      if (source === current) source = null;
      schedule(LITE_POLL_MS);
    });
  }

  open();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    source?.close();
  };
}
