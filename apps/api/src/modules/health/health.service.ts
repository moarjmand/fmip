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
import { PG_POOL } from '../../database/database.module';
import { takeReadCacheCounts } from '../../observability/read-cache';
import { RESOLUTION_MS, WINDOW_SECONDS, closeWindow } from './internal/event-loop';
import { POOL_SAMPLE_SECONDS, PoolSampler, type PoolCounts } from './internal/pool-load';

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
  private readonly poolSampler = new PoolSampler();
  private lastPool: DatabasePoolLoad | null = null;

  constructor(@Optional() @Inject(PG_POOL) private readonly pool?: PoolCounts) {}

  onModuleInit(): void {
    this.histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
    this.histogram.enable();
    this.timer = setInterval(() => this.closeMinute(), WINDOW_SECONDS * 1000);
    this.timer.unref?.();
    if (this.pool !== undefined) {
      const pool = this.pool;
      this.poolTimer = setInterval(() => this.poolSampler.sample(pool), POOL_SAMPLE_SECONDS * 1000);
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
    if (this.pool !== undefined) {
      this.lastPool = this.poolSampler.close(this.pool, WINDOW_SECONDS, now);
      if (this.lastPool !== null) {
        this.logger.log('database pool', { event: 'database.pool', ...this.lastPool });
      }
    }
    const caches = takeReadCacheCounts();
    if (Object.keys(caches).length > 0) {
      this.logger.log('read cache', { event: 'read_cache', ...caches });
    }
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
      db_pool: this.lastPool,
    };
  }
}
