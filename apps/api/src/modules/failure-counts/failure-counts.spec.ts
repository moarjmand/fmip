import { EventEmitter } from 'node:events';
import type { Worker } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import {
  FailureCountsService,
  SHUTDOWN_FLUSH_MS,
  SHUTDOWN_FLUSH_ROUNDS,
  UNNAMED_JOB,
} from './failure-counts.service';
import type { FailureCountsStore } from './internal/failure-counts-store';
import {
  DEFAULT_WINDOW_HOURS,
  type HttpErrorRow,
  type JobFailureRow,
  MAX_WINDOW_HOURS,
  hourOf,
  queueFailures,
  retentionCutoff,
  routeErrors,
  routeKey,
  windowHours,
  windowStart,
} from './internal/summarise';

const at = (iso: string): Date => new Date(iso);

describe('the buckets', () => {
  it('counts a failure in its UTC hour', () => {
    expect(hourOf(at('2026-09-28T13:59:59.999Z')).toISOString()).toBe('2026-09-28T13:00:00.000Z');
    expect(hourOf(at('2026-09-28T14:00:00.000Z')).toISOString()).toBe('2026-09-28T14:00:00.000Z');
    // An offset changes nothing: the bucket is the UTC hour.
    expect(hourOf(at('2026-09-28T17:45:00+03:30')).toISOString()).toBe('2026-09-28T14:00:00.000Z');
  });

  it('a window of n hours starts n - 1 hours before the current one', () => {
    const now = at('2026-09-28T13:20:00Z');
    expect(windowStart(now, 1).toISOString()).toBe('2026-09-28T13:00:00.000Z');
    expect(windowStart(now, 24).toISOString()).toBe('2026-09-27T14:00:00.000Z');
  });

  it('keeps thirty days', () => {
    expect(retentionCutoff(at('2026-09-28T13:20:00Z')).toISOString()).toBe(
      '2026-08-29T13:00:00.000Z',
    );
  });

  it('reads ?hours= as a whole number from 1 to the retention, 24 when absent', () => {
    expect(windowHours(undefined)).toBe(DEFAULT_WINDOW_HOURS);
    expect(windowHours('')).toBe(DEFAULT_WINDOW_HOURS);
    expect(windowHours('1')).toBe(1);
    expect(windowHours(['6', '12'])).toBe(6);
    expect(windowHours(String(MAX_WINDOW_HOURS))).toBe(720);
    for (const bad of ['0', '721', '-1', '1.5', 'day', '99999'])
      expect(windowHours(bad)).toBeNull();
  });

  it('counts under the route template, never a URL, and says when no route matched', () => {
    expect(routeKey('/fixtures/:fixtureId')).toBe('/fixtures/:fixtureId');
    expect(routeKey(undefined)).toBe('(no route)');
    expect(routeKey('x'.repeat(400))).toHaveLength(300);
  });
});

describe('routeErrors', () => {
  const row = (over: Partial<HttpErrorRow>): HttpErrorRow => ({
    hour: at('2026-09-28T10:00:00Z'),
    method: 'GET',
    route: '/scores',
    status: 500,
    count: 1,
    last_request_id: 'req-00000001',
    last_at: at('2026-09-28T10:05:00Z'),
    ...over,
  });

  it('adds statuses and hours per route, keeps the newest request id, most failures first', () => {
    const routes = routeErrors([
      row({ count: 2 }),
      row({
        status: 503,
        count: 1,
        last_request_id: 'req-00000002',
        last_at: at('2026-09-28T10:30:00Z'),
      }),
      row({
        hour: at('2026-09-28T11:00:00Z'),
        count: 4,
        last_request_id: 'req-00000003',
        last_at: at('2026-09-28T11:10:00Z'),
      }),
      row({ route: '/fixtures/:fixtureId', count: 1 }),
      row({ method: 'POST', count: 1 }),
    ]);
    expect(routes.map((r) => `${r.method} ${r.route}`)).toEqual([
      'GET /scores',
      'GET /fixtures/:fixtureId',
      'POST /scores',
    ]);
    expect(routes[0]).toEqual({
      method: 'GET',
      route: '/scores',
      total: 7,
      by_status: { '500': 6, '503': 1 },
      newest: { at: '2026-09-28T11:10:00.000Z', status: 500, request_id: 'req-00000003' },
      hours: [
        { hour: '2026-09-28T10:00:00.000Z', count: 3 },
        { hour: '2026-09-28T11:00:00.000Z', count: 4 },
      ],
    });
  });

  it('is empty when nothing was recorded', () => {
    expect(routeErrors([])).toEqual([]);
  });
});

describe('queueFailures', () => {
  const row = (over: Partial<JobFailureRow>): JobFailureRow => ({
    hour: at('2026-09-28T10:00:00Z'),
    queue: 'ingestion',
    job: 'live',
    kind: 'failed',
    count: 1,
    last_job_id: 'repeat:live:1',
    last_at: at('2026-09-28T10:01:00Z'),
    ...over,
  });

  it('adds kinds and job names per queue and keeps the newest', () => {
    const [ingestion, news] = queueFailures([
      row({ count: 3 }),
      row({ job: 'fixtures', count: 1, last_at: at('2026-09-28T10:07:00Z'), last_job_id: 'f-9' }),
      row({ job: UNNAMED_JOB, kind: 'stalled', count: 1, last_job_id: 's-1' }),
      row({ queue: 'news', job: 'fetch', count: 1 }),
    ]);
    expect(ingestion).toMatchObject({
      queue: 'ingestion',
      total: 5,
      by_kind: { failed: 4, stalled: 1 },
      by_job: { live: 3, fixtures: 1, '*': 1 },
      newest: { at: '2026-09-28T10:07:00.000Z', kind: 'failed', job: 'fixtures', job_id: 'f-9' },
      hours: [{ hour: '2026-09-28T10:00:00.000Z', count: 5 }],
    });
    expect(news?.total).toBe(1);
  });
});

describe('FailureCountsService', () => {
  const fakeStore = () => ({
    addHttpError: vi.fn(() => Promise.resolve()),
    addJobFailure: vi.fn((_e: { queue: string; job: string; kind: string; jobId: string | null }) =>
      Promise.resolve(),
    ),
    prune: vi.fn(() => Promise.resolve()),
    httpErrors: vi.fn(() => Promise.resolve([])),
    jobFailures: vi.fn(() => Promise.resolve([])),
  });

  it('records a 5xx in its hour, under the template, with the request id and nothing else', async () => {
    const store = fakeStore();
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    await service.recordHttpError({
      method: 'GET',
      route: '/fixtures/:fixtureId',
      status: 500,
      requestId: 'req-12345678',
      at: at('2026-09-28T10:42:00Z'),
    });
    expect(store.addHttpError).not.toHaveBeenCalled(); // held until the flush (T-2071)
    await service.flush();
    expect(store.addHttpError).toHaveBeenCalledWith({
      hour: at('2026-09-28T10:00:00Z'),
      method: 'GET',
      route: '/fixtures/:fixtureId',
      status: 500,
      count: 1,
      requestId: 'req-12345678',
      at: at('2026-09-28T10:42:00Z'),
    });
  });

  it('writes a storm of busy 503s as one upsert per route and hour, never one per answer (T-2071)', async () => {
    const store = fakeStore();
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    for (let i = 0; i < 300; i += 1) {
      await service.recordHttpError({
        method: 'GET',
        route: '/players/:id',
        status: 503,
        requestId: `req-busy-${String(i).padStart(4, '0')}`,
        at: new Date(at('2026-12-09T11:07:00Z').getTime() + i * 1000),
      });
    }
    await service.recordHttpError({
      method: 'GET',
      route: '/teams/:id',
      status: 503,
      requestId: 'req-team-0001',
      at: at('2026-12-09T11:08:00Z'),
    });
    expect(store.addHttpError).not.toHaveBeenCalled();
    // The admin report writes what is held before it reads.
    await service.report(1, at('2026-12-09T11:20:00Z'));
    expect(store.addHttpError).toHaveBeenCalledTimes(2);
    expect(store.addHttpError).toHaveBeenCalledWith({
      hour: at('2026-12-09T11:00:00Z'),
      method: 'GET',
      route: '/players/:id',
      status: 503,
      count: 300,
      requestId: 'req-busy-0299',
      at: at('2026-12-09T11:11:59Z'),
    });
    await service.flush();
    expect(store.addHttpError).toHaveBeenCalledTimes(2); // nothing new, nothing written
  });

  it('never throws when the count cannot be written, and keeps it for the next flush', async () => {
    const store = fakeStore();
    store.addHttpError.mockRejectedValueOnce(new Error('database gone'));
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    const seen = { method: 'GET', route: '/x', status: 500, requestId: 'req-12345678' };
    await expect(service.recordHttpError(seen)).resolves.toBeUndefined();
    await expect(service.flush()).resolves.toBeUndefined();
    await service.recordHttpError({ ...seen, requestId: 'req-87654321' });
    await service.flush();
    expect(store.addHttpError).toHaveBeenCalledTimes(2);
    expect(store.addHttpError).toHaveBeenLastCalledWith(
      expect.objectContaining({ count: 2, requestId: 'req-87654321' }),
    );
  });

  it('writes what it holds when the application shuts down, and stops its timer', async () => {
    const store = fakeStore();
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    service.onModuleInit();
    await service.recordHttpError({ method: 'POST', route: '/x', status: 502, requestId: 'r-1' });
    await service.onApplicationShutdown();
    expect(store.addHttpError).toHaveBeenCalledTimes(1);
  });

  it('at shutdown, writes a 5xx recorded while a timer flush was in flight (rev-2026-12-11-01)', async () => {
    const store = fakeStore();
    let release: () => void = () => undefined;
    store.addHttpError.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    await service.recordHttpError({ method: 'GET', route: '/a', status: 503, requestId: 'r-1' });
    const inFlight = service.flush(); // the timer's flush, its batch already taken
    await service.recordHttpError({ method: 'GET', route: '/b', status: 503, requestId: 'r-2' });
    const shutdown = service.onApplicationShutdown();
    release();
    await inFlight;
    await shutdown;
    expect(store.addHttpError).toHaveBeenCalledTimes(2);
    expect(store.addHttpError).toHaveBeenNthCalledWith(1, expect.objectContaining({ route: '/a' }));
    expect(store.addHttpError).toHaveBeenNthCalledWith(2, expect.objectContaining({ route: '/b' }));
  });

  it('at shutdown, gives up after a bounded number of flushes when the database is gone', async () => {
    const store = fakeStore();
    store.addHttpError.mockRejectedValue(new Error('database gone'));
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    await service.recordHttpError({ method: 'GET', route: '/a', status: 500, requestId: 'r-1' });
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
    expect(store.addHttpError).toHaveBeenCalledTimes(SHUTDOWN_FLUSH_ROUNDS);
  });

  it('at shutdown, stops waiting for a database that never answers', async () => {
    vi.useFakeTimers();
    try {
      const store = fakeStore();
      store.addHttpError.mockImplementation(() => new Promise<void>(() => undefined));
      const service = new FailureCountsService(store as unknown as FailureCountsStore);
      await service.recordHttpError({ method: 'GET', route: '/a', status: 500, requestId: 'r-1' });
      const shutdown = service.onApplicationShutdown();
      await vi.advanceTimersByTimeAsync(SHUTDOWN_FLUSH_MS);
      await expect(shutdown).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('prunes past the retention at most once an hour', async () => {
    const store = fakeStore();
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    const base = at('2026-09-28T10:00:00Z').getTime();
    for (const minutes of [0, 10, 59, 61]) {
      await service.recordJobFailure({
        queue: 'news',
        job: 'fetch',
        jobId: '1',
        kind: 'failed',
        at: new Date(base + minutes * 60_000),
      });
    }
    // The prune runs on the wall clock, not the recorded time; two writes
    // within the same hour of wall clock are one prune.
    expect(store.prune).toHaveBeenCalledTimes(1);
  });

  it('counts a worker failed and stalled events under its queue', async () => {
    const store = fakeStore();
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    const worker = new EventEmitter();
    service.watch(worker as unknown as Pick<Worker, 'on'>, 'ingestion');
    worker.emit('failed', { name: 'live', id: 'repeat:live:9' }, new Error('boom'));
    worker.emit('stalled', 'repeat:lineups:3', 'active');
    worker.emit('failed', undefined, new Error('no job'));
    await new Promise((resolve) => setImmediate(resolve));
    expect(store.addJobFailure.mock.calls.map(([e]) => [e.queue, e.job, e.kind, e.jobId])).toEqual([
      ['ingestion', 'live', 'failed', 'repeat:live:9'],
      ['ingestion', UNNAMED_JOB, 'stalled', 'repeat:lineups:3'],
      ['ingestion', UNNAMED_JOB, 'failed', null],
    ]);
  });

  it('reports the window with the retention stated', async () => {
    const store = fakeStore();
    const service = new FailureCountsService(store as unknown as FailureCountsStore);
    const report = await service.report(6, at('2026-09-28T10:30:00Z'));
    expect(report).toEqual({
      generated_at: '2026-09-28T10:30:00.000Z',
      since: '2026-09-28T05:00:00.000Z',
      window_hours: 6,
      retention_days: 30,
      http_errors: [],
      job_failures: [],
    });
    expect(store.httpErrors).toHaveBeenCalledWith(at('2026-09-28T05:00:00Z'));
  });
});
