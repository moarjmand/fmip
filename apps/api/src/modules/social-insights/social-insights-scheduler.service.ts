import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { type ConnectionOptions, Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import {
  SOCIAL_INSIGHTS_SOURCE,
  type SocialInsightsSource,
} from '../social-publishing/social-insights-source.port';
import { SocialLedger } from '../social-publishing/social-ledger.service';
import { readDue } from './internal/read-due';
import { type RunReport, SocialReadingStore } from './internal/reading-store';

export const SOCIAL_INSIGHTS_QUEUE = 'social-insights';
export const SOCIAL_INSIGHTS_JOB = 'social-insights-read';
/** Hourly, off the publishing slots' minutes; whether it reads is `readDue`'s to say. */
export const SOCIAL_INSIGHTS_SCHEDULE = '10 * * * *';
/** Posts read back to: past the provider's last refresh of a post (30 days), with a fortnight over. */
export const READ_BACK_DAYS = 45;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ReadOutcome =
  /** Nobody has turned reading on: nothing is asked. */
  | { kind: 'off' }
  | { kind: 'not_due' }
  /** No post went out in the time read back to. */
  | { kind: 'nothing_sent' }
  | { kind: 'read'; report: RunReport }
  | { kind: 'refused'; report: RunReport };

/**
 * Reads how our posts were received (T-2331, D-600), on a queue of its own and
 * on the one instance that runs the jobs (`INGESTION_SCHEDULE=on`): apart from
 * the publishing tick, so neither waits for the other or fails with it.
 *
 * Off until a console person turns it on. Then at most every eleven hours,
 * later after a refusal, and never past the day's requests (`readDue`). A
 * refusal is an outcome, recorded as a closed word for the console to show,
 * not a failed job: the site is well, and only the page's figures are older.
 */
@Injectable()
export class SocialInsightsScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('SocialInsights');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly ledger: SocialLedger,
    private readonly store: SocialReadingStore,
    @Inject(SOCIAL_INSIGHTS_SOURCE) private readonly source: SocialInsightsSource,
    /** Counts the worker's failed jobs; absent in tests that build this by hand. */
    @Optional() private readonly failures?: FailureCountsService,
  ) {}

  static scheduleOn(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  async onModuleInit(): Promise<void> {
    if (!SocialInsightsScheduler.scheduleOn()) return;
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') {
      this.log.error('the jobs run here but REDIS_URL is not set; no post count is read', {
        event: 'social_insights.schedule_misconfigured',
      });
      return;
    }
    await this.start(url);
  }

  /** Starts the queue and the worker. Separate from `onModuleInit` so a test can drive it. */
  async start(url: string): Promise<void> {
    const connection: ConnectionOptions = { url, maxRetriesPerRequest: null };
    this.queue = new Queue(SOCIAL_INSIGHTS_QUEUE, { connection });
    this.worker = new Worker(SOCIAL_INSIGHTS_QUEUE, async () => this.collect(), {
      connection,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.log.error('social insights job threw', {
        event: 'social_insights.job_threw',
        job: job?.name ?? null,
        error: error.message,
      });
    });
    this.failures?.watch(this.worker, SOCIAL_INSIGHTS_QUEUE);
    await this.queue.upsertJobScheduler(
      SOCIAL_INSIGHTS_JOB,
      { pattern: SOCIAL_INSIGHTS_SCHEDULE, tz: 'UTC' },
      { name: SOCIAL_INSIGHTS_JOB, opts: { removeOnComplete: 50, removeOnFail: 50 } },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.worker = null;
    this.queue = null;
  }

  /** One run, when there is one to do. */
  async collect(now = new Date()): Promise<ReadOutcome> {
    if (!(await this.store.readingOn())) return { kind: 'off' };
    const [last, keySetAt] = await Promise.all([this.store.last(now), this.ledger.keySetAt()]);
    if (!readDue({ ...last, keySetAt }, now)) return { kind: 'not_due' };
    const posts = await this.ledger.sent(new Date(now.getTime() - READ_BACK_DAYS * DAY_MS));
    if (posts.length === 0) return { kind: 'nothing_sent' };

    // Made in the provider moments before they went out; a day over costs nothing.
    const oldest = Math.min(...posts.map((p) => p.publishedAt.getTime()));
    const answer = await this.source.read({
      refs: posts.map((p) => p.providerRef),
      since: new Date(oldest - DAY_MS),
    });
    const report = await this.store.record(this.source.source, posts, answer, now);
    if (report === null) return { kind: 'off' };
    const kind = report.refusal === null ? 'read' : 'refused';
    this.log[kind === 'read' ? 'log' : 'warn'](
      kind === 'read' ? "the social posts' counts were read" : "the social posts' counts were not",
      { event: `social_insights.${kind}`, ...report, status: answer.ok ? null : answer.status },
    );
    return { kind, report };
  }
}
