import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createPool,
  databaseUrlFromEnv,
  DEFAULT_JOBS_POOL_MAX,
  DEFAULT_JOBS_POOL_WAIT_MS,
  DEFAULT_POOL_MAX,
  DEFAULT_POOL_WAIT_MS,
  MIN_POOL_MAX,
  MIN_REQUEST_POOL_MAX,
  poolSettingsFromEnv,
  RoutingPool,
} from './database.module';
import { runAsJob, runAsRequest } from './request-scope';

const DATABASE_URL = process.env.DATABASE_URL;

describe('databaseUrlFromEnv', () => {
  it('refuses to guess when DATABASE_URL is missing', () => {
    expect(() => databaseUrlFromEnv({})).toThrow(/DATABASE_URL is not set/);
    expect(databaseUrlFromEnv({ DATABASE_URL: 'postgres://x/y' })).toBe('postgres://x/y');
  });
});

describe('poolSettingsFromEnv (T-2063, T-2077, T-2115)', () => {
  const split = (requests: number, waitMs: number, jobs: number, jobsWaitMs: number) => ({
    requests: { max: requests, waitMs },
    jobs: { max: jobs, waitMs: jobsWaitMs },
  });

  it('defaults to 10 in all: 7 for requests with a 5 s wait, 3 for jobs with 30 s', () => {
    expect(DEFAULT_POOL_MAX).toBe(10);
    expect(DEFAULT_POOL_WAIT_MS).toBe(5000);
    expect(DEFAULT_JOBS_POOL_MAX).toBe(3);
    expect(DEFAULT_JOBS_POOL_WAIT_MS).toBe(30_000);
    expect(poolSettingsFromEnv({})).toEqual(split(7, 5000, 3, 30_000));
    expect(
      poolSettingsFromEnv({
        DATABASE_POOL_MAX: '',
        DATABASE_POOL_WAIT_MS: ' ',
        DATABASE_JOBS_POOL_MAX: '',
        DATABASE_JOBS_POOL_WAIT_MS: '',
      }),
    ).toEqual(split(7, 5000, 3, 30_000));
  });

  it('never lets the two pools together pass the total', () => {
    for (let total = MIN_POOL_MAX; total <= 10; total += 1) {
      const { requests, jobs } = poolSettingsFromEnv({ DATABASE_POOL_MAX: String(total) });
      expect(requests.max + jobs.max).toBe(total);
      expect(requests.max).toBeGreaterThanOrEqual(MIN_REQUEST_POOL_MAX);
      expect(jobs.max).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps two request connections, one for the change feed LISTEN and one for requests (T-2115)', () => {
    expect(MIN_REQUEST_POOL_MAX).toBe(2);
    expect(MIN_POOL_MAX).toBe(3);
    // A small total shrinks the jobs default rather than the request floor.
    expect(poolSettingsFromEnv({ DATABASE_POOL_MAX: '3' })).toEqual(split(2, 5000, 1, 30_000));
    expect(poolSettingsFromEnv({ DATABASE_POOL_MAX: '4' })).toEqual(split(2, 5000, 2, 30_000));
    expect(poolSettingsFromEnv({ DATABASE_POOL_MAX: '5' })).toEqual(split(2, 5000, 3, 30_000));
    expect(poolSettingsFromEnv({ DATABASE_POOL_MAX: '6' })).toEqual(split(3, 5000, 3, 30_000));
    // An explicit jobs size that would leave requests one connection is refused.
    expect(() =>
      poolSettingsFromEnv({ DATABASE_POOL_MAX: '4', DATABASE_JOBS_POOL_MAX: '3' }),
    ).toThrow(/DATABASE_JOBS_POOL_MAX must be a whole number from 1 to 2/);
  });

  it('reads values inside the bounds', () => {
    expect(
      poolSettingsFromEnv({
        DATABASE_POOL_MAX: '3',
        DATABASE_POOL_WAIT_MS: '100',
        DATABASE_JOBS_POOL_MAX: '1',
        DATABASE_JOBS_POOL_WAIT_MS: '100',
      }),
    ).toEqual(split(2, 100, 1, 100));
    expect(
      poolSettingsFromEnv({
        DATABASE_POOL_MAX: ' 10 ',
        DATABASE_POOL_WAIT_MS: '60000',
        DATABASE_JOBS_POOL_MAX: '8',
        DATABASE_JOBS_POOL_WAIT_MS: '120000',
      }),
    ).toEqual(split(2, 60_000, 8, 120_000));
  });

  it.each(['0', '1', '2', '11', '20', '-3', '2.5', 'twenty', '1e1x'])(
    'refuses DATABASE_POOL_MAX=%s',
    (raw) => {
      expect(() => poolSettingsFromEnv({ DATABASE_POOL_MAX: raw })).toThrow(
        /DATABASE_POOL_MAX must be a whole number from 3 to 10/,
      );
    },
  );

  it.each([
    ['0', '10'],
    ['10', '10'],
    ['9', '10'],
    ['5', '5'],
    ['4', '5'],
    ['1.5', '10'],
    ['three', '10'],
  ])('refuses DATABASE_JOBS_POOL_MAX=%s with a total of %s', (raw, total) => {
    expect(() =>
      poolSettingsFromEnv({ DATABASE_POOL_MAX: total, DATABASE_JOBS_POOL_MAX: raw }),
    ).toThrow(
      new RegExp(`DATABASE_JOBS_POOL_MAX must be a whole number from 1 to ${Number(total) - 2}`),
    );
  });

  it.each(['0', '99', '60001', '5s', 'NaN'])('refuses DATABASE_POOL_WAIT_MS=%s', (raw) => {
    expect(() => poolSettingsFromEnv({ DATABASE_POOL_WAIT_MS: raw })).toThrow(
      /DATABASE_POOL_WAIT_MS must be a whole number from 100 to 60000/,
    );
  });

  it.each(['0', '99', '120001', '30s'])('refuses DATABASE_JOBS_POOL_WAIT_MS=%s', (raw) => {
    expect(() => poolSettingsFromEnv({ DATABASE_JOBS_POOL_WAIT_MS: raw })).toThrow(
      /DATABASE_JOBS_POOL_WAIT_MS must be a whole number from 100 to 120000/,
    );
  });
});

describe('RoutingPool (T-2077)', () => {
  const fake = (max: number) =>
    ({
      options: { max },
      query: vi.fn(async () => ({ rows: [] })),
      connect: vi.fn(async () => ({ release: vi.fn() })),
      end: vi.fn(async () => undefined),
    }) as unknown as Pool & { query: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn> };

  it('sends request-scope work to the request pool and everything else to the jobs pool', async () => {
    const requests = fake(7);
    const jobs = fake(3);
    const router = new RoutingPool(requests, jobs);
    expect(router).toBeInstanceOf(Pool);
    expect(router.options.max).toBe(10);

    await router.query('SELECT 1');
    await router.connect();
    expect(jobs.query).toHaveBeenCalledWith('SELECT 1');
    expect(jobs.connect).toHaveBeenCalledTimes(1);

    await runAsRequest(async () => {
      // Still the request's work after an await and inside a timer.
      await new Promise((resolve) => setTimeout(resolve, 1));
      await router.query('SELECT 2', [1]);
      await router.connect();
      // Work a request hands to the process is the jobs pool's again.
      await runAsJob(() => router.query('SELECT 3'));
    });
    expect(requests.query).toHaveBeenCalledWith('SELECT 2', [1]);
    expect(requests.connect).toHaveBeenCalledTimes(1);
    expect(jobs.query).toHaveBeenCalledWith('SELECT 3');
    expect(requests.query).toHaveBeenCalledTimes(1);

    await router.end();
    expect(requests.end).toHaveBeenCalled();
    expect(jobs.end).toHaveBeenCalled();
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'a held request pool does not starve the jobs (T-2077)',
  () => {
    it('answers the job while every request connection is held and a request is queued', async () => {
      const warn = vi.fn();
      // Generous waits: opening a connection counts against them, and a busy
      // machine must not turn this into a test of timing. The 503 past the
      // wait is T-2063's spec below.
      const router = new RoutingPool(
        createPool(DATABASE_URL as string, { warn }, { max: 1, waitMs: 20_000 }),
        createPool(DATABASE_URL as string, { warn }, { max: 1, waitMs: 20_000 }),
      );
      try {
        // A page burst: every connection of the request pool taken, and
        // another request queued behind it.
        const held = await runAsRequest(() => router.connect());
        let queued: Promise<unknown> | undefined;
        try {
          queued = runAsRequest(() => router.query('SELECT 1'));
          await vi.waitFor(() => expect(router.requests.waitingCount).toBe(1));
          // The live run, meanwhile, gets its answer, through `Pool` as every
          // store sees it.
          const asStores: Pool = router;
          const { rows } = await asStores.query<{ ok: number }>('SELECT 1 AS ok');
          expect(rows[0]?.ok).toBe(1);
          expect(router.jobs.totalCount).toBe(1);
          // The request is still waiting for its own pool.
          expect(router.requests.waitingCount).toBe(1);
        } finally {
          held.release();
        }
        await expect(queued).resolves.toBeDefined();
      } finally {
        await router.end();
      }
    }, 60_000);
  },
);

describe('createPool (T-2063)', () => {
  it('builds the pool with the configured size and wait, which /health reports as size', async () => {
    const pool = createPool(
      'postgres://nobody@127.0.0.1:1/none',
      { warn: vi.fn() },
      {
        max: 7,
        waitMs: 1234,
      },
    );
    expect(pool.options.max).toBe(7);
    expect(pool.options.connectionTimeoutMillis).toBe(1234);
    await pool.end();
    const defaults = createPool('postgres://nobody@127.0.0.1:1/none', { warn: vi.fn() });
    expect(defaults.options.max).toBe(10);
    expect(defaults.options.connectionTimeoutMillis).toBe(5000);
    await defaults.end();
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the pool across a database restart (T-1435)',
  () => {
    const warn = vi.fn();
    let pool: Pool;
    let admin: Pool;

    beforeAll(() => {
      pool = createPool(DATABASE_URL as string, { warn } as never);
      admin = new Pool({ connectionString: DATABASE_URL, max: 1 });
    });

    afterAll(async () => {
      await pool.end();
      await admin.end();
    });

    it('drops an idle connection the server ends, logs it, and keeps answering', async () => {
      // One idle connection in the pool, and its backend's pid.
      const { rows } = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const pid = rows[0]?.pid;
      expect(pid).toBeTypeOf('number');
      expect(pool.idleCount).toBe(1);

      // What a restart does to every idle connection. The test adds no listener
      // of its own: without createPool's, this emit throws an unhandled error.
      await admin.query('SELECT pg_terminate_backend($1)', [pid]);
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          'an idle database connection was closed; the pool will reconnect',
          expect.objectContaining({ event: 'database.idle_client_error' }),
        ),
      );
      expect(pool.idleCount).toBe(0);
      const again = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      expect(again.rows[0]?.pid).not.toBe(pid);
    });
  },
);
