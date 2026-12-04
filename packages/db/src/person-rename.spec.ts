import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as catalog from '../scripts/catalog.mjs';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as script from '../scripts/person-rename.mjs';

type Parsed = Record<string, unknown> & { error?: string };
const parseArgs = catalog.parseArgs as (argv: string[]) => Parsed;
const heldAsCoachNamed = catalog.heldAsCoachNamed as (
  rows: { id: string; external_id: string; last_seen_at: Date }[],
  provider: string,
  splitAt: Date | null,
) => { id: string }[];
const parseRenames = script.parseRenames as (text: string) => {
  renames?: Record<string, unknown>[];
  errors?: string[];
};
const fromOldName = script.fromOldName as (
  text: string,
  oldName: string,
  newName: string,
) => boolean;
const renamePersons = script.renamePersons as (
  client: pg.PoolClient,
  options: Record<string, unknown>,
  readFile: (file: string) => string,
  say?: (line: string) => void,
) => Promise<number>;

/**
 * `catalog.mjs --rename-person` / `--rename-persons` (T-2020, D-487): a
 * person's name put right by an administrator, audited with the previous
 * value, all or nothing, never a mapping or a merge; and `--adopt-people`
 * holds back a bare number queued before D-230, whose name may be a coach's.
 */
describe('--rename-person, parsed', () => {
  const person = '51e6d51d-ed03-4b0c-958f-016be9e7c1f2';
  const base = ['--by', 'a@example.test', '--reason', 'aud-2026-12-04-01'];

  it('reads one rename, its short form, its expected name and the provider switch', () => {
    expect(
      parseArgs([
        '--rename-person',
        '--person',
        person.toUpperCase(),
        '--name',
        '  Leonardo   Balerdi ',
        '--short',
        'L. Balerdi',
        '--expect-from',
        'Chris Wilder',
        '--from-provider',
        '--dry-run',
        ...base,
      ]),
    ).toMatchObject({
      command: 'rename-person',
      dryRun: true,
      fromProvider: true,
      renames: [
        { person, name: 'Leonardo Balerdi', short: 'L. Balerdi', expectFrom: 'Chris Wilder' },
      ],
    });
  });

  it('needs an administrator, a reason, a uuid and a name; reads no option of another verb', () => {
    expect(
      parseArgs(['--rename-person', '--person', person, '--name', 'X', '--reason', 'r']).error,
    ).toContain('--by');
    expect(
      parseArgs(['--rename-person', '--person', person, '--name', 'X', '--by', 'a']).error,
    ).toContain('--reason');
    expect(
      parseArgs(['--rename-person', '--person', 'six', '--name', 'X', ...base]).error,
    ).toContain('not a uuid');
    expect(
      parseArgs(['--rename-person', '--person', person, '--name', ' ', ...base]).error,
    ).toContain('--name');
    expect(
      parseArgs(['--rename-person', '--person', person, '--name', '1234', ...base]).error,
    ).toContain('no letter');
    expect(
      parseArgs(['--rename-person', '--person', person, '--name', 'X', '--file', 'f', ...base])
        .error,
    ).toBe('--rename-person does not take --file.');
  });

  it('runs its own dry run, not catalog.mjs’s rolled-back one', () => {
    expect(catalog.OWN_DRY_RUN).toEqual(
      expect.arrayContaining(['rename-person', 'rename-persons']),
    );
  });

  it('takes a batch file for --rename-persons', () => {
    expect(parseArgs(['--rename-persons', '--file', '-', ...base])).toMatchObject({
      command: 'rename-persons',
      file: '-',
      renames: null,
    });
    expect(parseArgs(['--rename-persons', ...base]).error).toContain('--file');
  });
});

describe('the batch file', () => {
  const a = '51e6d51d-ed03-4b0c-958f-016be9e7c1f2';
  const b = '8fde6841-27d3-4743-a207-b8d9d15b4148';

  it('reads person_id,new_name[,short[,expect_from]], quoted cells, a header and comments', () => {
    const parsed = parseRenames(
      `person_id,new_name,short,expect_from\n# reviewed 2026-12-05\n${a},L. Balerdi,,Chris Wilder\n${b},"Smith, Jr.",J. Smith\n`,
    );
    expect(parsed.renames).toEqual([
      { person: a, name: 'L. Balerdi', short: null, expectFrom: 'Chris Wilder', line: 3 },
      { person: b, name: 'Smith, Jr.', short: 'J. Smith', expectFrom: null, line: 4 },
    ]);
  });

  it('says every bad line at once, by its line number', () => {
    expect(parseRenames(`${a},X\nnot-a-uuid,Y\n${a},Z\n${b},\n${b},"open\n`).errors).toEqual([
      'line 2: "not-a-uuid" is not a person uuid',
      'line 3: 51e6d51d-ed03-4b0c-958f-016be9e7c1f2 is listed twice',
      'line 4: no new name',
      'line 5: an unclosed quote',
    ]);
    expect(parseRenames('# nothing\n').errors).toEqual(['no person_id,new_name line in the file']);
  });
});

describe('what was made from the old name', () => {
  it('is an alias with the old surname and not the new one, accents and case aside', () => {
    expect(fromOldName('C. Wilder', 'Chris Wilder', 'L. Balerdi')).toBe(true);
    expect(fromOldName('wílder', 'Chris Wilder', 'L. Balerdi')).toBe(true);
    expect(fromOldName('L. Balerdi', 'Chris Wilder', 'L. Balerdi')).toBe(false);
    expect(fromOldName('Leo', 'Chris Wilder', 'L. Balerdi')).toBe(false);
    // The same surname (a spelling fix) makes nothing "the old man's".
    expect(fromOldName('M. Silva', 'Marco Silva', 'Mário Silva')).toBe(false);
  });
});

describe('--adopt-people and a bare number queued before D-230', () => {
  const split = new Date('2026-10-21T19:41:00Z');
  const rows = [
    { id: '1', external_id: '6', last_seen_at: new Date('2026-10-01T00:00:00Z') },
    { id: '2', external_id: '7', last_seen_at: new Date('2026-11-01T00:00:00Z') },
    { id: '3', external_id: 'coach:8', last_seen_at: new Date('2026-10-01T00:00:00Z') },
  ];

  it('holds back an api_football bare number last written before the split', () => {
    expect(heldAsCoachNamed(rows, 'api_football', split).map((r) => r.id)).toEqual(['1']);
  });

  it('holds back every bare number where the split never ran, and nothing for another provider', () => {
    expect(heldAsCoachNamed(rows, 'api_football', null).map((r) => r.id)).toEqual(['1', '2']);
    expect(heldAsCoachNamed(rows, 'highlightly', split)).toEqual([]);
  });
});

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'renaming persons, against the real schema (T-2020, D-487)',
  () => {
    let pool: pg.Pool;
    const admin = randomUUID();
    const email = `t2020-${admin}@example.test`;
    const player = randomUUID(); // "Chris Wilder", really L. Balerdi
    const other = randomUUID(); // "Diego Simeone", really L. Koutris
    const coach = randomUUID(); // the real coach, mapped coach:<n>
    const tombstone = randomUUID();
    const ext = String(970_000_000 + Math.floor(Math.random() * 20_000_000));
    const people = [player, other, coach, tombstone];
    const lines: string[] = [];
    const say = (line: string) => lines.push(line);

    const nameOf = async (id: string) =>
      (
        await pool.query<{ full_name: string; known_as: string | null }>(
          `SELECT full_name, known_as FROM person WHERE id = $1`,
          [id],
        )
      ).rows[0];
    const aliasesOf = async (id: string) =>
      (
        await pool.query<{ alias: string; language: string | null }>(
          `SELECT alias, language FROM entity_alias WHERE entity_type = 'person' AND entity_id = $1
            ORDER BY language NULLS FIRST, alias`,
          [id],
        )
      ).rows;
    const renamesOf = async (id: string) =>
      (
        await pool.query<{ previous: Record<string, unknown>; next: Record<string, unknown> }>(
          `SELECT previous, next FROM audit_log WHERE action = 'person.rename' AND target_id = $1`,
          [id],
        )
      ).rows;
    const run = async (options: Record<string, unknown>, file = '') => {
      const client = await pool.connect();
      try {
        return await renamePersons(
          client,
          {
            by: email,
            reason: 'T-2020 spec',
            dryRun: false,
            fromProvider: true,
            file: null,
            renames: null,
            ...options,
          },
          () => file,
          say,
        );
      } finally {
        client.release();
      }
    };

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
      await pool.query(
        `INSERT INTO user_account
           (id, username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, status)
         SELECT $1, $2, 'T-2020 admin', $3, id, 'en', 'UTC', now(), 'active' FROM country WHERE code = 'ENG'`,
        [admin, `t2020_${admin.slice(0, 8)}`, email],
      );
      await pool.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'T-2020 spec')`,
        [admin],
      );
      await pool.query(
        `INSERT INTO person (id, full_name, known_as) VALUES
           ($1, 'Chris Wilder', 'C. Wilder'), ($2, 'Diego Simeone', NULL),
           ($3, 'C. Wilder', NULL), ($4, 'Old Twin', NULL)`,
        people,
      );
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id) VALUES
           ('api_football', 'person', $1, $2), ('api_football', 'person', 'coach:' || $1, $3)`,
        [ext, player, coach],
      );
      await pool.query(
        `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source) VALUES
           ('person', $1, 'Wilder', NULL, 'alias', 'seed'),
           ('person', $1, 'Number Six', NULL, 'alias', 'seed'),
           ('person', $1, 'کریس وایلدر', 'fa', 'name', 'admin')`,
        [player],
      );
      await pool.query(
        `INSERT INTO person_bio_fetch (provider, person_id, answered_at, outcome, detail) VALUES
           ('api_football', $1, now(), 'name_differs', 'the profile is of "L. Balerdi", not "Chris Wilder"')`,
        [player],
      );
      await pool.query(`SELECT merge_person($1, $2, $3, 'T-2020 spec')`, [tombstone, other, admin]);
    });

    afterAll(async () => {
      await pool.query(
        `DELETE FROM entity_alias WHERE entity_type = 'person' AND entity_id = ANY($1::uuid[])`,
        [people],
      );
      await pool.query(`DELETE FROM provider_mapping WHERE internal_id = ANY($1::uuid[])`, [
        people,
      ]);
      await pool.end();
    });

    it('refuses the whole batch when one line cannot be made, and writes nothing', async () => {
      const code = await run(
        { file: 'list' },
        `${player},L. Balerdi\n${other},L. Koutris,,Someone Else\n${tombstone},X. Y\n`,
      );
      expect(code).toBe(1);
      expect((await nameOf(player))?.full_name).toBe('Chris Wilder');
      expect(await renamesOf(player)).toEqual([]);
    });

    it('refuses an account that is not an active administrator', async () => {
      const code = await run({
        by: 'nobody@example.test',
        renames: [
          { person: player, name: 'L. Balerdi', short: null, expectFrom: null, line: null },
        ],
      });
      expect(code).toBe(1);
      expect((await nameOf(player))?.full_name).toBe('Chris Wilder');
    });

    it('prints every old -> new line on a dry run and keeps nothing', async () => {
      lines.length = 0;
      const code = await run(
        { dryRun: true, file: 'list' },
        `${player},L. Balerdi\n${other},L. Koutris\n`,
      );
      expect(code).toBe(0);
      expect(lines.join('\n')).toContain(
        `1/2 would rename ${player} "Chris Wilder" -> "L. Balerdi"`,
      );
      expect(lines.join('\n')).toContain(
        `2/2 would rename ${other} "Diego Simeone" -> "L. Koutris"`,
      );
      expect((await nameOf(player))?.full_name).toBe('Chris Wilder');
      expect(await renamesOf(player)).toEqual([]);
    });

    it('renames in one audited transaction, clears what came from the old name, lists the Persian name', async () => {
      lines.length = 0;
      const code = await run(
        { file: 'list' },
        `person_id,new_name,short,expect_from\n${player},Leonardo Balerdi,L. Balerdi,Chris Wilder\n${other},L. Koutris\n`,
      );
      expect(code).toBe(0);
      expect(await nameOf(player)).toEqual({ full_name: 'Leonardo Balerdi', known_as: null });
      expect((await nameOf(other))?.full_name).toBe('L. Koutris');
      // The search alias with the coach's surname is gone, the short form is in; Persian untouched.
      expect(await aliasesOf(player)).toEqual([
        { alias: 'L. Balerdi', language: null },
        { alias: 'Number Six', language: null },
        { alias: 'کریس وایلدر', language: 'fa' },
      ]);
      expect(lines.join('\n')).toContain('fa name «کریس وایلدر»');
      // The profile job asks again: its answer was against the old name.
      const bio = await pool.query(`SELECT 1 FROM person_bio_fetch WHERE person_id = $1`, [player]);
      expect(bio.rowCount).toBe(0);
      // One audit row with both values (rule 10).
      const audit = await renamesOf(player);
      expect(audit).toHaveLength(1);
      expect(audit[0]?.previous).toMatchObject({
        name: 'Chris Wilder',
        known_as: 'C. Wilder',
        aliases_removed: [{ alias: 'Wilder', kind: 'alias', source: 'seed' }],
      });
      expect(audit[0]?.next).toEqual({
        name: 'Leonardo Balerdi',
        known_as: null,
        alias_added: 'L. Balerdi',
        from_provider: true,
      });
      // Never a mapping, never the coach.
      const maps = await pool.query(
        `SELECT external_id, internal_id FROM provider_mapping WHERE internal_id = ANY($1::uuid[]) ORDER BY external_id`,
        [[player, coach]],
      );
      expect(maps.rows).toEqual([
        { external_id: ext, internal_id: player },
        { external_id: `coach:${ext}`, internal_id: coach },
      ]);
      expect((await nameOf(coach))?.full_name).toBe('C. Wilder');
    });

    it('refuses a name already stored, and a stale expected name', async () => {
      const again = await run({
        renames: [
          { person: player, name: 'Leonardo Balerdi', short: null, expectFrom: null, line: null },
        ],
      });
      expect(again).toBe(1);
      const stale = await run({
        renames: [
          {
            person: player,
            name: 'L. Balerdi',
            short: null,
            expectFrom: 'Chris Wilder',
            line: null,
          },
        ],
      });
      expect(stale).toBe(1);
      expect(await renamesOf(player)).toHaveLength(1);
    });
  },
);
