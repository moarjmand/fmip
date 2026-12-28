import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { CompetitorExpiry } from './internal/expiry';

export const COMPETITOR_QUEUE = 'competitor-pictures';
export const COMPETITOR_JOB = 'expire';
/** Once a day: a picture's end is a day, and the page hides it from that day by itself. */
export const COMPETITOR_SCHEDULE = '20 0 * * *';

/**
 * The BullMQ queue and worker of the pictures' daily end (T-2374, D-620). It
 * runs where the other scheduled jobs run (`INGESTION_SCHEDULE=on`).
 */
@Injectable()
export class CompetitorPicturesScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('CompetitorPictures');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly expiry: CompetitorExpiry,
    private readonly failures: FailureCountsService,
  ) {}

  static enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  async onModuleInit(): Promise<void> {
    if (!CompetitorPicturesScheduler.enabled()) return;
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') {
      this.log.error(
        'INGESTION_SCHEDULE=on but REDIS_URL is not set; old competitor pictures will not be deleted',
        { event: 'competitor_pictures.misconfigured' },
      );
      return;
    }
    const connection = { url, maxRetriesPerRequest: null };
    this.queue = new Queue(COMPETITOR_QUEUE, { connection });
    this.worker = new Worker(COMPETITOR_QUEUE, async () => this.expiry.run(new Date()), {
      connection,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.log.error('the competitor pictures run threw', {
        event: 'competitor_pictures.run_threw',
        job: job?.name ?? null,
        error: error.message,
      });
    });
    this.failures.watch(this.worker, COMPETITOR_QUEUE);
    await this.queue.upsertJobScheduler(
      COMPETITOR_JOB,
      { pattern: COMPETITOR_SCHEDULE, tz: 'UTC' },
      { name: COMPETITOR_JOB, opts: { removeOnComplete: 30, removeOnFail: 30 } },
    );
    this.log.log('competitor pictures end on their day', {
      event: 'competitor_pictures.schedule_on',
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.worker = null;
    this.queue = null;
  }
}
