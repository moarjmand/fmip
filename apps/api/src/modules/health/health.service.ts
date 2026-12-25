import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { DatabasePoolLoad, EventLoopDelay, HealthReport } from '@fmip/contracts';
import { PG_JOBS_POOL, PG_REQUEST_POOL } from '../../database/database.module';
import { LONG_WAIT_MS, waitsOf } from '../../database/pool-waits';
import { takeReadCacheCounts } from '../../observability/read-cache';
import { RESOLUTION_MS, WINDOW_SECONDS, closeWindow } from './internal/event-loop';
import { POOL_SAMPLE_SECONDS, PoolSampler, type PoolCounts } from './internal/pool-load';

/** One of the two pools (T-2077), its sampler and its last closed minute. */
interface PoolWatch {
  readonly name: 'requests' | 'jobs';
  readonly pool: PoolCounts;
  readonly sampler: PoolSampler;
  last: DatabasePoolLoad | null;
}

/**
 * Liveness only: it answers "this process is running and can serve HTTP".
 *
 * It does not check Postgres or Redis: a health endpoint that implied it had
 * checked a dependency it had not would be exactly the kind of invented value
 * rule 3 forbids. The pool load below (T-2042) is the pool's own counters, a
 * measure of waiting, not a check that the database answers.
 *
 * The response shape lives in `@fmip/contracts`, not here: it is the API's
 * contract with the web app, and both sides must break together when it moves.
 *
 * The clock is read directly rather than injected: Nest resolves constructor
 * parameters from their types, and a `Date` parameter makes it look for a `Date`
 * provider. Tests control time with fake timers instead.
 *
 * T-2029: it also carries the event loop's delay over the last closed minute
 * (p50, p99, max) and logs it once a minute as `process.event_loop`, so a
 * decision on splitting the api (readiness item 8f3c10b4) rests on a figure.
 * The measure never changes `status`: a slow minute is not a dead process,
 * and the Docker healthcheck must not restart the api for one.
 *
 * T-2042: the same minute of the database pool (connections in use, queries
 * waiting for one), read once a second and logged as `database.pool`
 * (readiness item 01b30b20). Reading the pool's counters opens nothing.
 * T-2077 (D-508): for each of the two pools, `db_pool` the request pool and
 * `db_jobs_pool` the jobs pool, one `database.pool` line each with `pool`
 * `requests` or `jobs`.
 *
 * T-2265: with each pool's minute the waits that ended in it, timed; and when
 * the longest reached `LONG_WAIT_MS`, a `database.pool_wait` line with what
 * held the connections during it (never in `/health`, which is public).
 *
 * T-2065 (D-503): the read caches' counts over the same minute (hits,
 * requests that joined a running read, misses, entries and bytes held),
 * logged as `read_cache`, so ops can read the hit share. Not in `/health`:
 * that shape is a contract with the web, and a log line needs no change there.
 */
@Injectable()
export class HealthService implements OnModuleInit, OnModuleDestroy {
  private readonly startedAt = new Date();
  private readonly logger = new Logger('HealthService');
  private histogram: ReturnType<typeof monitorEventLoopDelay> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastWindow: EventLoopDelay | null = null;
  private poolTimer: ReturnType<typeof setInterval> | null = null;
  private readonly pools: readonly PoolWatch[];

  constructor(
    @Optional() @Inject(PG_REQUEST_POOL) requests?: PoolCounts,
    @Optional() @Inject(PG_JOBS_POOL) jobs?: PoolCounts,
  ) {
    const watch = (name: PoolWatch['name'], pool?: PoolCounts): PoolWatch[] =>
      pool === undefined ? [] : [{ name, pool, sampler: new PoolSampler(), last: null }];
    this.pools = [...watch('requests', requests), ...watch('jobs', jobs)];
  }

  onModuleInit(): void {
    this.histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
    this.histogram.enable();
    this.timer = setInterval(() => this.closeMinute(), WINDOW_SECONDS * 1000);
    this.timer.unref?.();
    if (this.pools.length > 0) {
      this.poolTimer = setInterval(() => {
        for (const watch of this.pools) watch.sampler.sample(watch.pool);
      }, POOL_SAMPLE_SECONDS * 1000);
      this.poolTimer.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    if (this.poolTimer !== null) clearInterval(this.poolTimer);
    this.poolTimer = null;
    this.histogram?.disable();
    this.timer = null;
    this.histogram = null;
  }

  /** Closes the minute: keeps its figures for `/health` and logs one line. */
  closeMinute(now = new Date()): void {
    if (this.histogram === null) return;
    this.lastWindow = closeWindow(this.histogram, now);
    if (this.lastWindow !== null) {
      this.logger.log('event loop delay', { event: 'process.event_loop', ...this.lastWindow });
    }
    for (const watch of this.pools) {
      const counts = watch.sampler.close(watch.pool, WINDOW_SECONDS, now);
      const waited = waitsOf(watch.pool)?.take();
      watch.last =
        counts === null
          ? null
          : {
              ...counts,
              waits: waited?.waits ?? null,
              wait_total_ms: waited?.wait_total_ms ?? null,
              wait_longest_ms: waited?.wait_longest_ms ?? null,
            };
      if (watch.last !== null) {
        this.logger.log('database pool', {
          event: 'database.pool',
          pool: watch.name,
          ...watch.last,
        });
      }
      if (waited !== undefined && (waited.wait_longest_ms ?? 0) >= LONG_WAIT_MS) {
        this.logger.warn('a long wait for a database connection', {
          event: 'database.pool_wait',
          pool: watch.name,
          ...waited,
          measured_at: now.toISOString(),
        });
      }
    }
    const caches = takeReadCacheCounts();
    if (Object.keys(caches).length > 0) {
      this.logger.log('read cache', { event: 'read_cache', ...caches });
    }
  }

  private lastOf(name: PoolWatch['name']): DatabasePoolLoad | null {
    return this.pools.find((watch) => watch.name === name)?.last ?? null;
  }

  report(): HealthReport {
    const now = new Date();

    return {
      status: 'ok',
      service: 'api',
      uptime_seconds: (now.getTime() - this.startedAt.getTime()) / 1000,
      started_at: this.startedAt.toISOString(),
      checked_at: now.toISOString(),
      event_loop: this.lastWindow,
      db_pool: this.lastOf('requests'),
      db_jobs_pool: this.lastOf('jobs'),
    };
  }
}
