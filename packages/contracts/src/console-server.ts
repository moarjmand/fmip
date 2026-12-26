/**
 * The agents console's server page (T-2274, D-566): what the machine under
 * the site uses, now and over time.
 *
 * Every figure is nullable and `null` means "could not be read", never zero
 * (CLAUDE.md rule 3). The API reads the host through its own `/proc`, which a
 * container shares with its host for the processor, memory, load and disk
 * counters; what it cannot see that way is not in this shape.
 */
import type { WatchdogCondition, WatchdogEvent, WatchdogFreshness } from './watchdog';

export const CONSOLE_SERVER_RANGES = ['hour', 'day', 'week', 'month', 'quarter'] as const;
export type ConsoleServerRange = (typeof CONSOLE_SERVER_RANGES)[number];

/** How long a range reaches back, and how wide one point of its charts is. */
export const CONSOLE_SERVER_WINDOWS: Record<
  ConsoleServerRange,
  { hours: number; bucketSeconds: number }
> = {
  hour: { hours: 1, bucketSeconds: 60 },
  day: { hours: 24, bucketSeconds: 10 * 60 },
  week: { hours: 7 * 24, bucketSeconds: 3600 },
  month: { hours: 30 * 24, bucketSeconds: 4 * 3600 },
  quarter: { hours: 90 * 24, bucketSeconds: 12 * 3600 },
};

/** One sample a minute. */
export const SERVER_SAMPLE_SECONDS = 60;
/** The newest sample older than this is not "now" (rule 4). */
export const SERVER_STALE_SECONDS = 3 * SERVER_SAMPLE_SECONDS;
export const SERVER_SAMPLE_KEEP_DAYS = 90;

export type ServerLevel = 'ok' | 'degraded' | 'failing';

/**
 * Where each share of a resource becomes a warning and where a failure, in
 * percent used. The watchdog raises an alert on the same numbers, on a value
 * that has lasted (its conditions `server_cpu`, `server_memory`,
 * `server_disk`), so the page and the alert cannot disagree.
 *
 * - Disk 80 and 90: the backup writes about 2.5 GB before it leaves the server
 *   and Postgres stops at a full disk, so 90 % of 75 GB is the last safe point.
 * - Memory 85 and 93: in use after what the kernel can give back
 *   (`MemAvailable`); at 93 % of 3.8 GB under 270 MB is left.
 * - Processor 85 and 95.
 */
export const SERVER_THRESHOLDS = {
  cpu: { degraded: 85, failing: 95 },
  memory: { degraded: 85, failing: 93 },
  disk: { degraded: 80, failing: 90 },
} as const;

export function serverLevel(
  resource: keyof typeof SERVER_THRESHOLDS,
  percent: number | null,
): ServerLevel | null {
  if (percent === null) return null;
  const limit = SERVER_THRESHOLDS[resource];
  if (percent >= limit.failing) return 'failing';
  return percent >= limit.degraded ? 'degraded' : 'ok';
}

/** Used and total, in bytes. */
export interface ServerAmount {
  used: number;
  total: number;
}

/** The newest reading. */
export interface ConsoleServerNow {
  at: string;
  /** The server's cores. */
  cores: number | null;
  cpu_percent: number | null;
  /** Processor time the hypervisor gave to other guests: the provider's, not ours. */
  cpu_steal_percent: number | null;
  /** The load average over 1, 5 and 15 minutes. */
  load: [number, number, number] | null;
  memory: ServerAmount | null;
  swap: ServerAmount | null;
  disk: ServerAmount | null;
  disk_read_bytes_per_second: number | null;
  disk_write_bytes_per_second: number | null;
  /** The share of the last minute in which something waited for the disk. */
  io_wait_percent: number | null;
  uptime_seconds: number | null;
}

/** One point of the charts: the mean over its bucket, and the highest sample in it. */
export interface ConsoleServerPoint {
  at: string;
  samples: number;
  cpu: number | null;
  cpu_max: number | null;
  memory: number | null;
  memory_max: number | null;
  disk: number | null;
  io_wait: number | null;
  api_memory: number | null;
  database_bytes: number | null;
  database_connections: number | null;
  database_connections_max: number | null;
  redis_bytes: number | null;
  /** Answers the API gave in the bucket, and those that were 5xx: sums. */
  answers: number | null;
  errors: number | null;
}

export interface ConsoleServerDatabase {
  answered_in_ms: number;
  size_bytes: number;
  connections: number;
  max_connections: number;
  /** The share of block reads served from Postgres's own cache since its counters began. */
  cache_hit_percent: number | null;
  /** The largest tables with their indexes, largest first. */
  tables: { name: string; bytes: number }[];
}

export interface ConsoleServerRedis {
  answered_in_ms: number;
  used_bytes: number | null;
  max_bytes: number | null;
  clients: number | null;
  evicted_keys: number | null;
}

export interface ConsoleServerApi {
  started_at: string;
  memory: ServerAmount | null;
  /** The event loop's delay over the last closed minute, 99th percentile. */
  event_loop_p99_ms: number | null;
  answers_last_hour: number;
  errors_last_hour: number;
}

export interface ConsoleServerReport {
  generated_at: string;
  range: ConsoleServerRange;
  bucket_seconds: number;
  /** The newest stored sample and the oldest; `null` before the first. */
  newest_sample_at: string | null;
  oldest_sample_at: string | null;
  now: ConsoleServerNow;
  /** `false`: the stored samples could not be read, which is not the same as none. */
  history_read: boolean;
  points: ConsoleServerPoint[];
  /**
   * How fast the disk fills, from the last seven days of samples; `null`
   * until three days are held. `days_left` is to `SERVER_THRESHOLDS.disk.failing`
   * and `null` when the disk is not filling.
   */
  disk_trend: { bytes_per_day: number; days_left: number | null } | null;
  /** `null`: it did not answer. */
  database: ConsoleServerDatabase | null;
  redis: ConsoleServerRedis | null;
  api: ConsoleServerApi;
  /** Every condition the watchdog holds: the backup, the jobs, the providers, the server itself. */
  watchdog: {
    freshness: WatchdogFreshness;
    checked_at: string | null;
    conditions: WatchdogCondition[];
    events: WatchdogEvent[];
  } | null;
}
