import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as teamMerge from '../scripts/team-merge.mjs';

/**
 * `merge_team` and `merge_team_undo` (T-2013, D-483), against the real
 * schema. Every test runs in its own transaction and rolls it back, so the
 * immutable `audit_log` rows it writes leave nothing behind.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const parseTeamArgs = teamMerge.parseTeamArgs as (
  verb: string,
  flags: Map<string, string | boolean>,
) => Record<string, unknown>;
const teamRefusal = teamMerge.teamRefusal as (hint: string, facts?: object) => string | null;

/** Every column with a foreign key to `team`, each moved by a merge. */
const HANDLED_FK_COLUMNS = [
  'public.absence_history.team_id',
  'public.coach_spell.team_id',
  'public.data_quality_finding.team_id',
  'public.fixture_participant.team_id',
  'public.player_career_season.team_id',
  'public.player_season_stat.team_id',
  'public.player_spell.team_id',
  'public.season_conference.team_id',
  'public.team_coach_fetch.team_id',
  'public.team_season_fetch.team_id',
  'public.team_season_stat.team_id',
  'public.team_squad_fetch.team_id',
  'public.team_squad_member.team_id',
  'public.team_transfer_fetch.team_id',
  'public.transfer_listing.from_team_id',
  'public.transfer_listing.subject_team_id',
  'public.transfer_listing.to_team_id',
  'public.user_group.favourite_team_id',
  'training.team_alias.team_id',
];
/** The merge's own table: its loser and survivor columns are the merge itself. */
const OWN = ['public.team_merge.from_team_id', 'public.team_merge.into_team_id'];
/**
 * Left on the loser by a merge: an editor's club-season line-up rule (T-2189,
 * D-533) is never rewritten; it is re-made on the survivor, and the merge's
 * "still references the loser" check names it. So does a club whose name reads
 * as something else (T-2264, D-561): it says so of the loser's own name, and
 * the survivor is listed, if its name reads so too, by a migration.
 */
const KEPT = ['public.lineup_override.team_id', 'public.news_ambiguous_club.team_id'];

const AGED = '2025-01-02T03:04:05.678901+00:00';

type Client = pg.PoolClient;

async function one<T extends pg.QueryResultRow>(
  client: Client,
  sql: string,
  values: unknown[] = [],
): Promise<T> {
  const { rows } = await client.query<T>(sql, values);
  if (rows[0] === undefined) throw new Error(`no row from ${sql}`);
  return rows[0];
}

interface Scenario {
  actor: string;
  loser: string;
  survivor: string;
  opponent: string;
  person: string;
  seasonLoser: string;
  seasonSurvivor: string;
  loserParticipants: string[];
  ids: { loser: string; survivor: string };
}

async function seed(client: Client): Promise<Scenario> {
  const tag = randomUUID().slice(0, 8);
  const q = (sql: string, values: unknown[] = []) => client.query(sql, values);
  const { rows: countries } = await client.query<{ id: string }>(
    `SELECT id FROM country ORDER BY code LIMIT 1`,
  );
  const country = countries[0]!.id;
  const user = async (name: string) =>
    (
      await one<{ id: string }>(
        client,
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, status)
         VALUES ($1, 'T-2013', $2, $3, 'en', 'UTC', now(), 'active') RETURNING id`,
        [`t2013_${name}_${tag}`, `t2013-${name}-${tag}@example.com`, country],
      )
    ).id;
  const actor = await user('a');
  const follower = await user('f');

  const competition = async (name: string) =>
    (
      await one<{ id: string }>(
        client,
        `INSERT INTO competition (name, kind, scope, gender)
         VALUES ($1, 'cup', 'continental', 'men') RETURNING id`,
        [`T-2013 ${name} ${tag}`],
      )
    ).id;
  const season = async (competitionId: string) =>
    (
      await one<{ id: string }>(
        client,
        `INSERT INTO season (competition_id, label, start_date, end_date)
         VALUES ($1, '2026/27', '2026-08-01', '2027-05-31') RETURNING id`,
        [competitionId],
      )
    ).id;
  const elite = await competition('Elite');
  const two = await competition('Two');
  const seasonSurvivor = await season(elite);
  const seasonLoser = await season(two);

  const team = async (name: string, fields: { short?: string; country?: string } = {}) =>
    (
      await one<{ id: string }>(
        client,
        `INSERT INTO team (name, short_name, kind, gender, country_id)
         VALUES ($1, $2, 'club', 'men', $3) RETURNING id`,
        [`T-2013 ${name}`, fields.short ?? null, fields.country ?? null],
      )
    ).id;
  // The survivor lacks a short name and a country; the loser has both.
  const survivor = await team('Al Shorta');
  const loser = await team('Al Shorta', { short: 'SHO', country });
  const opponent = await team('Opponent');

  const fixture = async (seasonId: string, home: string, away: string) => {
    const id = (
      await one<{ id: string }>(
        client,
        `INSERT INTO fixture (season_id, kickoff_at) VALUES ($1, '2026-09-01T18:00Z') RETURNING id`,
        [seasonId],
      )
    ).id;
    const h = await one<{ id: string }>(
      client,
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home') RETURNING id`,
      [id, home],
    );
    const a = await one<{ id: string }>(
      client,
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'away') RETURNING id`,
      [id, away],
    );
    return { id, home: h.id, away: a.id };
  };
  await fixture(seasonSurvivor, survivor, opponent);
  const l1 = await fixture(seasonLoser, loser, opponent);
  const l2 = await fixture(seasonLoser, opponent, loser);

  const person = (
    await one<{ id: string }>(
      client,
      `INSERT INTO person (full_name) VALUES ('T-2013 Player') RETURNING id`,
    )
  ).id;
  // An open spell on both (a collision), the squad on both (a collision),
  // the follow on both (a collision), a mute on the loser only (moved).
  await q(
    `INSERT INTO player_spell (person_id, team_id, start_date) VALUES ($1, $2, '2025-07-01'), ($1, $3, '2025-07-01')`,
    [person, loser, survivor],
  );
  await q(
    `INSERT INTO team_squad_member (team_id, person_id, provider)
     VALUES ($1, $3, 'api_football'), ($2, $3, 'api_football')`,
    [loser, survivor, person],
  );
  await q(
    `INSERT INTO followed_entity (user_id, entity_type, entity_id)
     VALUES ($1, 'team', $2), ($1, 'team', $3)`,
    [follower, loser, survivor],
  );
  await q(`INSERT INTO notification_mute (user_id, scope, target) VALUES ($1, 'team', $2)`, [
    follower,
    loser,
  ]);
  // Persian names on both (the survivor's kept), an alias on the loser only.
  await q(
    `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
     VALUES ('team', $1, 'الشرطه', 'fa', 'name', 'editor'),
            ('team', $2, 'الشرطة', 'fa', 'name', 'editor'),
            ('team', $1, 'Police Club ${tag}', 'en', 'alias', 'editor')`,
    [loser, survivor],
  );
  await q(
    `INSERT INTO entity_media (entity_type, entity_id, kind, source_provider, source_url)
     VALUES ('team', $1, 'crest', 'api_football', 'https://example.com/l.png'),
            ('team', $2, 'crest', 'api_football', 'https://example.com/s.png')`,
    [loser, survivor],
  );
  await q(
    `INSERT INTO data_quality_finding (check_kind, subject_key, team_id, season_id, detail, first_seen_at, last_seen_at)
     VALUES ('table_disagrees', $1, $2, $3, 'T-2013', now(), now())`,
    [`${seasonLoser}:${loser}`, loser, seasonLoser],
  );
  await q(
    `INSERT INTO team_coach_fetch (source, team_id, asked_at, answered_at) VALUES ('api_football', $1, now(), now())`,
    [loser],
  );
  await q(
    `INSERT INTO training.team_alias (team_id, division, training_name) VALUES ($1, 'X9', $2)`,
    [loser, `T-2013 ${tag}`],
  );
  // One loser row in every other table with a key to `team`, so the check
  // that nothing names the loser after a merge covers each of them
  // (review minor 3); `every foreign key is seeded` holds the seed to the list.
  await q(
    `INSERT INTO coach_spell (source, person_id, team_id, start_date, fetched_at)
     VALUES ('api_football', $1, $2, '2024-07-01', now())`,
    [person, loser],
  );
  await q(
    `INSERT INTO transfer_listing (source, subject_team_id, person_name, transfer_date, kind,
                                   from_team_id, from_name, to_team_id, to_name, fetched_at)
     VALUES ('api_football', $1, 'T-2013 Player', '2025-07-01', 'free', $2, 'Opponent', $1, 'Al Shorta', now())`,
    [loser, opponent],
  );
  await q(
    `INSERT INTO transfer_listing (source, subject_team_id, person_name, transfer_date, kind,
                                   from_team_id, from_name, to_name, fetched_at)
     VALUES ('api_football', $1, 'T-2013 Other', '2025-01-01', 'free', $2, 'Al Shorta', 'Elsewhere', now())`,
    [opponent, loser],
  );
  await q(
    `INSERT INTO player_career_season (source, person_id, team_id, season_year, fetched_at)
     VALUES ('api_football', $1, $2, 2026, now())`,
    [person, loser],
  );
  await q(
    `INSERT INTO player_season_stat (source, person_id, season_year, competition_id, team_id, appearances, fetched_at)
     VALUES ('api_football', $1, 2026, $3, $2, 4, now())`,
    [person, loser, two],
  );
  await q(`INSERT INTO season_conference (season_id, team_id, name) VALUES ($1, $2, 'West')`, [
    seasonLoser,
    loser,
  ]);
  await q(
    `INSERT INTO team_season_stat (source, team_id, season_id, played_home, biggest, formations, fetched_at)
     VALUES ('api_football', $1, $2, 3, '{}', '[]', now())`,
    [loser, seasonLoser],
  );
  await q(
    `INSERT INTO absence_history (provider, fixture_id, season_id, team_id, person_id, provider_person_id, status, fetched_at)
     VALUES ('api_football', $1, $2, $3, $4, $5, 'out', now())`,
    [l1.id, seasonLoser, loser, person, `t2013-${tag}-p`],
  );
  await q(
    `INSERT INTO user_group (slug, name, visibility, favourite_team_id, created_by)
     VALUES ($1, 'T-2013 fans', 'public', $2, $3)`,
    [`t2013-${tag}`, loser, actor],
  );
  await q(
    `INSERT INTO team_season_fetch (provider, team_id, season_id) VALUES ('api_football', $1, $2)`,
    [loser, seasonLoser],
  );
  await q(`INSERT INTO team_squad_fetch (team_id, provider) VALUES ($1, 'api_football')`, [loser]);
  await q(`INSERT INTO team_transfer_fetch (provider, team_id) VALUES ('api_football', $1)`, [
    loser,
  ]);
  const ids = { loser: `t2013-${tag}-28571`, survivor: `t2013-${tag}-5242` };
  await q(
    `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
     VALUES ('api_football', 'team', $1, $2), ('api_football', 'team', $3, $4)`,
    [ids.loser, loser, ids.survivor, survivor],
  );
  // Age the timestamps a stray update would stamp (the trigger held off for
  // this transaction, as the merge itself holds it off).
  await q(`SELECT set_config('fmip.keep_updated_at', pg_current_xact_id()::text, true)`);
  await q(`UPDATE fixture_participant SET updated_at = $1 WHERE fixture_id IN ($2, $3)`, [
    AGED,
    l1.id,
    l2.id,
  ]);
  await q(`UPDATE team SET updated_at = $1 WHERE id IN ($2, $3)`, [AGED, loser, survivor]);
  await q(`SELECT set_config('fmip.keep_updated_at', '', true)`);

  return {
    actor,
    loser,
    survivor,
    opponent,
    person,
    seasonLoser,
    seasonSurvivor,
    loserParticipants: [l1.home, l2.away],
    ids,
  };
}

/** Every row a merge touches, as JSON, to compare before and after an undo. */
async function snapshot(client: Client, s: Scenario): Promise<string> {
  const { rows } = await client.query(
    `SELECT json_build_object(
       'team', (SELECT json_agg(t ORDER BY t.id) FROM team t WHERE id IN ($1, $2)),
       'participants', (SELECT json_agg(p ORDER BY p.id) FROM fixture_participant p WHERE team_id IN ($1, $2)),
       'spells', (SELECT json_agg(x ORDER BY x.id) FROM player_spell x WHERE team_id IN ($1, $2)),
       'squad', (SELECT json_agg(x ORDER BY x.team_id) FROM team_squad_member x WHERE team_id IN ($1, $2)),
       'follows', (SELECT json_agg(x ORDER BY x.id) FROM followed_entity x WHERE entity_id IN ($1, $2)),
       'mutes', (SELECT json_agg(x ORDER BY x.target) FROM notification_mute x WHERE target IN ($1::text, $2::text)),
       'aliases', (SELECT json_agg(x ORDER BY x.id) FROM entity_alias x WHERE entity_id IN ($1, $2)),
       'media', (SELECT json_agg(x ORDER BY x.id) FROM entity_media x WHERE entity_id IN ($1, $2)),
       'findings', (SELECT json_agg(x ORDER BY x.id) FROM data_quality_finding x WHERE team_id IN ($1, $2)),
       'fetch', (SELECT json_agg(x ORDER BY x.team_id) FROM team_coach_fetch x WHERE team_id IN ($1, $2)),
       'training', (SELECT json_agg(x ORDER BY x.team_id) FROM training.team_alias x WHERE team_id IN ($1, $2)),
       'mappings', (SELECT json_agg(x ORDER BY x.id) FROM provider_mapping x WHERE internal_id IN ($1, $2))
     )::text AS s`,
    [s.loser, s.survivor],
  );
  return rows[0].s as string;
}

async function refusalHint(client: Client, sql: string, values: unknown[]): Promise<string> {
  await client.query('SAVEPOINT refusal');
  try {
    await client.query(sql, values);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT refusal');
    const e = error as { code?: string; hint?: string };
    expect(e.code).toBe('PL025');
    return e.hint ?? '';
  }
  await client.query('ROLLBACK TO SAVEPOINT refusal');
  throw new Error('not refused');
}

describe('team merge arguments and refusals (pure)', () => {
  const flags = (entries: [string, string | boolean][]) => new Map(entries);
  it('takes two uuids, an administrator and a reason', () => {
    const A = '69bc67b3-25e8-471d-8d10-4a737050a7c9';
    const B = 'D565A62B-23BE-4D46-AD6B-D1EA94E14377';
    expect(
      parseTeamArgs(
        'merge-teams',
        flags([
          ['from', A],
          ['into', B],
          ['by', 'a@x'],
          ['reason', 'one club'],
        ]),
      ),
    ).toEqual({
      command: 'merge-teams',
      by: 'a@x',
      reason: 'one club',
      dryRun: false,
      from: A,
      into: B.toLowerCase(),
    });
    expect(parseTeamArgs('merge-teams', flags([['reason', 'x']])).error).toContain('--by');
    expect(
      parseTeamArgs(
        'merge-teams',
        flags([
          ['by', 'a@x'],
          ['reason', 'x'],
          ['from', 'Al Shorta'],
        ]),
      ).error,
    ).toContain('not a uuid');
    expect(
      parseTeamArgs(
        'merge-teams',
        flags([
          ['by', 'a@x'],
          ['reason', 'x'],
          ['from', A],
          ['into', A],
        ]),
      ).error,
    ).toContain('same team');
  });
  it('says every refusal in words', () => {
    for (const hint of [
      'shared_fixture',
      'shared_season',
      'different_kind',
      'different_country',
      'already_merged',
      'into_merged',
      'survivor_merged',
    ]) {
      expect(teamRefusal(hint), hint).not.toBeNull();
    }
    expect(teamRefusal('shared_season', { season: 'X 2026/27' })).toContain('X 2026/27');
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'merge_team against the schema (T-2013)',
  () => {
    let pool: pg.Pool;
    beforeAll(() => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
    });
    afterAll(async () => {
      await pool.end();
    });

    async function inTransaction(run: (client: Client) => Promise<void>): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await run(client);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }

    it('knows every foreign key to team', async () => {
      const { rows } = await pool.query<{ col: string }>(
        `SELECT n.nspname || '.' || r.relname || '.' || a.attname AS col
           FROM pg_constraint c
           JOIN pg_class r ON r.oid = c.conrelid
           JOIN pg_namespace n ON n.oid = r.relnamespace
           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          WHERE c.contype = 'f' AND c.confrelid = 'public.team'::regclass
          ORDER BY 1`,
      );
      expect(rows.map((r) => r.col).sort()).toEqual(
        [...HANDLED_FK_COLUMNS, ...OWN, ...KEPT].sort(),
      );
    });

    it('moves everything to the survivor, keeps the loser as an inactive tombstone, and audits it', async () => {
      await inTransaction(async (client) => {
        const s = await seed(client);
        // Every foreign key to `team` has a loser row to move (the seed is
        // held to the list, so the empty references check below covers each).
        for (const column of HANDLED_FK_COLUMNS) {
          const [schema, table, col] = column.split('.') as [string, string, string];
          const { rows } = await client.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM "${schema}"."${table}" WHERE "${col}" = $1`,
            [s.loser],
          );
          expect(rows[0]?.n, column).toBeGreaterThan(0);
        }
        const { id: merge } = await one<{ id: string }>(
          client,
          `SELECT merge_team($1, $2, $3, 'one club, two provider ids') AS id`,
          [s.loser, s.survivor, s.actor],
        );
        const count = async (sql: string, values: unknown[]) =>
          (await one<{ n: number }>(client, `SELECT (${sql})::int AS n`, values)).n;

        expect(
          (await one<{ id: string }>(client, `SELECT team_merged_into($1) AS id`, [s.loser])).id,
        ).toBe(s.survivor);
        // Fixtures, home and away, now the survivor's, their timestamps kept.
        const { rows: parts } = await client.query<{ team_id: string; updated_at: Date }>(
          `SELECT team_id, updated_at FROM fixture_participant WHERE id = ANY($1::uuid[])`,
          [s.loserParticipants],
        );
        expect(parts.map((p) => p.team_id)).toEqual([s.survivor, s.survivor]);
        for (const p of parts) expect(p.updated_at.toISOString()).toBe('2025-01-02T03:04:05.678Z');
        // Both provider ids end on the survivor.
        const { rows: maps } = await client.query<{ external_id: string; internal_id: string }>(
          `SELECT external_id, internal_id FROM provider_mapping WHERE external_id = ANY($1::text[]) ORDER BY 1`,
          [[s.ids.loser, s.ids.survivor]],
        );
        expect(maps.every((m) => m.internal_id === s.survivor)).toBe(true);
        expect(maps).toHaveLength(2);
        // Collisions kept aside: one open spell, one squad row, one follow,
        // one Persian name, one crest; the rest moved.
        expect(
          await count(`SELECT count(*) FROM player_spell WHERE person_id = $1`, [s.person]),
        ).toBe(1);
        expect(
          await count(`SELECT count(*) FROM team_squad_member WHERE person_id = $1`, [s.person]),
        ).toBe(1);
        expect(
          await count(`SELECT count(*) FROM followed_entity WHERE entity_id IN ($1, $2)`, [
            s.loser,
            s.survivor,
          ]),
        ).toBe(1);
        expect(
          await count(`SELECT count(*) FROM notification_mute WHERE target = $1::text`, [
            s.survivor,
          ]),
        ).toBe(1);
        const { rows: aliases } = await client.query<{ alias: string; entity_id: string }>(
          `SELECT alias, entity_id FROM entity_alias WHERE entity_type = 'team' AND entity_id IN ($1, $2) ORDER BY alias`,
          [s.loser, s.survivor],
        );
        expect(aliases.every((a) => a.entity_id === s.survivor)).toBe(true);
        expect(aliases.map((a) => a.alias)).toContain('الشرطة');
        expect(aliases.map((a) => a.alias)).not.toContain('الشرطه');
        expect(
          (
            await one<{ url: string }>(
              client,
              `SELECT source_url AS url FROM entity_media WHERE entity_type = 'team' AND entity_id = $1`,
              [s.survivor],
            )
          ).url,
        ).toBe('https://example.com/s.png');
        expect(
          await count(`SELECT count(*) FROM data_quality_finding WHERE team_id = $1`, [s.survivor]),
        ).toBe(1);
        expect(
          await count(`SELECT count(*) FROM team_coach_fetch WHERE team_id = $1`, [s.loser]),
        ).toBe(0);
        expect(
          await count(`SELECT count(*) FROM training.team_alias WHERE team_id = $1`, [s.survivor]),
        ).toBe(1);
        // The survivor's empty fields filled; the loser inactive.
        const teams = await client.query<{
          id: string;
          short_name: string | null;
          country_id: string | null;
          is_active: boolean;
        }>(`SELECT id, short_name, country_id, is_active FROM team WHERE id IN ($1, $2)`, [
          s.loser,
          s.survivor,
        ]);
        const byId = new Map(teams.rows.map((t) => [t.id, t]));
        expect(byId.get(s.survivor)?.short_name).toBe('SHO');
        expect(byId.get(s.survivor)?.country_id).not.toBeNull();
        expect(byId.get(s.loser)?.is_active).toBe(false);
        // Nothing names the loser but the merge itself.
        const refs = await (
          teamMerge.teamReferencesTo as (c: Client, id: string) => Promise<unknown[]>
        )(client, s.loser);
        expect(refs).toEqual([]);
        // Audited with the previous values and what moved.
        const audit = await one<{
          action: string;
          previous: { survivor: string };
          next: { merge_id: string; kept_aside: Record<string, number> };
        }>(
          client,
          `SELECT l.action, l.previous, l.next FROM team_merge m JOIN audit_log l ON l.id = m.audit_log_id WHERE m.id = $1`,
          [merge],
        );
        expect(audit.action).toBe('team.merge');
        expect(audit.previous.survivor).toBe(s.survivor);
        expect(audit.next.merge_id).toBe(merge);
        expect(audit.next.kept_aside).toMatchObject({
          player_spell: 1,
          team_squad_member: 1,
          followed_entity: 1,
          entity_alias: 1,
          entity_media: 1,
          team_coach_fetch: 1,
        });
      });
    });

    it('moves a row that raced the merge with merge_team_again, which the undo then restores too', async () => {
      await inTransaction(async (client) => {
        const s = await seed(client);
        const before = await snapshot(client, s);
        const { id: merge } = await one<{ id: string }>(
          client,
          `SELECT merge_team($1, $2, $3, 'one club') AS id`,
          [s.loser, s.survivor, s.actor],
        );
        // An ingestion transaction that read the loser's mapping before the
        // merge committed writes one squad row to the loser.
        const late = (
          await one<{ id: string }>(
            client,
            `INSERT INTO person (full_name) VALUES ('T-2013 Late') RETURNING id`,
          )
        ).id;
        await client.query(
          `INSERT INTO team_squad_member (team_id, person_id, provider) VALUES ($1, $2, 'api_football')`,
          [s.loser, late],
        );
        const moves = await one<{ moves: { repointed: Record<string, number> } }>(
          client,
          `SELECT merge_team_again($1, $2, 'the race') AS moves`,
          [merge, s.actor],
        );
        expect(moves.moves.repointed).toEqual({ 'team_squad_member.team_id': 1 });
        const refs = await (
          teamMerge.teamReferencesTo as (c: Client, id: string) => Promise<unknown[]>
        )(client, s.loser);
        expect(refs).toEqual([]);
        expect(
          (
            await one<{ n: number }>(
              client,
              `SELECT count(*)::int AS n FROM audit_log WHERE action = 'team.merge_again' AND target_id = $1`,
              [s.loser],
            )
          ).n,
        ).toBe(1);
        // The undo restores the raced row to the loser as well.
        await client.query(`SELECT merge_team_undo($1, $2, 'wrong pair')`, [merge, s.actor]);
        await client.query(`DELETE FROM team_squad_member WHERE person_id = $1`, [late]);
        expect(await snapshot(client, s)).toBe(before);
      });
    });

    it('leaves with the survivor what ingestion wrote after the merge (an undo is exact only before)', async () => {
      await inTransaction(async (client) => {
        const s = await seed(client);
        const { id: merge } = await one<{ id: string }>(
          client,
          `SELECT merge_team($1, $2, $3, 'one club') AS id`,
          [s.loser, s.survivor, s.actor],
        );
        // The next poll, under the loser's provider id, writes a new match of
        // the loser's season to the survivor.
        const f = (
          await one<{ id: string }>(
            client,
            `INSERT INTO fixture (season_id, kickoff_at) VALUES ($1, '2026-11-01T18:00Z') RETURNING id`,
            [s.seasonLoser],
          )
        ).id;
        await client.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
          [f, s.survivor, s.opponent],
        );
        await client.query(`SELECT merge_team_undo($1, $2, 'wrong pair')`, [merge, s.actor]);
        expect(
          (
            await one<{ team_id: string }>(
              client,
              `SELECT team_id FROM fixture_participant WHERE fixture_id = $1 AND side = 'home'`,
              [f],
            )
          ).team_id,
        ).toBe(s.survivor);
        // So both now appear in the loser's season, and merging again is refused.
        expect(
          await refusalHint(client, `SELECT merge_team($1, $2, $3, 'again')`, [
            s.loser,
            s.survivor,
            s.actor,
          ]),
        ).toBe('shared_season');
      });
    });

    it('undoes a merge exactly before anything else is written', async () => {
      await inTransaction(async (client) => {
        const s = await seed(client);
        const before = await snapshot(client, s);
        const { id: merge } = await one<{ id: string }>(
          client,
          `SELECT merge_team($1, $2, $3, 'one club') AS id`,
          [s.loser, s.survivor, s.actor],
        );
        await client.query(`SELECT merge_team_undo($1, $2, 'wrong pair')`, [merge, s.actor]);
        expect(await snapshot(client, s)).toBe(before);
        expect(
          (await one<{ id: string | null }>(client, `SELECT team_merged_into($1) AS id`, [s.loser]))
            .id,
        ).toBeNull();
        expect(
          await refusalHint(client, `SELECT merge_team_undo($1, $2, 'again')`, [merge, s.actor]),
        ).toBe('already_undone');
      });
    });

    it('refuses two clubs that meet, share a season, differ in kind or country, or a merged one', async () => {
      await inTransaction(async (client) => {
        const s = await seed(client);
        const merge = `SELECT merge_team($1, $2, $3, 'x')`;
        // The loser and the opponent meet: two clubs.
        expect(await refusalHint(client, merge, [s.loser, s.opponent, s.actor])).toBe(
          'shared_fixture',
        );
        // A third club in the loser's season, never meeting it.
        const third = (
          await one<{ id: string }>(
            client,
            `INSERT INTO team (name, kind, gender) VALUES ('T-2013 third', 'club', 'men') RETURNING id`,
          )
        ).id;
        const f = (
          await one<{ id: string }>(
            client,
            `INSERT INTO fixture (season_id, kickoff_at) VALUES ($1, '2026-10-01T18:00Z') RETURNING id`,
            [s.seasonLoser],
          )
        ).id;
        await client.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home')`,
          [f, third],
        );
        expect(await refusalHint(client, merge, [third, s.loser, s.actor])).toBe('shared_season');
        const women = (
          await one<{ id: string }>(
            client,
            `INSERT INTO team (name, kind, gender) VALUES ('T-2013 women', 'club', 'women') RETURNING id`,
          )
        ).id;
        expect(await refusalHint(client, merge, [women, s.survivor, s.actor])).toBe(
          'different_kind',
        );
        const elsewhere = (
          await one<{ id: string }>(
            client,
            `INSERT INTO team (name, kind, gender, country_id)
             VALUES ('T-2013 elsewhere', 'club', 'men',
                     (SELECT id FROM country WHERE id <> (SELECT country_id FROM team WHERE id = $1) ORDER BY code LIMIT 1))
             RETURNING id`,
            [s.loser],
          )
        ).id;
        expect(await refusalHint(client, merge, [elsewhere, s.loser, s.actor])).toBe(
          'different_country',
        );
        // Merged once: the loser is not merged again, nor merged into.
        await client.query(merge, [s.loser, s.survivor, s.actor]);
        expect(await refusalHint(client, merge, [s.loser, s.survivor, s.actor])).toBe(
          'already_merged',
        );
        expect(await refusalHint(client, merge, [third, s.loser, s.actor])).toBe('into_merged');
        expect(await refusalHint(client, merge, [s.survivor, s.survivor, s.actor])).toBe(
          'same_team',
        );
      });
    });
  },
);
