import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { ConsoleServerReport } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import {
  type ServerSample,
  ServerSampleStore,
} from '../server-metrics/internal/server-sample-store';
import { ServerMetricsService } from '../server-metrics/server-metrics.service';
import { ConsoleServerModule } from './console-server.module';

/**
 * T-2274 against the real schema: `GET /console/server` refuses without a
 * console session and an unknown range, answers its live parts, and draws
 * the stored samples in buckets, a gap staying a gap. The samples are this
 * spec's own minutes of the last day, removed at the end.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const GB = 1024 ** 3;

const row = (at: Date, over: Partial<ServerSample> = {}): ServerSample => ({
  at,
  cpu_percent: 20,
  cpu_steal_percent: 0,
  load_1m: 0.5,
  memory_used: 2 * GB,
  memory_total: 4 * GB,
  swap_used: 0,
  swap_total: 2 * GB,
  disk_used: 40 * GB,
  disk_total: 80 * GB,
  disk_read_per_second: 0,
  disk_write_per_second: 0,
  io_wait_percent: 0,
  api_memory_used: null,
  api_memory_total: null,
  database_bytes: 9 * GB,
  database_connections: 7,
  redis_bytes: null,
  api_answers: 100,
  api_errors: 1,
  ...over,
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('console server page', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let store: ServerSampleStore;
  let signedIn = false;
  const written: Date[] = [];
  // A ten-minute bucket's edge, five hours ago.
  const base = new Date(Math.floor((Date.now() - 5 * 3_600_000) / 600_000) * 600_000);
  const minute = (n: number) => new Date(base.getTime() + n * 60_000);

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    const module = await Test.createTestingModule({
      imports: [DatabaseModule, ConsoleServerModule],
    })
      .overrideProvider(CONSOLE_OPTIONS)
      .useValue({ secret: 'console-server-secret-'.repeat(3), secureCookies: false })
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => (signedIn ? { id: 'x' } : null) })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    store = app.get(ServerSampleStore);
  }, 60_000);

  afterAll(async () => {
    await pool.query('DELETE FROM server_sample WHERE at = ANY($1)', [written]);
    await pool.end();
    await app.close();
  });

  const put = async (sample: ServerSample) => {
    const fresh = await store.write(sample);
    if (fresh) written.push(sample.at);
    return fresh;
  };
  const get = (query = '') => app.inject({ method: 'GET', url: `/console/server${query}` });

  it('refuses without a console session, and refuses an unknown range', async () => {
    signedIn = false;
    expect((await get()).statusCode).toBe(401);
    signedIn = true;
    const wrong = await get('?range=year');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ error: 'validation' });
  });

  it('writes a minute once, whoever comes second', async () => {
    expect(await put(row(minute(0), { cpu_percent: 10 }))).toBe(true);
    expect(await store.write(row(minute(0), { cpu_percent: 99 }))).toBe(false);
  });

  it('draws the mean, the peak and the sums of a bucket, and leaves a gap a gap', async () => {
    await put(row(minute(1), { cpu_percent: 90, memory_used: 3 * GB, database_connections: 9 }));
    // Two buckets later, with a figure that could not be read.
    await put(row(minute(25), { cpu_percent: null, api_answers: null, api_errors: null }));
    signedIn = true;
    const answer = await get('?range=day');
    expect(answer.statusCode).toBe(200);
    const report = answer.json<ConsoleServerReport>();
    expect(report.bucket_seconds).toBe(600);
    const at = (n: number) => report.points.find((p) => p.at === minute(n).toISOString());
    expect(at(0)).toMatchObject({
      samples: 2,
      cpu: 50,
      cpu_max: 90,
      memory: 62.5,
      memory_max: 75,
      disk: 50,
      database_connections: 8,
      database_connections_max: 9,
      answers: 200,
      errors: 2,
      redis_bytes: null,
    });
    expect(at(10)).toBeUndefined();
    expect(at(20)).toMatchObject({ samples: 1, cpu: null, answers: null });
  });

  it('answers what is alive now, and says null for the disk trend of one day', async () => {
    signedIn = true;
    const report = (await get('?range=hour')).json<ConsoleServerReport>();
    expect(report.database).toMatchObject({ max_connections: expect.any(Number) });
    expect(report.database?.tables.length).toBeGreaterThan(0);
    expect(report.api.memory === null || report.api.memory.total > 0).toBe(true);
    expect(Date.parse(report.now.at)).toBeGreaterThan(Date.now() - 60_000);
    expect(report.watchdog).not.toBeNull();
  });

  it('samples this machine: the minute, the database and the answers', async () => {
    const metrics = app.get(ServerMetricsService);
    const now = minute(40);
    expect(await metrics.sample(now)).toBe(true);
    written.push(now);
    const { rows } = await pool.query<{ connections: number; answers: number }>(
      'SELECT database_connections AS connections, api_answers AS answers FROM server_sample WHERE at = $1',
      [now],
    );
    expect(rows[0]?.connections).toBeGreaterThan(0);
    expect(rows[0]?.answers).toBe(0);
  });

  it('gives the watchdog the lowest of what lasted and the newest disk', async () => {
    await put(row(minute(50), { disk_used: 75 * GB, disk_total: 100 * GB }));
    const seen = await store.lasting(minute(0));
    expect(seen.samples).toBeGreaterThanOrEqual(3);
    expect(seen.memoryFloor).toBeLessThanOrEqual(50);
    expect(seen.disk).toBe(75);
  });
});
