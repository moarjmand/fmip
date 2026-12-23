import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Every table whose rows refuse DELETE refuses TRUNCATE too (T-2262, after
 * T-2059 and T-2069): a TRUNCATE fires no row trigger, so without its own
 * guard one statement empties a record that is otherwise append-only. Asked
 * of the catalogue, so a table added later is held to it as well.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

// A guard refuses BEFORE the delete; the AFTER triggers announce a change or
// check what is left. `pg_trigger.tgtype`: 1 row, 2 before, 8 delete, 32 truncate.
const UNGUARDED = `
  SELECT DISTINCT c.relname AS table
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
   WHERE NOT t.tgisinternal
     AND (t.tgtype & 1) <> 0 AND (t.tgtype & 2) <> 0 AND (t.tgtype & 8) <> 0
     AND NOT EXISTS (
       SELECT 1 FROM pg_trigger s
        WHERE s.tgrelid = t.tgrelid AND NOT s.tgisinternal
          AND s.tgenabled = 'O' AND (s.tgtype & 2) <> 0 AND (s.tgtype & 32) <> 0)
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
    const { rows } = await client.query<{ table: string }>(UNGUARDED);
    return rows.map((row) => row.table);
  }

  it('refuse TRUNCATE wherever their rows refuse DELETE', async () => {
    // A name listed here needs `CREATE TRIGGER <table>_no_truncate BEFORE
    // TRUNCATE ... EXECUTE FUNCTION refuse_change()` in the migration that
    // made it append-only.
    expect(await unguarded()).toEqual([]);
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
