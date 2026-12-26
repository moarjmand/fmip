import type {
  ConsoleServerPoint,
  ConsoleServerReport,
  WatchdogCondition,
  WatchdogLevel,
} from '@fmip/contracts';

/** An answer of `GET /console/server` for the page's specs (T-2274), near the real figures of 2026-12-25. */

const GB = 1024 ** 3;
export const NOW = '2026-12-25T20:00:00.000Z';

const point = (at: string, over: Partial<ConsoleServerPoint> = {}): ConsoleServerPoint => ({
  at,
  samples: 10,
  cpu: 21.4,
  cpu_max: 63,
  memory: 47,
  memory_max: 52,
  disk: 52.4,
  io_wait: 0.3,
  api_memory: 40,
  database_bytes: 9.3 * GB,
  database_connections: 9,
  database_connections_max: 14,
  redis_bytes: 1000,
  answers: 420,
  errors: 0,
  ...over,
});

export const condition = (
  key: string,
  level: WatchdogLevel = 'ok',
  observed: number | null = 12,
  unit: 'seconds' | 'percent' | 'count' = 'percent',
): WatchdogCondition =>
  ({
    key,
    level,
    observed,
    threshold: { degraded: 85, failing: 95, unit },
    detail: null,
    since: '2026-12-25T18:00:00.000Z',
    checked_at: NOW,
  }) as unknown as WatchdogCondition;

export function serverReport(over: Partial<ConsoleServerReport> = {}): ConsoleServerReport {
  return {
    generated_at: NOW,
    range: 'day',
    bucket_seconds: 600,
    newest_sample_at: '2026-12-25T19:59:30.000Z',
    oldest_sample_at: '2026-12-20T00:00:00.000Z',
    history_read: true,
    now: {
      at: NOW,
      cores: 2,
      cpu_percent: 23.4,
      cpu_steal_percent: 0,
      load: [0.43, 0.86, 0.96],
      memory: { used: 1.7 * GB, total: 3.7 * GB },
      swap: { used: 0.04 * GB, total: 2 * GB },
      disk: { used: 39 * GB, total: 75 * GB },
      disk_read_bytes_per_second: 0,
      disk_write_bytes_per_second: 0,
      io_wait_percent: 0.3,
      uptime_seconds: 10_041,
    },
    points: [point('2026-12-25T19:40:00.000Z'), point('2026-12-25T19:50:00.000Z')],
    disk_trend: { bytes_per_day: 0.2 * GB, days_left: 142 },
    database: {
      answered_in_ms: 2,
      size_bytes: 9.3 * GB,
      connections: 8,
      max_connections: 100,
      cache_hit_percent: 98.6,
      tables: [{ name: 'player_match_stat', bytes: 2 * GB }],
    },
    redis: {
      answered_in_ms: 1,
      used_bytes: 40_000_000,
      max_bytes: null,
      clients: 30,
      evicted_keys: 0,
    },
    api: {
      started_at: '2026-12-25T18:00:00.000Z',
      memory: { used: 0.4 * GB, total: GB },
      event_loop_p99_ms: 21,
      answers_last_hour: 2400,
      errors_last_hour: 0,
    },
    watchdog: {
      freshness: 'current',
      checked_at: NOW,
      conditions: [
        condition('server_cpu'),
        condition('jobs:ingestion', 'ok', 0, 'count'),
        condition('backup', 'ok', 57_600, 'seconds'),
        condition('restore_drill', 'ok', 432_000, 'seconds'),
        condition('backup_size', 'ok', 64.5),
      ],
      events: [],
    },
    ...over,
  };
}
