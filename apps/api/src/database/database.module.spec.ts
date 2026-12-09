import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createPool,
  databaseUrlFromEnv,
  DEFAULT_POOL_MAX,
  DEFAULT_POOL_WAIT_MS,
  poolSettingsFromEnv,
} from './database.module';

const DATABASE_URL = process.env.DATABASE_URL;

describe('databaseUrlFromEnv', () => {
  it('refuses to guess when DATABASE_URL is missing', () => {
    expect(() => databaseUrlFromEnv({})).toThrow(/DATABASE_URL is not set/);
    expect(databaseUrlFromEnv({ DATABASE_URL: 'postgres://x/y' })).toBe('postgres://x/y');
  });
});

describe('poolSettingsFromEnv (T-2063)', () => {
  it('defaults to 10 connections and a 5 s wait when unset or empty', () => {
    expect(DEFAULT_POOL_MAX).toBe(10);
    expect(DEFAULT_POOL_WAIT_MS).toBe(5000);
    expect(poolSettingsFromEnv({})).toEqual({ max: 10, waitMs: 5000 });
    expect(poolSettingsFromEnv({ DATABASE_POOL_MAX: '', DATABASE_POOL_WAIT_MS: ' ' })).toEqual({
      max: 10,
      waitMs: 5000,
    });
  });

  it('reads values inside the bounds', () => {
    expect(poolSettingsFromEnv({ DATABASE_POOL_MAX: '1', DATABASE_POOL_WAIT_MS: '100' })).toEqual({
      max: 1,
      waitMs: 100,
    });
    expect(
      poolSettingsFromEnv({ DATABASE_POOL_MAX: ' 10 ', DATABASE_POOL_WAIT_MS: '60000' }),
    ).toEqual({ max: 10, waitMs: 60000 });
  });

  it.each(['0', '11', '20', '-3', '2.5', 'twenty', '1e1x'])(
    'refuses DATABASE_POOL_MAX=%s',
    (raw) => {
      expect(() => poolSettingsFromEnv({ DATABASE_POOL_MAX: raw })).toThrow(
        /DATABASE_POOL_MAX must be a whole number from 1 to 10/,
      );
    },
  );

  it.each(['0', '99', '60001', '5s', 'NaN'])('refuses DATABASE_POOL_WAIT_MS=%s', (raw) => {
    expect(() => poolSettingsFromEnv({ DATABASE_POOL_WAIT_MS: raw })).toThrow(
      /DATABASE_POOL_WAIT_MS must be a whole number from 100 to 60000/,
    );
  });
});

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
