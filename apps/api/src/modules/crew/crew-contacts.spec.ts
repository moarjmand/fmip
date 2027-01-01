import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CrewDeskStore } from './internal/desk-store';

/**
 * The list of members the crew may speak with, when two do the same at once
 * (T-2521). One transaction, never committed: other files count this list.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the list of members', () => {
  let pool: Pool;
  let client: PoolClient;
  let member: string;
  const by = { actorId: '', reason: 'spec' };
  const person = async (name: string): Promise<string> => {
    const username = `${name}_${Date.now().toString(36)}`;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO user_account (username, display_name, email, country_id, preferred_language,
                                 timezone, accepted_rules_at)
       SELECT $1, 'Spec', $1 || '@example.test', id, 'en', 'UTC', now() FROM country LIMIT 1 RETURNING id`,
      [username],
    );
    return rows[0]!.id;
  };
  const notes = async (): Promise<number> =>
    (await client.query(`SELECT 1 FROM audit_log WHERE target_id = $1`, [member])).rows.length;
  /** The connection of somebody whose write comes right after another person's same one. */
  const second = (meanwhile: string): PoolClient =>
    ({
      query: async (sql: string, values?: unknown[]) => {
        if (/INSERT INTO crew_contact|DELETE FROM crew_contact/.test(sql))
          await client.query(meanwhile, [member]);
        return client.query(sql, values);
      },
    }) as unknown as PoolClient;

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL, max: 1 });
    client = await pool.connect();
  });
  beforeEach(async () => {
    await client.query('BEGIN');
    member = await person('list_a');
    by.actorId = await person('list_b');
  });
  afterEach(() => client.query('ROLLBACK'));
  afterAll(async () => {
    client.release();
    await pool.end();
  });

  it('holds the account from its reading on, also when there is nothing to do', async () => {
    const mine = async () =>
      (
        await client.query<{ held: boolean }>(
          `SELECT xmax::text = pg_current_xact_id()::xid::text AS held FROM user_account WHERE id = $1`,
          [member],
        )
      ).rows[0]!.held;
    expect(await mine()).toBe(false);
    const store = new CrewDeskStore(pool);
    expect((await store.contactWithin(client, member, false, by)).kind).toBe('already');
    expect(await mine()).toBe(true);
  });

  it('tells the second of two that it is done, and writes it down once', async () => {
    const store = new CrewDeskStore(pool);
    const added = second(`INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'first')`);
    expect((await store.contactWithin(added, member, true, by)).kind).toBe('already');
    expect(await notes()).toBe(0);
    const removed = second('DELETE FROM crew_contact WHERE member_id = $1');
    expect((await store.contactWithin(removed, member, false, by)).kind).toBe('already');
    expect(await notes()).toBe(0);
    expect((await store.contactWithin(client, member, true, by)).kind).toBe('done');
    expect(await notes()).toBe(1);
  });
});
