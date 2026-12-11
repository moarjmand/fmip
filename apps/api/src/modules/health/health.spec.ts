import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthModule } from './health.module';
import { HealthService } from './health.service';
import { WINDOW_SECONDS, closeWindow, type DelayHistogram } from './internal/event-loop';
import { PoolSampler } from './internal/pool-load';
import { ReadCache } from '../../observability/read-cache';

describe('HealthService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports uptime measured from construction', () => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const service = new HealthService();

    vi.setSystemTime(new Date('2026-01-01T00:00:12.500Z'));
    const report = service.report();

    expect(report.uptime_seconds).toBe(12.5);
    expect(report.started_at).toBe('2026-01-01T00:00:00.000Z');
    expect(report.checked_at).toBe('2026-01-01T00:00:12.500Z');
    expect(report.status).toBe('ok');
  });

  it('checks neither Postgres nor Redis: only its own measures beside liveness', () => {
    // Liveness must not grow into a dependency check by accident: a health
    // endpoint that appears to cover a dependency it never checks is worse than
    // one that never claimed to.
    const report = new HealthService().report();

    expect(Object.keys(report).sort()).toEqual([
      'checked_at',
      'db_jobs_pool',
      'db_pool',
      'event_loop',
      'service',
      'started_at',
      'status',
      'uptime_seconds',
    ]);
  });
});

describe('GET /health', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [HealthModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 with a live report', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', service: 'api' });
  });
});

describe('the event loop delay (T-2029)', () => {
  const histogram = (over: Partial<DelayHistogram> & { p?: Record<number, number> }) => {
    const h = {
      max: 0,
      count: 0,
      resets: 0,
      percentile: (p: number) => over.p?.[p] ?? 0,
      reset() {
        h.resets += 1;
      },
      ...over,
    };
    return h;
  };

  it('reads a closed minute in milliseconds and resets for the next', () => {
    // Raw samples include the 20 ms interval, which is taken off.
    const h = histogram({ max: 832_400_000, count: 3000, p: { 50: 30_100_000, 99: 68_260_000 } });
    expect(closeWindow(h, new Date('2026-12-06T14:00:00Z'))).toEqual({
      window_seconds: WINDOW_SECONDS,
      p50_ms: 10.1,
      p99_ms: 48.3,
      max_ms: 812.4,
      measured_at: '2026-12-06T14:00:00.000Z',
    });
    expect(h.resets).toBe(1);
  });

  it('reads an idle loop near 0, never below it', () => {
    const idle = histogram({ max: 23_300_000, count: 3000, p: { 50: 20_050_000, 99: 21_000_000 } });
    expect(closeWindow(idle, new Date('2026-12-06T14:00:00Z'))).toMatchObject({
      p50_ms: 0.1,
      p99_ms: 1,
      max_ms: 3.3,
    });
    const under = histogram({ max: 19_000_000, count: 10, p: { 50: 19_000_000, 99: 19_000_000 } });
    expect(closeWindow(under, new Date())).toMatchObject({ p50_ms: 0, p99_ms: 0, max_ms: 0 });
  });

  it('says null, never a made-up zero, when nothing was sampled', () => {
    const h = histogram({ max: 0, count: 0 });
    expect(closeWindow(h, new Date())).toBeNull();
    expect(h.resets).toBe(1);
  });

  it('is null in the report until the first minute closes, and never changes status', () => {
    const service = new HealthService();
    expect(service.report().event_loop).toBeNull();
    service.onModuleInit();
    try {
      // A known histogram in place of the process's, so the window is certain.
      const held = service as unknown as { histogram: { disable(): void } };
      held.histogram.disable();
      held.histogram = Object.assign(
        histogram({ max: 60_000_000, count: 3000, p: { 50: 21_000_000, 99: 45_000_000 } }),
        { disable() {} },
      );
      service.closeMinute(new Date('2026-12-06T14:01:00Z'));
      const report = service.report();
      expect(report.status).toBe('ok');
      expect(report.event_loop).toEqual({
        window_seconds: WINDOW_SECONDS,
        p50_ms: 1,
        p99_ms: 25,
        max_ms: 40,
        measured_at: '2026-12-06T14:01:00.000Z',
      });
    } finally {
      service.onModuleDestroy();
    }
  });
});

/** T-2042: the database pool, a minute at a time. */
describe('the database pool load', () => {
  const counts = (total: number, idle: number, waiting: number, max?: number) => ({
    totalCount: total,
    idleCount: idle,
    waitingCount: waiting,
    ...(max === undefined ? {} : { options: { max } }),
  });

  it('keeps the minute peaks and resets for the next', () => {
    const sampler = new PoolSampler();
    sampler.sample(counts(3, 2, 0, 10));
    sampler.sample(counts(10, 0, 4, 10));
    sampler.sample(counts(10, 1, 1, 10));
    const at = new Date('2026-12-07T18:00:00.000Z');
    expect(sampler.close(counts(5, 5, 0, 10), 60, at)).toEqual({
      window_seconds: 60,
      size: 10,
      in_use_max: 10,
      waiting_max: 4,
      waiting_samples: 2,
      samples: 3,
      measured_at: '2026-12-07T18:00:00.000Z',
    });
    expect(sampler.close(counts(5, 5, 0, 10), 60, at)).toBeNull();
  });

  it('says null for a size the pool does not give', () => {
    const sampler = new PoolSampler();
    sampler.sample(counts(1, 1, 0));
    expect(sampler.close(counts(1, 1, 0), 60, new Date(0))?.size).toBeNull();
  });

  it('reports the pool in /health once a minute closes, and never changes status', () => {
    vi.useFakeTimers();
    try {
      const service = new HealthService(counts(4, 1, 2, 10));
      expect(service.report().db_pool).toBeNull();
      service.onModuleInit();
      vi.advanceTimersByTime(3000);
      service.closeMinute(new Date('2026-12-07T18:01:00.000Z'));
      const report = service.report();
      expect(report.status).toBe('ok');
      expect(report.db_pool).toMatchObject({ in_use_max: 3, waiting_max: 2, size: 10 });
      expect(report.db_pool?.samples).toBeGreaterThanOrEqual(3);
      service.onModuleDestroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is null with no pool', () => {
    expect(new HealthService().report().db_pool).toBeNull();
  });

  it('reports the request and the jobs pool apart, and logs a line for each (T-2077)', () => {
    vi.useFakeTimers();
    try {
      const service = new HealthService(counts(7, 0, 5, 7), counts(2, 1, 0, 3));
      const log = vi.spyOn(
        (service as unknown as { logger: { log: (...args: unknown[]) => void } }).logger,
        'log',
      );
      service.onModuleInit();
      vi.advanceTimersByTime(3000);
      service.closeMinute(new Date('2026-12-10T18:00:00.000Z'));
      const report = service.report();
      expect(report.db_pool).toMatchObject({ size: 7, in_use_max: 7, waiting_max: 5 });
      expect(report.db_jobs_pool).toMatchObject({ size: 3, in_use_max: 1, waiting_max: 0 });
      const pools = log.mock.calls
        .map(([, fields]) => fields as { event?: string; pool?: string })
        .filter((fields) => fields?.event === 'database.pool')
        .map((fields) => fields.pool);
      expect(pools).toEqual(['requests', 'jobs']);
      service.onModuleDestroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is null for the jobs pool when the process has none', () => {
    expect(new HealthService(counts(1, 1, 0, 7)).report().db_jobs_pool).toBeNull();
  });
});

/** T-2065 (D-503): the read caches' counts, logged with the minute. */
describe('the read cache counts', () => {
  it('logs read_cache once a minute with each cache by name', async () => {
    const kept = new ReadCache<string>({
      name: 'spec.health',
      maxEntries: 10,
      maxBytes: 1000,
      ttlMs: () => 1000,
      enabled: true,
    });
    await kept.get('k', async () => 'v');
    await kept.get('k', async () => 'v');
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const service = new HealthService();
    service.onModuleInit();
    try {
      service.closeMinute(new Date('2026-12-10T10:01:00.000Z'));
      const line = log.mock.calls.find((c) => (c[1] as { event?: string })?.event === 'read_cache');
      expect(line?.[1]).toMatchObject({ 'spec.health': { hits: 1, misses: 1, entries: 1 } });
    } finally {
      service.onModuleDestroy();
      log.mockRestore();
    }
  });
});
