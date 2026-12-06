import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { EventLoopDelay, HealthReport } from '@fmip/contracts';
import { RESOLUTION_MS, WINDOW_SECONDS, closeWindow } from './internal/event-loop';

/**
 * Liveness only: it answers "this process is running and can serve HTTP".
 *
 * It deliberately reports nothing about Postgres or Redis. No client for either
 * exists yet, and a health endpoint that implied it had checked a dependency it
 * had not would be exactly the kind of invented value rule 3 forbids. Readiness
 * arrives with the database client in T-008.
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
 */
@Injectable()
export class HealthService implements OnModuleInit, OnModuleDestroy {
  private readonly startedAt = new Date();
  private readonly logger = new Logger('HealthService');
  private histogram: ReturnType<typeof monitorEventLoopDelay> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastWindow: EventLoopDelay | null = null;

  onModuleInit(): void {
    this.histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
    this.histogram.enable();
    this.timer = setInterval(() => this.closeMinute(), WINDOW_SECONDS * 1000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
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
    };
  }
}
