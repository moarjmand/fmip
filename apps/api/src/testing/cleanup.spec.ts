import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { deleteRatedAccounts, deleteSettledFixtures, withTriggersOff } from './cleanup';

/**
 * The cleanup convention, made enforceable (`docs/03-project-map.md`).
 *
 * The rule has been written down since T-120 and broken thirteen times since,
 * which is what a rule that only lives in prose does. `ALTER TABLE ... DISABLE
 * TRIGGER` is global: while it is off, a suite running in parallel that asserts
 * the same table is immutable **passes without testing anything**. That has
 * already happened once here, to the moderation schema suite.
 *
 * The list below was the remaining offenders, and it may only ever get
 * shorter. It is empty now, and it stays as a list rather than becoming
 * `toHaveLength(0)` because that is the shape that says what to do if the rule
 * ever has to be suspended for one file: name the file, in public.
 *
 * It is asserted by equality rather than containment on purpose: a converted
 * file that stays on the list is a list nobody trusts, and a new offender is a
 * failing test on the day it is written rather than a note in a review.
 */
const SRC = join(__dirname, '..');

const NOT_YET_CONVERTED: string[] = [];

function specs(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...specs(full));
    else if (entry.name.endsWith('.spec.ts')) found.push(full);
  }
  return found;
}

/** Comments only explain the rule; several files quote it at length. */
const code = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\r\n])\s*\/\/.*/g, '$1');

// Assembled rather than written out, so this file does not match its own
// search and need an exemption. An exemption is a hole, and this is the one
// file whose holes nobody would think to check.
const FORBIDDEN = new RegExp(['DISABLE', 'TRIGGER'].join(' '));

describe('no spec turns a guard off for everybody else', () => {
  it('leaves exactly the files still waiting to be converted', () => {
    const offenders = specs(SRC)
      .filter((file) => FORBIDDEN.test(code(readFileSync(file, 'utf8'))))
      .map((file) => relative(SRC, file).split(sep).join('/'))
      .sort();
    expect(offenders).toEqual([...NOT_YET_CONVERTED].sort());
  });

  it('finds the whole tree, so an empty result is a real result', () => {
    // Without this, a walker that returned nothing would pass the test above
    // the day the list is empty, and keep passing when it broke.
    expect(specs(SRC).length).toBeGreaterThan(50);
  });
});

describe('withTriggersOff', () => {
  const fakePool = (log: string[]) => ({
    connect: async () => ({
      query: async (sql: string) => {
        log.push(sql);
        return undefined;
      },
      release: () => log.push('release'),
    }),
  });

  it('sets the session-local role, never ALTER TABLE, and puts it back', async () => {
    const log: string[] = [];
    await withTriggersOff(fakePool(log) as never, async (client) => {
      await client.query('DELETE FROM forecast');
    });
    expect(log).toEqual([
      "SET session_replication_role = 'replica'",
      'DELETE FROM forecast',
      "SET session_replication_role = 'origin'",
      'release',
    ]);
  });

  it('puts it back when the work throws, and releases the connection', async () => {
    // A connection goes back to the pool carrying whatever session state it
    // left with. One failed cleanup would otherwise hand every later borrower
    // a session with foreign keys switched off.
    const log: string[] = [];
    await expect(
      withTriggersOff(fakePool(log) as never, async () => {
        throw new Error('cleanup blew up');
      }),
    ).rejects.toThrow('cleanup blew up');
    expect(log).toEqual([
      "SET session_replication_role = 'replica'",
      "SET session_replication_role = 'origin'",
      'release',
    ]);
  });
});

describe('deleteRatedAccounts', () => {
  /** A pool whose account deletes fail with each of `failures` in turn, then succeed. */
  const racingPool = (log: string[], failures: object[]) => ({
    connect: async () => ({
      query: async (sql: string) => {
        log.push(sql.split(' WHERE')[0]!);
        return undefined;
      },
      release: () => undefined,
    }),
    query: async (sql: string) => {
      log.push(`pool: ${sql.split(' WHERE')[0]!}`);
      const failure = failures.shift();
      if (failure !== undefined) throw Object.assign(new Error('refused'), failure);
      return undefined;
    },
  });
  const late = { code: '23001', constraint: 'rating_snapshot_user_id_fkey' };
  const ledger = { code: '23001', constraint: 'points_transaction_user_id_fkey' };

  it('clears the rows a late recompute wrote and deletes the accounts again', async () => {
    const log: string[] = [];
    await deleteRatedAccounts(racingPool(log, [late, ledger]) as never, ['a']);
    const round = [
      "SET session_replication_role = 'replica'",
      'DELETE FROM points_transaction',
      'DELETE FROM rating_snapshot',
      "SET session_replication_role = 'origin'",
      'pool: DELETE FROM user_account',
    ];
    expect(log).toEqual([...round, ...round, ...round]);
  });

  it('throws any other refusal at once', async () => {
    const log: string[] = [];
    const other = { code: '23001', constraint: 'audit_log_actor_id_fkey' };
    await expect(
      deleteRatedAccounts(racingPool(log, [other]) as never, ['a']),
    ).rejects.toMatchObject(other);
    expect(log.filter((l) => l.startsWith('pool:'))).toHaveLength(1);
  });

  it('gives up after its attempts rather than looping for ever', async () => {
    const log: string[] = [];
    await expect(
      deleteRatedAccounts(racingPool(log, [late, late, late]) as never, ['a'], 2),
    ).rejects.toMatchObject(late);
    expect(log.filter((l) => l.startsWith('pool:'))).toHaveLength(2);
  });
});

describe('deleteSettledFixtures', () => {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 3 });
  const PL_2025 = '00000000-0000-4000-8000-000000000302';
  afterAll(() => pool.end());

  it('waits for a run another suite has under way, and takes its row with the match', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO fixture (season_id, kickoff_at, status)
       VALUES ($1, now() - interval '3 hours', 'cancelled') RETURNING id`,
      [PL_2025],
    );
    const fixture = rows[0]!.id;
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query(`INSERT INTO settlement_run (fixture_id) VALUES ($1)`, [fixture]);
      const cleaned = deleteSettledFixtures(pool, [fixture]);
      const first = await Promise.race([
        cleaned.then(() => 'cleaned'),
        new Promise((resolve) => setTimeout(() => resolve('waiting'), 300)),
      ]);
      expect(first).toBe('waiting');
      await other.query('COMMIT');
      await cleaned;
    } finally {
      other.release();
    }
    const left = await pool.query(
      `SELECT (SELECT count(*)::int FROM fixture WHERE id = $1) AS matches,
              (SELECT count(*)::int FROM settlement_run WHERE fixture_id = $1) AS runs`,
      [fixture],
    );
    expect(left.rows[0]).toEqual({ matches: 0, runs: 0 });
  });
});
