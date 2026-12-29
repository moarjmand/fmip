import { setTimeout as wait } from 'node:timers/promises';
import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { CrewRemovalService } from './crew-removal.service';
import { CrewService } from './crew.service';

export const CREW_QUEUE = 'crew';
export const CREW_JOB = 'act-due';
export const CREW_REMOVAL_JOB = 'remove';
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
export class CrewSchedulerService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly log = new Logger('Crew');
  private queue: Queue | null = null;
  private worker: Worker | null = null;
  /**
   * How long the server waits for the act under way, in milliseconds; a spec
   * makes it short. What stops after the crew, the open runs of ingestion among
   * it, has the rest of the thirty seconds a release gives (T-1468).
   */
  leaves = 8_000;

  constructor(
    private readonly crew: CrewService,
    private readonly removal: CrewRemovalService,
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
    this.worker = new Worker(CREW_QUEUE, async (job) => this.turn(job.name), {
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

  /**
   * What is left of a removal goes first, at every turn, so that one a restart
   * cut off or a report held goes on by itself; then what is due.
   */
  async turn(job: string): Promise<unknown> {
    let broke: unknown = null;
    const removal = await this.removal.run().catch((error: unknown) => {
      broke = error;
      return null;
    });
    if (job === CREW_REMOVAL_JOB) {
      if (broke !== null) throw broke;
      return { removal };
    }
    await this.removal.forget();
    const acts = await this.crew.tick();
    if (broke !== null) throw broke;
    return { removal, ...acts };
  }

  /** Asks for a removal now and not at the next turn; where no jobs run, it waits for one that does. */
  async soon(): Promise<void> {
    await this.queue?.add(CREW_REMOVAL_JOB, {}, { removeOnComplete: 50, removeOnFail: 50 });
  }

  /**
   * Before the server closes and not after it: an act asks the site over HTTP,
   * and one cut off here would be written down as a fault of the crew's own.
   */
  async beforeApplicationShutdown(): Promise<void> {
    // The act under way ends; the ones after it wait for the next process.
    this.crew.leaving();
    this.removal.leaving();
    const { worker, queue } = this;
    this.worker = null;
    this.queue = null;
    const over = (async () => {
      await worker?.close();
      await queue?.close();
      return true;
    })().catch((error: unknown) => {
      this.log.warn(`the crew's queue did not close: ${String(error)}`, { event: 'crew.unclosed' });
      return true;
    });
    if (await Promise.race([over, wait(this.leaves, false, { ref: false })])) return;
    this.crew.dropped();
    this.log.warn('an act of the crew was cut off by the stop', { event: 'crew.cut_off' });
  }
}
