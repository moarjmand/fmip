import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { PracticeForecasts } from './practice-forecasts.service';
import { PracticeVerdicts } from './practice-verdicts.service';

export const PRACTICE_QUEUE = 'practice';
export const PRACTICE_JOB = 'forecasts';
/**
 * Every five minutes, off the full ones the other jobs run on. The numbers of
 * a day's matches are made from 23:40 UTC, and its first may begin at 00:00.
 */
export const PRACTICE_SCHEDULE = '2-59/5 * * * *';

/**
 * The frozen settings' BullMQ queue and worker (T-2508, D-662). It runs where
 * the other scheduled jobs run (`INGESTION_SCHEDULE=on`), so a test or a
 * second API process writes nothing; one forecast a setting and a match is the
 * database's own rule, whoever runs.
 */
@Injectable()
export class PracticeScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('Practice');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly forecasts: PracticeForecasts,
    private readonly verdicts: PracticeVerdicts,
    private readonly failures: FailureCountsService,
  ) {}

  static enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  async onModuleInit(): Promise<void> {
    if (!PracticeScheduler.enabled()) return;
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') {
      this.log.error(
        'INGESTION_SCHEDULE=on but REDIS_URL is not set; frozen settings will have no forecast',
        { event: 'practice.misconfigured' },
      );
      return;
    }
    const connection = { url, maxRetriesPerRequest: null };
    this.queue = new Queue(PRACTICE_QUEUE, { connection });
    this.worker = new Worker(PRACTICE_QUEUE, () => this.work(), {
      connection,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.log.error('practice forecasts threw', {
        event: 'practice.run_threw',
        job: job?.name ?? null,
        error: error.message,
      });
    });
    this.failures.watch(this.worker, PRACTICE_QUEUE);
    await this.queue.upsertJobScheduler(
      PRACTICE_JOB,
      { pattern: PRACTICE_SCHEDULE, tz: 'UTC' },
      { name: PRACTICE_JOB, opts: { removeOnComplete: 20, removeOnFail: 50 } },
    );
    this.log.log('practice forecasts on', { event: 'practice.schedule_on' });
  }

  /** The forecasts first: they have a kick-off to meet, and a verdict has none. Neither holds up the other. */
  async work(): Promise<void> {
    const ends = [
      await settled(() => this.forecasts.run()),
      await settled(() => this.verdicts.run()),
    ].filter((end) => end !== null);
    if (ends.length > 0) throw new AggregateError(ends, ends.map(String).join('; '));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.worker = null;
    this.queue = null;
  }
}

const settled = async (work: () => Promise<unknown>): Promise<Error | null> => {
  try {
    await work();
    return null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
};
