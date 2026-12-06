import type { EventLoopDelay } from '@fmip/contracts';

/**
 * The event loop's delay, a minute at a time (T-2029, readiness item
 * 8f3c10b4). Every member request and fifteen BullMQ workers share one Node
 * event loop in the api container; whether the workers slow the requests is
 * the question behind splitting the api (the architect's 2026-12-06 options,
 * option A: measure first). The figures are read from a histogram the
 * process keeps (`perf_hooks.monitorEventLoopDelay`), in nanoseconds; the
 * figures are the delay beyond the sampling interval.
 */
export interface DelayHistogram {
  percentile(p: number): number;
  readonly max: number;
  readonly count?: number;
  reset(): void;
}

export const WINDOW_SECONDS = 60;
/** The histogram's sampling interval, ms: coarse enough to cost nothing. */
export const RESOLUTION_MS = 20;

/**
 * A sample in ms, less the sampling interval: the histogram times each
 * interval's timer, so an idle loop reads RESOLUTION_MS (about 23 ms measured
 * idle at 20), not 0 (review 2026-12-06, PR #1032). Never below 0.
 */
const ms = (ns: number): number => Math.max(0, Math.round(ns / 1e5 - RESOLUTION_MS * 10) / 10);

/**
 * The window that just closed, read from the histogram, which is then reset
 * for the next. `null` when the histogram holds no sample (it never says 0 for
 * "not measured", rule 3). Pure but for the reset.
 */
export function closeWindow(h: DelayHistogram, now: Date): EventLoopDelay | null {
  const empty = (h.count !== undefined && h.count === 0) || !Number.isFinite(h.max) || h.max <= 0;
  const window: EventLoopDelay | null = empty
    ? null
    : {
        window_seconds: WINDOW_SECONDS,
        p50_ms: ms(h.percentile(50)),
        p99_ms: ms(h.percentile(99)),
        max_ms: ms(h.max),
        measured_at: now.toISOString(),
      };
  h.reset();
  return window;
}
