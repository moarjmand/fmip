import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import {
  CONSOLE_SERVER_WINDOWS,
  SERVER_SAMPLE_KEEP_DAYS,
  SERVER_SAMPLE_SECONDS,
  SERVER_THRESHOLDS,
} from '@fmip/contracts/console';
import type {
  ConsoleServerDatabase,
  ConsoleServerNow,
  ConsoleServerPoint,
  ConsoleServerRange,
  ConsoleServerRedis,
  ConsoleServerReport,
  ServerAmount,
} from '@fmip/contracts';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import {
  type HostCounters,
  type HostReading,
  ratesBetween,
  readHost,
} from './internal/host-figures';
import { RedisFigures } from './internal/redis-figures';
import { type LastingFigures, ServerSampleStore } from './internal/server-sample-store';

export type { LastingFigures } from './internal/server-sample-store';

const DAY_MS = 86_400_000;
/** The disk's trend is read over a week and said once three days are held. */
const TREND_DAYS = 7;
const TREND_MIN_DAYS = 3;
/** Between two readings of the processor for "now", when the last is older. */
const GLANCE_MS = 500;

export interface ServerHistory {
  newest: Date | null;
  oldest: Date | null;
  points: ConsoleServerPoint[];
  diskTrend: ConsoleServerReport['disk_trend'];
}

/**
 * What the server uses (T-2274, D-566): a sample a minute into
 * `server_sample`, in the process with `INGESTION_SCHEDULE=on`, and the
 * reading of now and of the past for the console's page and the watchdog.
 *
 * The minute is a plain timer, not a BullMQ job: a sampler that stops when
 * Redis stops would leave a hole exactly where the page is needed. A minute
 * that cannot be written is a warning in the log and a gap in the chart.
 */
@Injectable()
export class ServerMetricsService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('ServerMetrics');
  private readonly redis = new RedisFigures();
  private readonly diskPath = process.env.MEDIA_DIR ?? '/';
  private timer: NodeJS.Timeout | null = null;
  private last: HostCounters | null = null;
  private prunedOn = '';

  constructor(
    private readonly store: ServerSampleStore,
    private readonly answers: FailureCountsService,
  ) {}

  static enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env.INGESTION_SCHEDULE ?? 'off').trim().toLowerCase() === 'on';
  }

  onModuleInit(): void {
    if (!ServerMetricsService.enabled()) return;
    // The first tick has nothing to compare with: it only sets the counters.
    void readHost(this.diskPath).then((r) => (this.last ??= r.counters));
    this.timer = setInterval(() => void this.tick(), SERVER_SAMPLE_SECONDS * 1000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.redis.close();
  }

  private async tick(): Promise<void> {
    try {
      await this.sample(new Date());
    } catch (error) {
      this.log.warn('a server sample was not written', {
        event: 'server_metrics.sample_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Reads everything once and writes the minute's row; false when it was there already. */
  async sample(now: Date): Promise<boolean> {
    const [host, database, redis] = await Promise.all([
      readHost(this.diskPath),
      this.store.databaseLoad().catch(() => null),
      this.redis.read(),
    ]);
    const rates = ratesBetween(this.last, host.counters);
    this.last = host.counters;
    const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    // The minute that has just closed: the running one is not whole.
    const both = this.answers.recentAnswers(2, now);
    const current = this.answers.recentAnswers(1, now);
    const written = await this.store.write({
      at: minute,
      cpu_percent: rates.cpuPercent,
      cpu_steal_percent: rates.stealPercent,
      load_1m: host.load?.[0] ?? null,
      memory_used: host.memory?.used ?? null,
      memory_total: host.memory?.total ?? null,
      swap_used: host.swap?.used ?? null,
      swap_total: host.swap?.total ?? null,
      disk_used: host.disk?.used ?? null,
      disk_total: host.disk?.total ?? null,
      disk_read_per_second: rates.readPerSecond,
      disk_write_per_second: rates.writtenPerSecond,
      io_wait_percent: host.ioWaitPercent,
      api_memory_used: host.apiMemory?.used ?? null,
      api_memory_total: host.apiMemory?.total ?? null,
      database_bytes: database?.bytes ?? null,
      database_connections: database?.connections ?? null,
      redis_bytes: redis?.used_bytes ?? null,
      api_answers: both.answered - current.answered,
      api_errors: both.serverErrors - current.serverErrors,
    });
    const day = minute.toISOString().slice(0, 10);
    if (day !== this.prunedOn) {
      await this.store.prune(new Date(now.getTime() - SERVER_SAMPLE_KEEP_DAYS * DAY_MS));
      this.prunedOn = day;
    }
    return written;
  }

  /** The machine at this moment; the processor over the last half second. */
  async now(): Promise<{ now: ConsoleServerNow; apiMemory: ServerAmount | null }> {
    const before = await readHost(this.diskPath);
    await new Promise((resolve) => setTimeout(resolve, GLANCE_MS));
    const host: HostReading = await readHost(this.diskPath);
    const rates = ratesBetween(before.counters, host.counters);
    return {
      now: {
        at: new Date().toISOString(),
        cores: host.counters.cpu?.cores ?? null,
        cpu_percent: rates.cpuPercent,
        cpu_steal_percent: rates.stealPercent,
        load: host.load,
        memory: host.memory,
        swap: host.swap,
        disk: host.disk,
        disk_read_bytes_per_second: rates.readPerSecond,
        disk_write_bytes_per_second: rates.writtenPerSecond,
        io_wait_percent: host.ioWaitPercent,
        uptime_seconds: host.uptimeSeconds,
      },
      apiMemory: host.apiMemory,
    };
  }

  database(): Promise<ConsoleServerDatabase | null> {
    return this.store.database().catch(() => null);
  }

  redisNow(): Promise<ConsoleServerRedis | null> {
    return this.redis.read();
  }

  async history(range: ConsoleServerRange, now: Date): Promise<ServerHistory> {
    const window = CONSOLE_SERVER_WINDOWS[range];
    const [bounds, points, slope] = await Promise.all([
      this.store.bounds(),
      this.store.points(
        new Date(now.getTime() - window.hours * 3_600_000),
        now,
        window.bucketSeconds,
      ),
      this.store.diskSlope(new Date(now.getTime() - TREND_DAYS * DAY_MS)),
    ]);
    return {
      ...bounds,
      points,
      diskTrend:
        slope === null || slope.days < TREND_MIN_DAYS
          ? null
          : { bytes_per_day: slope.bytesPerDay, days_left: null },
    };
  }

  /** What has lasted over the last `minutes`, for the watchdog. */
  lasting(minutes: number, now: Date): Promise<LastingFigures> {
    return this.store.lasting(new Date(now.getTime() - minutes * 60_000));
  }
}

/** Days until the disk reaches the failing share at this rate; `null` when it is not filling. */
export function daysLeft(disk: ServerAmount | null, bytesPerDay: number): number | null {
  if (disk === null || bytesPerDay <= 0) return null;
  const room = (disk.total * SERVER_THRESHOLDS.disk.failing) / 100 - disk.used;
  return Math.max(0, Math.floor(room / bytesPerDay));
}
