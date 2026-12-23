import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as script from '../scripts/catalog.mjs';

type Parsed = Record<string, unknown> & { error?: string; dryRun?: boolean };
const parseArgs = script.parseArgs as (argv: string[]) => Parsed;
const VERB_OPTIONS = script.VERB_OPTIONS as Record<string, string[]>;
const OWN_DRY_RUN = script.OWN_DRY_RUN as string[];
const rolledBack = script.rolledBack as (
  client: { query: (text: string, values?: unknown[]) => Promise<unknown> },
  run: (client: {
    query: (text: string, values?: unknown[]) => Promise<unknown>;
  }) => Promise<number>,
) => Promise<number>;

/**
 * `--dry-run` on every catalogue write, and options a verb does not read
 * refused (T-2008, aud-2026-12-02-02: `--add-stage --dry-run` parsed, the
 * flag was dropped, and the stage and its matches were written). Also
 * `--link-stage` / `--release-stage` (D-480): matches put in a stage by hand,
 * audited, which neither the ingestion (`fixture-stage.spec.ts` in apps/api)
 * nor `--add-stage` moves.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const SCRIPT = join(__dirname, '..', 'scripts', 'catalog.mjs');
const run = promisify(execFile);

async function catalog(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, DATABASE_URL },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code: number; stdout: string; stderr: string };
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}

const A = '3b048d6c-45d0-47a1-bfa5-6a4718bb58d1';
const B = '62ee3aa5-9385-4f48-a0b7-993d54bf5fb6';
const STAGE = 'de115256-03ab-4399-b218-a0f7c6111f07';
const by = ['--by', 'admin@example.test'];
const why = ['--reason', 'the provider names the round "Semi-finals"'];

const callOf = (verb: string): string[] => WRITES[verb] ?? [];

/** One valid call of every write verb, without --dry-run. */
const WRITES: Record<string, string[]> = {
  'adopt-teams': ['--adopt-teams'],
  'adopt-national': ['--adopt-national', '--file', 'national.csv'],
  'adopt-people': ['--adopt-people'],
  'adopt-venues': ['--adopt-venues'],
  'add-country': ['--add-country', '--code', 'ZZZ', '--name', 'Nowhere'],
  'add-competition': [
    '--add-competition',
    '--external-id',
    '9',
    '--name',
    'Cup',
    '--kind',
    'cup',
    '--scope',
    'continental',
  ],
  'add-season': [
    '--add-season',
    '--competition',
    '9',
    '--label',
    '2026/27',
    '--start',
    '2026-07-01',
    '--end',
    '2027-05-30',
  ],
  'add-stage': [
    '--add-stage',
    '--competition',
    '128',
    '--name',
    'Clausura - Semi-finals',
    '--kind',
    'knockout',
    '--order',
    '9',
  ],
  'link-stage': ['--link-stage', '--stage', STAGE, '--fixture', `${A},${B}`, ...by, ...why],
  'release-stage': ['--release-stage', '--fixture', A, ...by, ...why],
  map: ['--map', '--type', 'team', '--external-id', '9', '--to', STAGE],
  'set-division': ['--set-division', '--competition', '9', '--division', 'E0'],
  'set-training': ['--set-training', '--competition', '9', '--training', 'off', ...why],
  'set-order': ['--set-order', '--competition', '9', '--order', '3'],
  'set-colour': ['--set-colour', '--team', '9', '--colour', '#123456', ...why],
  'add-venue': ['--add-venue', '--name', 'Ground', '--city', 'Rosario', ...by, ...why],
  'set-venue': ['--set-venue', '--fixture', A, '--venue', STAGE, '--neutral', ...by, ...why],
  'release-venue': ['--release-venue', '--fixture', A, ...by, ...why],
  'alias-training': ['--alias-training'],
  'derive-club-country': ['--derive-club-country', ...by, ...why],
  'undo-club-country': [
    '--undo-club-country',
    '--run',
    '0b7c2f9e-1d2a-4c3b-9e8f-7a6b5c4d3e2f',
    ...by,
    ...why,
  ],
  ignore: ['--ignore', '--type', 'team', '--file', 'ids.csv', ...by, ...why],
  unignore: ['--unignore', '--type', 'team', '--file', 'ids.csv', ...by, ...why],
  'merge-people': ['--merge-people', '--from', A, '--into', B, ...by, ...why],
  unmerge: ['--unmerge', '--merge', A, ...by, ...why],
  'not-duplicate': ['--not-duplicate', '--a', A, '--b', B, ...by, ...why],
  'merge-teams': ['--merge-teams', '--from', A, '--into', B, ...by, ...why],
  'unmerge-team': ['--unmerge-team', '--merge', A, ...by, ...why],
  'rename-person': ['--rename-person', '--person', A, '--name', 'L. Balerdi', ...by, ...why],
  'rename-persons': ['--rename-persons', '--file', 'renames.csv', ...by, ...why],
  // T-2188 (D-532): the editor verbs, in `catalog-editor.mjs`.
  'set-team-name': [
    '--set-team-name',
    '--team',
    A,
    '--language',
    'en',
    '--name',
    'X',
    ...by,
    ...why,
  ],
  'set-season-label': ['--set-season-label', '--season', A, '--label', '2026', ...by, ...why],
  'set-status': ['--set-status', '--fixture', A, '--status', 'postponed', ...by, ...why],
  'release-status': ['--release-status', '--fixture', A, ...by, ...why],
  'set-kickoff': ['--set-kickoff', '--fixture', A, '--at', '2026-12-20T18:00Z', ...by, ...why],
  'release-kickoff': ['--release-kickoff', '--fixture', A, ...by, ...why],
  'set-code': ['--set-code', '--team', A, '--code', 'ARS', ...by, ...why],
  'add-search-name': [
    '--add-search-name',
    '--team',
    A,
    '--language',
    'fa',
    '--name',
    'X',
    ...by,
    ...why,
  ],
};

describe('every write takes --dry-run, and nothing else it does not read', () => {
  it('names every verb, and every verb but the two readers is a write', () => {
    expect(Object.keys(VERB_OPTIONS).sort()).toEqual(
      [...Object.keys(WRITES), 'list', 'person-candidates'].sort(),
    );
    for (const verb of Object.keys(WRITES)) expect(VERB_OPTIONS[verb]).toContain('dry-run');
  });

  it('carries --dry-run to the command of every write', () => {
    for (const [verb, argv] of Object.entries(WRITES)) {
      const plain = parseArgs(argv);
      expect(plain.error, verb).toBeUndefined();
      const dry = parseArgs([...argv, '--dry-run']);
      expect(dry.error, verb).toBeUndefined();
      expect(dry.dryRun, verb).toBe(true);
      // A plain call reads as it always has: no dry-run key, or false.
      expect(plain.dryRun ?? false, verb).toBe(false);
    }
  });

  it('runs the verbs without a dry run of their own under the rolled-back transaction', () => {
    expect(OWN_DRY_RUN).not.toContain('add-stage');
    expect(OWN_DRY_RUN).not.toContain('link-stage');
    expect(OWN_DRY_RUN).toEqual(
      expect.arrayContaining(['adopt-teams', 'ignore', 'unignore', 'merge-people', 'merge-teams']),
    );
  });

  it('refuses --dry-run on the readers, which write nothing', () => {
    expect(parseArgs(['--list', '--dry-run']).error).toContain('writes nothing');
    expect(parseArgs(['--person-candidates', '--dry-run']).error).toContain('writes nothing');
  });

  it('refuses an option the verb does not read instead of dropping it', () => {
    expect(parseArgs([...callOf('add-stage'), '--reason', 'x']).error).toBe(
      '--add-stage does not take --reason.',
    );
    expect(parseArgs([...callOf('add-country'), '--provider', 'highlightly']).error).toBe(
      '--add-country does not take --provider.',
    );
    expect(parseArgs(['--list', '--by', 'admin@example.test']).error).toBe(
      '--list does not take --by.',
    );
    expect(parseArgs([...callOf('link-stage'), '--name', 'Semi-finals']).error).toBe(
      '--link-stage does not take --name.',
    );
    expect(parseArgs(['--add-stage', '--bogus']).error).toBe('Unknown option: --bogus');
  });
});

describe('--link-stage and --release-stage, parsed', () => {
  it('reads a stage and matches by UUID, the actor and the reason', () => {
    expect(
      parseArgs([
        '--link-stage',
        '--stage',
        STAGE.toUpperCase(),
        '--fixture',
        ` ${A.toUpperCase()} , ${B},${A}`,
        ...by,
        ...why,
      ]),
    ).toEqual({
      command: 'link-stage',
      stage: STAGE,
      fixtures: [A, B],
      by: 'admin@example.test',
      reason: 'the provider names the round "Semi-finals"',
    });
    expect(parseArgs(['--release-stage', '--fixture', A, ...by, ...why])).toEqual({
      command: 'release-stage',
      fixtures: [A],
      by: 'admin@example.test',
      reason: 'the provider names the round "Semi-finals"',
    });
  });

  it('refuses a name for a stage or a match, and no actor or reason', () => {
    expect(
      parseArgs([
        '--link-stage',
        '--stage',
        'Clausura - Semi-finals',
        '--fixture',
        A,
        ...by,
        ...why,
      ]).error,
    ).toContain('--stage');
    expect(
      parseArgs([
        '--link-stage',
        '--stage',
        STAGE,
        '--fixture',
        `${A},River v Independiente`,
        ...by,
        ...why,
      ]).error,
    ).toContain('--fixture');
    expect(parseArgs(['--link-stage', '--stage', STAGE, ...by, ...why]).error).toContain(
      '--fixture',
    );
    expect(parseArgs(['--link-stage', '--stage', STAGE, '--fixture', A, ...why]).error).toContain(
      '--by',
    );
    expect(parseArgs(['--release-stage', '--fixture', A, ...by]).error).toContain('--reason');
    expect(
      parseArgs(['--release-stage', '--fixture', A, '--stage', STAGE, ...by, ...why]).error,
    ).toBe('--release-stage does not take --stage.');
  });
});

describe('rolledBack', () => {
  const recorder = () => {
    const seen: string[] = [];
    return { seen, client: { query: (text: string) => (seen.push(text), Promise.resolve({})) } };
  };

  it('turns the verb’s own transaction into a savepoint inside one that is rolled back', async () => {
    const { seen, client } = recorder();
    const code = await rolledBack(client, async (dry) => {
      await dry.query('BEGIN');
      await dry.query('UPDATE fixture SET stage_id = $1', ['x']);
      await dry.query('COMMIT');
      return 0;
    });
    expect(code).toBe(0);
    expect(seen).toEqual([
      'BEGIN',
      'SAVEPOINT catalog_dry_run',
      'UPDATE fixture SET stage_id = $1',
      'RELEASE SAVEPOINT catalog_dry_run',
      'ROLLBACK',
    ]);
  });

  it('rolls back when the verb throws, and lets the error through', async () => {
    const { seen, client } = recorder();
    await expect(
      rolledBack(client, async (dry) => {
        await dry.query('BEGIN');
        await dry.query('ROLLBACK');
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(seen.at(-1)).toBe('ROLLBACK');
    expect(seen).toContain('ROLLBACK TO SAVEPOINT catalog_dry_run');
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the catalogue writes against the real schema (T-2008)',
  () => {
    let pool: pg.Pool;
    const RUN = randomUUID().slice(0, 8);
    const admin = randomUUID();
    const editor = randomUUID();
    const adminEmail = `t2008-${admin}@example.test`;
    const editorEmail = `t2008-${editor}@example.test`;
    const competition = randomUUID();
    const season = randomUUID();
    const otherSeason = randomUUID();
    const stage = randomUUID();
    const team = randomUUID();
    const venue = randomUUID();
    const semi1 = randomUUID();
    const semi2 = randomUUID();
    const group = randomUUID();
    const linked = randomUUID();
    const editorGround = randomUUID();
    const elsewhere = randomUUID();
    const fixtures = [semi1, semi2, group, linked, editorGround, elsewhere];
    const digits = () => String(Math.floor(Math.random() * 9e8) + 1e8);
    const competitionId = digits();
    const teamId = digits();
    const newCode = `Q${RUN.replace(/[^a-z]/g, 'q')
      .slice(0, 2)
      .toUpperCase()
      .padEnd(2, 'Q')}`;
    const newCompetition = `T-2008 New Cup ${RUN}`;
    const newVenue = `T-2008 Ground ${RUN}`;
    const work = mkdtempSync(join(tmpdir(), 't2008-'));
    const aliases = join(work, 'aliases.csv');
    const write = ['--by', adminEmail, '--reason', 'T-2008 spec'];

    const rows = async (sql: string, params: unknown[]) =>
      JSON.stringify((await pool.query(sql, params)).rows);

    /** Every row any catalogue write below could touch. */
    const snapshot = async () =>
      Promise.all([
        rows(`SELECT to_jsonb(c) AS r FROM competition c WHERE id = $1 OR name = $2`, [
          competition,
          newCompetition,
        ]),
        rows(`SELECT to_jsonb(s) AS r FROM season s WHERE competition_id = $1 ORDER BY id`, [
          competition,
        ]),
        rows(
          `SELECT to_jsonb(st) AS r FROM stage st
            WHERE season_id IN (SELECT id FROM season WHERE competition_id = $1) ORDER BY id`,
          [competition],
        ),
        rows(`SELECT to_jsonb(f) AS r FROM fixture f WHERE id = ANY($1::uuid[]) ORDER BY id`, [
          fixtures,
        ]),
        rows(`SELECT to_jsonb(t) AS r FROM team t WHERE id = $1`, [team]),
        rows(
          `SELECT to_jsonb(d) AS r FROM competition_display_order d
            WHERE competition_id = $1 ORDER BY locale`,
          [competition],
        ),
        rows(
          `SELECT provider, entity_type, external_id, internal_id FROM provider_mapping
            WHERE external_id = ANY($1::text[]) OR internal_id = ANY($2::uuid[])
            ORDER BY provider, entity_type, external_id`,
          [
            [competitionId, teamId, `${competitionId}0`, `${teamId}0`],
            [competition, team],
          ],
        ),
        rows(`SELECT to_jsonb(a) AS r FROM audit_log a WHERE actor_id = $1 ORDER BY id`, [admin]),
        rows(`SELECT to_jsonb(c) AS r FROM country c WHERE code = $1`, [newCode]),
        rows(`SELECT to_jsonb(v) AS r FROM venue v WHERE id = $1 OR name = $2 ORDER BY id`, [
          venue,
          newVenue,
        ]),
        rows(
          `SELECT team_id, division, training_name FROM training.team_alias WHERE team_id = $1`,
          [team],
        ),
      ]);

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
      const country = await pool.query<{ id: string }>(`SELECT id FROM country LIMIT 1`);
      for (const [id, name, mail, role] of [
        [admin, 'admin', adminEmail, 'admin'],
        [editor, 'editor', editorEmail, 'editor'],
      ] as const) {
        await pool.query(
          `INSERT INTO user_account
             (id, username, display_name, email, country_id, preferred_language, timezone,
              accepted_rules_at, status)
           VALUES ($1, $2, $3, $4, $5, 'en', 'UTC', now(), 'active')`,
          [id, `t2008_${name[0]}_${id.slice(0, 8)}`, `T-2008 ${name}`, mail, country.rows[0]?.id],
        );
        await pool.query(
          `INSERT INTO user_role (user_id, role, reason) VALUES ($1, $2, 'T-2008 spec')`,
          [id, role],
        );
      }
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, $2, 'cup', 'continental', 'men')`,
        [competition, `T-2008 Liga ${RUN}`],
      );
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ('api_football', 'competition', $1, $2), ('api_football', 'team', $3, $4)`,
        [competitionId, competition, teamId, team],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $3, '2026/27', '2026-07-01', '2027-05-30', false),
                ($2, $3, '2025/26', '2025-07-01', '2026-05-30', false)`,
        [season, otherSeason, competition],
      );
      await pool.query(
        `INSERT INTO stage (id, season_id, name, kind, sort_order, legs)
         VALUES ($1, $2, 'Clausura - Semi-finals', 'knockout', 9, 1)`,
        [stage, season],
      );
      await pool.query(
        `INSERT INTO team (id, name, kind, gender, age_group, is_active)
         VALUES ($1, $2, 'club', 'men', 'senior', true)`,
        [team, `T-2008 Club ${RUN}`],
      );
      await pool.query(
        `INSERT INTO venue (id, name, city) VALUES ($1, 'T-2008 Stadium', 'Rosario')`,
        [venue],
      );
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status, venue_id, venue_source, stage_source)
         VALUES ($1, $7, NULL, 'Semi-finals', '2026-12-06T21:00Z', 'scheduled', NULL, 'provider', 'provider'),
                ($2, $7, NULL, 'Semi-finals', '2026-12-06T21:00Z', 'scheduled', NULL, 'provider', 'provider'),
                ($3, $7, NULL, 'Group A - 1', '2026-08-06T21:00Z', 'finished', NULL, 'provider', 'provider'),
                ($4, $7, $9, 'Semi-finals', '2026-12-07T21:00Z', 'scheduled', NULL, 'provider', 'editor'),
                ($5, $7, NULL, 'Group A - 2', '2026-08-13T21:00Z', 'finished', $10, 'editor', 'provider'),
                ($6, $8, NULL, 'Semi-finals', '2025-12-06T21:00Z', 'finished', NULL, 'provider', 'provider')`,
        [semi1, semi2, group, linked, editorGround, elsewhere, season, otherSeason, stage, venue],
      );
      writeFileSync(
        aliases,
        `provider,provider_team_id,division,training_name\napi_football,${teamId},E0,T-2008 Club\n`,
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const client = await pool.connect();
      try {
        await client.query(`SET session_replication_role = 'replica'`);
        await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [
          [admin, editor],
        ]);
      } finally {
        await client.query(`SET session_replication_role = 'origin'`);
        client.release();
      }
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      await pool.query(
        `DELETE FROM provider_mapping WHERE internal_id = ANY($1::uuid[]) OR external_id = ANY($2::text[])`,
        [
          [competition, team],
          [competitionId, teamId],
        ],
      );
      await pool.query(`DELETE FROM training.team_alias WHERE team_id = $1`, [team]);
      await pool.query(`DELETE FROM competition_display_order WHERE competition_id = $1`, [
        competition,
      ]);
      await pool.query(
        `DELETE FROM stage WHERE season_id IN (SELECT id FROM season WHERE competition_id = $1)`,
        [competition],
      );
      await pool.query(`DELETE FROM season WHERE competition_id = $1`, [competition]);
      await pool.query(`DELETE FROM competition WHERE id = $1 OR name = $2`, [
        competition,
        newCompetition,
      ]);
      await pool.query(`DELETE FROM team WHERE id = $1`, [team]);
      await pool.query(`DELETE FROM venue WHERE id = $1 OR name = $2`, [venue, newVenue]);
      await pool.query(`DELETE FROM country WHERE code = $1`, [newCode]);
      await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [[admin, editor]]);
      await pool.end();
    });

    describe('--dry-run writes nothing, whatever the verb', () => {
      const cases: [string, () => string[], RegExp][] = [
        [
          'add-country',
          () => ['--add-country', '--code', newCode, '--name', 'T-2008 Land', '--by', adminEmail],
          /T-2008 Land/,
        ],
        [
          'add-competition',
          () => [
            '--add-competition',
            '--external-id',
            `${competitionId}0`,
            '--name',
            newCompetition,
            '--kind',
            'cup',
            '--scope',
            'continental',
            '--by',
            adminEmail,
          ],
          /New Cup/,
        ],
        [
          'add-season',
          () => [
            '--add-season',
            '--competition',
            competitionId,
            '--label',
            '2027/28',
            '--start',
            '2027-07-01',
            '--end',
            '2028-05-30',
            '--current',
            '--by',
            adminEmail,
          ],
          /2027\/28/,
        ],
        [
          'add-stage',
          () => [
            '--add-stage',
            '--competition',
            competitionId,
            '--label',
            '2026/27',
            '--name',
            'Group A',
            '--kind',
            'group',
            '--order',
            '1',
            '--by',
            adminEmail,
          ],
          /Group A \(group\) created -> .*; 2 match\(es\) attached/,
        ],
        [
          'link-stage',
          () => ['--link-stage', '--stage', stage, '--fixture', `${semi1},${semi2}`, ...write],
          /2 match\(es\) linked to .* "Clausura - Semi-finals"/,
        ],
        [
          'release-stage',
          () => ['--release-stage', '--fixture', linked, ...write],
          /1 match\(es\) released/,
        ],
        [
          'map',
          () => [
            '--map',
            '--type',
            'team',
            '--external-id',
            `${teamId}0`,
            '--to',
            team,
            '--by',
            adminEmail,
          ],
          /-> /,
        ],
        [
          'set-division',
          () => [
            '--set-division',
            '--competition',
            competitionId,
            '--division',
            'Q9',
            '--by',
            adminEmail,
          ],
          /Q9/,
        ],
        [
          'set-training',
          () => ['--set-training', '--competition', competitionId, '--training', 'off', ...write],
          /./,
        ],
        [
          'set-order',
          () => ['--set-order', '--competition', competitionId, '--order', '3', '--by', adminEmail],
          /./,
        ],
        [
          'set-order --locale',
          () => [
            '--set-order',
            '--competition',
            competitionId,
            '--order',
            '3',
            '--locale',
            'en',
            '--by',
            adminEmail,
          ],
          /./,
        ],
        [
          'set-colour',
          () => ['--set-colour', '--team', teamId, '--colour', '#123456', ...write],
          /#123456/,
        ],
        [
          'add-venue',
          () => ['--add-venue', '--name', newVenue, '--city', 'Rosario', ...write],
          /./,
        ],
        [
          'set-venue',
          () => ['--set-venue', '--fixture', semi1, '--venue', venue, '--neutral', ...write],
          /T-2008 Stadium \(neutral\), editor's/,
        ],
        [
          'release-venue',
          () => ['--release-venue', '--fixture', editorGround, ...write],
          /provider's/,
        ],
        [
          'alias-training',
          () => ['--alias-training', '--file', aliases, '--by', adminEmail],
          /alias\(es\) written/,
        ],
      ];

      it.each(cases)('%s', async (verb, argv, says) => {
        const before = await snapshot();
        const out = await catalog([...argv(), '--dry-run']);
        expect(out.stderr).toBe('');
        // No training data is loaded here, so the alias list's name is refused
        // (exit 1) after the run, as it would be on a deployment without it.
        expect(out.code).toBe(verb === 'alias-training' ? 1 : 0);
        expect(out.stdout).toMatch(says);
        expect(out.stdout).toContain('DRY RUN: rolled back; nothing was written.');
        expect(await snapshot()).toEqual(before);
      });
    });

    describe('--link-stage', () => {
      const stageOf = async (id: string) =>
        (
          await pool.query<{ stage_id: string | null; stage_source: string }>(
            `SELECT stage_id, stage_source FROM fixture WHERE id = $1`,
            [id],
          )
        ).rows[0];
      const stageAudits = async () =>
        (
          await pool.query<{ target_id: string; reason: string; previous: unknown; next: unknown }>(
            `SELECT target_id, reason, previous, next FROM audit_log
              WHERE actor_id = $1 AND action = 'fixture.stage' ORDER BY created_at, id`,
            [admin],
          )
        ).rows;

      it('is refused to anyone but an active administrator, and writes nothing', async () => {
        const out = await catalog([
          '--link-stage',
          '--stage',
          stage,
          '--fixture',
          semi1,
          '--by',
          editorEmail,
          '--reason',
          'r',
        ]);
        expect(out.code).toBe(1);
        expect(out.stderr).toContain('is not an active administrator');
        expect(await stageOf(semi1)).toEqual({ stage_id: null, stage_source: 'provider' });
      });

      it('refuses the lot when one match is in another season, or not held', async () => {
        const other = await catalog([
          '--link-stage',
          '--stage',
          stage,
          '--fixture',
          `${semi1},${elsewhere}`,
          ...write,
        ]);
        expect(other.code).toBe(1);
        expect(other.stderr).toContain(`${elsewhere}: not in`);
        const missing = randomUUID();
        const gone = await catalog([
          '--link-stage',
          '--stage',
          stage,
          '--fixture',
          `${semi1},${missing}`,
          ...write,
        ]);
        expect(gone.code).toBe(1);
        expect(gone.stderr).toContain(`No match ${missing} is held`);
        expect(await stageOf(semi1)).toEqual({ stage_id: null, stage_source: 'provider' });
        expect(await stageAudits()).toEqual([]);
      });

      it('links the matches as an administrator’s, one audit row each with the stage before', async () => {
        const out = await catalog([
          '--link-stage',
          '--stage',
          stage,
          '--fixture',
          `${semi1},${semi2}`,
          '--by',
          adminEmail,
          '--reason',
          'Clausura semi-finals (ligaprofesional.ar)',
        ]);
        expect(out.code).toBe(0);
        expect(out.stdout).toContain('2 match(es) linked');
        for (const id of [semi1, semi2]) {
          expect(await stageOf(id)).toEqual({ stage_id: stage, stage_source: 'editor' });
        }
        const audits = await stageAudits();
        expect(audits.map((a) => a.target_id).sort()).toEqual([semi1, semi2].sort());
        expect(audits[0]).toMatchObject({
          reason: 'Clausura semi-finals (ligaprofesional.ar)',
          previous: {
            stage_id: null,
            stage_name: null,
            stage_source: 'provider',
            round: 'Semi-finals',
          },
          next: {
            stage_id: stage,
            stage_name: 'Clausura - Semi-finals',
            stage_source: 'editor',
            round: 'Semi-finals',
          },
        });

        const again = await catalog([
          '--link-stage',
          '--stage',
          stage,
          '--fixture',
          semi1,
          ...write,
        ]);
        expect(again.stdout).toContain('already linked');
        expect(await stageAudits()).toHaveLength(2);
      });

      /**
       * Data-audit invariant R9 (T-2010) as `invariants.sql` holds it, scoped
       * to this run's season: the linked matches whose round now reaches
       * another stage.
       */
      const drift = async () => {
        const file = readFileSync(
          join(__dirname, '../../../.claude/skills/data-audit/invariants.sql'),
          'utf8',
        );
        const r9 = /-- R9 [\s\S]*?\n\n/.exec(file)?.[0];
        expect(r9).toContain("WHERE f.stage_source = 'editor'");
        const sql = r9!.replace(
          "WHERE f.stage_source = 'editor'",
          "WHERE f.season_id = $1 AND f.stage_source = 'editor'",
        );
        const row = (await pool.query<{ count: string; string_agg: string | null }>(sql, [season]))
          .rows[0]!;
        return { count: Number(row.count), sample: row.string_agg ?? '' };
      };

      it('R9 holds while the linked round reaches no stage', async () => {
        expect(await drift()).toEqual({ count: 0, sample: '' });
      });

      it('is not undone by --add-stage under the round’s own name', async () => {
        const out = await catalog([
          '--add-stage',
          '--competition',
          competitionId,
          '--label',
          '2026/27',
          '--name',
          'Semi-finals',
          '--kind',
          'knockout',
          '--order',
          '8',
          '--by',
          adminEmail,
        ]);
        expect(out.code).toBe(0);
        // Every "Semi-finals" match of 2026/27 is an administrator's now (the
        // 2025/26 one is another season), so none is attached and none moves.
        expect(out.stdout).toContain('0 match(es) attached');
        expect(await stageOf(semi1)).toEqual({ stage_id: stage, stage_source: 'editor' });
        expect(await stageOf(linked)).toEqual({ stage_id: stage, stage_source: 'editor' });
        // ...but R9 now names each: the round reaches the new stage, the link another.
        const found = await drift();
        expect(found.count).toBe(3);
        for (const id of [semi1, semi2, linked]) {
          expect(found.sample).toContain(
            `"Semi-finals" Clausura - Semi-finals -> Semi-finals ${id}`,
          );
        }
      });

      it('is handed back by --release-stage at once to the stage the round reaches, audited (T-2010)', async () => {
        const semiFinals = (
          await pool.query<{ id: string }>(
            `SELECT id FROM stage WHERE season_id = $1 AND name = 'Semi-finals'`,
            [season],
          )
        ).rows[0]!.id;
        const dry = await catalog(['--release-stage', '--fixture', semi2, ...write, '--dry-run']);
        expect(dry.stdout).toContain('-> Semi-finals (provider');
        expect(await stageOf(semi2)).toEqual({ stage_id: stage, stage_source: 'editor' });

        const out = await catalog(['--release-stage', '--fixture', semi2, ...write]);
        expect(out.code).toBe(0);
        // No poll needed: the stage the provider's round reaches is written now.
        expect(await stageOf(semi2)).toEqual({ stage_id: semiFinals, stage_source: 'provider' });
        const last = (await stageAudits()).at(-1);
        expect(last).toMatchObject({
          target_id: semi2,
          previous: { stage_source: 'editor', stage_id: stage },
          next: { stage_source: 'provider', stage_id: semiFinals, stage_name: 'Semi-finals' },
        });
        expect((await drift()).count).toBe(2);
        const twice = await catalog(['--release-stage', '--fixture', semi2, ...write]);
        expect(twice.stdout).toContain('already the feed');
      });

      it('keeps a football-data.org match’s stage on release, and R9 leaves it out (T-2010)', async () => {
        // Its stage name is not the round's words and is not stored, so the
        // round rule cannot say what the next poll derives.
        const external = `t2010-${RUN}`;
        await pool.query(
          `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
           VALUES ('football_data_org', 'fixture', $1, $2)`,
          [external, semi1],
        );
        try {
          expect((await drift()).count).toBe(1);
          const out = await catalog(['--release-stage', '--fixture', semi1, ...write]);
          expect(out.code).toBe(0);
          expect(out.stdout).toContain('football-data.org match');
          expect(await stageOf(semi1)).toEqual({ stage_id: stage, stage_source: 'provider' });
          expect((await stageAudits()).at(-1)).toMatchObject({
            target_id: semi1,
            next: { stage_source: 'provider', stage_id: stage },
          });
        } finally {
          await pool.query(
            `DELETE FROM provider_mapping WHERE provider = 'football_data_org' AND external_id = $1`,
            [external],
          );
        }
      });

      it('has a schema that knows two owners, and an editor’s link always names a stage', async () => {
        await expect(
          pool.query(`UPDATE fixture SET stage_source = 'admin' WHERE id = $1`, [linked]),
        ).rejects.toMatchObject({ constraint: 'fixture_stage_source_known' });
        await expect(
          pool.query(`UPDATE fixture SET stage_source = 'editor' WHERE id = $1`, [group]),
        ).rejects.toMatchObject({ constraint: 'fixture_editor_stage_named' });
      });
    });
  },
);
