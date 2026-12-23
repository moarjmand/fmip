import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Every table whose rows refuse DELETE refuses TRUNCATE too (T-2262, after
 * T-2059 and T-2069): a TRUNCATE fires no row trigger, so without its own
 * guard one statement empties a record that is otherwise append-only. Asked
 * of the catalogue, so a table added later is held to it as well.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

/** Records the rule cannot see: their rows may go one by one, never all at once. */
const NAMED = [
  'campaign_send',
  'contributor_flag',
  'group_rules_version',
  'match_alert',
  'platform_rules_acceptance',
  'platform_rules_version',
  'retired_username',
  'sanction',
  'story_label',
  'user_prediction',
];

// A guard refuses BEFORE the delete; the AFTER triggers announce a change or
// check what is left. `pg_trigger.tgtype`: 1 row, 2 before, 8 delete, 32 truncate.
const UNGUARDED = `
  SELECT c.relname AS table
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
   WHERE c.relkind = 'r'
     AND (c.relname = ANY ($1) OR EXISTS (
       SELECT 1 FROM pg_trigger t
        WHERE t.tgrelid = c.oid AND NOT t.tgisinternal
          AND (t.tgtype & 1) <> 0 AND (t.tgtype & 2) <> 0 AND (t.tgtype & 8) <> 0))
     AND NOT EXISTS (
       SELECT 1 FROM pg_trigger s
        WHERE s.tgrelid = c.oid AND NOT s.tgisinternal AND s.tgenabled = 'O'
          AND s.tgfoid = 'refuse_change'::regproc AND s.tgqual IS NULL
          AND (s.tgtype & 2) <> 0 AND (s.tgtype & 32) <> 0)
   ORDER BY 1`;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('append-only tables', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  async function unguarded(): Promise<string[]> {
    const { rows } = await client.query<{ table: string }>(UNGUARDED, [NAMED]);
    return rows.map((row) => row.table);
  }

  it('refuse TRUNCATE wherever their rows refuse DELETE', async () => {
    // A name listed here needs `CREATE TRIGGER <table>_no_truncate BEFORE
    // TRUNCATE ... EXECUTE FUNCTION refuse_change()` in the migration that
    // made it append-only.
    expect(await unguarded()).toEqual([]);
  });

  it('are named here as they are in the database', async () => {
    const { rows } = await client.query<{ table: string }>(
      `SELECT relname AS table FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname = ANY ($1)`,
      [NAMED],
    );
    expect(rows.map((row) => row.table).sort()).toEqual(NAMED);
  });

  it('keep the text of the platform rules as it was accepted', async () => {
    await client.query('BEGIN');
    try {
      await expect(
        client.query(`UPDATE platform_rules_version SET body = body || ' '`),
      ).rejects.toMatchObject({ code: '23001' });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('are found by the rule when one has no guard', async () => {
    await client.query('BEGIN');
    try {
      await client.query('CREATE TABLE guard_probe (id int PRIMARY KEY)');
      await client.query(`CREATE TRIGGER guard_probe_immutable
        BEFORE UPDATE OR DELETE ON guard_probe FOR EACH ROW EXECUTE FUNCTION refuse_change()`);
      expect(await unguarded()).toEqual(['guard_probe']);
      await client.query(`CREATE TRIGGER guard_probe_no_truncate
        BEFORE TRUNCATE ON guard_probe FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()`);
      expect(await unguarded()).toEqual([]);
      await expect(client.query('TRUNCATE guard_probe')).rejects.toMatchObject({ code: '23001' });
    } finally {
      await client.query('ROLLBACK');
    }
  });
});
