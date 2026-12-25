import type { DatabasePoolLoad } from '@fmip/contracts';
import type { PoolWaitFigures } from '../../../database/pool-waits';

/**
 * The database pool's load, a minute at a time (T-2042, readiness item
 * 01b30b20). Since T-2077 (D-508) the api has two `pg` pools, requests and
 * jobs, and one sampler reads each; a query that finds every connection busy waits for one, and that wait
 * is invisible in Postgres's own slow-query log. The pool's counts are read
 * once a second and the minute's peaks kept, so the load test and the
 * decision on splitting the api rest on a figure.
 */
export interface PoolCounts {
  readonly totalCount: number;
  readonly idleCount: number;
  readonly waitingCount: number;
  readonly options?: { readonly max?: number };
}

/** The counts read once a second; the timed waits (T-2265) are the pool's own, `pool-waits.ts`. */
export type PoolCountsLoad = Omit<DatabasePoolLoad, keyof PoolWaitFigures>;

/** Seconds between two reads of the pool. */
export const POOL_SAMPLE_SECONDS = 1;

export class PoolSampler {
  private samples = 0;
  private waitingSamples = 0;
  private waitingMax = 0;
  private inUseMax = 0;

  /** One read of the pool's counts. */
  sample(pool: PoolCounts): void {
    this.samples += 1;
    const waiting = Math.max(0, pool.waitingCount);
    if (waiting > 0) this.waitingSamples += 1;
    this.waitingMax = Math.max(this.waitingMax, waiting);
    this.inUseMax = Math.max(this.inUseMax, Math.max(0, pool.totalCount - pool.idleCount));
  }

  /**
   * The window that just closed, and a fresh one begun. `null` when nothing
   * was read (never 0 for "not measured", rule 3). `size` is the pool's
   * configured ceiling, `null` when the pool does not say.
   */
  close(pool: PoolCounts, windowSeconds: number, now: Date): PoolCountsLoad | null {
    const window: PoolCountsLoad | null =
      this.samples === 0
        ? null
        : {
            window_seconds: windowSeconds,
            size: typeof pool.options?.max === 'number' ? pool.options.max : null,
            in_use_max: this.inUseMax,
            waiting_max: this.waitingMax,
            waiting_samples: this.waitingSamples,
            samples: this.samples,
            measured_at: now.toISOString(),
          };
    this.samples = 0;
    this.waitingSamples = 0;
    this.waitingMax = 0;
    this.inUseMax = 0;
    return window;
  }
}
