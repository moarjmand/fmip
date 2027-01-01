import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { isConnectionWaitMessage } from '../../../observability/http-observability';
import { CHANNEL_POST_QUEUE } from '../../channel-post/channel-post.service';
import { COMPETITOR_QUEUE } from '../../competitors/competitor-pictures-scheduler.service';
import { CONSOLE_REMINDER_QUEUE } from '../../console-reminders/console-reminders-scheduler.service';
import { DATA_QUALITY_QUEUE } from '../../data-quality/data-quality-scheduler.service';
import { DataQualityService } from '../../data-quality/data-quality.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { FailureCountsService } from '../../failure-counts/failure-counts.service';
import { EARLY_WINDOW_DAYS } from '../../forecast/forecast-triggers.service';
import { NO_MODEL_SERVICE } from '../../forecast/forecast.module';
import { ForecastService } from '../../forecast/forecast.service';
import { IngestRunsService } from '../../ingestion/ingest-runs.service';
import { INGESTION_LIVE_QUEUE, INGESTION_QUEUE } from '../../ingestion/ingestion-scheduler.service';
import { MATCH_ALERTS_QUEUE } from '../../match-alerts/match-alerts.service';
import { MEDIA_QUEUE } from '../../media/media-scheduler.service';
import { NEWS_QUEUE } from '../../news/news-scheduler.service';
import { CONTRIBUTOR_FLAG_QUEUE } from '../../reputation/contributor-flag-scheduler.service';
import { SETTLEMENT_QUEUE } from '../../reputation/settlement-scheduler.service';
import { PRACTICE_QUEUE } from '../../practice/practice-scheduler.service';
import { RETENTION_QUEUE } from '../../retention/retention-scheduler.service';
import { CREW_QUEUE } from '../../crew/crew-scheduler.service';
import { ROBOTS_QUEUE } from '../../robots/robots-scheduler.service';
import { ServerMetricsService } from '../../server-metrics/server-metrics.service';
import { SOCIAL_INSIGHTS_QUEUE } from '../../social-insights/social-insights-scheduler.service';
import { SOCIAL_PUBLISHING_QUEUE } from '../../social-publishing/social-publishing-scheduler.service';
import { BOX_SCORE_QUEUE } from '../../viewing/box-score-feed.service';
import { HIGHLIGHT_FEED_QUEUE } from '../../viewing/highlight-feed.service';
import { HIGHLIGHT_LINK_CHECK_QUEUE } from '../../viewing/highlight-link-check.service';
import { HighlightlyQuota } from '../../viewing/highlightly-quota.service';
import { VIEWING_DEFAULTS_QUEUE } from '../../viewing/viewing-defaults-scheduler.service';
import { WeeklyRangesCheck } from './cloudflare-ranges';
import {
  DELIVERY_RECENT_KEPT,
  FORECAST_GAP_GRACE_SECONDS,
  FORECAST_GAP_HORIZON_SECONDS,
  HTTP_5XX_WINDOW_MINUTES,
  type Http5xxSeen,
  http5xxCalm,
  INGEST_ERRORS_WINDOW_HOURS,
  MODERATION_WAITING_THRESHOLD,
  type QueueBacklogSeen,
  type QueueBacklogSettings,
  queueBacklogFromEnv,
  SERVER_LASTING_MINUTES,
  STAGE_GAP_DAYS,
  standingFailures,
} from './conditions';
import type { Observations, Unreadable } from './readings';
import { WatchdogStore } from './watchdog-store';

/** The watchdog's own queue; its failures are watched like any other's. */
export const WATCHDOG_QUEUE = 'watchdog';

/**
 * Every BullMQ queue this API runs a worker for; `watched-queues.spec.ts`
 * fails when one is missing (T-2263). The clips' render queue is not among
 * them: its worker is the renderer's, and a failed render is kept on the clip.
 */
export const WATCHED_QUEUES = [
  INGESTION_QUEUE,
  INGESTION_LIVE_QUEUE,
  NEWS_QUEUE,
  CHANNEL_POST_QUEUE,
  DATA_QUALITY_QUEUE,
  MATCH_ALERTS_QUEUE,
  HIGHLIGHT_FEED_QUEUE,
  BOX_SCORE_QUEUE,
  HIGHLIGHT_LINK_CHECK_QUEUE,
  VIEWING_DEFAULTS_QUEUE,
  SETTLEMENT_QUEUE,
  CONTRIBUTOR_FLAG_QUEUE,
  SOCIAL_PUBLISHING_QUEUE,
  SOCIAL_INSIGHTS_QUEUE,
  MEDIA_QUEUE,
  CONSOLE_REMINDER_QUEUE,
  RETENTION_QUEUE,
  ROBOTS_QUEUE,
  CREW_QUEUE,
  COMPETITOR_QUEUE,
  PRACTICE_QUEUE,
  WATCHDOG_QUEUE,
];

const HOUR_MS = 60 * 60 * 1000;
/**
 * The queues whose job runs less often than hourly, and how long a failure
 * there stands if no run completes after it: the time between two runs and an
 * hour (T-2266). `watched-queues.spec.ts` holds it to the schedules.
 */
export const SLOW_QUEUES: ReadonlyMap<string, number> = new Map([
  [HIGHLIGHT_FEED_QUEUE, 3 * HOUR_MS],
  [BOX_SCORE_QUEUE, 3 * HOUR_MS],
  [HIGHLIGHT_LINK_CHECK_QUEUE, 25 * HOUR_MS],
  [CONTRIBUTOR_FLAG_QUEUE, 25 * HOUR_MS],
  [RETENTION_QUEUE, 25 * HOUR_MS],
  [COMPETITOR_QUEUE, 25 * HOUR_MS],
]);
/** The forecast tick's early window (T-120): the note's gaps run to its end. */
const EARLY_WINDOW_MS = EARLY_WINDOW_DAYS * 24 * HOUR_MS;
/** Each queue keeps its newest 20 to 50 failed jobs (`removeOnFail`); read them all. */
const FAILED_READ = 100;

/** What a tick reads. A port so the queue test can hand the service fixed observations. */
export const WATCHDOG_PROBES = Symbol('WATCHDOG_PROBES');
export interface WatchdogProbes {
  observe(now: Date): Promise<Observations>;
}

const why = (error: unknown): Unreadable => ({
  unreadable: error instanceof Error ? error.message : String(error),
});

async function orUnreadable<T>(read: () => Promise<T>): Promise<T | Unreadable> {
  try {
    return await read();
  } catch (error: unknown) {
    return why(error);
  }
}

/**
 * The health views as the watchdog reads them (T-801): the ingestion view's
 * runs and budget (T-071, T-501), the live fixtures' last change (D-045), the
 * BullMQ failed sets, the model service's health check, the delivery
 * channels and their recorded outcomes (T-330), and what the backup and the
 * restore drill recorded in `backup_run` from the host (T-805), the weekly
 * comparison of the committed Cloudflare ranges with the published ones (T-930),
 * and Highlightly's shared daily ceiling (T-1432); since T-1997 also what
 * API-Football's own answers said about its day, the covered matches ahead
 * without a forecast, the open member reports, and the remote's size the
 * backup recorded; since T-2070 this process's answers and their 5xx; since
 * T-2515 the jobs' repeated errors, the tables behind and the cup rounds
 * without a stage.
 */
@Injectable()
export class LiveProbes implements WatchdogProbes, OnApplicationShutdown {
  private readonly queues = new Map<string, Queue>();
  /** Cloudflare's published ranges against the committed list, weekly (T-930). */
  private readonly ranges = new WeeklyRangesCheck();
  /** The backlog line and how long it must hold (T-2045); a bad value stops the boot. */
  private readonly backlogSettings: QueueBacklogSettings = queueBacklogFromEnv(process.env);
  /** Per queue, since when its depth has stood at or above the line without a break. */
  private readonly overSince = new Map<string, Date>();
  /** Ticks in a row on which the 5xx window was calm (T-2071), for `http_5xx`'s hysteresis. */
  private calmTicks = 0;

  constructor(
    private readonly runs: IngestRunsService,
    private readonly forecasts: ForecastService,
    private readonly delivery: DeliveryService,
    private readonly store: WatchdogStore,
    private readonly dataQuality: DataQualityService,
    private readonly highlightly: HighlightlyQuota,
    private readonly failures: FailureCountsService,
    private readonly server: ServerMetricsService,
  ) {}

  async observe(now: Date): Promise<Observations> {
    const hourAgo = new Date(now.getTime() - HOUR_MS);
    const [
      ingest,
      live,
      budget,
      queues,
      health,
      depths,
      delivery,
      dataQuality,
      backups,
      cloudflare,
      forecastGap,
      moderation,
      server,
      errors,
      tables,
      stages,
    ] = await Promise.all([
      orUnreadable(async () => {
        const rows = await this.runs.jobCompletions();
        return rows.map((r) => ({ ...r, job: r.job as string }));
      }),
      orUnreadable(() => this.store.liveFixtures()),
      orUnreadable(async () => {
        const health = await this.runs.ingestionHealth(now);
        return { requestsToday: health.requests_today, budget: health.request_budget };
      }),
      Promise.all(WATCHED_QUEUES.map((name) => this.failedSince(name, hourAgo, now))),
      this.model(now),
      Promise.all(WATCHED_QUEUES.map((name) => this.depth(name, now))),
      orUnreadable(async () => {
        const channels = this.delivery.describe();
        const outcomes = await this.store.deliveryOutcomes(
          hourAgo,
          new Date(now.getTime() - 24 * HOUR_MS),
          DELIVERY_RECENT_KEPT,
        );
        return {
          email:
            channels.email.state === 'configured'
              ? { configured: true as const, ...outcomes.email }
              : { configured: false as const },
          push:
            channels.push.state === 'configured'
              ? { configured: true as const, ...outcomes.push }
              : { configured: false as const },
        };
      }),
      orUnreadable(() => this.dataQuality.liveContradictions(now)),
      orUnreadable(async () => ({
        ...(await this.store.backupRuns()),
        // The archiver's state is Postgres's own view (T-845); a server that
        // cannot report it leaves the dump alone to decide `backup`.
        wal: await this.store.walArchive().catch(() => undefined),
        // The remote's size the backup recorded (T-1997); unreadable leaves `backup` alone.
        size: await this.store.backupRemoteSize().catch(() => undefined),
      })),
      this.ranges.seen(now, process.env.CLOUDFLARE_RANGES_CHECK),
      orUnreadable(() =>
        this.store.forecastGap(
          now,
          new Date(now.getTime() + FORECAST_GAP_HORIZON_SECONDS * 1000),
          new Date(now.getTime() + EARLY_WINDOW_MS - FORECAST_GAP_GRACE_SECONDS * 1000),
          new Date(now.getTime() - FORECAST_GAP_GRACE_SECONDS * 1000),
        ),
      ),
      orUnreadable(() =>
        this.store.moderationQueue(
          new Date(now.getTime() - MODERATION_WAITING_THRESHOLD.degraded * 1000),
        ),
      ),
      orUnreadable(() => this.server.lasting(SERVER_LASTING_MINUTES, now)),
      orUnreadable(() =>
        this.store.ingestErrors(new Date(now.getTime() - INGEST_ERRORS_WINDOW_HOURS * HOUR_MS)),
      ),
      orUnreadable(() => this.store.tablesBehind()),
      orUnreadable(() =>
        this.store.stageGap(now, new Date(now.getTime() + STAGE_GAP_DAYS * 24 * HOUR_MS)),
      ),
    ]);
    const { model, elo, candidates } = health;
    return {
      ingest,
      live,
      budget,
      queues,
      model,
      elo,
      delivery,
      dataQuality,
      backups,
      candidates,
      cloudflare,
      highlightly: this.highlightly.reading(),
      apiFootball: this.apiFootball(),
      forecastGap,
      moderation,
      server,
      followUp: { errors, tables, stages },
      backlog: { settings: this.backlogSettings, queues: depths },
      // In memory, this process's own answers (T-2070): nothing to fail to read.
      http: this.answers(now),
    };
  }

  /** This process's answers over the window, with the calm ticks in a row counted here. */
  private answers(now: Date): Http5xxSeen {
    const recent = this.failures.recentAnswers(HTTP_5XX_WINDOW_MINUTES, now);
    this.calmTicks = http5xxCalm(recent) ? this.calmTicks + 1 : 0;
    return { ...recent, calmTicks: this.calmTicks };
  }

  /**
   * A queue's waiting (prioritised included) and delayed jobs (T-2045), and
   * since when they have stood at or above the backlog line in this process;
   * the stored condition carries it across a restart (`queueBacklog`).
   */
  private async depth(
    name: string,
    now: Date,
  ): Promise<{ queue: string } & (QueueBacklogSeen | Unreadable)> {
    try {
      const queue = this.queueOf(name);
      if (queue === null) return { queue: name, unreadable: 'REDIS_URL is not set' };
      const counts = await queue.getJobCounts('waiting', 'prioritized', 'delayed');
      const waiting = (counts.waiting ?? 0) + (counts.prioritized ?? 0);
      const delayed = counts.delayed ?? 0;
      if (waiting + delayed >= this.backlogSettings.jobs) {
        if (!this.overSince.has(name)) this.overSince.set(name, now);
      } else {
        this.overSince.delete(name);
      }
      return { queue: name, waiting, delayed, overSince: this.overSince.get(name) ?? null };
    } catch (error: unknown) {
      return { queue: name, ...why(error) };
    }
  }

  private queueOf(name: string): Queue | null {
    const url = process.env.REDIS_URL;
    if (url === undefined || url === '') return null;
    let queue = this.queues.get(name);
    if (queue === undefined) {
      queue = new Queue(name, { connection: { url, maxRetriesPerRequest: null } });
      this.queues.set(name, queue);
    }
    return queue;
  }

  /** What API-Football's own answers said about its day, as the ingestion boundary heard them (T-1997). */
  private apiFootball(): NonNullable<Observations['apiFootball']> {
    try {
      const quota = this.runs.providerQuota();
      return quota === null ? { configured: false } : { configured: true, ...quota };
    } catch (error: unknown) {
      return why(error);
    }
  }

  /**
   * The model service's health check, Club Elo's state it carries (T-920),
   * and the candidates it lists with whether each answers (T-1165).
   */
  private async model(now: Date): Promise<{
    model: Observations['model'];
    elo: NonNullable<Observations['elo']>;
    candidates: NonNullable<Observations['candidates']>;
  }> {
    const url = (process.env.MODEL_SERVICE_URL ?? '').trim().toLowerCase();
    if (url === '' || url === NO_MODEL_SERVICE) {
      return {
        model: { configured: false },
        elo: { configured: false },
        candidates: { configured: false },
      };
    }
    try {
      const health = await this.forecasts.modelHealth();
      if (!health.ok) {
        return {
          model: { configured: true, ok: false, reason: health.reason },
          elo: { unreadable: health.reason },
          candidates: { unreadable: health.reason },
        };
      }
      const offered = health.candidateVersions;
      return {
        model: { configured: true, ok: true },
        elo: { source: health.eloSource },
        candidates: {
          offered,
          health:
            offered === null || offered.length === 0
              ? new Map()
              : await orUnreadable(() => this.forecasts.candidateShadow(now)),
        },
      };
    } catch (error: unknown) {
      const reason = why(error).unreadable;
      return {
        model: { configured: true, ok: false, reason },
        elo: { unreadable: reason },
        candidates: { unreadable: reason },
      };
    }
  }

  private async failedSince(
    name: string,
    since: Date,
    now: Date,
  ): Promise<
    | { queue: string; failedLastHour: number; poolWaitLastHour: number; standing: number | null }
    | { queue: string; unreadable: string }
  > {
    try {
      const queue = this.queueOf(name);
      if (queue === null) return { queue: name, unreadable: 'REDIS_URL is not set' };
      const failed = await queue.getFailed(0, FAILED_READ - 1);
      const recent = failed.filter(
        (job) => job !== undefined && (job.finishedOn ?? 0) >= since.getTime(),
      );
      // A job that failed only because no database connection came in time
      // is the pool's saturation, not the job's own failure (T-2087, D-508
      // point 7): counted apart, under `db_pool_wait`.
      const poolWait = recent.filter((job) => isConnectionWaitMessage(job.failedReason)).length;
      const standsMs = SLOW_QUEUES.get(name);
      const standing =
        standsMs === undefined
          ? null
          : standingFailures(
              failed.filter((job) => job !== undefined),
              // Newest first, as `getFailed`; each of these queues keeps 20 to 50.
              (await queue.getCompleted(0, FAILED_READ - 1)).filter((job) => job !== undefined),
              now,
              standsMs,
            );
      return {
        queue: name,
        failedLastHour: recent.length - poolWait,
        poolWaitLastHour: poolWait,
        standing,
      };
    } catch (error: unknown) {
      return { queue: name, unreadable: why(error).unreadable };
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    this.queues.clear();
  }
}
