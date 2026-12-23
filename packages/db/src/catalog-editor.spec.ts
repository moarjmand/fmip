import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as script from '../scripts/catalog.mjs';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as editor from '../scripts/catalog-editor.mjs';

const parseArgs = script.parseArgs as (argv: string[]) => Record<string, unknown> & {
  error?: string;
};
const labelYears = editor.labelYears as (
  label: string,
) => { start: number; twoYear: boolean } | null;

/**
 * `catalog.mjs`'s editor verbs (T-2188, D-532): a team's display name in a
 * language and its short code, a season's label, and one match's status or
 * kick-off (the feed's again with --release-status / --release-kickoff).
 * Each one an active administrator's decision with a reason, audited with
 * the value before (rule 10), named by UUID only (rule 1). The ingestion's
 * side, that the feed leaves an editor's status and kick-off alone, is
 * `apps/api/src/modules/ingestion/internal/fixture-state-source.spec.ts`.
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

const ID = '00000000-0000-4000-8000-000000000601';
const WHO = ['--by', 'admin@example.test', '--reason', 'the club’s own site'];

describe('the editor verbs, parsed', () => {
  it('reads a team name by UUID, a language and the name tidied', () => {
    expect(
      parseArgs([
        '--set-team-name',
        '--team',
        ID.toUpperCase(),
        '--language',
        'FA',
        '--name',
        '  هرتا   برلین ',
        ...WHO,
      ]),
    ).toEqual({
      command: 'set-team-name',
      team: ID,
      language: 'fa',
      name: 'هرتا برلین',
      by: 'admin@example.test',
      reason: 'the club’s own site',
    });
    const name = ['--name', 'Hertha Berlin', ...WHO];
    expect(
      parseArgs(['--set-team-name', '--team', 'Hertha', '--language', 'en', ...name]).error,
    ).toContain('UUID');
    expect(
      parseArgs(['--set-team-name', '--team', ID, '--language', 'de', ...name]).error,
    ).toContain('--language');
    expect(
      parseArgs(['--set-team-name', '--team', ID, '--language', 'en', '--name', ' ', ...WHO]).error,
    ).toContain('--name');
  });

  it('needs an administrator and a reason for every verb, and takes --dry-run', () => {
    const verbs: string[][] = [
      ['--set-team-name', '--team', ID, '--language', 'en', '--name', 'X'],
      ['--set-season-label', '--season', ID, '--label', '2026'],
      ['--set-status', '--fixture', ID, '--status', 'postponed'],
      ['--release-status', '--fixture', ID],
      ['--set-kickoff', '--fixture', ID, '--at', '2026-12-20T18:00Z'],
      ['--release-kickoff', '--fixture', ID],
      ['--set-code', '--team', ID, '--code', 'HER'],
    ];
    for (const verb of verbs) {
      expect(parseArgs([...verb, '--reason', 'x']).error).toContain('--by');
      expect(parseArgs([...verb, '--by', 'a@example.test']).error).toContain('--reason');
      expect(parseArgs([...verb, ...WHO, '--dry-run'])).toMatchObject({ dryRun: true });
    }
  });

  it('reads a season label as a year or a start and end year', () => {
    for (const label of ['2027', '2026/27', '2026/2027', '1999/00']) {
      expect(
        parseArgs(['--set-season-label', '--season', ID, '--label', label, ...WHO]),
      ).toMatchObject({ command: 'set-season-label', season: ID, label });
    }
    for (const label of ['27', '2026/28', '2026-27', '2026/2028', 'Apertura']) {
      expect(
        parseArgs(['--set-season-label', '--season', ID, '--label', label, ...WHO]).error,
      ).toContain('--label');
    }
    expect(labelYears('2026/27')).toEqual({ start: 2026, twoYear: true });
    expect(labelYears('2027')).toEqual({ start: 2027, twoYear: false });
    expect(labelYears('2026/28')).toBeNull();
  });

  it('allows only the statuses without a score, and a kick-off only with its offset', () => {
    for (const status of ['postponed', 'Cancelled', 'abandoned', 'scheduled', 'awarded']) {
      expect(
        parseArgs(['--set-status', '--fixture', ID, '--status', status, ...WHO]),
      ).toMatchObject({ status: status.toLowerCase() });
    }
    // A clock or a score is the feed's (D-532 point 4).
    for (const status of ['live', 'suspended', 'finished']) {
      expect(
        parseArgs(['--set-status', '--fixture', ID, '--status', status, ...WHO]).error,
      ).toContain('only the feed sends');
    }
    expect(
      parseArgs(['--set-status', '--fixture', ID, '--status', 'delayed', ...WHO]).error,
    ).toContain('--status');
    expect(
      parseArgs(['--set-kickoff', '--fixture', ID, '--at', '2026-12-20T21:30+03:30', ...WHO]),
    ).toMatchObject({ at: '2026-12-20T18:00:00.000Z' });
    for (const at of ['2026-12-20T18:00', '2026-12-20', 'tomorrow', '2026-13-40T18:00Z']) {
      expect(parseArgs(['--set-kickoff', '--fixture', ID, '--at', at, ...WHO]).error).toContain(
        '--at',
      );
    }
    expect(
      parseArgs(['--set-kickoff', '--fixture', 'x', '--at', '2026-12-20T18:00Z', ...WHO]).error,
    ).toContain('UUID');
  });

  it('takes nothing but the match to release', () => {
    expect(parseArgs(['--release-kickoff', '--fixture', ID, ...WHO])).toEqual({
      command: 'release-kickoff',
      fixture: ID,
      by: 'admin@example.test',
      reason: 'the club’s own site',
    });
    expect(
      parseArgs(['--release-kickoff', '--fixture', ID, '--at', '2026-12-20T18:00Z', ...WHO]).error,
    ).toContain('does not take --at');
  });

  it('reads a team code in upper case, 2 to 4 letters or digits, or none', () => {
    expect(parseArgs(['--set-code', '--team', ID, '--code', 'b04', ...WHO])).toMatchObject({
      code: 'B04',
    });
    expect(parseArgs(['--set-code', '--team', ID, '--code', 'none', ...WHO])).toMatchObject({
      code: null,
    });
    for (const code of ['A', 'ARSEN', 'A-B', 'ÅÄ']) {
      expect(parseArgs(['--set-code', '--team', ID, '--code', code, ...WHO]).error).toContain(
        '--code',
      );
    }
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'an administrator’s corrections (T-2188, D-532)',
  () => {
    let pool: pg.Pool;
    const admin = randomUUID();
    const editorAccount = randomUUID();
    const email = `t2188-${admin}@example.test`;
    const editorEmail = `t2188-${editorAccount}@example.test`;
    const team = randomUUID();
    const competition = randomUUID();
    const season = randomUUID();
    const other = randomUUID();
    const divisionCompetition = randomUUID();
    const divisionSeason = randomUUID();
    const fixture = randomUUID();
    const WRITE = ['--by', email, '--reason', 'T-2188 spec'];

    const audits = async (action: string) =>
      (
        await pool.query<{ target_id: string; previous: unknown; next: unknown }>(
          `SELECT target_id, previous, next FROM audit_log
            WHERE actor_id = $1 AND action = $2 ORDER BY created_at, id`,
          [admin, action],
        )
      ).rows;
    const fixtureState = async () =>
      (
        await pool.query<{
          status: string;
          status_source: string;
          kickoff_at: string;
          kickoff_source: string;
        }>(
          `SELECT status, status_source,
                  to_char(kickoff_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') AS kickoff_at,
                  kickoff_source
             FROM fixture WHERE id = $1`,
          [fixture],
        )
      ).rows[0];

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
      const country = await pool.query<{ id: string }>(`SELECT id FROM country LIMIT 1`);
      for (const [id, name, mail] of [
        [admin, 'admin', email],
        [editorAccount, 'editor', editorEmail],
      ] as const) {
        await pool.query(
          `INSERT INTO user_account
             (id, username, display_name, email, country_id, preferred_language, timezone,
              accepted_rules_at, status)
           VALUES ($1, $2, $3, $4, $5, 'en', 'UTC', now(), 'active')`,
          [id, `t2188_${name[0]}_${id.slice(0, 8)}`, `T-2188 ${name}`, mail, country.rows[0]?.id],
        );
      }
      await pool.query(
        `INSERT INTO user_role (user_id, role, reason)
         VALUES ($1, 'admin', 'T-2188 spec'), ($2, 'editor', 'T-2188 spec')`,
        [admin, editorAccount],
      );
      await pool.query(
        `INSERT INTO team (id, name, kind, country_id, gender)
         VALUES ($1, 'T-2188 BSC', 'club', $2, 'men')`,
        [team, country.rows[0]?.id],
      );
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, 'T-2188 League', 'league', 'continental', 'men')`,
        [competition],
      );
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender, football_data_division)
         VALUES ($1, 'T-2188 Division', 'league', 'continental', 'men', 'Z9')`,
        [divisionCompetition],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2026/27', '2026-08-01', '2027-05-30', false)`,
        [divisionSeason, divisionCompetition],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $3, '2026/27', '2026-02-20', '2026-12-06', false),
                ($2, $3, '2025/26', '2025-02-20', '2025-12-06', false)`,
        [season, other, competition],
      );
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, '2026-12-20T17:00Z', 'scheduled')`,
        [fixture, season],
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const client = await pool.connect();
      try {
        await client.query(`SET session_replication_role = 'replica'`);
        await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [
          [admin, editorAccount],
        ]);
      } finally {
        await client.query(`SET session_replication_role = 'origin'`);
        client.release();
      }
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
      await pool.query(`DELETE FROM season WHERE id = ANY($1::uuid[])`, [
        [season, other, divisionSeason],
      ]);
      await pool.query(`DELETE FROM competition WHERE id = ANY($1::uuid[])`, [
        [competition, divisionCompetition],
      ]);
      await pool.query(`DELETE FROM entity_alias WHERE entity_type = 'team' AND entity_id = $1`, [
        team,
      ]);
      await pool.query(`DELETE FROM team WHERE id = $1`, [team]);
      await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [
        [admin, editorAccount],
      ]);
      await pool.end();
    });

    it('refuses an editor who is not an administrator, writing nothing', async () => {
      const out = await catalog([
        '--set-code',
        '--team',
        team,
        '--code',
        'BSC',
        '--by',
        editorEmail,
        '--reason',
        'T-2188 spec',
      ]);
      expect(out.code, out.stderr).toBe(1);
      expect(out.stderr).toContain('not an active administrator');
    });

    it('writes and replaces a team’s name in a language, audited with the one before', async () => {
      const dry = await catalog([
        '--set-team-name',
        '--team',
        team,
        '--language',
        'en',
        '--name',
        'Hertha Spec',
        ...WRITE,
        '--dry-run',
      ]);
      expect(dry.code, dry.stderr).toBe(0);
      expect(dry.stdout).toContain('rolled back');
      const nameOf = async () =>
        (
          await pool.query<{ name: string | null }>(
            `SELECT localised_name('team', $1, 'en') AS name`,
            [team],
          )
        ).rows[0]?.name;
      expect(await nameOf()).toBeNull();

      for (const name of ['Hertha Spec', 'Hertha Berlin Spec']) {
        const out = await catalog([
          '--set-team-name',
          '--team',
          team,
          '--language',
          'en',
          '--name',
          name,
          ...WRITE,
        ]);
        expect(out.code, out.stderr).toBe(0);
        expect(await nameOf()).toBe(name);
      }
      expect(await audits('team.name')).toEqual([
        {
          target_id: team,
          previous: { language: 'en', name: null, source: null },
          next: { language: 'en', name: 'Hertha Spec', source: 'admin' },
        },
        {
          target_id: team,
          previous: { language: 'en', name: 'Hertha Spec', source: 'admin' },
          next: { language: 'en', name: 'Hertha Berlin Spec', source: 'admin' },
        },
      ]);
      // A name search already reads as another of the team's spellings is refused.
      await pool.query(
        `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
         VALUES ('team', $1, 'BSC Spec', NULL, 'alias', 'seed')`,
        [team],
      );
      const clash = await catalog([
        '--set-team-name',
        '--team',
        team,
        '--language',
        'fa',
        '--name',
        'bsc spec',
        ...WRITE,
      ]);
      expect(clash.code, clash.stderr).toBe(1);
      expect(clash.stderr).toContain('"BSC Spec" (alias)');
    });

    it('adds a spelling search finds the team by, never its displayed name (T-2221)', async () => {
      const add = (name: string) =>
        catalog([
          '--add-search-name',
          '--team',
          team,
          '--language',
          'fa',
          '--name',
          name,
          ...WRITE,
        ]);
      const first = await add('هرتا اسپک');
      expect(first.code, first.stderr).toBe(0);
      const again = await add('هرتا  اسپک');
      expect(again.code, again.stderr).toBe(0);
      expect(again.stdout).toContain('already found');
      const { rows } = await pool.query(
        `SELECT alias, language, kind, source FROM entity_alias
          WHERE entity_type = 'team' AND entity_id = $1 AND language = 'fa'`,
        [team],
      );
      expect(rows).toEqual([
        { alias: 'هرتا اسپک', language: 'fa', kind: 'alias', source: 'admin' },
      ]);
      const shown = await pool.query(`SELECT localised_name('team', $1, 'fa') AS name`, [team]);
      expect(shown.rows[0]).toEqual({ name: null });
      // A spelling that finds another team is refused.
      const other = await pool.query<{ name: string }>(
        `SELECT name FROM team WHERE id <> $1 ORDER BY name LIMIT 1`,
        [team],
      );
      const taken = await add(other.rows[0]!.name);
      expect(taken.code).toBe(1);
      expect(taken.stderr).toContain('already finds another team');
      expect(await audits('team.search_name')).toEqual([
        {
          target_id: team,
          previous: {},
          next: { language: 'fa', alias: 'هرتا اسپک', source: 'admin' },
        },
      ]);
    });

    it('sets a team’s code, refuses none that is not held, and clears it', async () => {
      const set = await catalog(['--set-code', '--team', team, '--code', 'bsc', ...WRITE]);
      expect(set.code, set.stderr).toBe(0);
      const clear = await catalog(['--set-code', '--team', team, '--code', 'none', ...WRITE]);
      expect(clear.code, clear.stderr).toBe(0);
      expect(await audits('team.code')).toEqual([
        { target_id: team, previous: { code: null }, next: { code: 'BSC' } },
        { target_id: team, previous: { code: 'BSC' }, next: { code: null } },
      ]);
      const missing = await catalog([
        '--set-code',
        '--team',
        randomUUID(),
        '--code',
        'X1',
        ...WRITE,
      ]);
      expect(missing.code).toBe(1);
      expect(missing.stderr).toContain('is held');
    });

    it('keeps a model division’s season as 2026/27, writing nothing', async () => {
      const out = await catalog([
        '--set-season-label',
        '--season',
        divisionSeason,
        '--label',
        '2026',
        ...WRITE,
      ]);
      expect(out.code).toBe(1);
      expect(out.stderr).toContain('Z9 division');
      const { rows } = await pool.query<{ label: string; provider_label: string | null }>(
        `SELECT label, provider_label FROM season WHERE id = $1`,
        [divisionSeason],
      );
      expect(rows[0]).toEqual({ label: '2026/27', provider_label: null });
    });

    it('relabels a season, keeps the providers’ label, and refuses another start year', async () => {
      const labelOf = async () =>
        (
          await pool.query<{ label: string; provider_label: string | null }>(
            `SELECT label, provider_label FROM season WHERE id = $1`,
            [season],
          )
        ).rows[0];
      const relabel = (label: string, id = season) =>
        catalog(['--set-season-label', '--season', id, '--label', label, ...WRITE]);

      const wrongYear = await relabel('2027');
      expect(wrongYear.code).toBe(1);
      expect(wrongYear.stderr).toContain('starts in 2026');
      const ok = await relabel('2026');
      expect(ok.code, ok.stderr).toBe(0);
      expect(await labelOf()).toEqual({ label: '2026', provider_label: '2026/27' });
      // The other season (it starts in 2025) may not take a label this one answers to.
      const taken = await relabel('2026/27', other);
      expect(taken.code).toBe(1);
      // Back to the providers' own label: nothing kept beside it.
      const back = await relabel('2026/27');
      expect(back.code, back.stderr).toBe(0);
      expect(await labelOf()).toEqual({ label: '2026/27', provider_label: null });
      expect(await audits('season.label')).toEqual([
        {
          target_id: season,
          previous: { label: '2026/27', provider_label: null },
          next: { label: '2026', provider_label: '2026/27' },
        },
        {
          target_id: season,
          previous: { label: '2026', provider_label: '2026/27' },
          next: { label: '2026/27', provider_label: null },
        },
      ]);
    });

    it('sets a match’s status and kick-off as the editor’s, and hands each back', async () => {
      const status = await catalog([
        '--set-status',
        '--fixture',
        fixture,
        '--status',
        'postponed',
        ...WRITE,
      ]);
      expect(status.code, status.stderr).toBe(0);
      const kickoff = await catalog([
        '--set-kickoff',
        '--fixture',
        fixture,
        '--at',
        '2026-12-27T15:00Z',
        ...WRITE,
      ]);
      expect(kickoff.code, kickoff.stderr).toBe(0);
      expect(await fixtureState()).toEqual({
        status: 'postponed',
        status_source: 'editor',
        kickoff_at: '2026-12-27T15:00Z',
        kickoff_source: 'editor',
      });

      for (const verb of ['--release-status', '--release-kickoff']) {
        const out = await catalog([verb, '--fixture', fixture, ...WRITE]);
        expect(out.code, out.stderr).toBe(0);
      }
      // The values stay until the feed's next answer; only the owner changes.
      expect(await fixtureState()).toEqual({
        status: 'postponed',
        status_source: 'provider',
        kickoff_at: '2026-12-27T15:00Z',
        kickoff_source: 'provider',
      });
      expect(await audits('fixture.status')).toEqual([
        {
          target_id: fixture,
          previous: { status: 'scheduled', status_source: 'provider', minute: null },
          next: { status: 'postponed', status_source: 'editor', minute: null },
        },
        {
          target_id: fixture,
          previous: { status: 'postponed', status_source: 'editor' },
          next: { status: 'postponed', status_source: 'provider' },
        },
      ]);
      expect(await audits('fixture.kickoff')).toEqual([
        {
          target_id: fixture,
          previous: { kickoff_at: '2026-12-20T17:00:00Z', kickoff_source: 'provider' },
          next: { kickoff_at: '2026-12-27T15:00:00Z', kickoff_source: 'editor' },
        },
        {
          target_id: fixture,
          previous: { kickoff_at: '2026-12-27T15:00:00Z', kickoff_source: 'editor' },
          next: { kickoff_at: '2026-12-27T15:00:00Z', kickoff_source: 'provider' },
        },
      ]);
    });

    it('marks a finished match awarded only over the result it already holds (T-2219, D-536)', async () => {
      const award = () =>
        catalog(['--set-status', '--fixture', fixture, '--status', 'awarded', ...WRITE]);
      const early = await award();
      expect(early.code).toBe(1);
      expect(early.stderr).toContain('only a finished match');
      await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [fixture]);
      try {
        const bare = await award();
        expect(bare.code).toBe(1);
        expect(bare.stderr).toContain('no result stored');
        await pool.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away)
           VALUES ($1, 'current', 3, 0), ($1, 'full_time', 0, 2)`,
          [fixture],
        );
        const done = await award();
        expect(done.code, done.stderr).toBe(0);
        expect(done.stdout).toContain('3-0');
        expect(await fixtureState()).toMatchObject({ status: 'awarded', status_source: 'editor' });
        // Both scores stay as they were.
        const { rows } = await pool.query(
          `SELECT kind, home, away FROM fixture_score WHERE fixture_id = $1 ORDER BY kind`,
          [fixture],
        );
        expect(rows).toEqual([
          { kind: 'current', home: 3, away: 0 },
          { kind: 'full_time', home: 0, away: 2 },
        ]);
      } finally {
        await pool.query(`DELETE FROM fixture_score WHERE fixture_id = $1`, [fixture]);
        await pool.query(
          `UPDATE fixture SET status = 'scheduled', status_source = 'provider' WHERE id = $1`,
          [fixture],
        );
      }
    });
  },
);
