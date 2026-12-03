import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Migration `1765901901100_persian-club-names-hazfi.sql` (T-2014,
 * des-2026-12-03-01): the Hazfi Cup clubs' Persian names, found by the
 * provider's team id (rule 1), never over a Persian name a club already has.
 * Run here inside a transaction that is rolled back.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATION = join(__dirname, '..', 'migrations', '1765901901100_persian-club-names-hazfi.sql');
const text = readFileSync(MIGRATION, 'utf8');
const [up = ''] = text.split(/^--\s*Down Migration\s*$/m);

describe('the Hazfi Cup names migration', () => {
  const pairs = [...up.matchAll(/\('(\d+)', '([^']+)'\)/g)].map((m) => [m[1]!, m[2]!] as const);

  it('names fifty clubs, each id once, each name in Persian script', () => {
    expect(pairs).toHaveLength(50);
    expect(new Set(pairs.map(([id]) => id)).size).toBe(50);
    for (const [, fa] of pairs) expect(fa).toMatch(/^[؀-ۿ‌ ]+$/);
  });

  it('says who wrote it (D-175) and keys by the provider id, not a name', () => {
    expect(up).toContain('D-175');
    expect(up).toContain('m.external_id = n.external_id');
    expect(up).not.toMatch(/t\.name\s*=/);
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the Hazfi Cup names, against the real schema',
  () => {
    let pool: pg.Pool;
    let client: pg.PoolClient;
    const saipa = randomUUID();
    const gachsaran = randomUUID();

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query(
        `DELETE FROM provider_mapping WHERE provider = 'api_football' AND entity_type = 'team'
            AND external_id IN ('2736', '10399')`,
      );
      await client.query(
        `INSERT INTO team (id, name, kind, gender) VALUES ($1, 'Saipa', 'club', 'men'),
                                                         ($2, 'Naft Gachsaran', 'club', 'men')`,
        [saipa, gachsaran],
      );
      await client.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ('api_football', 'team', '2736', $1), ('api_football', 'team', '10399', $2)`,
        [saipa, gachsaran],
      );
      await client.query(
        `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
         VALUES ('team', $1, 'نفت گچساران', 'fa', 'name', 'spec')`,
        [gachsaran],
      );
    });

    afterAll(async () => {
      if (client !== undefined) {
        await client.query('ROLLBACK');
        client.release();
      }
      await pool?.end();
    });

    it('names a mapped club, keeps a Persian name already there, and runs twice', async () => {
      await client.query(up);
      await client.query(up);
      const { rows } = await client.query<{ entity_id: string; alias: string; source: string }>(
        `SELECT entity_id, alias, source FROM entity_alias
          WHERE entity_type = 'team' AND language = 'fa' AND kind = 'name'
            AND entity_id = ANY($1::uuid[]) ORDER BY source`,
        [[saipa, gachsaran]],
      );
      expect(rows).toEqual([
        { entity_id: gachsaran, alias: 'نفت گچساران', source: 'spec' },
        { entity_id: saipa, alias: 'سایپا', source: 't2014' },
      ]);
    });
  },
);
