import { randomUUID } from 'node:crypto';
import { repairMojibake as adapterRule } from '@fmip/ingestion';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as script from '../scripts/name-repair.mjs';

/**
 * `name-repair.mjs` (T-2015, D-484, aud-2026-12-03-11): the stored names the
 * provider sent as doubled UTF-8, put right with an audit row each. Its rule
 * is a copy of the adapter's (`mojibake-twin`), pinned alike here; against
 * the database each run is in a transaction rolled back, since `audit_log`
 * rows are never deleted.
 */
const CASES = [
  'Dani MartÃ­nez',
  'O. HÃ¸jlund',
  'Altay BayÄ±ndÄ±r',
  'Ã‡aÄŸlar SÃ¶yÃ¼ncÃ¼',
  'Luka ModriÄ‡',
  'Thomas Müller',
  'Martin Ødegaard',
  'Ã',
  'محمد صلاح',
  'Ã©tienne Ł',
  'Ronaldo',
];

describe('the repair’s rule is the adapter’s (mojibake-twin)', () => {
  it.each(CASES)('%j', (text) => {
    expect(script.repairMojibake(text)).toBe(adapterRule(text));
  });
  it('puts right what the audit found', () => {
    expect(script.repairMojibake('Dani MartÃ­nez')).toBe('Dani Martínez');
    expect(script.repairMojibake('Thomas Müller')).toBe('Thomas Müller');
  });
});

describe('parseNameRepairArgs', () => {
  it('needs a reason and an administrator, and takes --dry-run', () => {
    expect(script.parseNameRepairArgs(['--by', 'a@b.c']).error).toMatch(/--reason/);
    expect(script.parseNameRepairArgs(['--reason', 'x']).error).toMatch(/--by/);
    expect(
      script.parseNameRepairArgs(['--reason', 'x', '--by', 'a@b.c', '--limit', '2']).error,
    ).toMatch(/Unknown option/);
    expect(
      script.parseNameRepairArgs(['--reason', 'T-2015', '--by', 'a@b.c', '--dry-run']),
    ).toEqual({ reason: 'T-2015', by: 'a@b.c', dryRun: true });
  });
});

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('repairing stored names', () => {
  let client: pg.Client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client?.end();
  });

  async function admin(tag: string, role: boolean): Promise<string> {
    const email = `t2015-${tag}@example.com`;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, status)
         VALUES ($1, 'T-2015', $2, (SELECT id FROM country ORDER BY code LIMIT 1), 'en', 'UTC',
                 now(), 'active') RETURNING id`,
      [`t2015_${tag}`, email],
    );
    if (role) {
      await client.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'T-2015 test')`,
        [rows[0]?.id],
      );
    }
    return email;
  }

  it('puts right a doubled name with an audit row, and leaves a right one alone', async () => {
    const tag = randomUUID().slice(0, 8);
    const [garbled, right, team] = [randomUUID(), randomUUID(), randomUUID()];
    await client.query('BEGIN');
    try {
      const by = await admin(tag, true);
      await client.query(
        `INSERT INTO person (id, full_name, known_as) VALUES
             ($1, $3, 'O. HÃ¸jlund'), ($2, $4, NULL)`,
        [garbled, right, `Dani MartÃ­nez ${tag}`, `Thomas Müller ${tag}`],
      );
      await client.query(
        `INSERT INTO team (id, name, kind, gender) VALUES ($1, $2, 'club', 'men')`,
        [team, `AtlÃ©tico ${tag}`],
      );
      const queued = await client.query<{ id: string }>(
        `INSERT INTO unresolved_entity (provider, entity_type, external_id, payload)
           VALUES ('highlightly', 'person', $1, $2) RETURNING id`,
        [`t2015-${tag}`, JSON.stringify({ name: 'Dani MartÃ­nez', seenIn: 'x' })],
      );
      const said: string[] = [];
      const result = await script.repairNames(
        client,
        { by, reason: 'T-2015 test', dryRun: false },
        (line: string) => said.push(line),
      );
      expect(result.refused).toBeUndefined();

      const people = await client.query<{ id: string; full_name: string; known_as: string }>(
        `SELECT id, full_name, known_as FROM person WHERE id = ANY($1::uuid[])`,
        [[garbled, right]],
      );
      const byId = new Map(people.rows.map((r) => [r.id, r]));
      expect(byId.get(garbled)).toMatchObject({
        full_name: `Dani Martínez ${tag}`,
        known_as: 'O. Højlund',
      });
      expect(byId.get(right)?.full_name).toBe(`Thomas Müller ${tag}`);
      const t = await client.query<{ name: string }>(`SELECT name FROM team WHERE id = $1`, [team]);
      expect(t.rows[0]?.name).toBe(`Atlético ${tag}`);
      const q = await client.query<{ payload: { name: string; seenIn: string } }>(
        `SELECT payload FROM unresolved_entity WHERE id = $1`,
        [queued.rows[0]?.id],
      );
      expect(q.rows[0]?.payload).toEqual({ name: 'Dani Martínez', seenIn: 'x' });

      const audit = await client.query<{ action: string; previous: unknown; next: unknown }>(
        `SELECT action, previous, next FROM audit_log
            WHERE target_id = ANY($1::text[]) AND reason = 'T-2015 test' ORDER BY action, previous::text`,
        [[garbled, right, team, queued.rows[0]?.id]],
      );
      expect(audit.rows).toEqual([
        {
          action: 'person.name_repair',
          previous: { full_name: `Dani MartÃ­nez ${tag}` },
          next: { full_name: `Dani Martínez ${tag}` },
        },
        {
          action: 'person.name_repair',
          previous: { known_as: 'O. HÃ¸jlund' },
          next: { known_as: 'O. Højlund' },
        },
        {
          action: 'team.name_repair',
          previous: { name: `AtlÃ©tico ${tag}` },
          next: { name: `Atlético ${tag}` },
        },
        {
          action: 'unresolved_entity.name_repair',
          previous: { name: 'Dani MartÃ­nez' },
          next: { name: 'Dani Martínez' },
        },
      ]);
      expect(said.some((line) => line.includes(garbled))).toBe(true);

      // A second run finds nothing of these left.
      const again = await script.repairNames(
        client,
        { by, reason: 'T-2015 again', dryRun: false },
        () => {},
      );
      expect(
        again.changes?.filter((c: { id: string }) =>
          [garbled, right, team, queued.rows[0]?.id].includes(c.id),
        ),
      ).toEqual([]);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('refuses an account that is not an administrator, writing nothing', async () => {
    const tag = randomUUID().slice(0, 8);
    const person = randomUUID();
    await client.query('BEGIN');
    try {
      const by = await admin(tag, false);
      await client.query(`INSERT INTO person (id, full_name) VALUES ($1, 'Dani MartÃ­nez')`, [
        person,
      ]);
      const result = await script.repairNames(client, { by, reason: 'x', dryRun: false }, () => {});
      expect(result.refused).toMatch(/not an active administrator/);
      const p = await client.query<{ full_name: string }>(
        `SELECT full_name FROM person WHERE id = $1`,
        [person],
      );
      expect(p.rows[0]?.full_name).toBe('Dani MartÃ­nez');
    } finally {
      await client.query('ROLLBACK');
    }
  });
});
