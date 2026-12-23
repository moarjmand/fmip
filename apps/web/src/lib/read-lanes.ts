/**
 * How many of a page's reads may be with the API at once (T-2227). The API
 * answers every request from seven database connections, and one match page
 * used to send it fourteen reads in the same moment: its queries stood in the
 * pool's queue, and so did every other reader's.
 */
export const PAGE_READ_LANES = 5;

/**
 * How long a read waits for a place before it starts all the same. An API that
 * hangs holds every place until each read's own deadline (`API_TIMEOUT_MS`),
 * and rounds of reads waiting on each other would add those deadlines up.
 */
export const LANE_WAIT_MS = 1_000;

/**
 * A gate for one page's reads: `run(read)` starts the read at once while fewer
 * than `limit` are open, otherwise when an earlier one ends, in the order they
 * were asked for, or after `waitMs`. The answer and the failure are the read's
 * own, so a read that fails gives its place to the next. Ask for the slowest
 * first: the page waits for the last answer, and a slow read started last ends
 * last.
 */
export function readLanes(
  limit: number = PAGE_READ_LANES,
  waitMs: number = LANE_WAIT_MS,
): <T>(read: () => Promise<T>) => Promise<T> {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit ${String(limit)} < 1`);
  let open = 0;
  const waiting: (() => void)[] = [];
  // A place is counted the moment it is given, not when the read wakes up.
  const place = () =>
    new Promise<void>((resolve) => {
      const start = () => {
        clearTimeout(timer);
        open += 1;
        resolve();
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(start), 1);
        start();
      }, waitMs);
      waiting.push(start);
    });
  return async (read) => {
    if (open < limit) open += 1;
    else await place();
    try {
      return await read();
    } finally {
      open -= 1;
      if (open < limit) waiting.shift()?.();
    }
  };
}
