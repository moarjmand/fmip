import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import {
  FAILURE_RETENTION_DAYS,
  type FailureCountsReport,
  type JobFailureKind,
} from '@fmip/contracts';
import type { Worker } from 'bullmq';
import { AnswerWindow, type RecentAnswers } from './internal/answer-window';
import { FailureCountsStore } from './internal/failure-counts-store';
import {
  hourOf,
  queueFailures,
  retentionCutoff,
  routeErrors,
  routeKey,
  windowStart,
} from './internal/summarise';

/** How often, at most, a process deletes the buckets past the retention. */
const PRUNE_EVERY_MS = 60 * 60 * 1000;
/** How often the 5xx counted in memory are written to `http_error_count` (T-2071). */
export const HTTP_ERROR_FLUSH_MS = 60 * 1000;
/** At shutdown, how many flushes are tried before what is left is given up. */
export const SHUTDOWN_FLUSH_ROUNDS = 3;
/** At shutdown, how long the flushes may take in all, so a dead database cannot hang it. */
export const SHUTDOWN_FLUSH_MS = 5 * 1000;

interface PendingHttpError {
  hour: Date;
  method: string;
  route: string;
  status: number;
  count: number;
  requestId: string;
  at: Date;
}
/** A stall names no job; the count says so rather than guessing. */
export const UNNAMED_JOB = '*';

/**
 * API errors and job failures, counted (T-803). Public surface:
 *
 * - `recordHttpError`, called from the access log's response hook for every
 *   5xx (`main.ts`), counted under the route template, never the URL. Since
 *   T-2071 it only adds to a batch in memory, written once a minute (one
 *   upsert per hour, route and status) and before every `report`: a storm of
 *   `busy` 503s (D-501) means the pool is exhausted, and a write per answer
 *   would ask it for one more connection each time;
 * - `watch(worker, queue)`, which every BullMQ worker is handed so its
 *   `failed` and `stalled` events are counted;
 * - `report`, behind `GET /admin/health/failures`;
 * - `countAnswer` (every answer, from the same hook) and `recentAnswers`, the
 *   last hour per minute in memory, read by the watchdog's `http_5xx`
 *   (T-2070, D-507).
 *
 * Recording never throws and never delays a response: it is a background
 * upsert, and a failed one is a warning in the log. Only ids are stored -- a
 * request id or a job id -- so the log line can be found; the message, the
 * stack and the request body stay in the log (D-044).
 */
@Injectable()
export class FailureCountsService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('FailureCounts');
  private lastPrune = 0;
  private pending = new Map<string, PendingHttpError>();
  private flushing: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly answers = new AnswerWindow();

  constructor(private readonly store: FailureCountsStore) {}

  recordHttpError(e: {
    method: string;
    route: string | undefined;
    status: number;
    requestId: string;
    at?: Date;
  }): Promise<void> {
    const at = e.at ?? new Date();
    const row = { hour: hourOf(at), method: e.method, route: routeKey(e.route), status: e.status };
    this.add({ ...row, count: 1, requestId: e.requestId, at });
    return Promise.resolve();
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.flush(), HTTP_ERROR_FLUSH_MS);
    this.timer.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    let deadline: NodeJS.Timeout | undefined;
    const outOfTime = new Promise<'timeout'>((resolve) => {
      deadline = setTimeout(() => resolve('timeout'), SHUTDOWN_FLUSH_MS);
      deadline.unref();
    });
    try {
      const outcome = await Promise.race([this.drain(), outOfTime]);
      if (outcome === 'timeout' || this.pending.size > 0) {
        this.log.warn('the 5xx counts were not all written before shutdown', {
          event: 'failure_counts.shutdown_unwritten',
          rows: this.pending.size,
        });
      }
    } finally {
      clearTimeout(deadline);
    }
  }

  /**
   * Flushes until nothing is held (rev-2026-12-11-01): a timer flush in flight
   * took its batch before the 5xx recorded since, so one await of it is not
   * enough. Bounded by `SHUTDOWN_FLUSH_ROUNDS`, since a batch that cannot be
   * written comes back into memory.
   */
  private async drain(): Promise<'drained'> {
    if (this.flushing !== null) await this.flushing;
    for (let round = 0; round < SHUTDOWN_FLUSH_ROUNDS && this.pending.size > 0; round++) {
      await this.flush();
    }
    return 'drained';
  }

  /**
   * Writes the 5xx counted since the last flush, one upsert per row on one
   * connection at a time; never throws. A batch that cannot be written goes
   * back into memory for the next flush, where it adds to what came since.
   */
  flush(): Promise<void> {
    this.flushing ??= this.writePending().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async writePending(): Promise<void> {
    if (this.pending.size === 0) return;
    const batch = [...this.pending.values()];
    this.pending = new Map();
    for (const [i, row] of batch.entries()) {
      try {
        await this.store.addHttpError(row);
      } catch (error: unknown) {
        for (const kept of batch.slice(i)) this.add(kept);
        this.log.warn('the 5xx counts were not written; kept for the next flush', {
          event: 'failure_counts.write_failed',
          kind: 'http',
          rows: batch.length - i,
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
    }
    await this.pruneIfDue(new Date()).catch(() => undefined);
  }

  private add(e: PendingHttpError): void {
    const key = `${e.hour.toISOString()}|${e.method}|${e.route}|${String(e.status)}`;
    const held = this.pending.get(key);
    if (held === undefined) {
      this.pending.set(key, { ...e });
      return;
    }
    held.count += e.count;
    if (e.at >= held.at) {
      held.at = e.at;
      held.requestId = e.requestId;
    }
  }

  /** Every answer's status, counted in memory per minute (T-2070); never throws, never waits. */
  countAnswer(status: number, at: Date = new Date()): void {
    this.answers.count(status, at);
  }

  /** This process's answers and their 5xx over the last `minutes` (at most 60). */
  recentAnswers(minutes: number, now: Date = new Date()): RecentAnswers {
    return this.answers.recent(minutes, now);
  }

  recordJobFailure(e: {
    queue: string;
    job: string | null;
    jobId: string | null;
    kind: JobFailureKind;
    at?: Date;
  }): Promise<void> {
    const at = e.at ?? new Date();
    return this.quietly('job', () =>
      this.store.addJobFailure({
        hour: hourOf(at),
        queue: e.queue,
        job: e.job === null || e.job === '' ? UNNAMED_JOB : e.job,
        kind: e.kind,
        jobId: e.jobId,
        at,
      }),
    );
  }

  /** Counts a worker's failed and stalled jobs under `queue`. */
  watch(worker: Pick<Worker, 'on'>, queue: string): void {
    worker.on('failed', (job) => {
      void this.recordJobFailure({
        queue,
        job: job?.name ?? null,
        jobId: job?.id ?? null,
        kind: 'failed',
      });
    });
    worker.on('stalled', (jobId) => {
      void this.recordJobFailure({ queue, job: null, jobId, kind: 'stalled' });
    });
  }

  async report(hours: number, now: Date = new Date()): Promise<FailureCountsReport> {
    await this.flush();
    await this.pruneIfDue(now);
    const since = windowStart(now, hours);
    const [http, jobs] = await Promise.all([
      this.store.httpErrors(since),
      this.store.jobFailures(since),
    ]);
    return {
      generated_at: now.toISOString(),
      since: since.toISOString(),
      window_hours: hours,
      retention_days: FAILURE_RETENTION_DAYS,
      http_errors: routeErrors(http),
      job_failures: queueFailures(jobs),
    };
  }

  private async quietly(kind: 'job', write: () => Promise<void>): Promise<void> {
    try {
      await write();
      await this.pruneIfDue(new Date());
    } catch (error: unknown) {
      this.log.warn(`a ${kind} failure was not counted`, {
        event: 'failure_counts.write_failed',
        kind,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async pruneIfDue(now: Date): Promise<void> {
    if (now.getTime() - this.lastPrune < PRUNE_EVERY_MS) return;
    this.lastPrune = now.getTime();
    await this.store.prune(retentionCutoff(now));
  }
}
