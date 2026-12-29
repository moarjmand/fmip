import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { TeamPage } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { CatalogModule } from './catalog.module';

// The team page against the real schema: a temporary league, three clubs,
// a home ground, two open spells, a follower, finished and scheduled
// matches. Acceptance: squad, fixtures, form and competition context.
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const COMPETITION = randomUUID();
const SEASON = randomUUID();
const STAGE = randomUUID();
const VENUE = randomUUID();
const TEAMS = { alpha: randomUUID(), beta: randomUUID(), gamma: randomUUID() };
/** No stored photo for a squad member (T-1321): the state, not an empty string. */
const NO_PHOTO = { coverage: 'not_supplied', url: null } as const;
const KEEPER = randomUUID();
const STRIKER = randomUUID();
const FAN = randomUUID();
const COACH = randomUUID();
const OLD_COACH = randomUUID();

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('team page', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  const fixtures: string[] = [];
  let latestAlphaLineup = '';
  let latestBetaLineup = '';

  async function fixture(
    home: string,
    away: string,
    kickoff: string,
    score: [number, number] | null,
  ): Promise<string> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
       VALUES ($1, $2, $3, $4::timestamptz, $5)`,
      [id, SEASON, STAGE, kickoff, score === null ? 'scheduled' : 'finished'],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, home, away],
    );
    if (score !== null) {
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', $2, $3)`,
        [id, score[0], score[1]],
      );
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
      `INSERT INTO competition (id, country_id, name, kind, scope, gender)
       VALUES ($1, $2, $3, 'league', 'domestic', 'men')`,
      [COMPETITION, ENGLAND, `Test League ${RUN}`],
    );
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2025/26', DATE '2025-08-01', DATE '2026-05-31', true)`,
      [SEASON, COMPETITION],
    );
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES ($1, $2, 'Regular season', 'league', 1)`,
      [STAGE, SEASON],
    );
    await pool.query(
      `INSERT INTO venue (id, name, city, country_id, capacity) VALUES ($1, $2, 'Testville', $3, 12345)`,
      [VENUE, `Test Ground ${RUN}`, ENGLAND],
    );
    await pool.query(
      `INSERT INTO team (id, name, short_name, kind, gender, country_id, home_venue_id, founded_year,
                         colour, colour_source) VALUES
         ($1, $4, 'ALP', 'club', 'men', $7, $8, 1901, '#c41f17', 'editor'),
         ($2, $5, 'BET', 'club', 'men', $7, NULL, NULL, NULL, NULL),
         ($3, $6, NULL, 'club', 'men', $7, NULL, NULL, NULL, NULL)`,
      [
        TEAMS.alpha,
        TEAMS.beta,
        TEAMS.gamma,
        `Test Alpha ${RUN}`,
        `Test Beta ${RUN}`,
        `Test Gamma ${RUN}`,
        ENGLAND,
        VENUE,
      ],
    );
    await pool.query(
      `INSERT INTO person (id, full_name, known_as) VALUES ($1, 'Test Keeper ${RUN}', 'Keeper'), ($2, 'Test Striker ${RUN}', NULL)`,
      [KEEPER, STRIKER],
    );
    await pool.query(
      `INSERT INTO person (id, full_name, known_as) VALUES ($1, 'Test Coach ${RUN}', NULL), ($2, 'Test Old Coach ${RUN}', NULL)`,
      [COACH, OLD_COACH],
    );
    await pool.query(
      `INSERT INTO player_spell (person_id, team_id, start_date, end_date, shirt_number, position, on_loan) VALUES
         ($1, $3, DATE '2024-07-01', NULL, 1, 'goalkeeper', false),
         ($2, $3, DATE '2025-01-15', NULL, 9, 'forward', true),
         ($2, $4, DATE '2023-07-01', DATE '2025-01-14', 10, 'forward', false)`,
      [KEEPER, STRIKER, TEAMS.alpha, TEAMS.beta],
    );
    await pool.query(
      `INSERT INTO user_account (id, username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
       VALUES ($1, $2, 'Team Fan', $3, $4, 'en', 'Europe/London', now())`,
      [FAN, `tp_${RUN}f`, `tp_${RUN}f@example.test`, ENGLAND],
    );
    await pool.query(
      `INSERT INTO followed_entity (user_id, entity_type, entity_id, favourite) VALUES ($1, 'team', $2, true)`,
      [FAN, TEAMS.alpha],
    );

    // alpha: beat beta 2-0, drew with gamma 1-1, plays beta again next year.
    const first = await fixture(TEAMS.alpha, TEAMS.beta, '2025-09-01T15:00:00Z', [2, 0]);
    const second = await fixture(TEAMS.gamma, TEAMS.alpha, '2025-09-08T15:00:00Z', [1, 1]);
    // T-824: the keeper started both; the feed sent minutes for the first
    // only. The striker is in no line-up of ours.
    const alphaSide = await pool.query<{ id: string; fixture_id: string }>(
      `SELECT id, fixture_id FROM fixture_participant WHERE fixture_id = ANY($1::uuid[]) AND team_id = $2`,
      [[first, second], TEAMS.alpha],
    );
    for (const side of alphaSide.rows) {
      await pool.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position) VALUES ($1, $2, 'starter', 1, 'goalkeeper')`,
        [side.id, KEEPER],
      );
      if (side.fixture_id === first) {
        await pool.query(
          `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value) VALUES ($1, $2, 'minutes', 90)`,
          [side.id, KEEPER],
        );
      }
    }
    await fixture(TEAMS.beta, TEAMS.alpha, '2099-01-01T15:00:00Z', null);
    // A match alpha is not in.
    const betaGamma = await fixture(TEAMS.beta, TEAMS.gamma, '2025-09-15T15:00:00Z', [3, 0]);
    // T-944: alpha's first line-up named the old coach, its latest the new
    // one. Beta's first side named a coach, but its latest line-up names
    // none: the old one is not carried forward. Gamma has no line-up at all.
    await pool.query(
      `UPDATE fixture_participant SET coach_id = CASE WHEN fixture_id = $1 THEN $3::uuid ELSE $4::uuid END
        WHERE fixture_id = ANY(ARRAY[$1, $2]::uuid[]) AND team_id = $5`,
      [first, second, OLD_COACH, COACH, TEAMS.alpha],
    );
    await pool.query(
      `UPDATE fixture_participant SET coach_id = $2 WHERE fixture_id = $1 AND team_id = $3`,
      [first, OLD_COACH, TEAMS.beta],
    );
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position)
       SELECT id, $2, 'starter', 9, 'forward' FROM fixture_participant WHERE fixture_id = $1 AND team_id = $3`,
      [betaGamma, STRIKER, TEAMS.beta],
    );
    latestAlphaLineup = second;
    latestBetaLineup = betaGamma;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM followed_entity WHERE user_id = $1`, [FAN]);
    await pool.query(`DELETE FROM user_account WHERE id = $1`, [FAN]);
    await pool.query(`DELETE FROM player_spell WHERE person_id = ANY($1::uuid[])`, [
      [KEEPER, STRIKER],
    ]);
    await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [
      [KEEPER, STRIKER, COACH, OLD_COACH],
    ]);
    await pool.query(`DELETE FROM stage WHERE id = $1`, [STAGE]);
    await pool.query(`DELETE FROM season WHERE id = $1`, [SEASON]);
    await pool.query(`DELETE FROM competition WHERE id = $1`, [COMPETITION]);
    await pool.query(`DELETE FROM entity_alias WHERE entity_id = ANY($1::uuid[])`, [
      Object.values(TEAMS),
    ]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [Object.values(TEAMS)]);
    await pool.query(`DELETE FROM venue WHERE id = $1`, [VENUE]);
    await pool.end();
    await app.close();
  });

  it('shows the team, its ground, its followers and where it stands', async () => {
    const response = await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` });
    expect(response.statusCode).toBe(200);
    const page = response.json() as TeamPage;
    expect(page.team).toMatchObject({
      name: `Test Alpha ${RUN}`,
      short_name: 'ALP',
      kind: 'club',
      founded_year: 1901,
      // The club colour, ours (T-1418, D-218), for the band only.
      colour: '#c41f17',
      country: { code: 'ENG' },
      venue: { name: `Test Ground ${RUN}`, city: 'Testville', capacity: 12345 },
    });
    expect(page.followers).toBe(1);
    expect(page.competitions).toHaveLength(1);
    const [entry] = page.competitions;
    expect(entry).toMatchObject({
      competition: { id: COMPETITION, name: `Test League ${RUN}` },
      season: { id: SEASON, label: '2025/26', is_current: true },
    });
    // beta 3 pts (+3), alpha 4 pts (+2)... alpha: W, D = 4 points; beta: L, W = 3 points; gamma: D, L = 1.
    expect(entry!.context.coverage).toBe('limited');
    expect(entry!.context.data).toMatchObject({ position: 1, total: 3, points: 4 });
    expect(entry!.context.data!.rows.map((r) => r.team.id)).toEqual([
      TEAMS.alpha,
      TEAMS.beta,
      TEAMS.gamma,
    ]);
    expect(entry!.context.data!.rows[0]!.form).toEqual(['D', 'W']);
  });

  it('lists the matches, next and previous, and the squad by position', async () => {
    const page = (
      await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })
    ).json() as TeamPage;
    expect(page.results.map((f) => f.score)).toEqual([
      { home: 1, away: 1 },
      { home: 2, away: 0 },
    ]);
    expect(page.fixtures).toHaveLength(1);
    expect(page.next_match).toMatchObject({
      status: 'scheduled',
      home: { id: TEAMS.beta },
      competition: { id: COMPETITION },
      season: { label: '2025/26' },
    });
    expect(page.previous_match).toMatchObject({ score: { home: 1, away: 1 } });
    expect(page.last_updated_at).not.toBeNull();
    // Both crests and the competition's logo on every listed match, from our
    // own origin or said not supplied, never left out (T-1617).
    for (const f of [...page.fixtures, ...page.results]) {
      expect(f.home.crest).toEqual({ coverage: 'not_supplied', url: null });
      expect(f.away.crest).toEqual({ coverage: 'not_supplied', url: null });
      expect(f.competition.logo).toEqual({ coverage: 'not_supplied', url: null });
    }
    expect(page.next_match?.away.crest).toEqual({ coverage: 'not_supplied', url: null });
    expect(page.competitions[0]!.competition.logo).toEqual({ coverage: 'not_supplied', url: null });
    expect(page.competitions[0]!.context.data!.rows.map((r) => r.team.crest)).toEqual(
      page.competitions[0]!.context.data!.rows.map(() => ({ coverage: 'not_supplied', url: null })),
    );

    expect(page.squad.coverage).toBe('available');
    expect(page.squad.data).toEqual([
      {
        person: { id: KEEPER, name: 'Keeper', photo: NO_PHOTO },
        shirt_number: 1,
        position: 'goalkeeper',
        on_loan: false,
        since: '2024-07-01',
        minutes: {
          coverage: 'limited',
          total: null,
          matches: 2,
          matches_with_minutes: 1,
          supplied_minutes: 90,
        },
      },
      {
        person: { id: STRIKER, name: `Test Striker ${RUN}`, photo: NO_PHOTO },
        shirt_number: 9,
        position: 'forward',
        on_loan: true,
        since: '2025-01-15',
        // No line-up names him: nothing on record, never a total of zero.
        minutes: {
          coverage: 'not_supplied',
          total: null,
          matches: 0,
          matches_with_minutes: 0,
          supplied_minutes: 0,
        },
      },
    ]);
  });

  it('says how strong each coming opponent is by the league table, or why it cannot (T-2426)', async () => {
    const read = async () =>
      (
        (await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })).json() as TeamPage
      ).fixtures.map((f) => f.opponent_level);
    // Three finished matches in the league: too few to say anything.
    expect(await read()).toEqual([
      expect.objectContaining({ coverage: 'not_supplied', data: null, reason: 'few_matches' }),
    ]);
    const before = fixtures.length;
    const cup = { competition: randomUUID(), season: randomUUID() };
    try {
      // Beta wins thirty more, at home and away: first, and hard to visit.
      for (let i = 0; i < 30; i++) {
        const other = i % 4 < 2 ? TEAMS.gamma : TEAMS.alpha;
        const day = new Date(Date.UTC(2025, 9, 1 + i, 15)).toISOString();
        await (i % 2 === 0
          ? fixture(TEAMS.beta, other, day, [2, 0])
          : fixture(other, TEAMS.beta, day, [0, 1]));
      }
      // And a cup match against the same club: two clubs of one league, but no table of the cup's.
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender, country_id)
         VALUES ($1, $2, 'cup', 'domestic', 'men', $3)`,
        [cup.competition, `Test Cup ${RUN}`, ENGLAND],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2025/26', DATE '2025-08-01', DATE '2026-05-31', true)`,
        [cup.season, cup.competition],
      );
      const tie = await fixture(TEAMS.alpha, TEAMS.beta, '2099-02-01T15:00:00Z', null);
      await pool.query(`UPDATE fixture SET season_id = $2, stage_id = NULL WHERE id = $1`, [
        tie,
        cup.season,
      ]);
      // And two ties of the league's own season that its table does not count (D-325).
      for (const [round, day] of [
        ['Relegation Round', '2099-03-01T15:00:00Z'],
        ['Final', '2099-03-08T15:00:00Z'],
      ] as const) {
        const id = await fixture(TEAMS.alpha, TEAMS.beta, day, null);
        await pool.query(`UPDATE fixture SET stage_id = NULL, round = $2 WHERE id = $1`, [
          id,
          round,
        ]);
      }
      const [league, inCup, relegation, final] = await read();
      expect(league).toMatchObject({
        reason: null,
        data: { rule: 'opponent-level@1', level: 'harder', position: 1, played: 32 },
      });
      for (const outside of [inCup, relegation, final])
        expect(outside).toMatchObject({
          coverage: 'not_supplied',
          data: null,
          reason: 'outside_table',
        });
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures.splice(before)]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [cup.season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [cup.competition]);
    }
  });

  it('names the club’s top scorer per competition from our recorded goals (T-1528)', async () => {
    const [first, second] = fixtures;
    // The striker scored both of alpha's goals against beta and its one at
    // gamma; the keeper none. Beta's 3-0 over gamma has no incidents stored,
    // so the season's recorded goals (3) fall short of its scores (7).
    const sides = await pool.query<{ id: string; fixture_id: string }>(
      `SELECT id, fixture_id FROM fixture_participant WHERE fixture_id = ANY($1::uuid[]) AND team_id = $2`,
      [[first, second], TEAMS.alpha],
    );
    const goals = sides.rows.flatMap((side) =>
      side.fixture_id === first ? [side.id, side.id] : [side.id],
    );
    for (const [sequence, participant] of goals.entries()) {
      await pool.query(
        `INSERT INTO incident (fixture_id, participant_id, person_id, kind, minute, sequence)
         SELECT fixture_id, id, $2, 'goal', 50, $3 FROM fixture_participant WHERE id = $1`,
        [participant, STRIKER, sequence + 1],
      );
    }
    try {
      const alpha = (
        await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })
      ).json() as TeamPage;
      expect(alpha.top_scorers).toHaveLength(1);
      const [entry] = alpha.top_scorers!;
      expect(entry).toMatchObject({
        competition: { id: COMPETITION },
        season: { id: SEASON, is_current: true },
      });
      expect(entry!.scorers.coverage).toBe('limited');
      expect(entry!.scorers.data).toEqual([
        { person: { id: STRIKER, name: `Test Striker ${RUN}`, photo: NO_PHOTO }, goals: 3 },
      ]);
      // Beta has no recorded goal: an empty list, never a scorer on nought.
      const beta = (
        await app.inject({ method: 'GET', url: `/teams/${TEAMS.beta}` })
      ).json() as TeamPage;
      expect(beta.top_scorers![0]!.scorers.data).toEqual([]);
    } finally {
      await pool.query(`DELETE FROM incident WHERE fixture_id = ANY($1::uuid[])`, [
        [first, second],
      ]);
    }
  });

  it('names the team in the language asked for, beside the name, and null when nobody has (T-303)', async () => {
    await pool.query(
      `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
       VALUES ('team', $1, $2, 'ar', 'name', 'test')`,
      [TEAMS.alpha, `فريق ألفا ${RUN}`],
    );
    const inArabic = (
      await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}?locale=ar` })
    ).json() as TeamPage;
    expect(inArabic.team.localised_name).toBe(`فريق ألفا ${RUN}`);
    // Beside, never instead: the canonical name is still the team's.
    expect(inArabic.team.name).toBe(`Test Alpha ${RUN}`);

    // A language nobody wrote is null, not the English copied in.
    const inTurkish = (
      await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}?locale=tr` })
    ).json() as TeamPage;
    expect(inTurkish.team.localised_name).toBeNull();
    const unasked = (
      await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })
    ).json() as TeamPage;
    expect(unasked.team.localised_name).toBeNull();

    // An odd spelling is a preference nobody could honour, not a bad request.
    const odd = await app.inject({
      method: 'GET',
      url: `/teams/${TEAMS.alpha}?locale=%3Cscript%3E`,
    });
    expect(odd.statusCode).toBe(200);
    expect((odd.json() as TeamPage).team.localised_name).toBeNull();
  });

  it('shows the club’s listed squad with numbers and positions, limited while we hold only some (T-1428)', async () => {
    const listedBack = randomUUID();
    const listedNone = randomUUID();
    await pool.query(
      `INSERT INTO person (id, full_name) VALUES ($1, 'Listed Back ${RUN}'), ($2, 'Listed None ${RUN}')`,
      [listedBack, listedNone],
    );
    await pool.query(
      `INSERT INTO team_squad_member (team_id, person_id, provider, shirt_number, position, listed_at)
       VALUES ($1, $2, 'api_football', NULL, NULL, now() - interval '1 day'),
              ($1, $3, 'api_football', 4, 'defender', now() - interval '1 day'),
              ($4, $5, 'api_football', 13, 'goalkeeper', now())`,
      [TEAMS.gamma, listedNone, listedBack, TEAMS.alpha, KEEPER],
    );
    await pool.query(
      `INSERT INTO team_squad_fetch (provider, team_id, answered_at, listed)
       VALUES ('api_football', $1, now(), 3)`,
      [TEAMS.gamma],
    );
    try {
      const gamma = (
        await app.inject({ method: 'GET', url: `/teams/${TEAMS.gamma}` })
      ).json() as TeamPage;
      // Two of the three listed: limited, never a full squad.
      expect(gamma.squad.coverage).toBe('limited');
      expect(gamma.squad.last_updated_at).not.toBeNull();
      expect(
        gamma.squad.data!.map((p) => [p.person.id, p.shirt_number, p.position, p.since]),
      ).toEqual([
        [listedBack, 4, 'defender', null],
        [listedNone, null, null, null],
      ]);
      // A player with an open spell is listed once, the spell's number winning.
      const alpha = (
        await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })
      ).json() as TeamPage;
      const keeper = alpha.squad.data!.filter((p) => p.person.id === KEEPER);
      expect(keeper).toHaveLength(1);
      expect(keeper[0]).toMatchObject({ shirt_number: 1, since: '2024-07-01' });
      expect(alpha.squad.coverage).toBe('available');
    } finally {
      await pool.query(`DELETE FROM team_squad_member WHERE team_id = ANY($1::uuid[])`, [
        [TEAMS.gamma, TEAMS.alpha],
      ]);
      await pool.query(`DELETE FROM team_squad_fetch WHERE team_id = $1`, [TEAMS.gamma]);
      await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [[listedBack, listedNone]]);
    }
  });

  it('is honest about a squad it does not hold, and answers 404 for an unknown team', async () => {
    const page = (
      await app.inject({ method: 'GET', url: `/teams/${TEAMS.gamma}` })
    ).json() as TeamPage;
    expect(page.squad).toEqual({ coverage: 'not_supplied', last_updated_at: null, data: null });
    expect(page.followers).toBe(0);
    expect(page.team.venue).toBeNull();
    expect(page.competitions[0]!.context.data).toMatchObject({ position: 3, total: 3 });

    expect((await app.inject({ method: 'GET', url: `/teams/${randomUUID()}` })).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'GET', url: `/teams/not-an-id` })).statusCode).toBe(404);
  });

  it('says where a club with no ground recorded played its home matches this season (T-1394)', async () => {
    const page = async (id: string) =>
      (await app.inject({ method: 'GET', url: `/teams/${id}` })).json() as TeamPage;
    // A recorded ground is the answer; the fixtures are not asked.
    expect((await page(TEAMS.alpha)).fixture_ground).toBeNull();
    // Gamma's home match names no ground: nothing is said, never a guess.
    expect((await page(TEAMS.gamma)).fixture_ground).toBeNull();

    // Beta has no ground recorded; its two home matches this season name one.
    await pool.query(
      `UPDATE fixture SET venue_id = $1
        WHERE id IN (SELECT fixture_id FROM fixture_participant WHERE team_id = $2 AND side = 'home')`,
      [VENUE, TEAMS.beta],
    );
    const beta = await page(TEAMS.beta);
    expect(beta.team.venue).toBeNull();
    expect(beta.fixture_ground).toEqual({
      venue: { id: VENUE, name: `Test Ground ${RUN}`, city: 'Testville' },
      matches: 2,
      home_matches: 2,
    });

    // A match at a neutral ground is not a home match there.
    await pool.query(
      `UPDATE fixture SET is_neutral_venue = true
        WHERE id IN (SELECT fixture_id FROM fixture_participant WHERE team_id = $1 AND side = 'home')
          AND status = 'finished'`,
      [TEAMS.beta],
    );
    expect((await page(TEAMS.beta)).fixture_ground).toMatchObject({ matches: 1, home_matches: 1 });
  });

  it('names the coach on the latest line-up, and says so when there is none (T-944)', async () => {
    const page = async (id: string) =>
      (await app.inject({ method: 'GET', url: `/teams/${id}` })).json() as TeamPage;

    const alpha = await page(TEAMS.alpha);
    expect(alpha.manager.coach.coverage).toBe('available');
    expect(alpha.manager.coach.data).toEqual({ id: COACH, name: `Test Coach ${RUN}` });
    expect(alpha.manager.coach.last_updated_at).not.toBeNull();
    expect(alpha.manager.lineup_fixture).toEqual({
      id: latestAlphaLineup,
      kickoff_at: '2025-09-08T15:00:00.000Z',
    });

    // The latest line-up names no coach: not supplied, never the old one.
    const beta = await page(TEAMS.beta);
    expect(beta.manager.coach.coverage).toBe('not_supplied');
    expect(beta.manager.coach.data).toBeNull();
    expect(beta.manager.lineup_fixture?.id).toBe(latestBetaLineup);

    const gamma = await page(TEAMS.gamma);
    expect(gamma.manager).toEqual({
      coach: { coverage: 'not_supplied', last_updated_at: null, data: null },
      lineup_fixture: null,
    });
  });

  it('never makes a void or postponed match the next one (T-1578)', async () => {
    const voided: string[] = [];
    for (const [kickoff, status] of [
      ['2025-09-20T15:00:00Z', 'cancelled'],
      ['2025-09-21T15:00:00Z', 'postponed'],
    ] as const) {
      const id = randomUUID();
      voided.push(id);
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
         VALUES ($1, $2, $3, $4::timestamptz, $5)`,
        [id, SEASON, STAGE, kickoff, status],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, TEAMS.alpha, TEAMS.gamma],
      );
    }
    try {
      const page = (
        await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })
      ).json() as TeamPage;
      // The scheduled match stays next; the cancelled one, already past, is
      // neither ahead nor a result; the postponed one is listed, not next.
      expect(page.next_match).toMatchObject({ status: 'scheduled', home: { id: TEAMS.beta } });
      expect(page.fixtures.map((f) => f.status).sort()).toEqual(['postponed', 'scheduled']);
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [voided]);
    }
  });

  it('never makes a match still scheduled long after its kick-off the next one, and says so on the list (T-1710, D-343)', async () => {
    const id = randomUUID();
    const kickoff = new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString();
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
       VALUES ($1, $2, $3, $4::timestamptz, 'scheduled')`,
      [id, SEASON, STAGE, kickoff],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, TEAMS.alpha, TEAMS.gamma],
    );
    try {
      const page = (
        await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })
      ).json() as TeamPage;
      // The match to come is next; the one past its kick-off stays listed, labelled.
      expect(page.next_match).toMatchObject({
        status: 'scheduled',
        home: { id: TEAMS.beta },
        freshness: null,
      });
      expect(page.fixtures.find((f) => f.id === id)).toMatchObject({
        status: 'scheduled',
        freshness: 'awaiting_update',
      });
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [id]);
    }
  });

  it('says a match back on the calendar after play was ever in play, and a fresh one not (T-2047)', async () => {
    // Rayo v Athletic's shape: stopped in play, then scheduled again with a
    // later kick-off. The next-match card locks picks on `ever_in_play` (D-493).
    const id = randomUUID();
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
       VALUES ($1, $2, $3, TIMESTAMPTZ '2087-04-12 15:00:00+00', 'suspended')`,
      [id, SEASON, STAGE],
    );
    try {
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, TEAMS.alpha, TEAMS.gamma],
      );
      await pool.query(
        `UPDATE fixture SET status = 'scheduled', kickoff_at = TIMESTAMPTZ '2087-04-19 15:00:00+00'
          WHERE id = $1`,
        [id],
      );
      const page = (
        await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })
      ).json() as TeamPage;
      expect(page.fixtures.find((f) => f.id === id)).toMatchObject({
        status: 'scheduled',
        ever_in_play: true,
      });
      // The club's other match to come was never in play.
      const fresh = page.fixtures.filter((f) => f.id !== id);
      expect(fresh.length).toBeGreaterThan(0);
      expect(fresh.map((f) => f.ever_in_play)).toEqual(fresh.map(() => false));
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [id]);
    }
  });

  it('says when the provider last answered its whole list of matches, beside the last change (T-1633)', async () => {
    const read = async () =>
      (await app.inject({ method: 'GET', url: `/teams/${TEAMS.alpha}` })).json() as TeamPage;
    // Never answered whole: nothing is claimed, the last change stands alone.
    const before = await read();
    expect(before.last_checked_at).toBeNull();
    expect(before.last_updated_at).not.toBeNull();
    await pool.query(
      `INSERT INTO season_fixture_poll (season_id, provider, season_polled_at)
       VALUES ($1, 'api_football', '2026-10-28T04:07:00Z')`,
      [SEASON],
    );
    try {
      const after = await read();
      expect(after.last_checked_at).toBe('2026-10-28T04:07:00.000Z');
      expect(after.last_updated_at).toBe(before.last_updated_at);
    } finally {
      await pool.query(`DELETE FROM season_fixture_poll WHERE season_id = $1`, [SEASON]);
    }
  });
});
