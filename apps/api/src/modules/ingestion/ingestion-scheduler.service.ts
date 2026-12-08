import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions, type JobSchedulerTemplateOptions } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { ForecastTriggersService } from '../forecast/forecast-triggers.service';
import { IngestionJobsService } from './ingestion-jobs.service';
import { INGEST_JOBS, type IngestJob } from './internal/sources';

export const INGESTION_QUEUE = 'ingestion';

/**
 * The live tick's own queue and worker (T-2018, D-486). On the shared queue,
 * one worker ran every job in turn, and the live tick waited behind the
 * post-match run -- up to 298 s on 2026-12-04 (ops-2026-12-04-01). A BullMQ
 * priority would only order the jobs waiting, not stop one already running,
 * so the live job gets a worker nothing else uses, still one at a time.
 */
export const INGESTION_LIVE_QUEUE = 'ingestion-live';

/** The jobs on the live queue; every other ingestion job stays on `ingestion`. */
export const LIVE_QUEUE_JOBS: readonly IngestJob[] = ['live'];

/** The queue a job's scheduler belongs to. */
export function queueOf(job: IngestJob): string {
  return LIVE_QUEUE_JOBS.includes(job) ? INGESTION_LIVE_QUEUE : INGESTION_QUEUE;
}

/**
 * Producing the forecast versions that are due (T-120).
 *
 * Its own tick rather than a sixth ingestion job, because producing a forecast
 * is not ingestion: it asks the model about what we already hold, and it must
 * not appear in `ingest_run`, which records what a provider was asked for.
 * Every five minutes, because the thing it waits for — a confirmed line-up —
 * arrives about an hour before kick-off and is worth having promptly.
 */
export const FORECAST_JOB = 'forecast-versions';
export const FORECAST_SCHEDULE = '*/5 * * * *';

/**
 * How often each job runs, as a cron expression in UTC.
 *
 * The live job is the only frequent one, and 60 seconds is chosen against what
 * the free spine actually delivers: football-data.org refreshed an in-play
 * match roughly every minute in the 2026-09-12 measurement
 * (`docs/05-data-providers.md`), so polling faster would spend requests to
 * learn nothing. Lineups run every five minutes because an announcement lands
 * about an hour before kick-off and is worth having quickly; the schedule and
 * the post-match sweep are hourly and half-hourly, which is as often as their
 * data changes.
 */
export const SCHEDULE: Record<IngestJob, string> = {
  fixtures: '7 * * * *',
  live: '* * * * *',
  lineups: '*/5 * * * *',
  standings: '23 * * * *',
  post_match: '*/30 * * * *',
  // Daily, in the quiet early hours: each run asks at most the day's cap of
  // squads, each club at most once a month (T-1324).
  squads: '41 3 * * *',
  // Every ten minutes, off the other jobs' minutes: each run asks at most
  // `INGESTION_PEOPLE_NAMES_BATCH` profiles for names (T-1398), then
  // `INGESTION_PEOPLE_BIOS_BATCH` for bios (T-1428), for at most 30 seconds in
  // all; the live tick has its own worker since T-2018. Idle, and cheap, once
  // every person has been asked about.
  people_names: '4,14,24,34,44,54 * * * *',
  // Every ten minutes, on minutes no other job holds: each run asks at most
  // `INGESTION_KIT_COLOURS_BATCH` matches for at most 30 seconds (T-1417).
  // Idle once every past match's shirts have been asked for.
  kit_colours: '9,19,29,39,49,59 * * * *',
  // Every ten minutes, on minutes no other job holds: each run asks at most
  // `INGESTION_PLAYER_SEASONS_BATCH` players' seasons or careers for at most
  // 30 seconds (T-1431). Mostly idle between match days once backfilled.
  player_seasons: '6,16,26,36,46,56 * * * *',
  // Every ten minutes, on minutes no other job holds: each run asks at most
  // `INGESTION_TEAM_SEASONS_BATCH` teams' seasons for at most 30 seconds
  // (T-1437). Past seasons once, current ones weekly and after a match day.
  team_seasons: '2,12,22,32,42,52 * * * *',
  // Hourly, on a minute no other job holds: each run asks at most
  // `INGESTION_COACHES_BATCH` teams' coaches for at most 30 seconds (T-1439),
  // each team about once a month and after a line-up names a new coach.
  coaches: '52 * * * *',
  // Every ten minutes, on minutes no other job holds: each run asks at most
  // `INGESTION_TRANSFERS_BATCH` clubs' or players' transfers for at most 30
  // seconds (T-1440). Mostly idle once each is answered: weekly in a
  // transfer window, monthly otherwise.
  transfers: '8,18,28,38,48,58 * * * *',
};

/** Job schedulers are keyed by id, so re-registering one replaces it. */
const TEMPLATE_OPTIONS: JobSchedulerTemplateOptions = {
  removeOnComplete: 50,
  removeOnFail: 50,
};

function connection(url: string): ConnectionOptions {
  return { url, maxRetriesPerRequest: null };
}

/**
 * The BullMQ queues and workers that run the ingestion jobs on a schedule
 * (T-026): the live job on `ingestion-live`, everything else on `ingestion`,
 * each one job at a time (T-2018, D-486).
 *
 * Off by default. `INGESTION_SCHEDULE=on` is what starts it, so a test, a CI
 * run, a migration container and a second API process do not all poll a
 * provider at once — on the free plans of D-049 a duplicate poller is not a
 * performance problem, it is the daily quota gone by lunchtime. The one process
 * that should poll sets the variable; everything else answers HTTP.
 *
 * Two ticks of the same job cannot overlap: `ingest_run` has a partial unique
 * index on `(provider, job) WHERE status = 'running'`, so the second `start()`
 * raises a unique violation. That is caught here and logged as a skipped tick
 * rather than a failure, because it is the lock working, not the job breaking.
 */
@Injectable()
export class IngestionSchedulerService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('Ingestion');
  private queue: Queue | null = null;
  private worker: Worker | null = null;
  private liveQueue: Queue | null = null;
  private liveWorker: Worker | null = null;

  constructor(
    private readonly jobs: IngestionJobsService,
    private readonly forecasts: ForecastTriggersService,
    private readonly failures: FailureCountsService,
  ) {}

  /** Whether this process schedules. Read once; changing it needs a restart. */
  static enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  async onModuleInit(): Promise<void> {
    if (!IngestionSchedulerService.enabled()) {
      this.log.log('ingestion schedule off', { event: 'ingest.schedule_off' });
      return;
    }
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') {
      this.log.error('INGESTION_SCHEDULE=on but REDIS_URL is not set; no job will run', {
        event: 'ingest.schedule_misconfigured',
      });
      return;
    }
    await this.start(url);
  }

  /** Starts the queues and the workers. Separate from `onModuleInit` so a test can drive it. */
  async start(url: string): Promise<void> {
    const conn = connection(url);
    this.queue = new Queue(INGESTION_QUEUE, { connection: conn });
    this.liveQueue = new Queue(INGESTION_LIVE_QUEUE, { connection: conn });
    this.worker = this.startWorker(INGESTION_QUEUE, conn);
    this.liveWorker = this.startWorker(INGESTION_LIVE_QUEUE, conn);

    for (const name of INGEST_JOBS) {
      const queue = queueOf(name) === INGESTION_LIVE_QUEUE ? this.liveQueue : this.queue;
      await queue.upsertJobScheduler(
        name,
        { pattern: SCHEDULE[name], tz: 'UTC' },
        { name, opts: TEMPLATE_OPTIONS },
      );
    }
    // Before T-2018 the live scheduler sat on the shared queue, and Redis keeps
    // a scheduler until it is removed: left there, a second live tick a minute
    // would still queue behind the post-match run.
    for (const name of LIVE_QUEUE_JOBS) await this.queue.removeJobScheduler(name);
    await this.queue.upsertJobScheduler(
      FORECAST_JOB,
      { pattern: FORECAST_SCHEDULE, tz: 'UTC' },
      { name: FORECAST_JOB, opts: TEMPLATE_OPTIONS },
    );
    this.log.log('ingestion schedule on', {
      event: 'ingest.schedule_on',
      jobs: INGEST_JOBS.length + 1,
    });
  }

  /** One worker, one job at a time, its failures logged and counted (T-803). */
  private startWorker(queue: string, conn: ConnectionOptions): Worker {
    const worker = new Worker(queue, async (job) => this.dispatch(job.name), {
      connection: conn,
      concurrency: 1,
    });
    worker.on('failed', (job, error) => {
      this.log.error(`ingestion job threw: ${job?.name ?? 'unknown'}`, {
        event: 'ingest.job_threw',
        job: job?.name ?? null,
        queue,
        error: error.message,
      });
    });
    this.failures.watch(worker, queue);
    return worker;
  }

  /**
   * Runs the job a scheduled tick names. The forecast tick shares the queue but
   * is not an ingestion job: it goes to the forecast triggers (T-120). Handing
   * it to `IngestionJobsService.run`, as the worker once did, matched no case
   * and returned nothing, so every tick "succeeded" and no forecast was ever
   * written.
   */
  async dispatch(name: string): Promise<unknown> {
    if (name === FORECAST_JOB) {
      const report = await this.forecasts.runDue();
      const evaluated = await this.forecasts.evaluateFinished();
      this.log.log('forecast versions', { event: 'forecast.tick', ...report, evaluated });
      return { ...report, evaluated };
    }
    if (!(INGEST_JOBS as readonly string[]).includes(name)) {
      throw new Error(`unknown scheduled job: ${name}`);
    }
    const report = await this.jobs.run(name as IngestJob);
    if (name === 'standings') {
      // T-2012: then one past season's open table findings, compared again.
      // Its failure is logged and never fails the standings tick.
      try {
        await this.jobs.recheckPastTable();
      } catch (error: unknown) {
        this.log.warn('past season table recheck failed', {
          event: 'data_quality.past_table_recheck_failed',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return report;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.liveWorker?.close();
    await this.worker?.close();
    await this.liveQueue?.close();
    await this.queue?.close();
    this.liveWorker = null;
    this.worker = null;
    this.liveQueue = null;
    this.queue = null;
  }
}
