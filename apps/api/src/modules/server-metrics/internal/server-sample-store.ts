import { Inject, Injectable } from '@nestjs/common';
import type { ConsoleServerDatabase, ConsoleServerPoint } from '@fmip/contracts';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** One minute's row; `null` is "could not be read". */
export interface ServerSample {
  at: Date;
  cpu_percent: number | null;
  cpu_steal_percent: number | null;
  load_1m: number | null;
  memory_used: number | null;
  memory_total: number | null;
  swap_used: number | null;
  swap_total: number | null;
  disk_used: number | null;
  disk_total: number | null;
  disk_read_per_second: number | null;
  disk_write_per_second: number | null;
  io_wait_percent: number | null;
  api_memory_used: number | null;
  api_memory_total: number | null;
  database_bytes: number | null;
  database_connections: number | null;
  redis_bytes: number | null;
  api_answers: number | null;
  api_errors: number | null;
}

const COLUMNS = [
  'at',
  'cpu_percent',
  'cpu_steal_percent',
  'load_1m',
  'memory_used',
  'memory_total',
  'swap_used',
  'swap_total',
  'disk_used',
  'disk_total',
  'disk_read_per_second',
  'disk_write_per_second',
  'io_wait_percent',
  'api_memory_used',
  'api_memory_total',
  'database_bytes',
  'database_connections',
  'redis_bytes',
  'api_answers',
  'api_errors',
] as const satisfies readonly (keyof ServerSample)[];

/** The lasting levels the watchdog judges. */
export interface LastingFigures {
  /** Samples in the window. */
  samples: number;
  newestAt: Date | null;
  /** The lowest of the window: a peak that passed is not lasting. */
  cpuFloor: number | null;
  memoryFloor: number | null;
  /** The newest: a disk does not empty by itself. */
  disk: number | null;
}

const TABLES_SHOWN = 8;

/** `server_sample`'s only reader and writer (T-2274, D-566). */
@Injectable()
export class ServerSampleStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** False when this minute was already written, by another process. */
  async write(sample: ServerSample): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO server_sample (${COLUMNS.join(', ')})
       VALUES (${COLUMNS.map((_, i) => `$${String(i + 1)}`).join(', ')})
       ON CONFLICT (at) DO NOTHING`,
      COLUMNS.map((name) => sample[name]),
    );
    return rowCount === 1;
  }

  async prune(before: Date): Promise<number> {
    const { rowCount } = await this.pool.query('DELETE FROM server_sample WHERE at < $1', [before]);
    return rowCount ?? 0;
  }

  async bounds(): Promise<{ newest: Date | null; oldest: Date | null }> {
    const { rows } = await this.pool.query<{ newest: Date | null; oldest: Date | null }>(
      'SELECT max(at) AS newest, min(at) AS oldest FROM server_sample',
    );
    return rows[0] ?? { newest: null, oldest: null };
  }

  /** The window's buckets that hold a sample, oldest first; a gap is a missing bucket. */
  async points(from: Date, to: Date, bucketSeconds: number): Promise<ConsoleServerPoint[]> {
    const { rows } = await this.pool.query<{
      bucket: Date;
      samples: number;
      cpu: number | null;
      cpu_max: number | null;
      memory: number | null;
      memory_max: number | null;
      disk: number | null;
      io_wait: number | null;
      api_memory: number | null;
      database_bytes: string | null;
      connections: number | null;
      connections_max: number | null;
      redis_bytes: string | null;
      answers: number | null;
      errors: number | null;
    }>(
      `SELECT date_bin(make_interval(secs => $3), at, timestamptz '2020-01-01 00:00+00') AS bucket,
              count(*)::int AS samples,
              avg(cpu_percent)::float8 AS cpu,
              max(cpu_percent)::float8 AS cpu_max,
              avg(100.0 * memory_used / memory_total)::float8 AS memory,
              max(100.0 * memory_used / memory_total)::float8 AS memory_max,
              avg(100.0 * disk_used / disk_total)::float8 AS disk,
              avg(io_wait_percent)::float8 AS io_wait,
              avg(100.0 * api_memory_used / api_memory_total)::float8 AS api_memory,
              avg(database_bytes)::bigint AS database_bytes,
              avg(database_connections)::float8 AS connections,
              max(database_connections) AS connections_max,
              avg(redis_bytes)::bigint AS redis_bytes,
              sum(api_answers)::int AS answers,
              sum(api_errors)::int AS errors
         FROM server_sample
        WHERE at >= $1 AND at <= $2
        GROUP BY 1
        ORDER BY 1`,
      [from, to, bucketSeconds],
    );
    const tenth = (v: number | null): number | null =>
      v === null ? null : Math.round(v * 10) / 10;
    const bytes = (v: string | null): number | null => (v === null ? null : Number(v));
    return rows.map((r) => ({
      at: r.bucket.toISOString(),
      samples: r.samples,
      cpu: tenth(r.cpu),
      cpu_max: tenth(r.cpu_max),
      memory: tenth(r.memory),
      memory_max: tenth(r.memory_max),
      disk: tenth(r.disk),
      io_wait: tenth(r.io_wait),
      api_memory: tenth(r.api_memory),
      database_bytes: bytes(r.database_bytes),
      database_connections: tenth(r.connections),
      database_connections_max: r.connections_max,
      redis_bytes: bytes(r.redis_bytes),
      answers: r.answers,
      errors: r.errors,
    }));
  }

  /** The least-squares slope of the disk's use since `from`, and the days it covers. */
  async diskSlope(from: Date): Promise<{ bytesPerDay: number; days: number } | null> {
    const { rows } = await this.pool.query<{ slope: number | null; days: number | null }>(
      `SELECT regr_slope(disk_used::float8, extract(epoch FROM at)::float8) * 86400 AS slope,
              extract(epoch FROM max(at) - min(at))::float8 / 86400 AS days
         FROM server_sample WHERE at >= $1 AND disk_used IS NOT NULL`,
      [from],
    );
    const row = rows[0];
    return row?.slope == null || row.days === null
      ? null
      : { bytesPerDay: Math.round(row.slope), days: row.days };
  }

  async lasting(from: Date): Promise<LastingFigures> {
    const { rows } = await this.pool.query<{
      samples: number;
      newest: Date | null;
      cpu: number | null;
      memory: number | null;
      disk: number | null;
    }>(
      `SELECT count(*)::int AS samples, max(at) AS newest,
              min(cpu_percent)::float8 AS cpu,
              min(100.0 * memory_used / memory_total)::float8 AS memory,
              (array_agg((100.0 * disk_used / disk_total)::float8 ORDER BY at DESC))[1] AS disk
         FROM server_sample WHERE at >= $1`,
      [from],
    );
    const r = rows[0];
    return {
      samples: r?.samples ?? 0,
      newestAt: r?.newest ?? null,
      cpuFloor: r?.cpu ?? null,
      memoryFloor: r?.memory ?? null,
      disk: r?.disk ?? null,
    };
  }

  /** The two figures of the database a sample keeps. */
  async databaseLoad(): Promise<{ bytes: number; connections: number }> {
    const { rows } = await this.pool.query<{ bytes: string; connections: number }>(
      `SELECT pg_database_size(current_database()) AS bytes,
              (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database())
                AS connections`,
    );
    return { bytes: Number(rows[0]?.bytes), connections: rows[0]?.connections ?? 0 };
  }

  async database(): Promise<ConsoleServerDatabase> {
    const began = performance.now();
    await this.pool.query('SELECT 1');
    const answered = Math.round((performance.now() - began) * 10) / 10;
    const [load, settings, tables] = await Promise.all([
      this.databaseLoad(),
      this.pool.query<{ max: number; hit: number | null }>(
        `SELECT current_setting('max_connections')::int AS max,
                (100.0 * blks_hit / nullif(blks_hit + blks_read, 0))::float8 AS hit
           FROM pg_stat_database WHERE datname = current_database()`,
      ),
      this.pool.query<{ name: string; bytes: string }>(
        `SELECT c.relname AS name, pg_total_relation_size(c.oid) AS bytes
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'm')
          ORDER BY pg_total_relation_size(c.oid) DESC LIMIT ${String(TABLES_SHOWN)}`,
      ),
    ]);
    const s = settings.rows[0];
    return {
      answered_in_ms: answered,
      size_bytes: load.bytes,
      connections: load.connections,
      max_connections: s?.max ?? 0,
      cache_hit_percent: s?.hit == null ? null : Math.round(s.hit * 10) / 10,
      tables: tables.rows.map((t) => ({ name: t.name, bytes: Number(t.bytes) })),
    };
  }
}
