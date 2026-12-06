import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { DataQualityService } from './data-quality.service';

export const DATA_QUALITY_QUEUE = 'data-quality';
/** The recent sweep's job (T-2025, D-492); the name D-097's one sweep had. */
export const DATA_QUALITY_JOB = 'sweep';
/** The full sweep's job (T-2025, D-492). */
export const DATA_QUALITY_FULL_JOB = 'sweep-full';
/**
 * The recent sweep every five minutes, in UTC (D-097, D-492): the live job
 * writes every minute, and a contradiction in a live match should reach the
 * watchdog within a few of them.
 */
export const DATA_QUALITY_SCHEDULE = '*/5 * * * *';
/**
 * The full sweep over every stored fixture hourly at :17 UTC (D-492): away
 * from the post-match runs at :00 and :30 and the :29-:32 peak. Over the whole
 * history it costs about 21 s of database time; every five minutes it was
 * most of the database's work during matches.
 */
export const DATA_QUALITY_FULL_SCHEDULE = '17 * * * *';

/** Both job schedulers on the one `data-quality` queue. */
export const DATA_QUALITY_SCHEDULERS: readonly { name: string; pattern: string }[] = [
  { name: DATA_QUALITY_JOB, pattern: DATA_QUALITY_SCHEDULE },
  { name: DATA_QUALITY_FULL_JOB, pattern: DATA_QUALITY_FULL_SCHEDULE },
];

/**
 * The data-quality sweep's BullMQ queue and worker (T-820). It runs where the
 * ingestion schedule runs (`INGESTION_SCHEDULE=on`), like the watchdog: the
 * process that writes the feed is the one that checks it, and a test or a
 * second API process does neither. One worker at `concurrency: 1` takes both
 * jobs, so the recent and the full sweep never overlap (T-2025, D-492).
 */
@Injectable()
export class DataQualitySchedulerService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('DataQuality');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly dataQuality: DataQualityService,
    private readonly failures: FailureCountsService,
  ) {}

  static enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  async onModuleInit(): Promise<void> {
    if (!DataQualitySchedulerService.enabled()) return;
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') {
      this.log.error(
        'INGESTION_SCHEDULE=on but REDIS_URL is not set; the data-quality checks will not run',
        { event: 'data_quality.misconfigured' },
      );
      return;
    }
    await this.start(url);
  }

  /** Starts the queue and the worker; `queueName` and `schedule: false` are for the queue test. */
  async start(
    url: string,
    options: { queueName?: string; schedule?: boolean } = {},
  ): Promise<Queue> {
    const connection = { url, maxRetriesPerRequest: null };
    const name = options.queueName ?? DATA_QUALITY_QUEUE;
    this.queue = new Queue(name, { connection });
    this.worker = new Worker(name, async (job) => this.process(job.name), {
      connection,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.log.error('data-quality sweep threw', {
        event: 'data_quality.sweep_threw',
        job: job?.name ?? null,
        error: error.message,
      });
    });
    this.failures.watch(this.worker, name);
    if (options.schedule !== false) {
      for (const scheduler of DATA_QUALITY_SCHEDULERS) {
        await this.queue.upsertJobScheduler(
          scheduler.name,
          { pattern: scheduler.pattern, tz: 'UTC' },
          { name: scheduler.name, opts: { removeOnComplete: 50, removeOnFail: 50 } },
        );
      }
      this.log.log('data-quality checks on', { event: 'data_quality.schedule_on' });
    }
    return this.queue;
  }

  /**
   * One job by its name: `sweep-full` is the full sweep, anything else the
   * recent one. Public for the spec.
   */
  process(jobName: string, now: Date = new Date()): Promise<unknown> {
    return jobName === DATA_QUALITY_FULL_JOB
      ? this.dataQuality.sweep(now)
      : this.dataQuality.sweepRecent(now);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.worker = null;
    this.queue = null;
  }
}
