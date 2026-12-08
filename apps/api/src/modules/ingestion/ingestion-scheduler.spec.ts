import { describe, expect, it, vi } from 'vitest';

// The queues and workers are BullMQ's; the start test only checks what is put where.
const bull = vi.hoisted(() => ({
  queues: [] as { name: string; upsertJobScheduler: unknown; removeJobScheduler: unknown }[],
  workers: [] as { name: string; opts: { concurrency?: number } }[],
}));
vi.mock('bullmq', () => ({
  Queue: class {
    upsertJobScheduler = vi.fn().mockResolvedValue(undefined);
    removeJobScheduler = vi.fn().mockResolvedValue(true);
    close = vi.fn().mockResolvedValue(undefined);
    constructor(public name: string) {
      bull.queues.push(this);
    }
  },
  Worker: class {
    on = vi.fn();
    close = vi.fn().mockResolvedValue(undefined);
    constructor(
      public name: string,
      _processor: unknown,
      public opts: { concurrency?: number },
    ) {
      bull.workers.push(this);
    }
  },
}));
import type { ForecastTriggersService } from '../forecast/forecast-triggers.service';
import type { FailureCountsService } from '../failure-counts/failure-counts.service';
import type { IngestionJobsService } from './ingestion-jobs.service';
import {
  FORECAST_JOB,
  INGESTION_LIVE_QUEUE,
  INGESTION_QUEUE,
  IngestionSchedulerService,
  queueOf,
} from './ingestion-scheduler.service';
import { INGEST_JOBS } from './internal/sources';

function scheduler() {
  const report = { considered: 3, computed: { early: 2 }, indexes: 4, skipped: {} };
  const jobs = {
    run: vi.fn().mockResolvedValue({ job: 'fixtures' }),
    recheckPastTable: vi.fn().mockResolvedValue(null),
  };
  const forecasts = {
    runDue: vi.fn().mockResolvedValue(report),
    evaluateFinished: vi.fn().mockResolvedValue({ fixtures: 1, added: 2 }),
  };
  const service = new IngestionSchedulerService(
    jobs as unknown as IngestionJobsService,
    forecasts as unknown as ForecastTriggersService,
    {} as FailureCountsService,
  );
  return { service, jobs, forecasts, report };
}

describe('IngestionSchedulerService.dispatch', () => {
  it('sends the forecast tick to the forecast triggers and the evaluation, not to the ingestion jobs', async () => {
    const { service, jobs, forecasts, report } = scheduler();
    await expect(service.dispatch(FORECAST_JOB)).resolves.toEqual({
      ...report,
      evaluated: { fixtures: 1, added: 2 },
    });
    expect(forecasts.runDue).toHaveBeenCalledOnce();
    expect(forecasts.evaluateFinished).toHaveBeenCalledOnce();
    expect(jobs.run).not.toHaveBeenCalled();
  });

  it('sends an ingestion job to the ingestion jobs', async () => {
    const { service, jobs, forecasts } = scheduler();
    await service.dispatch('fixtures');
    expect(jobs.run).toHaveBeenCalledWith('fixtures');
    expect(jobs.recheckPastTable).not.toHaveBeenCalled();
    expect(forecasts.runDue).not.toHaveBeenCalled();
  });

  it('compares one past season again after the standings run, and its failure does not fail the tick (T-2012)', async () => {
    const { service, jobs } = scheduler();
    jobs.run.mockResolvedValue({ job: 'standings' });
    await expect(service.dispatch('standings')).resolves.toEqual({ job: 'standings' });
    expect(jobs.recheckPastTable).toHaveBeenCalledOnce();
    expect(jobs.run.mock.invocationCallOrder[0]).toBeLessThan(
      jobs.recheckPastTable.mock.invocationCallOrder[0] ?? 0,
    );

    jobs.recheckPastTable.mockRejectedValueOnce(new Error('provider down'));
    await expect(service.dispatch('standings')).resolves.toEqual({ job: 'standings' });
  });

  it('refuses a name it does not know rather than succeeding silently', async () => {
    const { service, jobs, forecasts } = scheduler();
    await expect(service.dispatch('nothing-by-this-name')).rejects.toThrow(/unknown scheduled job/);
    expect(jobs.run).not.toHaveBeenCalled();
    expect(forecasts.runDue).not.toHaveBeenCalled();
  });
});

/**
 * T-2018 (D-486): with one worker, the live tick waited behind the post-match
 * run, up to 298 s. It has a worker of its own; the rest share the other.
 */
describe('IngestionSchedulerService.start', () => {
  it('puts the live job alone on its own queue and worker, one at a time', async () => {
    bull.queues.length = 0;
    bull.workers.length = 0;
    const watch = vi.fn();
    const service = new IngestionSchedulerService(
      {} as IngestionJobsService,
      {} as ForecastTriggersService,
      { watch } as unknown as FailureCountsService,
    );
    await service.start('redis://localhost:6379');

    expect(bull.workers.map((w) => [w.name, w.opts.concurrency])).toEqual([
      [INGESTION_QUEUE, 1],
      [INGESTION_LIVE_QUEUE, 1],
    ]);
    expect(watch.mock.calls.map((c) => c[1])).toEqual([INGESTION_QUEUE, INGESTION_LIVE_QUEUE]);

    const scheduled = (name: string) => {
      const queue = bull.queues.find((q) => q.name === name);
      const upsert = queue?.upsertJobScheduler as ReturnType<typeof vi.fn>;
      return upsert.mock.calls.map((c) => c[0] as string);
    };
    expect(scheduled(INGESTION_LIVE_QUEUE)).toEqual(['live']);
    expect(scheduled(INGESTION_QUEUE)).toEqual([
      ...INGEST_JOBS.filter((j) => j !== 'live'),
      FORECAST_JOB,
    ]);
    // The live scheduler an older deploy left on the shared queue is removed.
    const shared = bull.queues.find((q) => q.name === INGESTION_QUEUE);
    expect(shared?.removeJobScheduler).toHaveBeenCalledWith('live');

    await service.onApplicationShutdown();
  });

  it('names the queue of each job', () => {
    expect(queueOf('live')).toBe(INGESTION_LIVE_QUEUE);
    for (const job of INGEST_JOBS.filter((j) => j !== 'live')) {
      expect(queueOf(job)).toBe(INGESTION_QUEUE);
    }
  });
});
