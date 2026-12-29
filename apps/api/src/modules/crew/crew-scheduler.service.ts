import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { CrewService } from './crew.service';

export const CREW_QUEUE = 'crew';
export const CREW_JOB = 'act-due';
/** Every ten minutes, off the robots', the forecast's and the settlement's minutes. */
export const CREW_SCHEDULE = '7-59/10 * * * *';

/**
 * The crew's queue and worker (T-2461, D-658): one worker, one act at a time.
 * It runs where the other scheduled jobs run (`INGESTION_SCHEDULE=on`), and
 * does nothing until one of the crew is started. A refusal or a fault of the
 * site is what the crew is there to find and fails no job; only a fault of the
 * crew's own does, so the watchdog wakes nobody for the first.
 */
@Injectable()
export class CrewSchedulerService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('Crew');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly crew: CrewService,
    private readonly failures: FailureCountsService,
  ) {}

  static enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  async onModuleInit(): Promise<void> {
    if (!CrewSchedulerService.enabled()) return;
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') {
      this.log.error('INGESTION_SCHEDULE=on but REDIS_URL is not set; the crew will not act', {
        event: 'crew.misconfigured',
      });
      return;
    }
    await this.start(url);
  }

  async start(url: string): Promise<void> {
    const connection = { url, maxRetriesPerRequest: null };
    this.queue = new Queue(CREW_QUEUE, { connection });
    this.worker = new Worker(CREW_QUEUE, async () => this.crew.tick(), {
      connection,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.log.error('crew tick threw', {
        event: 'crew.tick_threw',
        job: job?.name ?? null,
        error: error.message,
      });
    });
    this.failures.watch(this.worker, CREW_QUEUE);
    await this.queue.upsertJobScheduler(
      CREW_JOB,
      { pattern: CREW_SCHEDULE, tz: 'UTC' },
      { name: CREW_JOB, opts: { removeOnComplete: 50, removeOnFail: 50 } },
    );
    this.log.log('crew tick on', { event: 'crew.schedule_on' });
  }

  async onApplicationShutdown(): Promise<void> {
    // The act under way ends; the ones after it wait for the next process.
    this.crew.leaving();
    await this.worker?.close();
    await this.queue?.close();
    this.worker = null;
    this.queue = null;
  }
}
