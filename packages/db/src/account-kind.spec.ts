import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * An account is a person, a robot or one of the crew, and never half of each
 * (T-2350, D-610; T-2441, D-658).
 * The robots live in the people's tables, so what tells them apart is held by
 * the database and not by whoever writes the next query.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATION = join(__dirname, '..', 'migrations', '1765901990000_account-kind.sql');

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the kind of an account', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  // Everything here is one transaction's: a spec leaves no account behind.
  beforeEach(async () => {
    await client.query('BEGIN');
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  let made = 0;
  const country = async (): Promise<string> =>
    (
      await client.query<{ id: string }>(
        `INSERT INTO country (code, name) VALUES ('ZZZ', 'Kind Spec')
         ON CONFLICT (code) DO UPDATE SET name = excluded.name RETURNING id`,
      )
    ).rows[0]!.id;

  /** An account row; `over` replaces a column, `null` leaves it empty. */
  async function account(kind: 'person' | 'robot' | 'crew', over: Record<string, unknown> = {}) {
    made += 1;
    const base: Record<string, unknown> =
      kind === 'person'
        ? {
            username: `kind_spec_${made}`,
            email: `kind-spec-${made}@example.test`,
            country_id: await country(),
            accepted_rules_at: new Date(),
            accepted_rules_version: 'platform-rules@1.0.0',
          }
        : {
            username: `agent-${kind === 'crew' ? 'crew-' : ''}kind-spec-${made}`,
            email: null,
            country_id: null,
            accepted_rules_at: null,
            accepted_rules_version: null,
          };
    const row: Record<string, unknown> = {
      kind,
      display_name: `Kind ${made}`,
      preferred_language: 'en',
      timezone: 'UTC',
      ...base,
      ...over,
    };
    const names = Object.keys(row);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO user_account (${names.join(', ')})
       VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(row),
    );
    return rows[0]!.id;
  }

  /** The constraint a statement breaks, in a savepoint so that the next one can run. */
  async function refusedBy(work: () => Promise<unknown>): Promise<string | undefined> {
    await client.query('SAVEPOINT try');
    try {
      await work();
      return undefined;
    } catch (error) {
      return (
        (error as { constraint?: string; code?: string }).constraint ??
        (error as { code?: string }).code
      );
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT try');
    }
  }

  it('is a person unless it is said', async () => {
    const { rows } = await client.query<{ column_default: string; is_nullable: string }>(
      `SELECT column_default, is_nullable FROM information_schema.columns
        WHERE table_name = 'user_account' AND column_name = 'kind'`,
    );
    expect(rows).toEqual([{ column_default: `'person'::text`, is_nullable: 'NO' }]);
    expect(await refusedBy(() => account('person', { kind: 'other' }))).toBe(
      'user_account_kind_check',
    );
  });

  it('asks of a person what sign-up asks', async () => {
    await account('person');
    for (const column of ['email', 'country_id', 'accepted_rules_at', 'accepted_rules_version'])
      expect(await refusedBy(() => account('person', { [column]: null })), column).toBe(
        'user_account_person_complete',
      );
  });

  it('gives a robot nothing of a person', async () => {
    await account('robot');
    const person: Record<string, unknown> = {
      email: 'robot@example.test',
      email_verified_at: new Date(),
      country_id: await country(),
      accepted_rules_at: new Date(),
      accepted_rules_version: 'platform-rules@1.0.0',
      status: 'deleted',
    };
    for (const [column, value] of Object.entries(person))
      expect(await refusedBy(() => account('robot', { [column]: value })), column).toBeDefined();
    await account('robot', { status: 'suspended' });
  });

  it('gives the crew nothing of a person either, and lets it be retired', async () => {
    await account('crew');
    const person: Record<string, unknown> = {
      email: 'crew@example.test',
      email_verified_at: new Date(),
      country_id: await country(),
      accepted_rules_at: new Date(),
      accepted_rules_version: 'platform-rules@1.0.0',
    };
    for (const [column, value] of Object.entries(person))
      expect(await refusedBy(() => account('crew', { [column]: value })), column).toBe(
        'user_account_crew_bare',
      );
    for (const status of ['suspended', 'deleted']) await account('crew', { status });
  });

  it('keeps the kinds of username apart', async () => {
    for (const username of ['agent-form', 'agent-crew', 'agent-crew-', 'crew_form', 'agent-Crew-x'])
      expect(await refusedBy(() => account('crew', { username })), username).toBe(
        'user_account_username_format',
      );
    for (const username of ['agent-crew', 'agent-crew-form'])
      expect(await refusedBy(() => account('robot', { username })), username).toBe(
        'user_account_username_format',
      );
    await account('robot', { username: 'agent-crewel' });
    await account('crew', { username: 'agent-crew-naghsh-e-jahan' });
    for (const username of [
      'form',
      'agent',
      'agent_form',
      'agent-',
      'Agent-Form',
      `agent-${'x'.repeat(30)}`,
    ])
      expect(await refusedBy(() => account('robot', { username })), username).toBe(
        'user_account_username_format',
      );
    for (const username of ['agent-form', 'a-b', 'ab'])
      expect(await refusedBy(() => account('person', { username })), username).toBe(
        'user_account_username_format',
      );
    await account('robot', { username: 'agent-fresh-legs' });
  });

  it('never changes', async () => {
    const robot = await account('robot');
    const person = await account('person');
    for (const [id, kind] of [
      [robot, 'person'],
      [person, 'robot'],
      [person, 'crew'],
      [robot, 'crew'],
      [await account('crew'), 'person'],
    ])
      expect(
        await refusedBy(() =>
          client.query('UPDATE user_account SET kind = $2 WHERE id = $1', [id, kind]),
        ),
      ).toBe('23001');
    // The rest of a robot's row may: it is shown and hidden this way.
    await client.query(`UPDATE user_account SET status = 'suspended', kind = kind WHERE id = $1`, [
      robot,
    ]);
  });

  it('leaves the robots and the crew out of the three views of people, with every column', async () => {
    const [person, robot, crew] = [
      await account('person'),
      await account('robot'),
      await account('crew'),
    ];
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM person_account WHERE id = ANY ($1)',
      [[person, robot, crew]],
    );
    expect(rows).toEqual([{ id: person }]);
    const columns = async (name: string) =>
      (
        await client.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1 ORDER BY 1`,
          [name],
        )
      ).rows.map((row) => row.column_name);
    for (const [view, table] of [
      ['person_account', 'user_account'],
      ['person_prediction', 'user_prediction'],
      ['person_settlement', 'settlement'],
    ] as const)
      expect(await columns(view), view).toEqual(await columns(table));
  });

  it('is taken back only while no robot exists', async () => {
    const down = readFileSync(MIGRATION, 'utf8').split('-- Down Migration')[1]!;
    await client.query('SAVEPOINT before');
    await account('robot');
    expect(await refusedBy(() => client.query(down))).toBe('23001');
    await client.query('ROLLBACK TO SAVEPOINT before');
    // The latest migration that touches these objects takes its own back first.
    const { rows } = await client.query<{ name: string }>(
      `SELECT name FROM schema_migration ORDER BY id DESC LIMIT 1`,
    );
    if (rows[0]?.name === '1765901990000_account-kind') {
      expect(await refusedBy(() => client.query(down))).toBeUndefined();
    }
  });
});
