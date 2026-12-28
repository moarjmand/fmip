import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { RobotsService } from './robots.service';

export const ROBOTS_QUEUE = 'robots';
export const ROBOTS_JOB = 'answer-due';
/** Every ten minutes, off the forecast's and the settlement's minutes. */
export const ROBOTS_SCHEDULE = '4-59/10 * * * *';

/**
 * The robots' queue and worker (T-2361, D-610). It runs where the other
 * scheduled jobs run (`INGESTION_SCHEDULE=on`), and does nothing until some
 * robot is started, by `packages/db/scripts/robot.mjs --start`.
 */
@Injectable()
export class RobotsSchedulerService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('Robots');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly robots: RobotsService,
    private readonly failures: FailureCountsService,
  ) {}

  static enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  async onModuleInit(): Promise<void> {
    if (!RobotsSchedulerService.enabled()) return;
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') {
      this.log.error('INGESTION_SCHEDULE=on but REDIS_URL is not set; the robots will not answer', {
        event: 'robots.misconfigured',
      });
      return;
    }
    await this.start(url);
  }

  async start(url: string): Promise<void> {
    const connection = { url, maxRetriesPerRequest: null };
    this.queue = new Queue(ROBOTS_QUEUE, { connection });
    this.worker = new Worker(ROBOTS_QUEUE, async () => this.robots.tick(), {
      connection,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.log.error('robots tick threw', {
        event: 'robots.tick_threw',
        job: job?.name ?? null,
        error: error.message,
      });
    });
    this.failures.watch(this.worker, ROBOTS_QUEUE);
    await this.queue.upsertJobScheduler(
      ROBOTS_JOB,
      { pattern: ROBOTS_SCHEDULE, tz: 'UTC' },
      { name: ROBOTS_JOB, opts: { removeOnComplete: 50, removeOnFail: 50 } },
    );
    this.log.log('robots tick on', { event: 'robots.schedule_on' });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.worker = null;
    this.queue = null;
  }
}
