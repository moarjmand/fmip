import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as lineupFix from '../scripts/lineup-fix.mjs';

/**
 * `lineup-fix.mjs` (T-2189, D-533): an editor's line-up correction, kept by
 * ingestion. Against the real schema; every case runs in its own transaction
 * and rolls it back, so the immutable audit rows and rules leave nothing.
 */
type Options = Record<string, unknown>;
const parse = lineupFix.parseLineupFixArgs as (argv: string[]) => Options & { error?: string };
const outcome = lineupFix.outcomeLine as (options: Options, result: Options) => string;
const fix = lineupFix.fixLineup as (
  client: pg.ClientBase,
  options: Options,
  say?: (line: string) => void,
) => Promise<Record<string, unknown> & { refused?: string }>;

const scorerSide = lineupFix.ownGoalScorerSide as (
  filed: 'home' | 'away',
  listed: { filed: boolean; other: boolean },
) => 'home' | 'away';

const F = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const P = '33333333-3333-4333-8333-333333333333';
const S = '44444444-4444-4444-8444-444444444444';

describe('ownGoalScorerSide', () => {
  it('is ingestion’s ownGoalRuleSide: the filed side only when only its line-up lists the scorer', () => {
    // The same table as `ownGoalRuleSide` in apps/api's lineup-override.spec.ts (T-2192).
    expect(scorerSide('home', { filed: true, other: false })).toBe('home');
    expect(scorerSide('home', { filed: true, other: true })).toBe('away');
    expect(scorerSide('home', { filed: false, other: true })).toBe('away');
    expect(scorerSide('home', { filed: false, other: false })).toBe('away');
    expect(scorerSide('away', { filed: true, other: false })).toBe('away');
    expect(scorerSide('away', { filed: false, other: false })).toBe('home');
  });
});

describe('parseLineupFixArgs', () => {
  const write = ['--by', 'e@example.test', '--reason', 'official sheet'];
  it('reads each verb and its scope', () => {
    expect(
      parse([
        '--correct',
        '--fixture',
        F,
        '--team',
        T,
        '--external-id',
        '500',
        '--to',
        P,
        ...write,
      ]),
    ).toMatchObject({
      verb: 'correct',
      fixture: F,
      season: null,
      team: T,
      externalId: '500',
      to: P,
      provider: 'api_football',
      dryRun: false,
    });
    expect(
      parse(['--drop', '--season', S, '--team', T, '--external-id', '500', ...write, '--dry-run']),
    ).toMatchObject({ verb: 'drop', season: S, fixture: null, dryRun: true });
    expect(
      parse([
        '--add',
        '--fixture',
        F,
        '--team',
        T,
        '--person',
        P,
        '--role',
        'bench',
        '--shirt',
        '21',
        ...write,
      ]),
    ).toMatchObject({ verb: 'add', shirt: 21, role: 'bench', position: null });
    expect(parse(['--list', '--team', T])).toEqual({ verb: 'list', fixture: null, team: T });
  });

  it('takes --from-person for --correct, never the same person as --to', () => {
    const base = [
      '--correct',
      '--fixture',
      F,
      '--team',
      T,
      '--external-id',
      '500',
      '--by',
      'a@example.test',
      '--reason',
      'r',
    ];
    expect(parse([...base, '--to', P, '--from-person', S])).toMatchObject({ fromPerson: S, to: P });
    expect(parse([...base, '--to', P, '--from-person', P]).error).toMatch(/same person/);
    expect(
      parse(['--add-person', '--name', 'X', '--by', 'a', '--reason', 'r', '--from-person', P])
        .error,
    ).toMatch(/does not take --from-person/);
  });

  it('refuses what is not a command', () => {
    expect(
      parse([
        '--correct',
        '--fixture',
        F,
        '--team',
        T,
        '--external-id',
        '5',
        '--to',
        P,
        '--by',
        'e',
      ]).error,
    ).toMatch(/--reason/);
    expect(
      parse([
        '--correct',
        '--fixture',
        F,
        '--team',
        T,
        '--external-id',
        '5',
        '--to',
        P,
        '--reason',
        'r',
      ]).error,
    ).toMatch(/--by/);
    expect(
      parse([
        '--correct',
        '--fixture',
        F,
        '--season',
        S,
        '--team',
        T,
        '--external-id',
        '5',
        '--to',
        P,
        ...write,
      ]).error,
    ).toMatch(/--fixture .* or --season/);
    expect(
      parse([
        '--correct',
        '--fixture',
        'Al-Wahda',
        '--team',
        T,
        '--external-id',
        '5',
        '--to',
        P,
        ...write,
      ]).error,
    ).toMatch(/uuid/);
    expect(
      parse(['--add', '--season', S, '--team', T, '--person', P, '--role', 'bench', ...write])
        .error,
    ).toMatch(/does not take --season/);
    expect(
      parse(['--add', '--fixture', F, '--team', T, '--person', P, '--role', 'sub', ...write]).error,
    ).toMatch(/starter or bench/);
    expect(
      parse([
        '--add',
        '--fixture',
        F,
        '--team',
        T,
        '--person',
        P,
        '--role',
        'bench',
        '--shirt',
        '100',
        ...write,
      ]).error,
    ).toMatch(/1 to 99/);
    expect(parse(['--correct', '--drop']).error).toMatch(/Name one of/);
    expect(parse(['--release', ...write]).error).toMatch(/--override/);
  });

  it('reads --dedupe-stats with one match or several, and nothing else', () => {
    const G = '55555555-5555-4555-8555-555555555555';
    expect(parse(['--dedupe-stats', '--fixture', F, ...write, '--dry-run'])).toEqual({
      verb: 'dedupe-stats',
      fixtures: [F],
      by: 'e@example.test',
      reason: 'official sheet',
      dryRun: true,
    });
    expect(
      parse(['--dedupe-stats', '--fixture', `${F}, ${G.toUpperCase()},${F}`, ...write]),
    ).toMatchObject({ fixtures: [F, G] });
    expect(parse(['--dedupe-stats', ...write]).error).toMatch(/needs --fixture/);
    expect(parse(['--dedupe-stats', '--fixture', `${F},70f9ca47`, ...write]).error).toMatch(/uuid/);
    expect(parse(['--dedupe-stats', '--fixture', F, '--team', T, ...write]).error).toMatch(
      /does not take --team/,
    );
    expect(parse(['--dedupe-stats', '--fixture', F, '--reason', 'r']).error).toMatch(/--by/);
  });
});

const DATABASE_URL = process.env.DATABASE_URL;
const PL_2024 = '00000000-0000-4000-8000-000000000301';
const PL_2025 = '00000000-0000-4000-8000-000000000302';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('lineup-fix.mjs', () => {
  let client: pg.Client;
  beforeAll(async () => {
    client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client?.end();
  });

  async function inTransaction(body: () => Promise<void>): Promise<void> {
    await client.query('BEGIN');
    try {
      await body();
    } finally {
      await client.query('ROLLBACK');
    }
  }

  const one = async <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    (await client.query<T>(sql, values)).rows;

  /**
   * Al-Wahda (home) v Al-Wasl (away) in two matches of 2025/26 and one of
   * 2024/25. `500` is mapped to W, Al-Wasl's goalkeeper; the feed filed
   * Al-Wahda's R under it on the home side. W also plays for the away side.
   */
  async function seed(role: 'editor' | 'admin' | null = 'admin') {
    const tag = randomUUID().slice(0, 8);
    const email = `lf${tag}@example.test`;
    const [account] = await one<{ id: string }>(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone,
          accepted_rules_at, status)
       VALUES ($1, 'T-2189', $2, (SELECT id FROM country ORDER BY code LIMIT 1), 'en', 'UTC',
               now(), 'active') RETURNING id`,
      [`lf${tag}`, email],
    );
    if (role !== null) {
      await client.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, $2, 'T-2189 test')`,
        [account?.id, role],
      );
    }
    const id = {
      wahda: randomUUID(),
      wasl: randomUUID(),
      w: randomUUID(),
      r: randomUUID(),
      k: randomUUID(),
      a: randomUUID(),
    };
    await client.query(
      `INSERT INTO team (id, name, kind, gender) VALUES ($1, $3, 'club', 'men'), ($2, $4, 'club', 'men')`,
      [id.wahda, id.wasl, `Al-Wahda ${tag}`, `Al-Wasl ${tag}`],
    );
    for (const key of ['w', 'r', 'k', 'a'] as const) {
      await client.query(`INSERT INTO person (id, full_name) VALUES ($1, $2)`, [
        id[key],
        `${key} ${tag}`,
      ]);
    }
    await client.query(
      `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
       VALUES ('api_football', 'person', $1, $2)`,
      [`500${tag}`, id.w],
    );
    const matches: { fixture: string; home: string; away: string }[] = [];
    for (const season of [PL_2025, PL_2025, PL_2024]) {
      const fixture = randomUUID();
      await client.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, now() - interval '30 days', 'finished')`,
        [fixture, season],
      );
      const parts = await one<{ id: string; side: string }>(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
        [fixture, id.wahda, id.wasl],
      );
      const home = parts.find((p) => p.side === 'home')?.id ?? '';
      const away = parts.find((p) => p.side === 'away')?.id ?? '';
      // The feed's wrong W at home, the real W in goal away, K at home.
      await client.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number)
         VALUES ($1, $3, 'starter', 68), ($1, $4, 'starter', 7), ($2, $3, 'starter', 1)`,
        [home, away, id.w, id.k],
      );
      await client.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value)
         VALUES ($1, $3, 'minutes', 90), ($2, $3, 'minutes', 90)`,
        [home, away, id.w],
      );
      await client.query(
        `INSERT INTO incident (fixture_id, participant_id, person_id, related_person_id, kind, minute, sequence)
         VALUES ($1, $2, $4, $5, 'goal', 30, 1), ($1, $3, $4, NULL, 'yellow_card', 40, 2)`,
        [fixture, home, away, id.w, id.k],
      );
      matches.push({ fixture, home, away });
    }
    await client.query(
      `INSERT INTO team_squad_member (team_id, person_id, provider, shirt_number)
       VALUES ($1, $2, 'api_football', 68), ($3, $2, 'api_football', 1)`,
      [id.wahda, id.w, id.wasl],
    );
    return { email, actor: account?.id ?? '', id, matches, external: `500${tag}` };
  }

  const people = async (participant: string) =>
    (
      await one<{ person_id: string }>(
        `SELECT person_id FROM lineup WHERE participant_id = $1 ORDER BY shirt_number`,
        [participant],
      )
    ).map((r) => r.person_id);
  const stats = async (participant: string) =>
    (
      await one<{ person_id: string }>(
        `SELECT person_id FROM fixture_player_stat WHERE participant_id = $1`,
        [participant],
      )
    ).map((r) => r.person_id);
  const audits = (actor: string) =>
    one<{ action: string; target_type: string; previous: Record<string, unknown> | null }>(
      `SELECT action, target_type, previous FROM audit_log WHERE actor_id = $1 ORDER BY action`,
      [actor],
    );

  it('--correct moves line-up, statistics and incidents of one side of one match, and audits them', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const result = await fix(
        client,
        {
          verb: 'correct',
          provider: 'api_football',
          fixture: m!.fixture,
          season: null,
          team: s.id.wahda,
          externalId: s.external,
          to: s.id.r,
          by: s.email,
          reason: 'club sheet',
          dryRun: false,
        },
        () => {},
      );
      expect(result.refused).toBeUndefined();
      expect(await people(m!.home)).toEqual([s.id.k, s.id.r]);
      expect(await stats(m!.home)).toEqual([s.id.r]);
      // The other side's W is never touched.
      expect(await people(m!.away)).toEqual([s.id.w]);
      expect(await stats(m!.away)).toEqual([s.id.w]);
      const incidents = await one<{ sequence: number; person_id: string }>(
        `SELECT sequence, person_id FROM incident WHERE fixture_id = $1 ORDER BY sequence`,
        [m!.fixture],
      );
      expect(incidents.map((r) => r.person_id)).toEqual([s.id.r, s.id.w]);
      // The other matches of the season are not this rule's.
      expect(await people(s.matches[1]!.home)).toEqual([s.id.k, s.id.w]);
      const log = await audits(s.actor);
      expect(log.map((r) => r.action)).toEqual(['lineup.override_set', 'lineup.person_corrected']);
      const corrected = log[1]!.previous!;
      expect(corrected.person_id).toBe(s.id.w);
      expect((corrected.lineup as unknown[]).length).toBe(1);
      expect((corrected.stats as unknown[]).length).toBe(1);
      expect((corrected.incidents as unknown[]).length).toBe(1);
      const rules = await one<{ kind: string; participant_id: string; person_id: string }>(
        `SELECT kind, participant_id, person_id FROM lineup_override WHERE created_by = $1`,
        [s.actor],
      );
      expect(rules).toEqual([{ kind: 'person', participant_id: m!.home, person_id: s.id.r }]);
    });
  });

  it('--correct is refused when the right person already has a row on that side, or is on the other side', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const base = {
        verb: 'correct',
        provider: 'api_football',
        fixture: m!.fixture,
        season: null,
        team: s.id.wahda,
        externalId: s.external,
        by: s.email,
        reason: 'club sheet',
        dryRun: false,
      };
      expect((await fix(client, { ...base, to: s.id.k }, () => {})).refused).toMatch(
        /two rows for one person/,
      );
      await client.query(
        `INSERT INTO lineup (participant_id, person_id, role) VALUES ($1, $2, 'bench')`,
        [m!.away, s.id.r],
      );
      expect((await fix(client, { ...base, to: s.id.r }, () => {})).refused).toMatch(/other side/);
      expect(await audits(s.actor)).toEqual([]);
    });
  });

  it('a club-season --correct moves every match of the season and the squad row, not another season', async () => {
    await inTransaction(async () => {
      const s = await seed('admin');
      const lines: string[] = [];
      const result = await fix(
        client,
        {
          verb: 'correct',
          provider: 'api_football',
          fixture: null,
          season: PL_2025,
          team: s.id.wahda,
          externalId: s.external,
          to: s.id.r,
          by: s.email,
          reason: 'club sheets 2025/26',
          dryRun: false,
        },
        (line) => lines.push(line),
      );
      expect(result).toMatchObject({ matches: 2, wrong: s.id.w });
      expect(await people(s.matches[0]!.home)).toEqual([s.id.k, s.id.r]);
      expect(await people(s.matches[1]!.home)).toEqual([s.id.k, s.id.r]);
      expect(await people(s.matches[2]!.home)).toEqual([s.id.k, s.id.w]);
      const squads = await one<{ team_id: string; person_id: string }>(
        `SELECT team_id, person_id FROM team_squad_member WHERE team_id = ANY($1::uuid[]) ORDER BY person_id`,
        [[s.id.wahda, s.id.wasl]],
      );
      expect(squads).toContainEqual({ team_id: s.id.wahda, person_id: s.id.r });
      expect(squads).toContainEqual({ team_id: s.id.wasl, person_id: s.id.w });
      expect((await audits(s.actor)).map((r) => r.action)).toEqual([
        'lineup.override_set',
        'lineup.person_corrected',
        'lineup.person_corrected',
        'lineup.squad_corrected',
      ]);
    });
  });

  it('--drop is refused while an incident of that side names the person, and removes the place otherwise', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const options = {
        verb: 'drop',
        provider: 'api_football',
        fixture: m!.fixture,
        season: null,
        team: s.id.wahda,
        externalId: s.external,
        by: s.email,
        reason: 'not in the squad',
        dryRun: false,
      };
      expect((await fix(client, options, () => {})).refused).toMatch(/correct the incident/);
      await client.query(`UPDATE incident SET person_id = $2 WHERE participant_id = $1`, [
        m!.home,
        s.id.k,
      ]);
      expect((await fix(client, options, () => {})).refused).toBeUndefined();
      expect(await people(m!.home)).toEqual([s.id.k]);
      expect(await stats(m!.home)).toEqual([]);
      expect(await people(m!.away)).toEqual([s.id.w]);
      expect((await audits(s.actor)).map((r) => r.action)).toEqual([
        'lineup.override_set',
        'lineup.removed',
      ]);
    });
  });

  it('--add writes the row and its rule, refused for a person on either side or a held shirt', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const base = {
        verb: 'add',
        provider: 'api_football',
        fixture: m!.fixture,
        team: s.id.wahda,
        role: 'bench',
        position: null,
        by: s.email,
        reason: 'came on and scored',
        dryRun: false,
      };
      expect(
        (await fix(client, { ...base, person: s.id.w, shirt: null }, () => {})).refused,
      ).toMatch(/already/);
      expect((await fix(client, { ...base, person: s.id.a, shirt: 7 }, () => {})).refused).toMatch(
        /Shirt 7/,
      );
      expect(
        (await fix(client, { ...base, person: s.id.a, shirt: 21 }, () => {})).refused,
      ).toBeUndefined();
      expect(await people(m!.home)).toEqual([s.id.k, s.id.a, s.id.w]);
      const rules = await one<{ kind: string; shirt_number: number }>(
        `SELECT kind, shirt_number FROM lineup_override WHERE created_by = $1`,
        [s.actor],
      );
      expect(rules).toEqual([{ kind: 'add', shirt_number: 21 }]);
      expect((await audits(s.actor)).map((r) => r.action)).toEqual([
        'lineup.added',
        'lineup.override_set',
      ]);
    });
  });

  it('refuses --by without the administrator role, an editor included (D-531, D-532)', async () => {
    await inTransaction(async () => {
      const s = await seed('editor');
      const result = await fix(
        client,
        {
          verb: 'add-person',
          name: 'Giannis Bokos',
          by: s.email,
          reason: 'club site',
          dryRun: false,
        },
        () => {},
      );
      expect(result.refused).toMatch(/not an active administrator/);
    });
  });

  it('--dry-run writes nothing; --add-person writes a person and its audit row', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const lines: string[] = [];
      await fix(
        client,
        {
          verb: 'correct',
          provider: 'api_football',
          fixture: m!.fixture,
          season: null,
          team: s.id.wahda,
          externalId: s.external,
          to: s.id.r,
          by: s.email,
          reason: 'club sheet',
          dryRun: true,
        },
        (line) => lines.push(line),
      );
      expect(lines.join('\n')).toMatch(/1 line-up row/);
      expect(await people(m!.home)).toEqual([s.id.k, s.id.w]);
      expect(await audits(s.actor)).toEqual([]);
      expect(await one(`SELECT 1 FROM lineup_override WHERE created_by = $1`, [s.actor])).toEqual(
        [],
      );

      const added = await fix(
        client,
        {
          verb: 'add-person',
          name: 'Giannis Bokos',
          by: s.email,
          reason: 'club site',
          dryRun: false,
        },
        () => {},
      );
      const person = await one<{ full_name: string }>(
        `SELECT full_name FROM person WHERE id = $1`,
        [added.person],
      );
      expect(person).toEqual([{ full_name: 'Giannis Bokos' }]);
      expect((await audits(s.actor)).map((r) => r.action)).toEqual(['catalog.person_added']);
    });
  });

  const correctOne = (s: Awaited<ReturnType<typeof seed>>, fixture: string, to: string) => ({
    verb: 'correct',
    provider: 'api_football',
    fixture,
    season: null,
    team: s.id.wahda,
    externalId: s.external,
    to,
    fromPerson: null,
    by: s.email,
    reason: 'club sheet',
    dryRun: false,
  });
  const releaseOf = (s: Awaited<ReturnType<typeof seed>>, rule: unknown) => ({
    verb: 'release',
    override: rule,
    by: s.email,
    reason: 'wrong person',
    dryRun: false,
  });
  const incidentsOf = async (fixture: string) =>
    (
      await one<{ person_id: string; related_person_id: string | null }>(
        `SELECT person_id, related_person_id FROM incident WHERE fixture_id = $1 ORDER BY sequence`,
        [fixture],
      )
    ).map((r) => [r.person_id, r.related_person_id]);

  it('--release moves back exactly what the correction moved, audited; a wrong correction is undone and made again', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const { rule } = await fix(client, correctOne(s, m!.fixture, s.id.a), () => {});
      expect(await people(m!.home)).toEqual([s.id.k, s.id.a]);
      const lines: string[] = [];
      const released = await fix(client, releaseOf(s, rule), (line) => lines.push(line));
      expect(released).toMatchObject({ moved: 3 });
      expect(released.note).toMatch(/past the 14-day window/);
      // Line-up row, statistic and goal are W's again, as before.
      expect(await people(m!.home)).toEqual([s.id.k, s.id.w]);
      expect(await stats(m!.home)).toEqual([s.id.w]);
      expect(await incidentsOf(m!.fixture)).toEqual([
        [s.id.w, s.id.k],
        [s.id.w, null],
      ]);
      const actions = (await audits(s.actor)).map((r) => r.action);
      expect(actions).toContain('lineup.restored');
      expect(actions).toContain('lineup.override_released');
      // The right correction now finds W's rows through the mapping again.
      const again = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      expect(again).toMatchObject({ moved: 3 });
      expect(await people(m!.home)).toEqual([s.id.k, s.id.r]);
      expect((await fix(client, releaseOf(s, rule), () => {})).refused).toMatch(/was released/);
    });
  });

  it('--release is refused, with nothing changed, when a row written since collides', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const { rule } = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      // Ingestion wrote W's minutes on that side again since.
      await client.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value)
         VALUES ($1, $2, 'minutes', 90)`,
        [m!.home, s.id.w],
      );
      const result = await fix(client, releaseOf(s, rule), () => {});
      expect(result.refused).toMatch(/written since/);
      expect(await people(m!.home)).toEqual([s.id.k, s.id.r]);
      const [state] = await one<{ released_at: Date | null }>(
        `SELECT released_at FROM lineup_override WHERE id = $1`,
        [rule],
      );
      expect(state?.released_at).toBeNull();
    });
  });

  it('--release hands back the sides ingestion applied the rule on since', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [, later] = s.matches;
      // A club-season rule set while the second match held nothing of W ...
      await client.query(`DELETE FROM lineup WHERE participant_id = $1 AND person_id = $2`, [
        later!.home,
        s.id.w,
      ]);
      await client.query(
        `DELETE FROM fixture_player_stat WHERE participant_id = $1 AND person_id = $2`,
        [later!.home, s.id.w],
      );
      await client.query(`UPDATE incident SET person_id = $2 WHERE participant_id = $1`, [
        later!.home,
        s.id.k,
      ]);
      const { rule } = await fix(
        client,
        {
          ...correctOne(s, '', s.id.r),
          fixture: null,
          season: PL_2025,
        },
        () => {},
      );
      // ... then ingestion placed R there by the rule, as the next ask would.
      await client.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number) VALUES ($1, $2, 'starter', 68)`,
        [later!.home, s.id.r],
      );
      await client.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value) VALUES ($1, $2, 'minutes', 77)`,
        [later!.home, s.id.r],
      );
      await client.query(
        `INSERT INTO lineup_override_applied (override_id, participant_id) VALUES ($1, $2)`,
        [rule, later!.home],
      );
      const released = await fix(client, releaseOf(s, rule), () => {});
      expect(released.refused).toBeUndefined();
      expect(await people(s.matches[0]!.home)).toEqual([s.id.k, s.id.w]);
      expect(await people(later!.home)).toEqual([s.id.k, s.id.w]);
      expect(await stats(later!.home)).toEqual([s.id.w]);
      const squads = await one<{ person_id: string }>(
        `SELECT person_id FROM team_squad_member WHERE team_id = $1`,
        [s.id.wahda],
      );
      expect(squads).toEqual([{ person_id: s.id.w }]);
    });
  });

  const ownGoal = (fixture: string, participant: string, person: string, sequence: number) =>
    client.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, kind, minute, sequence)
       VALUES ($1, $2, $3, 'own_goal', 60, $4)`,
      [fixture, participant, person, sequence],
    );
  const bySequence = async (fixture: string) =>
    (
      await one<{ sequence: number; person_id: string }>(
        `SELECT sequence, person_id FROM incident WHERE fixture_id = $1 ORDER BY sequence`,
        [fixture],
      )
    ).map((r) => [r.sequence, r.person_id]);

  it('--correct moves an own goal filed under the other side whose scorer is this side’s, and --release moves it back (T-2194)', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      // W is in both line-ups (the feed's wrong W at home, the real W in goal
      // away), so the contract's reading stands: an own goal's scorer is the
      // other side's player. 3 is credited to Al-Wasl, scored by Al-Wahda's
      // no. 68 (the corrected place); 4 is credited to Al-Wahda, scored by
      // Al-Wasl's goalkeeper.
      await ownGoal(m!.fixture, m!.away, s.id.w, 3);
      await ownGoal(m!.fixture, m!.home, s.id.w, 4);
      const { rule, moved } = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      expect(moved).toBe(4);
      expect(await bySequence(m!.fixture)).toEqual([
        [1, s.id.r],
        [2, s.id.w],
        [3, s.id.r],
        [4, s.id.w],
      ]);
      const records = await one<{ row: { participant_id: string; column: string } }>(
        `SELECT row FROM lineup_override_moved WHERE override_id = $1 AND table_name = 'incident'
          ORDER BY id`,
        [rule],
      );
      expect(records.map((r) => r.row.participant_id).sort()).toEqual([m!.away, m!.home].sort());
      const [corrected] = (await audits(s.actor)).filter(
        (r) => r.action === 'lineup.person_corrected',
      );
      expect((corrected!.previous!.incidents as unknown[]).length).toBe(2);

      // Ingestion wrote R as the scorer of a later own goal by the rule since.
      await ownGoal(m!.fixture, m!.away, s.id.r, 5);
      await client.query(
        `INSERT INTO lineup_override_applied (override_id, participant_id) VALUES ($1, $2)`,
        [rule, m!.home],
      );
      const released = await fix(client, releaseOf(s, rule), () => {});
      expect(released.refused).toBeUndefined();
      expect(released).toMatchObject({ moved: 5 });
      expect(await bySequence(m!.fixture)).toEqual([
        [1, s.id.w],
        [2, s.id.w],
        [3, s.id.w],
        [4, s.id.w],
        [5, s.id.w],
      ]);
      expect(await people(m!.home)).toEqual([s.id.k, s.id.w]);
    });
  });

  it('an own goal filed under its scorer’s own side stays with that side; --drop reads own goals the same way (T-2194)', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m, other] = s.matches;
      // Only the away line-up lists W: an own goal filed away naming W was
      // filed under its scorer, Al-Wasl's goalkeeper, and is not Al-Wahda's.
      await client.query(`DELETE FROM lineup WHERE participant_id = $1 AND person_id = $2`, [
        m!.home,
        s.id.w,
      ]);
      await ownGoal(m!.fixture, m!.away, s.id.w, 3);
      const result = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      expect(result).toMatchObject({ moved: 2 });
      expect(await bySequence(m!.fixture)).toEqual([
        [1, s.id.r],
        [2, s.id.w],
        [3, s.id.w],
      ]);

      // --drop: Al-Wahda's own goal filed away blocks it; Al-Wasl's own goal
      // filed home does not.
      const dropOf = {
        verb: 'drop',
        provider: 'api_football',
        fixture: other!.fixture,
        season: null,
        team: s.id.wahda,
        externalId: s.external,
        fromPerson: null,
        by: s.email,
        reason: 'not in the squad',
        dryRun: false,
      };
      await client.query(`UPDATE incident SET person_id = $2 WHERE participant_id = $1`, [
        other!.home,
        s.id.k,
      ]);
      await ownGoal(other!.fixture, other!.away, s.id.w, 3);
      expect((await fix(client, dropOf, () => {})).refused).toMatch(/correct the incident/);
      await client.query(`DELETE FROM incident WHERE fixture_id = $1 AND sequence = 3`, [
        other!.fixture,
      ]);
      await ownGoal(other!.fixture, other!.home, s.id.w, 4);
      expect((await fix(client, dropOf, () => {})).refused).toBeUndefined();
      expect(await people(other!.home)).toEqual([s.id.k]);
    });
  });

  it('--release returns to W an own goal ingestion wrote with R under the scorer’s own side (rev-2026-12-20-16)', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      // Only the home line-up lists W, so after the correction the feed's own
      // goal filed home is read as filed under its scorer, R (T-2192).
      await client.query(`DELETE FROM lineup WHERE participant_id = $1 AND person_id = $2`, [
        m!.away,
        s.id.w,
      ]);
      const { rule } = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      await ownGoal(m!.fixture, m!.home, s.id.r, 3);
      await client.query(
        `INSERT INTO lineup_override_applied (override_id, participant_id) VALUES ($1, $2)`,
        [rule, m!.home],
      );
      const released = await fix(client, releaseOf(s, rule), () => {});
      expect(released.refused).toBeUndefined();
      expect(released).toMatchObject({ moved: 4 });
      expect(await bySequence(m!.fixture)).toEqual([
        [1, s.id.w],
        [2, s.id.w],
        [3, s.id.w],
      ]);
      expect(await people(m!.home)).toEqual([s.id.k, s.id.w]);
    });
  });

  it('reads the other side by its own rule for the id, as ingestion does (T-2194)', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      // The away side's own rule reads the id as A, who is not in its
      // line-up: only the home line-up lists the scorer, so an own goal filed
      // home naming W was filed under him, the corrected place.
      await client.query(
        `INSERT INTO lineup_override
           (provider, kind, participant_id, external_id, person_id, reason, created_by)
         VALUES ('api_football', 'person', $1, $2, $3, 'test', $4)`,
        [m!.away, s.external, s.id.a, s.actor],
      );
      await ownGoal(m!.fixture, m!.home, s.id.w, 3);
      const result = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      expect(result).toMatchObject({ moved: 4 });
      expect(await bySequence(m!.fixture)).toEqual([
        [1, s.id.r],
        [2, s.id.w],
        [3, s.id.r],
      ]);
    });
  });

  it('--correct --from-person finds the rows by person, whatever the mapping says', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      // A hand repair once put A where W was; the mapping still names W.
      await client.query(
        `UPDATE lineup SET person_id = $3 WHERE participant_id = $1 AND person_id = $2`,
        [m!.home, s.id.w, s.id.a],
      );
      const viaMapping = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      expect(viaMapping).toMatchObject({ moved: 2 });
      await fix(client, releaseOf(s, viaMapping.rule), () => {});
      const result = await fix(
        client,
        { ...correctOne(s, m!.fixture, s.id.r), fromPerson: s.id.a },
        () => {},
      );
      expect(result).toMatchObject({ moved: 1, wrong: s.id.a });
      expect(await people(m!.home)).toEqual([s.id.k, s.id.r]);
    });
  });

  it('says plainly when no row was moved, and never prints a bare Done', async () => {
    await inTransaction(async () => {
      const s = await seed();
      // A holds nothing in this match: the rule is written, no row moves.
      const options = { ...correctOne(s, s.matches[0]!.fixture, s.id.r), fromPerson: s.id.a };
      const result = await fix(client, options, () => {});
      expect(result).toMatchObject({ moved: 0, matches: 0 });
      const line = outcome(options, result);
      expect(line).toMatch(/no row was moved/);
      expect(line).not.toMatch(/Done/);
      const released = await fix(client, releaseOf(s, result.rule), () => {});
      expect(outcome({ verb: 'release', dryRun: false }, released)).toMatch(
        /no row was moved back/,
      );
    });
  });

  it('holds each touched match’s line-up lock until it commits', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      const other = new pg.Client({ connectionString: DATABASE_URL });
      await other.connect();
      try {
        const { rows } = await other.query<{ got: boolean }>(
          `SELECT pg_try_advisory_lock(hashtext('lineup_write'), hashtext($1::text)) AS got`,
          [m!.fixture],
        );
        expect(rows[0]?.got).toBe(false);
      } finally {
        await other.end();
      }
    });
  });

  /**
   * T-2193: in the first match K (home line-up) has statistics on both
   * sides, as a repeat before T-2192 left them: home's minutes are a stale
   * in-play 45, away's the final 90; home's shots are the newer; passes are
   * equal (away's written later); the rating only away has. A (in no
   * line-up) has numbers on both sides; W is in both line-ups by the seed.
   */
  async function seedDoubled() {
    const s = await seed();
    const [m] = s.matches;
    await client.query(
      `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value, updated_at)
       VALUES ($1, $3, 'minutes', 45, now() - interval '2 hours'),
              ($1, $3, 'shots', 2, now() - interval '1 hour'),
              ($1, $3, 'passes', 30, now() - interval '1 hour'),
              ($2, $3, 'minutes', 90, now() - interval '30 minutes'),
              ($2, $3, 'shots', 1, now() - interval '3 hours'),
              ($2, $3, 'passes', 30, now() - interval '10 minutes'),
              ($2, $3, 'rating', 7.1, now() - interval '30 minutes'),
              ($1, $4, 'minutes', 12, now()), ($2, $4, 'minutes', 12, now())`,
      [m!.home, m!.away, s.id.k, s.id.a],
    );
    return s;
  }
  const dedupe = (s: { email: string }, fixtures: string[], dryRun = false) => ({
    verb: 'dedupe-stats',
    fixtures,
    by: s.email,
    reason: 'rev-2026-12-20-13',
    dryRun,
  });
  const statRows = async (participant: string, person: string) =>
    (
      await one<{ metric: string; value: string }>(
        `SELECT metric, value FROM fixture_player_stat
          WHERE participant_id = $1 AND person_id = $2 ORDER BY metric`,
        [participant, person],
      )
    ).map((r) => [r.metric, r.value]);

  it('--dedupe-stats ends a doubled person on his line-up side with the newer values, names the rest, audits every row as it was', async () => {
    await inTransaction(async () => {
      const s = await seedDoubled();
      const [m, second] = s.matches;
      const before = {
        home: await statRows(m!.home, s.id.k),
        away: await statRows(m!.away, s.id.k),
      };
      const lines: string[] = [];
      const options = dedupe(s, [m!.fixture, second!.fixture]);
      const result = await fix(client, options, (line) => lines.push(line));
      expect(result).toEqual({
        matches: 1,
        fixtures: 2,
        persons: 1,
        left: 3,
        updated: 1,
        shifted: 1,
        removed: 3,
        moved: 5,
      });
      // K at home: the final minutes, home's newer shots, the rating moved over.
      expect(await statRows(m!.home, s.id.k)).toEqual([
        ['minutes', '90.00'],
        ['passes', '30.00'],
        ['rating', '7.10'],
        ['shots', '2.00'],
      ]);
      expect(await statRows(m!.away, s.id.k)).toEqual([]);
      // W (both line-ups) and A (neither) are left as they are, and named.
      expect(await statRows(m!.home, s.id.w)).toHaveLength(1);
      expect(await statRows(m!.away, s.id.w)).toHaveLength(1);
      expect(await statRows(m!.home, s.id.a)).toHaveLength(1);
      expect(await statRows(m!.away, s.id.a)).toHaveLength(1);
      const said = lines.join('\n');
      expect(said).toMatch(new RegExp(`${s.id.a} left .*in neither line-up`));
      expect(said).toMatch(new RegExp(`${s.id.w} left .*in both line-ups`));
      expect(said).toMatch(/minutes 45 -> 90/);
      expect(said).toMatch(/moved: rating/);
      expect(said).toMatch(
        new RegExp(
          `${m!.fixture}: .* 1 repaired \\(1 value\\(s\\) changed, 1 metric\\(s\\) moved, 3 row\\(s\\) removed\\)`,
        ),
      );
      // One audit row, for the match that changed, holding every row as it was.
      type Row = Record<string, string>;
      const log = await one<{
        action: string;
        target_id: string;
        previous: {
          repaired: {
            person_id: string;
            removed_participant_id: string;
            updated: Row[];
            moved: Row[];
            removed: Row[];
          }[];
          left: { person_id: string; why: string }[];
        };
        next: Record<string, number>;
      }>(`SELECT action, target_id, previous, next FROM audit_log WHERE actor_id = $1`, [s.actor]);
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        action: 'lineup.stats_deduplicated',
        target_id: m!.fixture,
        next: { persons: 1, values_updated: 1, metrics_moved: 1, rows_removed: 3, left: 2 },
      });
      const [entry] = log[0]!.previous.repaired;
      expect(entry).toMatchObject({ person_id: s.id.k, removed_participant_id: m!.away });
      expect(entry!.updated).toEqual([
        expect.objectContaining({
          participant_id: m!.home,
          metric: 'minutes',
          value: 45,
          new_value: 90,
        }),
      ]);
      expect(entry!.moved).toEqual([
        expect.objectContaining({ participant_id: m!.away, metric: 'rating', value: 7.1 }),
      ]);
      expect(entry!.removed.map((r) => r.metric)).toEqual(['minutes', 'passes', 'shots']);
      expect(log[0]!.previous.left.map((l) => l.why).sort()).toEqual([
        'in both line-ups',
        'in neither line-up',
      ]);
      expect(outcome(options, result)).toMatch(
        /Repaired the statistics of 1 person\(s\) .* in 1 of 2 match\(es\): 1 value\(s\) .* 1 metric\(s\) moved over, 3 row\(s\) removed.* 3 person\(s\) in both line-ups or in neither/,
      );
      // D-533 note 4's recipe puts every row back exactly.
      const rows = `FROM audit_log a, jsonb_array_elements(a.previous->'repaired') e`;
      await client.query(
        `UPDATE fixture_player_stat t SET value = (u->>'value')::numeric
           ${rows}, jsonb_array_elements(e->'updated') u
          WHERE a.actor_id = $1 AND t.id = (u->>'id')::uuid`,
        [s.actor],
      );
      await client.query(
        `UPDATE fixture_player_stat t SET participant_id = (v->>'participant_id')::uuid
           ${rows}, jsonb_array_elements(e->'moved') v
          WHERE a.actor_id = $1 AND t.id = (v->>'id')::uuid`,
        [s.actor],
      );
      await client.query(
        `INSERT INTO fixture_player_stat
         SELECT (jsonb_populate_record(NULL::fixture_player_stat, r)).*
           ${rows}, jsonb_array_elements(e->'removed') r
          WHERE a.actor_id = $1
         ON CONFLICT DO NOTHING`,
        [s.actor],
      );
      expect(await statRows(m!.home, s.id.k)).toEqual(before.home);
      expect(await statRows(m!.away, s.id.k)).toEqual(before.away);
      // Once repaired, a second run changes nothing and writes no audit row.
      await client.query(
        `DELETE FROM fixture_player_stat WHERE participant_id = $1 AND person_id = $2`,
        [m!.away, s.id.k],
      );
      const again = await fix(client, options, () => {});
      expect(again).toMatchObject({ moved: 0, matches: 0 });
      expect(outcome(options, again)).toMatch(/No statistic was changed/);
      expect(await one(`SELECT 1 FROM audit_log WHERE actor_id = $1`, [s.actor])).toHaveLength(1);
    });
  });

  it('--dedupe-stats: --dry-run writes nothing; refused for a non-administrator or an unknown match; holds the line-up lock', async () => {
    await inTransaction(async () => {
      const s = await seedDoubled();
      const [m] = s.matches;
      const dry = await fix(client, dedupe(s, [m!.fixture], true), () => {});
      expect(dry).toMatchObject({ moved: 5, persons: 1, updated: 1, shifted: 1, removed: 3 });
      expect(outcome(dedupe(s, [m!.fixture], true), dry)).toMatch(/^Dry run, nothing written/);
      expect(await statRows(m!.away, s.id.k)).toHaveLength(4);
      expect(await statRows(m!.home, s.id.k)).toContainEqual(['minutes', '45.00']);
      expect(await one(`SELECT 1 FROM audit_log WHERE actor_id = $1`, [s.actor])).toEqual([]);

      const missing = await fix(client, dedupe(s, [m!.fixture, randomUUID()]), () => {});
      expect(missing.refused).toMatch(/No fixture/);
      expect(await statRows(m!.away, s.id.k)).toHaveLength(4);

      const editor = await seed('editor');
      const refused = await fix(client, dedupe(editor, [m!.fixture]), () => {});
      expect(refused.refused).toMatch(/not an active administrator/);

      await fix(client, dedupe(s, [m!.fixture]), () => {});
      const other = new pg.Client({ connectionString: DATABASE_URL });
      await other.connect();
      try {
        const { rows } = await other.query<{ got: boolean }>(
          `SELECT pg_try_advisory_lock(hashtext('lineup_write'), hashtext($1::text)) AS got`,
          [m!.fixture],
        );
        expect(rows[0]?.got).toBe(false);
      } finally {
        await other.end();
      }
    });
  });

  it('a rule and its records are never rewritten or deleted', async () => {
    await inTransaction(async () => {
      const s = await seed();
      const [m] = s.matches;
      const { rule } = await fix(client, correctOne(s, m!.fixture, s.id.r), () => {});
      for (const sql of [
        `DELETE FROM lineup_override WHERE id = $1`,
        `UPDATE lineup_override SET reason = 'other' WHERE id = $1`,
        `DELETE FROM lineup_override_moved WHERE override_id = $1`,
        `UPDATE lineup_override_moved SET row = '{}' WHERE override_id = $1`,
      ]) {
        await client.query('SAVEPOINT guard');
        await expect(client.query(sql, [rule])).rejects.toThrow(/never/);
        await client.query('ROLLBACK TO SAVEPOINT guard');
      }
    });
  });
});
