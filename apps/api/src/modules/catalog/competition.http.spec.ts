import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  DEFAULT_RANKING,
  TABLE_COUNTS,
  type ApiError,
  type CompetitionPage,
  type CompetitionTable,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { StandingsService } from '../standings/standings.service';
import { CatalogModule } from './catalog.module';
import { listsCheckedAt } from './internal/fixture-checks';

// The competition page against the real schema: a temporary competition with
// two seasons, three clubs, finished and scheduled matches and recorded
// goals. Acceptance: the season selector works and the modules are honest
// about coverage.
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const COMPETITION = randomUUID();
const OLD_SEASON = randomUUID();
const NEW_SEASON = randomUUID();
const OLD_STAGE = randomUUID();
const NEW_STAGE = randomUUID();
const TEAMS = {
  alpha: randomUUID(),
  beta: randomUUID(),
  gamma: randomUUID(),
  // T-1399: two sides in no group, for the League A match nobody grouped.
  delta: randomUUID(),
  epsilon: randomUUID(),
};
const SCORER = randomUUID();
const OTHER_SCORER = randomUUID();
const CUP = randomUUID();
const CUP_SEASON = randomUUID();
// T-1336: a national-team competition with two group stages.
const GROUPED = randomUUID();
const GROUPED_SEASON = randomUUID();
const LEAGUE_A = randomUUID();
const LEAGUE_B = randomUUID();

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('competition page', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  const fixtures: string[] = [];

  async function fixture(
    seasonId: string,
    stageId: string,
    home: string,
    away: string,
    kickoff: string,
    score: [number, number] | null,
    goals: { person: string; side: 'home' | 'away'; count: number }[] = [],
  ): Promise<string> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
       VALUES ($1, $2, $3, 'Matchday', $4::timestamptz, $5)`,
      [id, seasonId, stageId, kickoff, score === null ? 'scheduled' : 'finished'],
    );
    const participants = await pool.query<{ id: string; side: 'home' | 'away' }>(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
      [id, home, away],
    );
    if (score !== null) {
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', $2, $3)`,
        [id, score[0], score[1]],
      );
    }
    for (const goal of goals) {
      const participant = participants.rows.find((p) => p.side === goal.side)!.id;
      for (let i = 0; i < goal.count; i += 1) {
        await pool.query(
          `INSERT INTO incident (fixture_id, participant_id, person_id, kind, minute, sequence)
           VALUES ($1, $2, $3, 'goal', $4, $5)`,
          [id, participant, goal.person, 10 + i, goals.indexOf(goal) * 10 + i + 1],
        );
      }
    }
    return id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, CatalogModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = new Pool({ connectionString: DATABASE_URL });

    await pool.query(
      `INSERT INTO competition (id, country_id, name, short_name, kind, scope, gender)
       VALUES ($1, $2, $3, 'TL', 'league', 'domestic', 'men')`,
      [COMPETITION, ENGLAND, `Test League ${RUN}`],
    );
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current) VALUES
         ($1, $3, '2024/25', DATE '2024-08-01', DATE '2025-05-31', false),
         ($2, $3, '2025/26', DATE '2025-08-01', DATE '2026-05-31', true)`,
      [OLD_SEASON, NEW_SEASON, COMPETITION],
    );
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES
         ($1, $3, 'Regular season', 'league', 1), ($2, $4, 'Regular season', 'league', 1)`,
      [OLD_STAGE, NEW_STAGE, OLD_SEASON, NEW_SEASON],
    );
    await pool.query(
      `INSERT INTO team (id, name, short_name, kind, gender) VALUES
         ($1, $6, 'ALP', 'club', 'men'), ($2, $7, 'BET', 'club', 'men'), ($3, $8, NULL, 'club', 'men'),
         ($4, $9, NULL, 'club', 'men'), ($5, $10, NULL, 'club', 'men')`,
      [
        TEAMS.alpha,
        TEAMS.beta,
        TEAMS.gamma,
        TEAMS.delta,
        TEAMS.epsilon,
        `Test Alpha ${RUN}`,
        `Test Beta ${RUN}`,
        `Test Gamma ${RUN}`,
        `Test Delta ${RUN}`,
        `Test Epsilon ${RUN}`,
      ],
    );
    await pool.query(
      `INSERT INTO person (id, full_name, known_as) VALUES ($1, 'Test Scorer ${RUN}', 'Scorer'), ($2, 'Test Other ${RUN}', NULL)`,
      [SCORER, OTHER_SCORER],
    );
    // The new season declares what it covers; the old one declares nothing.
    await pool.query(
      `INSERT INTO coverage_profile (season_id, module, state, provider) VALUES
         ($1, 'scores', 'available', 'api_football'), ($1, 'standings', 'available', 'api_football'),
         ($1, 'incidents', 'available', 'api_football')`,
      [NEW_SEASON],
    );

    // New season: alpha beat beta 3-1 (scorer ×2, other ×1 for alpha; other... beta's goal by other),
    // gamma drew with alpha 0-0, beta v gamma next week.
    const opener = await fixture(
      NEW_SEASON,
      NEW_STAGE,
      TEAMS.alpha,
      TEAMS.beta,
      '2025-09-01T15:00:00Z',
      [3, 1],
      [
        { person: SCORER, side: 'home', count: 2 },
        { person: OTHER_SCORER, side: 'home', count: 1 },
      ],
    );
    const draw = await fixture(
      NEW_SEASON,
      NEW_STAGE,
      TEAMS.gamma,
      TEAMS.alpha,
      '2025-09-08T15:00:00Z',
      [0, 0],
    );
    // T-824: the scorer started both and the feed sent 90 minutes each time;
    // the other scorer started the opener and the feed sent no minutes.
    const alphaSide = await pool.query<{ id: string; fixture_id: string }>(
      `SELECT id, fixture_id FROM fixture_participant WHERE fixture_id = ANY($1::uuid[]) AND team_id = $2`,
      [[opener, draw], TEAMS.alpha],
    );
    for (const side of alphaSide.rows) {
      await pool.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position) VALUES ($1, $2, 'starter', 9, 'forward')`,
        [side.id, SCORER],
      );
      await pool.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value) VALUES ($1, $2, 'minutes', 90)`,
        [side.id, SCORER],
      );
      if (side.fixture_id === opener) {
        await pool.query(
          `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position) VALUES ($1, $2, 'starter', 10, 'forward')`,
          [side.id, OTHER_SCORER],
        );
      }
    }
    await fixture(NEW_SEASON, NEW_STAGE, TEAMS.beta, TEAMS.gamma, '2099-01-01T15:00:00Z', null);
    // Old season: one result, no declared coverage.
    await fixture(OLD_SEASON, OLD_STAGE, TEAMS.beta, TEAMS.alpha, '2024-09-01T15:00:00Z', [2, 0]);

    // T-630: a continental cup, league stage then a round of 16 settled on
    // penalties after extra time in the second leg.
    await pool.query(
      `INSERT INTO competition (id, name, kind, scope, gender)
       VALUES ($1, $2, 'cup', 'continental', 'men')`,
      [CUP, `Test Cup ${RUN}`],
    );
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2025/26', DATE '2025-07-01', DATE '2026-06-30', true)`,
      [CUP_SEASON, CUP],
    );
    const cupFixture = async (
      round: string,
      home: string,
      away: string,
      kickoff: string,
      scores: [string, number, number][],
    ) => {
      const id = randomUUID();
      fixtures.push(id);
      await pool.query(
        `INSERT INTO fixture (id, season_id, round, kickoff_at, status)
         VALUES ($1, $2, $3, $4::timestamptz, 'finished')`,
        [id, CUP_SEASON, round, kickoff],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, home, away],
      );
      for (const [kind, h, a] of scores) {
        await pool.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, $2, $3, $4)`,
          [id, kind, h, a],
        );
      }
    };
    await cupFixture('League Stage - 1', TEAMS.alpha, TEAMS.gamma, '2025-09-16T19:00:00Z', [
      ['full_time', 1, 0],
    ]);
    await cupFixture('Round of 16', TEAMS.alpha, TEAMS.beta, '2026-03-10T20:00:00Z', [
      ['full_time', 2, 0],
      ['current', 2, 0],
    ]);
    // 90 minutes 1-0, 2-0 after extra time: level on aggregate, beta win the shoot-out.
    await cupFixture('Round of 16', TEAMS.beta, TEAMS.alpha, '2026-03-17T20:00:00Z', [
      ['full_time', 1, 0],
      ['extra_time', 1, 0],
      ['current', 2, 0],
      ['penalties', 4, 3],
    ]);

    // T-1336: League A and League B, each a group stage; League A's groups
    // "2" (alpha beat beta) and "10" (not started), League B's "A" (a draw),
    // and one finished League A match whose group nobody has said, between
    // two sides in no group (a group-less match a member played is
    // interzonal and counts for that member: T-1399, D-214).
    await pool.query(
      `INSERT INTO competition (id, name, kind, scope, gender)
       VALUES ($1, $2, 'cup', 'international', 'men')`,
      [GROUPED, `Test Nations ${RUN}`],
    );
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2026/27', DATE '2026-09-01', DATE '2027-06-30', true)`,
      [GROUPED_SEASON, GROUPED],
    );
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES
         ($1, $3, 'League A', 'group', 1), ($2, $3, 'League B', 'group', 2)`,
      [LEAGUE_A, LEAGUE_B, GROUPED_SEASON],
    );
    await pool.query(
      `INSERT INTO coverage_profile (season_id, module, state, provider)
       VALUES ($1, 'standings', 'available', 'api_football')`,
      [GROUPED_SEASON],
    );
    const groupFixture = async (
      stage: string,
      group: string | null,
      home: string,
      away: string,
      score: [number, number] | null,
    ) => {
      const id = await fixture(GROUPED_SEASON, stage, home, away, '2026-09-05T18:00:00Z', score);
      await pool.query(`UPDATE fixture SET group_name = $2 WHERE id = $1`, [id, group]);
    };
    await groupFixture(LEAGUE_A, '2', TEAMS.alpha, TEAMS.beta, [1, 0]);
    await groupFixture(LEAGUE_A, '10', TEAMS.gamma, TEAMS.alpha, null);
    await groupFixture(LEAGUE_B, 'A', TEAMS.beta, TEAMS.gamma, [2, 2]);
    await groupFixture(LEAGUE_A, null, TEAMS.delta, TEAMS.epsilon, [5, 0]);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM incident WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM stage WHERE id = ANY($1::uuid[])`, [
      [OLD_STAGE, NEW_STAGE, LEAGUE_A, LEAGUE_B],
    ]);
    await pool.query(`DELETE FROM coverage_profile WHERE season_id = $1`, [GROUPED_SEASON]);
    await pool.query(`DELETE FROM season WHERE id = ANY($1::uuid[])`, [
      [OLD_SEASON, NEW_SEASON, CUP_SEASON, GROUPED_SEASON],
    ]);
    await pool.query(`DELETE FROM competition WHERE id = ANY($1::uuid[])`, [
      [COMPETITION, CUP, GROUPED],
    ]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [Object.values(TEAMS)]);
    await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [[SCORER, OTHER_SCORER]]);
    await pool.end();
    await app.close();
  });

  it('selects the current season by default and lists every season newest first', async () => {
    const response = await app.inject({ method: 'GET', url: `/competitions/${COMPETITION}` });
    expect(response.statusCode).toBe(200);
    const page = response.json() as CompetitionPage;
    expect(page.competition).toMatchObject({
      name: `Test League ${RUN}`,
      short_name: 'TL',
      kind: 'league',
      country: { code: 'ENG', name: 'England' },
    });
    expect(page.seasons.map((s) => s.label)).toEqual(['2025/26', '2024/25']);
    expect(page.season).toMatchObject({ id: NEW_SEASON, label: '2025/26', is_current: true });
    expect(page.season.stages).toEqual([
      expect.objectContaining({ id: NEW_STAGE, kind: 'league', sort_order: 1 }),
    ]);
    expect(page.coverage).toEqual({
      incidents: 'available',
      scores: 'available',
      standings: 'available',
    });
    expect(page.last_updated_at).not.toBeNull();
    // A domestic league plays no knockout rounds.
    expect(page.bracket).toBeNull();
    // Nor group stages: its page is the league table alone, as before (T-1336).
    expect(page.group_tables).toBeNull();
    // Nor conferences (T-1671): no conference table, the league table is the page's.
    expect(page.conference_tables).toBeNull();
  });

  it('computes the table from stored results, with the unplayed club on it too', async () => {
    const page = (
      await app.inject({ method: 'GET', url: `/competitions/${COMPETITION}` })
    ).json() as CompetitionPage;
    expect(page.table.coverage).toBe('available');
    expect(page.table.last_updated_at).not.toBeNull();
    const rows = page.table.data!;
    expect(
      rows.map((r) => [r.position, r.team.name, r.played, r.points, r.goal_difference]),
    ).toEqual([
      [1, `Test Alpha ${RUN}`, 2, 4, 2],
      [2, `Test Gamma ${RUN}`, 1, 1, 0],
      [3, `Test Beta ${RUN}`, 1, 0, -2],
    ]);
    expect(rows[0]!.form).toEqual(['D', 'W']);
    expect(rows[0]!.team.short_name).toBe('ALP');

    expect(page.results.map((f) => f.score)).toEqual([
      { home: 0, away: 0 },
      { home: 3, away: 1 },
    ]);
    expect(page.fixtures).toHaveLength(1);
    // A match still to come is not awaiting an update (T-1710, D-343).
    expect(page.fixtures[0]).toMatchObject({
      status: 'scheduled',
      score: null,
      round: 'Matchday',
      freshness: null,
    });
    // Both crests on every listed match, said not supplied where none is held (T-1617).
    for (const f of [...page.fixtures, ...page.results]) {
      expect(f.home.crest).toEqual({ coverage: 'not_supplied', url: null });
      expect(f.away.crest).toEqual({ coverage: 'not_supplied', url: null });
    }

    // Four goals scored (3-1), three named by incidents: possibly short (T-1441).
    expect(page.leaders.coverage).toBe('limited');
    expect(page.leaders_source).toBe('recorded');
    expect(page.leaders.data).toEqual([
      {
        // Nothing stored for either: said so (T-1320).
        person: { id: SCORER, name: 'Scorer', photo: { coverage: 'not_supplied', url: null } },
        team: {
          id: TEAMS.alpha,
          name: `Test Alpha ${RUN}`,
          crest: { coverage: 'not_supplied', url: null },
        },
        goals: 2,
        appearances: 2,
        minutes: {
          coverage: 'available',
          total: 180,
          matches: 2,
          matches_with_minutes: 2,
          supplied_minutes: 180,
        },
      },
      {
        person: {
          id: OTHER_SCORER,
          name: `Test Other ${RUN}`,
          photo: { coverage: 'not_supplied', url: null },
        },
        team: {
          id: TEAMS.alpha,
          name: `Test Alpha ${RUN}`,
          crest: { coverage: 'not_supplied', url: null },
        },
        goals: 1,
        appearances: 1,
        minutes: {
          coverage: 'not_supplied',
          total: null,
          matches: 1,
          matches_with_minutes: 0,
          supplied_minutes: 0,
        },
      },
    ]);
    expect(page.leaders_filter).toEqual({
      min_minutes: null,
      unproven: 0,
      presets: [450, 900, 1800],
    });
  });

  it('filters the leaders by minutes, counting the ones the record cannot judge (T-824)', async () => {
    const get = async (floor: string) =>
      app.inject({ method: 'GET', url: `/competitions/${COMPETITION}?min_minutes=${floor}` });

    const reached = (await get('180')).json() as CompetitionPage;
    expect(reached.leaders.data!.map((l) => l.person.id)).toEqual([SCORER]);
    // The other scorer's minutes were never supplied: left out, counted, and
    // the list is limited because it may be missing someone.
    expect(reached.leaders_filter).toMatchObject({ min_minutes: 180, unproven: 1 });
    expect(reached.leaders.coverage).toBe('limited');

    const nobody = (await get('181')).json() as CompetitionPage;
    expect(nobody.leaders.data).toEqual([]);
    expect(nobody.leaders_filter.unproven).toBe(1);

    const none = (await get('0')).json() as CompetitionPage;
    expect(none.leaders_filter.min_minutes).toBeNull();
    expect(none.leaders.data).toHaveLength(2);

    const bad = await get('lots');
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({
      error: 'validation',
      fields: { min_minutes: expect.any(String) },
    });
  });

  it('switches season on request and never dresses undeclared data as covered', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/competitions/${COMPETITION}?season=${OLD_SEASON}`,
    });
    expect(response.statusCode).toBe(200);
    const page = response.json() as CompetitionPage;
    expect(page.season).toMatchObject({ id: OLD_SEASON, label: '2024/25', is_current: false });
    expect(page.seasons).toHaveLength(2);
    // A result exists but the season declares no standings coverage: limited, not available.
    expect(page.table.coverage).toBe('limited');
    expect(page.table.data!.map((r) => [r.team.name, r.points])).toEqual([
      [`Test Beta ${RUN}`, 3],
      [`Test Alpha ${RUN}`, 0],
    ]);
    // No goals recorded: not_supplied, with no invented list.
    expect(page.leaders).toEqual({ coverage: 'not_supplied', last_updated_at: null, data: null });
    expect(page.coverage).toEqual({});
    expect(page.fixtures).toEqual([]);
    expect(page.results).toHaveLength(1);
  });

  it('marks the zones from the committed list only, and says why there are none (T-1167)', async () => {
    const get = async (season?: string) =>
      (
        await app.inject({
          method: 'GET',
          url: `/competitions/${COMPETITION}${season === undefined ? '' : `?season=${season}`}`,
        })
      ).json() as CompetitionPage;
    // No division: the list has no key for the competition (rule 3).
    expect((await get()).zones).toEqual({ state: 'not_listed', reason: 'no_division' });
    await pool.query(`UPDATE competition SET football_data_division = 'E0' WHERE id = $1`, [
      COMPETITION,
    ]);
    try {
      const listed = (await get()).zones;
      expect(listed).toMatchObject({
        state: 'listed',
        teams: 20,
        complete: true,
        unmarked_cup_places: true,
      });
      if (listed.state !== 'listed') throw new Error('unreachable');
      expect(listed.zones).toContainEqual({ kind: 'relegation', from: 18, to: 20 });
      expect(listed.sources.every((s) => s.startsWith('https://'))).toBe(true);
      await pool.query(`UPDATE competition SET football_data_division = 'D9' WHERE id = $1`, [
        COMPETITION,
      ]);
      expect((await get()).zones).toEqual({ state: 'not_listed', reason: 'season_not_listed' });
    } finally {
      await pool.query(`UPDATE competition SET football_data_division = NULL WHERE id = $1`, [
        COMPETITION,
      ]);
    }
  });

  it("finds a calendar-year season's entry by its stored label, and its ranking (T-1674)", async () => {
    // A season played from February is shown as "2026" but listed as "2026/27".
    await pool.query(
      `UPDATE season SET label = '2026/27', start_date = DATE '2026-02-21', end_date = DATE '2026-12-12'
        WHERE id = $1`,
      [OLD_SEASON],
    );
    await pool.query(`UPDATE competition SET football_data_division = 'US1' WHERE id = $1`, [
      COMPETITION,
    ]);
    try {
      const page = (
        await app.inject({
          method: 'GET',
          url: `/competitions/${COMPETITION}?season=${OLD_SEASON}`,
        })
      ).json() as CompetitionPage;
      expect(page.season.label).toBe('2026');
      expect(page.zones).toMatchObject({
        state: 'listed',
        teams: 30,
        complete: true,
        unmarked_cup_places: false,
      });
      if (page.zones.state !== 'listed') throw new Error('unreachable');
      // Each conference's play-off places, named by the conference's stored name.
      expect(page.zones.zones).toContainEqual({
        kind: 'title_playoffs_wild_card',
        from: 8,
        to: 9,
        conference: 'Western Conference',
      });
      // MLS ranks clubs level on points by wins first (D-323); every other season as before.
      const standings = app.get(StandingsService, { strict: false });
      expect(await standings.ranking(OLD_SEASON)).toEqual([
        'points',
        'wins',
        'goal_difference',
        'goals_for',
      ]);
      expect(await standings.ranking(NEW_SEASON)).toEqual(DEFAULT_RANKING);
    } finally {
      await pool.query(
        `UPDATE season SET label = '2024/25', start_date = DATE '2024-08-01', end_date = DATE '2025-05-31'
          WHERE id = $1`,
        [OLD_SEASON],
      );
      await pool.query(`UPDATE competition SET football_data_division = NULL WHERE id = $1`, [
        COMPETITION,
      ]);
    }
  });

  it('reads a league the model does not hold by its country, never a second tier (T-1444, D-234)', async () => {
    const get = async () =>
      (
        await app.inject({ method: 'GET', url: `/competitions/${COMPETITION}` })
      ).json() as CompetitionPage;
    await pool.query(
      `UPDATE competition SET country_id = (SELECT id FROM country WHERE code = 'KSA') WHERE id = $1`,
      [COMPETITION],
    );
    try {
      // The selected season is 2025/26, and Saudi Arabia's entry is for that season.
      const listed = (await get()).zones;
      expect(listed).toMatchObject({ state: 'listed', teams: 18 });
      if (listed.state !== 'listed') throw new Error('unreachable');
      expect(listed.zones).toContainEqual({ kind: 'relegation', from: 16, to: 18 });
      await pool.query(`UPDATE competition SET tier = 2 WHERE id = $1`, [COMPETITION]);
      expect((await get()).zones).toEqual({ state: 'not_listed', reason: 'no_division' });
    } finally {
      await pool.query(`UPDATE competition SET country_id = $2, tier = NULL WHERE id = $1`, [
        COMPETITION,
        ENGLAND,
      ]);
    }
  });

  it("reads a cup's league phase by our own code: the Champions League's three bands (T-1761, D-381)", async () => {
    const get = async () =>
      (
        await app.inject({
          method: 'GET',
          url: `/competitions/${COMPETITION}?season=${OLD_SEASON}`,
        })
      ).json() as CompetitionPage;
    // The code is unique: a seeded Champions League gives it up for the test.
    const { rows: holders } = await pool.query<{ id: string }>(
      `UPDATE competition SET zone_key = NULL WHERE zone_key = 'UCL' RETURNING id`,
    );
    await pool.query(`UPDATE season SET label = '2026/27' WHERE id = $1`, [OLD_SEASON]);
    await pool.query(
      `UPDATE competition SET kind = 'cup', country_id = NULL, scope = 'continental', zone_key = 'UCL'
        WHERE id = $1`,
      [COMPETITION],
    );
    try {
      const listed = (await get()).zones;
      expect(listed).toMatchObject({
        state: 'listed',
        teams: 36,
        matches: 8,
        complete: true,
        unmarked_cup_places: false,
        zones: [
          { kind: 'league_phase_round_of_16', from: 1, to: 8 },
          { kind: 'league_phase_playoff', from: 9, to: 24 },
          { kind: 'league_phase_out', from: 25, to: 36 },
        ],
      });
      if (listed.state !== 'listed') throw new Error('unreachable');
      expect(listed.sources.every((s) => s.startsWith('https://documents.uefa.com/'))).toBe(true);
      // Another season of the competition is not listed (rule 3); without the code a cup has none.
      await pool.query(`UPDATE season SET label = '2024/25' WHERE id = $1`, [OLD_SEASON]);
      expect((await get()).zones).toEqual({ state: 'not_listed', reason: 'season_not_listed' });
      await pool.query(`UPDATE competition SET zone_key = NULL WHERE id = $1`, [COMPETITION]);
      expect((await get()).zones).toEqual({ state: 'not_listed', reason: 'not_a_league' });
    } finally {
      await pool.query(`UPDATE season SET label = '2024/25' WHERE id = $1`, [OLD_SEASON]);
      await pool.query(
        `UPDATE competition SET kind = 'league', country_id = $2, scope = 'domestic', zone_key = NULL
          WHERE id = $1`,
        [COMPETITION, ENGLAND],
      );
      for (const h of holders)
        await pool.query(`UPDATE competition SET zone_key = 'UCL' WHERE id = $1`, [h.id]);
    }
  });

  it('answers 404 for an unknown competition or a season that is not its own', async () => {
    expect(
      (await app.inject({ method: 'GET', url: `/competitions/${randomUUID()}` })).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/competitions/not-an-id` })).statusCode).toBe(
      404,
    );
    const other = await app.inject({
      method: 'GET',
      url: `/competitions/${COMPETITION}?season=${randomUUID()}`,
    });
    expect(other.statusCode).toBe(404);
    expect((other.json() as ApiError).message).toMatch(/season/);
  });

  it('serves the table alone, the same as the page has it, for either season (T-1460)', async () => {
    for (const query of ['', `?season=${OLD_SEASON}`, '?locale=fa']) {
      const [page, alone] = await Promise.all([
        app.inject({ method: 'GET', url: `/competitions/${COMPETITION}${query}` }),
        app.inject({ method: 'GET', url: `/competitions/${COMPETITION}/table${query}` }),
      ]);
      expect(alone.statusCode, query).toBe(200);
      const full = page.json() as CompetitionPage;
      const { stages: _stages, ...season } = full.season;
      expect(alone.json(), query).toEqual({
        competition: full.competition,
        season,
        counts: 'all',
        table: full.table,
      });
    }
    expect(
      (await app.inject({ method: 'GET', url: `/competitions/${randomUUID()}/table` })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/competitions/not-an-id/table` })).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/competitions/${COMPETITION}/table?season=${randomUUID()}`,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('counts the home, away or last matches alone, and says which it counted (T-2420)', async () => {
    const table = async (query: string) =>
      (
        await app.inject({ method: 'GET', url: `/competitions/${COMPETITION}/table${query}` })
      ).json<CompetitionTable>();
    const [all, home, away, form] = await Promise.all(
      ['', '?counts=home', '?counts=away', '?counts=form'].map(table),
    );
    expect([all, home, away, form].map((answer) => answer!.counts)).toEqual(TABLE_COUNTS);
    const row = (answer: CompetitionTable, id: string) =>
      answer.table.data!.find((r) => r.team.id === id)!;
    expect(all!.table.data!.length).toBeGreaterThan(1);
    for (const { team, played, points } of all!.table.data!) {
      expect(row(home!, team.id).played + row(away!, team.id).played).toBe(played);
      expect(row(home!, team.id).points + row(away!, team.id).points).toBe(points);
      expect(row(form!, team.id).played).toBe(Math.min(played, 5));
      expect(row(home!, team.id).team).toEqual(team);
    }
    expect(home!.table.data).not.toEqual(away!.table.data);
    // Anything else asked for is the whole table, and says so.
    expect(await table('?counts=neutral')).toEqual(all);
  });

  it('draws the knockout rounds of a cup from stored fixtures and states the undrawn ones', async () => {
    const response = await app.inject({ method: 'GET', url: `/competitions/${CUP}` });
    expect(response.statusCode).toBe(200);
    const page = response.json() as CompetitionPage;
    expect(page.bracket!.rounds.map((r) => [r.key, r.state, r.ties.length])).toEqual([
      ['round_of_16', 'drawn', 1],
      ['quarter_final', 'not_drawn', 0],
      ['semi_final', 'not_drawn', 0],
      ['final', 'not_drawn', 0],
    ]);
    const tie = page.bracket!.rounds[0]!.ties[0]!;
    expect(tie.teams.map((t) => t.id)).toEqual([TEAMS.alpha, TEAMS.beta]);
    expect(tie.legs.map((l) => [l.leg, l.score, l.after_extra_time])).toEqual([
      [1, { home: 2, away: 0 }, false],
      [2, { home: 2, away: 0 }, true],
    ]);
    expect(tie.legs[1]!.penalties).toEqual({ home: 4, away: 3 });
    expect(tie.aggregate).toEqual([2, 2]);
    expect(tie.winner?.id).toBe(TEAMS.beta);
    expect(tie.decided_by).toBe('penalties');
    // The results list shows the same score after extra time, never the ninety
    // minutes' 1-0 (T-1664).
    expect(page.results.find((f) => f.kickoff_at === '2026-03-17T20:00:00.000Z')?.score).toEqual({
      home: 2,
      away: 0,
    });
  });

  it('ranks every group of every group stage, in order, with no grid before a match (T-1336)', async () => {
    const response = await app.inject({ method: 'GET', url: `/competitions/${GROUPED}` });
    expect(response.statusCode).toBe(200);
    const page = response.json() as CompetitionPage;
    // No league stage: the single table is still the honest absence.
    expect(page.table.coverage).toBe('not_supplied');
    const groups = page.group_tables!;
    expect(groups.coverage).toBe('available');
    expect(groups.last_updated_at).not.toBeNull();
    expect(groups.data!.map((g) => [g.stage.name, g.group, g.counted])).toEqual([
      ['League A', '2', 1],
      ['League A', '10', 0],
      ['League B', 'A', 1],
    ]);
    const [two, ten, a] = groups.data!;
    expect(two!.stage.id).toBe(LEAGUE_A);
    // The match with no group counts in no table.
    expect(two!.rows.map((r) => [r.position, r.team.id, r.played, r.points])).toEqual([
      [1, TEAMS.alpha, 1, 3],
      [2, TEAMS.beta, 1, 0],
    ]);
    expect(two!.rows[0]!.team.crest).toEqual({ coverage: 'not_supplied', url: null });
    // Not started: no positions, its teams by name.
    expect(ten!.rows).toEqual([]);
    expect(ten!.teams.map((t) => t.id)).toEqual([TEAMS.alpha, TEAMS.gamma]);
    expect(a!.rows.map((r) => [r.team.id, r.points])).toEqual([
      [TEAMS.beta, 1],
      [TEAMS.gamma, 1],
    ]);
    // Played side by side, neither stage replaces the other (T-1668).
    expect(groups.data!.every((g) => !g.stage.superseded)).toBe(true);
  });

  it('marks the group stages a later one has replaced once it has a result (T-1668)', async () => {
    // A second half of the season, Argentina's Clausura after its Apertura.
    const later = randomUUID();
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES ($1, $2, 'Clausura', 'group', 3)`,
      [later, GROUPED_SEASON],
    );
    const read = async () => {
      const response = await app.inject({ method: 'GET', url: `/competitions/${GROUPED}` });
      return (response.json() as CompetitionPage).group_tables!.data!.map((g) => [
        g.stage.name,
        g.group,
        g.stage.superseded,
      ]);
    };
    try {
      const drawn = await fixture(
        GROUPED_SEASON,
        later,
        TEAMS.alpha,
        TEAMS.beta,
        '2027-02-01T18:00:00Z',
        null,
      );
      await pool.query(`UPDATE fixture SET group_name = 'A' WHERE id = $1`, [drawn]);
      // Drawn, not started: nothing is replaced yet.
      expect((await read()).filter((g) => g[2] === true)).toEqual([]);
      await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [drawn]);
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 1, 1)`,
        [drawn],
      );
      expect(await read()).toEqual([
        ['League A', '2', true],
        ['League A', '10', true],
        ['League B', 'A', true],
        ['Clausura', 'A', false],
      ]);
    } finally {
      await pool.query(
        `DELETE FROM fixture_score WHERE fixture_id IN (SELECT id FROM fixture WHERE stage_id = $1)`,
        [later],
      );
      await pool.query(
        `DELETE FROM fixture_participant WHERE fixture_id IN (SELECT id FROM fixture WHERE stage_id = $1)`,
        [later],
      );
      await pool.query(`DELETE FROM fixture WHERE stage_id = $1`, [later]);
      await pool.query(`DELETE FROM stage WHERE id = $1`, [later]);
    }
  });

  it('dates the table by its results and says when the whole list was last answered (T-1633, T-1634)', async () => {
    const read = async () =>
      (
        await app.inject({ method: 'GET', url: `/competitions/${COMPETITION}` })
      ).json() as CompetitionPage;
    const before = await read();
    // Never answered whole: no check is claimed.
    expect(before.last_checked_at).toBeNull();
    const tableTime = before.table.last_updated_at!;
    expect(tableTime).not.toBeNull();

    // A referee written in days later moves the matches' time, not the table's.
    await pool.query(
      `UPDATE fixture SET referee_name = 'Late Referee'
        WHERE season_id = $1 AND status = 'finished'`,
      [NEW_SEASON],
    );
    // Asked whole by two providers, and a window this morning: the newest whole ask counts.
    await pool.query(
      `INSERT INTO season_fixture_poll
         (season_id, provider, window_from, window_to, window_polled_at, season_polled_at)
       VALUES ($1, 'api_football', '2026-10-27', '2026-10-29', '2026-10-28T11:07:00Z', '2026-10-28T04:07:00Z'),
              ($1, 'highlightly', NULL, NULL, NULL, '2026-10-27T04:07:00Z')`,
      [NEW_SEASON],
    );
    try {
      const after = await read();
      expect(after.table.last_updated_at).toBe(tableTime);
      expect(Date.parse(after.last_updated_at!)).toBeGreaterThan(Date.parse(tableTime));
      expect(after.last_checked_at).toBe('2026-10-28T04:07:00.000Z');
      // Over several seasons the oldest whole answer holds for every match, and
      // a season never answered whole leaves nothing to claim.
      expect(await listsCheckedAt(pool, [NEW_SEASON, OLD_SEASON])).toBeNull();
      await pool.query(
        `INSERT INTO season_fixture_poll (season_id, provider, season_polled_at)
         VALUES ($1, 'api_football', '2026-10-20T04:07:00Z')`,
        [OLD_SEASON],
      );
      expect(await listsCheckedAt(pool, [NEW_SEASON, OLD_SEASON])).toBe('2026-10-20T04:07:00.000Z');
      expect(await listsCheckedAt(pool, [])).toBeNull();
    } finally {
      await pool.query(`DELETE FROM season_fixture_poll WHERE season_id = ANY($1::uuid[])`, [
        [NEW_SEASON, OLD_SEASON],
      ]);
    }
  });
  it('counts the numbered rounds of a league in its table and leaves its play-offs out (T-1678)', async () => {
    // Stage-less rounds as the provider names them in a league season: a split
    // league's numbered round is the table's; a play-off, a final and an
    // unnumbered relegation tie are not.
    const rounds: [string, string, string, [number, number]][] = [
      ['Championship Round - 3', TEAMS.delta, TEAMS.epsilon, [1, 0]],
      ['Promotion Play-offs - Final', TEAMS.alpha, TEAMS.beta, [5, 0]],
      ['Relegation Round', TEAMS.gamma, TEAMS.alpha, [2, 0]],
      ['MLS Cup - Round 1', TEAMS.epsilon, TEAMS.delta, [3, 0]],
      ['Semi-finals', TEAMS.alpha, TEAMS.gamma, [1, 0]],
      // The MLS Cup play-offs by the league's own names (T-1946).
      ['Wild Card', TEAMS.gamma, TEAMS.alpha, [2, 0]],
      ['Round One', TEAMS.epsilon, TEAMS.delta, [3, 0]],
      ['Conference Semifinals', TEAMS.alpha, TEAMS.gamma, [1, 0]],
    ];
    for (const [round, home, away, score] of rounds) {
      const id = await fixture(OLD_SEASON, OLD_STAGE, home, away, '2025-05-10T15:00:00Z', score);
      await pool.query(`UPDATE fixture SET stage_id = NULL, round = $2 WHERE id = $1`, [id, round]);
    }
    const response = await app.inject({
      method: 'GET',
      url: `/competitions/${COMPETITION}?season=${OLD_SEASON}`,
    });
    const page = response.json() as CompetitionPage;
    const row = (name: string) => page.table.data!.find((r) => r.team.name === `${name} ${RUN}`);
    expect([row('Test Beta')?.played, row('Test Beta')?.points]).toEqual([1, 3]);
    expect([row('Test Alpha')?.played, row('Test Alpha')?.points]).toEqual([1, 0]);
    expect([row('Test Delta')?.played, row('Test Delta')?.points]).toEqual([1, 3]);
    expect([row('Test Epsilon')?.played, row('Test Epsilon')?.points]).toEqual([1, 0]);
    // Known from ties alone: not a club of this league, so no row (T-2432).
    expect(page.table.data!.map((r) => r.team.name)).not.toContain(`Test Gamma ${RUN}`);
    // The results list still shows every match played.
    expect(page.results.length).toBeGreaterThanOrEqual(6);
  });

  it('names the matches in play its table will count, by the same rule (T-2091)', async () => {
    const live = async (round: string, staged: boolean) => {
      const id = await fixture(
        OLD_SEASON,
        OLD_STAGE,
        TEAMS.alpha,
        TEAMS.beta,
        '2025-05-11T15:00:00Z',
        null,
      );
      await pool.query(
        `UPDATE fixture SET status = 'live', round = $2,
                stage_id = CASE WHEN $3 THEN stage_id END WHERE id = $1`,
        [id, round, staged],
      );
      return id;
    };
    const counted = [await live('Matchday', true), await live('Championship Round - 4', false)];
    const others = [await live('Semi-finals', false), await live('Wild Card', false)];
    try {
      const response = await app.inject({
        method: 'GET',
        url: `/competitions/${COMPETITION}?season=${OLD_SEASON}`,
      });
      const page = response.json() as CompetitionPage;
      expect([...page.table_live!].sort()).toEqual([...counted].sort());
      expect(page.fixtures.map((f) => f.id)).toEqual(expect.arrayContaining(others));
    } finally {
      await pool.query(`UPDATE fixture SET status = 'scheduled' WHERE id = ANY($1::uuid[])`, [
        [...counted, ...others],
      ]);
    }
  });
});
