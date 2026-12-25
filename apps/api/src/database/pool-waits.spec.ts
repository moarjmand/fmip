import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from './database.module';
import { LONG_WAIT_MS, PoolWaits, waitsOf } from './pool-waits';

/** T-2265: how long callers wait for a connection, and what holds the pool meanwhile. */
describe('PoolWaits', () => {
  it('sums the waits of a window, keeps the longest and starts afresh', () => {
    let now = 0;
    const waits = new PoolWaits(() => now);
    const first = waits.begin();
    now = 10;
    const second = waits.begin();
    now = 40;
    first();
    now = 50;
    second();
    expect(waits.take()).toEqual({
      waits: 2,
      wait_total_ms: 80,
      wait_longest_ms: 40,
      holders: [],
    });
    expect(waits.take()).toEqual({
      waits: 0,
      wait_total_ms: 0,
      wait_longest_ms: null,
      holders: [],
    });
  });
});

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('a measured pool', () => {
  let pool: Pool;
  beforeAll(() => {
    pool = createPool(DATABASE_URL!, undefined, { max: 1, waitMs: 700 });
  });
  afterAll(async () => {
    await pool.end();
  });
  const take = () => waitsOf(pool)!.take();

  it('counts no wait while a connection is free, the first one included', async () => {
    await pool.query('SELECT 1');
    await pool.query('SELECT 1');
    expect(take()).toMatchObject({ waits: 0, wait_longest_ms: null });
  });

  it('times a query that waits, and writes down what held the connection', async () => {
    const [held, waited] = await Promise.all([
      pool.query('SELECT pg_sleep($1)', [(LONG_WAIT_MS + 150) / 1000]),
      pool.query('SELECT 2 AS two'),
    ]);
    expect(held.rowCount).toBe(1);
    expect(waited.rows).toEqual([{ two: 2 }]);
    const window = take();
    expect(window.waits).toBe(1);
    expect(window.wait_longest_ms).toBeGreaterThanOrEqual(LONG_WAIT_MS);
    expect(window.holders).toHaveLength(1);
    expect(window.holders[0]!.statement).toBe('SELECT pg_sleep($1)');
    expect(window.holders[0]!.held_ms).toBeGreaterThan(0);
  });

  it('counts a checkout by promise, and one the wait limit refused', async () => {
    const client: PoolClient = await pool.connect();
    await expect(pool.connect()).rejects.toThrow(/timeout exceeded/);
    const next = pool.connect();
    client.release();
    (await next).release();
    const window = take();
    expect(window.waits).toBe(2);
    expect(window.wait_longest_ms).toBeGreaterThanOrEqual(600);
    // Held, and running nothing.
    expect(window.holders).toEqual([{ held_ms: expect.any(Number) as number, statement: null }]);
    await pool.query('SELECT 1');
    expect(take().waits).toBe(0);
  });
});
