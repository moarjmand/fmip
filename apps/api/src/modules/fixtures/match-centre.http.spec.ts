import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { MatchCentre } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { FixturesModule } from './fixtures.module';

// The match centre is joins over eight tables and coverage decided against
// the seeded profile; it runs against the real schema or not at all.
const DATABASE_URL = process.env.DATABASE_URL;

// Seeded catalog (packages/db/seed/001_catalog.sql, 003_ingestion.sql).
const PL_2024 = '00000000-0000-4000-8000-000000000301'; // scores limited, everything else not_supplied
const PERSEPOLIS = '00000000-0000-4000-8000-000000000604';
const REAL_MADRID = '00000000-0000-4000-8000-000000000603';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';
const SALAH = '00000000-0000-4000-8000-000000000701';
const BRUNO = '00000000-0000-4000-8000-000000000702';
const VAN_DIJK = '00000000-0000-4000-8000-000000000703';
const BERNABEU = '00000000-0000-4000-8000-000000000503';

// A cluster in 2086 on two clubs no seed or other suite gives a finished
// match: Real Madrid v Persepolis, three earlier Real Madrid matches (two
// against Persepolis) and one earlier Persepolis match against Liverpool.
const MATCH = randomUUID();
const EARLIER = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('GET /fixtures/:id', () => {
  let app: NestFastifyApplication;
  let pool: Pool;

  const get = (id: string) => app.inject({ method: 'GET', url: `/fixtures/${id}` });

  beforeAll(async () => {
    // The fixtures module imports identity for the scores route; the match
    // centre itself is public and never reads the session.
    const moduleRef = await Test.createTestingModule({ imports: [DatabaseModule, FixturesModule] })
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'http://web.test',
        cookieSecure: false,
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = new Pool({ connectionString: DATABASE_URL });

    await pool.query(
      `INSERT INTO fixture (id, season_id, round, kickoff_at, status, venue_id, attendance) VALUES
         ($1, $6, 'Matchweek 30', TIMESTAMPTZ '2086-03-15 16:30:00+00', 'finished', $7, 60000),
         ($2, $6, 'Matchweek 29', TIMESTAMPTZ '2086-03-08 15:00:00+00', 'finished', NULL, NULL),
         ($3, $6, 'Matchweek 28', TIMESTAMPTZ '2086-03-01 15:00:00+00', 'finished', NULL, NULL),
         ($4, $6, 'Matchweek 27', TIMESTAMPTZ '2086-02-22 15:00:00+00', 'finished', NULL, NULL),
         ($5, $6, 'Matchweek 26', TIMESTAMPTZ '2086-02-15 15:00:00+00', 'finished', NULL, NULL)`,
      [MATCH, ...EARLIER, PL_2024, BERNABEU],
    );
    // MATCH: Real Madrid v Persepolis. Earlier: RMA v PER (2-0), PER v RMA (1-1),
    // RMA v LIV (0-3), PER v LIV (2-1).
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side, formation) VALUES
         ($1, $6, 'home', '4-3-3'), ($1, $7, 'away', '4-2-3-1'),
         ($2, $6, 'home', NULL), ($2, $7, 'away', NULL),
         ($3, $7, 'home', NULL), ($3, $6, 'away', NULL),
         ($4, $6, 'home', NULL), ($4, $8, 'away', NULL),
         ($5, $7, 'home', NULL), ($5, $8, 'away', NULL)`,
      [MATCH, ...EARLIER, REAL_MADRID, PERSEPOLIS, LIVERPOOL],
    );
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES
         ($1, 'half_time', 1, 0), ($1, 'full_time', 2, 1), ($1, 'current', 2, 1),
         ($2, 'full_time', 2, 0), ($3, 'full_time', 1, 1), ($4, 'full_time', 0, 3), ($5, 'full_time', 2, 1),
         -- Real Madrid won at Persepolis in extra time (T-1664).
         ($3, 'extra_time', 0, 1), ($3, 'current', 1, 2)`,
      [MATCH, ...EARLIER],
    );
    await pool.query(
      `INSERT INTO fixture_period (fixture_id, kind, sequence, started_at, ended_at, added_minutes) VALUES
         ($1, 'first_half', 1, TIMESTAMPTZ '2086-03-15 16:30:00+00', TIMESTAMPTZ '2086-03-15 17:17:00+00', 2),
         ($1, 'second_half', 2, TIMESTAMPTZ '2086-03-15 17:33:00+00', TIMESTAMPTZ '2086-03-15 18:22:00+00', 4)`,
      [MATCH],
    );
    const { rows } = await pool.query<{ id: string; side: string }>(
      `SELECT id, side FROM fixture_participant WHERE fixture_id = $1`,
      [MATCH],
    );
    const home = rows.find((r) => r.side === 'home')?.id;
    const away = rows.find((r) => r.side === 'away')?.id;
    await pool.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, related_person_id, kind, minute, added_time, sequence, detail) VALUES
         ($1, $2, $4, NULL, 'goal', 23, NULL, 1, 'Normal Goal'),
         ($1, $3, $5, NULL, 'yellow_card', 45, 1, 2, 'Yellow Card'),
         ($1, $3, $5, NULL, 'penalty_goal', 67, NULL, 3, 'Penalty'),
         ($1, $2, $4, $5, 'substitution', 80, NULL, 4, 'Substitution 1'),
         ($1, NULL, NULL, NULL, 'var', 88, NULL, 5, 'Goal cancelled'),
         ($1, $2, $4, $4, 'yellow_card', 89, NULL, 6, 'Yellow Card')`,
      [MATCH, home, away, SALAH, BRUNO],
    );
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position, is_captain,
                           grid_row, grid_col) VALUES
         ($1, $3, 'starter', 11, 'forward', true, NULL, NULL),
         ($2, $4, 'starter', 8, 'midfielder', true, 4, 2)`,
      [home, away, SALAH, BRUNO],
    );
    await pool.query(
      `INSERT INTO fixture_stat (participant_id, metric, value) VALUES
         ($1, 'possession_pct', 58.5), ($2, 'possession_pct', 41.5),
         ($1, 'shots', 14), ($2, 'shots', 7),
         ($1, 'expected_goals', 2.13)`,
      [home, away],
    );
    await pool.query(
      `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value) VALUES
         ($1, $3, 'minutes', 90), ($1, $3, 'rating', 7.8), ($1, $3, 'goals', 1),
         ($2, $4, 'minutes', 90), ($2, $4, 'rating', 6.9)`,
      [home, away, SALAH, BRUNO],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [[MATCH, ...EARLIER]]);
    await pool.end();
    await app.close();
  });

  it('answers 404 for an unknown or malformed id', async () => {
    expect((await get(randomUUID())).statusCode).toBe(404);
    expect((await get('nope')).statusCode).toBe(404);
  });

  it('serves the header: teams, score by kind, venue, periods, formations, last update', async () => {
    const response = await get(MATCH);
    expect(response.statusCode).toBe(200);
    const { fixture } = response.json() as MatchCentre;
    expect(fixture).toMatchObject({
      id: MATCH,
      status: 'finished',
      minute: null,
      round: 'Matchweek 30',
      home: { id: REAL_MADRID, name: 'Real Madrid', formation: '4-3-3', coach: null },
      away: { id: PERSEPOLIS, formation: '4-2-3-1' },
      scores: {
        half_time: { home: 1, away: 0 },
        full_time: { home: 2, away: 1 },
        current: { home: 2, away: 1 },
        extra_time: null,
        penalties: null,
        aggregate: null,
      },
      venue: { id: BERNABEU, name: 'Santiago Bernabéu', city: 'Madrid' },
      is_neutral_venue: false,
      referee: null,
      attendance: 60000,
      season: { id: PL_2024, label: '2024/25' },
    });
    expect(fixture.periods.map((p) => [p.kind, p.added_minutes, p.ended_at !== null])).toEqual([
      ['first_half', 2, true],
      ['second_half', 4, true],
    ]);
    expect(fixture.periods[0]?.started_at).toBe('2086-03-15T16:30:00.000Z');
    expect(Date.parse(fixture.last_updated_at)).toBeGreaterThan(0);
    // No fixture list holding this match has been answered: no check is claimed (T-1371).
    expect(fixture.last_checked_at).toBeNull();
  });

  it("serves the ground's card with an honest coverage, and the referee as a name (T-1438)", async () => {
    const ground = randomUUID();
    await pool.query(`INSERT INTO venue (id, name, city) VALUES ($1, 'T-1438 Ground', 'Leeds')`, [
      ground,
    ]);
    const header = async () => ((await get(MATCH)).json() as MatchCentre).fixture;
    try {
      await pool.query(`UPDATE fixture SET venue_id = $2, referee_name = $3 WHERE id = $1`, [
        MATCH,
        ground,
        'Anthony Taylor',
      ]);
      // No provider id, as a ground added by hand (T-1986, D-472): nobody can
      // ask about it, so its facts are not supplied, never "delayed".
      expect((await header()).venue?.details?.coverage).toBe('not_supplied');
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ('api_football', 'venue', $1, $2)`,
        [`t1986-${ground}`, ground],
      );
      // Never asked about, nothing known: delayed, not the provider declining.
      expect(await header()).toMatchObject({
        venue: {
          id: ground,
          name: 'T-1438 Ground',
          city: 'Leeds',
          details: {
            address: null,
            capacity: null,
            surface: null,
            image: { coverage: 'not_supplied', url: null },
            coverage: 'delayed',
          },
        },
        referee: { name: 'Anthony Taylor' },
      });

      await pool.query(
        `INSERT INTO venue_detail_fetch (provider, venue_id, answered_at, answered_by)
         VALUES ('api_football', $1, now(), 'none')`,
        [ground],
      );
      expect((await header()).venue?.details?.coverage).toBe('not_supplied');

      await pool.query(`UPDATE venue SET capacity = 37890, surface = 'grass' WHERE id = $1`, [
        ground,
      ]);
      expect((await header()).venue?.details).toMatchObject({
        capacity: 37890,
        surface: 'grass',
        coverage: 'limited',
      });

      await pool.query(`UPDATE venue SET address = 'Elland Road' WHERE id = $1`, [ground]);
      expect((await header()).venue?.details?.coverage).toBe('available');
    } finally {
      await pool.query(`UPDATE fixture SET venue_id = $2, referee_name = NULL WHERE id = $1`, [
        MATCH,
        BERNABEU,
      ]);
      await pool.query(
        `DELETE FROM provider_mapping WHERE entity_type = 'venue' AND internal_id = $1`,
        [ground],
      );
      await pool.query(`DELETE FROM venue WHERE id = $1`, [ground]);
    }
  });

  it('says when the match was last checked, from the season poll, changed or not (T-1371)', async () => {
    const poll = (values: string) =>
      pool.query(
        `INSERT INTO season_fixture_poll
           (season_id, provider, window_from, window_to, window_polled_at, season_polled_at)
         VALUES ${values}`,
        [PL_2024],
      );
    const checked = async () => ((await get(MATCH)).json() as MatchCentre).fixture.last_checked_at;
    try {
      // A window holding the kick-off date, asked after the last whole-season ask.
      await poll(`($1, 'api_football', DATE '2086-03-12', DATE '2086-03-18',
                   TIMESTAMPTZ '2086-03-15 19:00:00+00', TIMESTAMPTZ '2086-03-15 03:00:00+00')`);
      expect(await checked()).toBe('2086-03-15T19:00:00.000Z');
      // A window that does not hold it says nothing about it: the season ask stands.
      await pool.query(
        `UPDATE season_fixture_poll SET window_from = DATE '2086-04-01', window_to = DATE '2086-04-07'
          WHERE season_id = $1`,
        [PL_2024],
      );
      expect(await checked()).toBe('2086-03-15T03:00:00.000Z');
      // The newest of two providers.
      await poll(
        `($1, 'football_data_org', NULL, NULL, NULL, TIMESTAMPTZ '2086-03-15 05:00:00+00')`,
      );
      expect(await checked()).toBe('2086-03-15T05:00:00.000Z');
    } finally {
      await pool.query(`DELETE FROM season_fixture_poll WHERE season_id = $1`, [PL_2024]);
    }
  });

  it('says a live match is at half time only while it is live (T-1551)', async () => {
    const { rows } = await pool.query<{ status: string; minute: number | null }>(
      `SELECT status, minute FROM fixture WHERE id = $1`,
      [MATCH],
    );
    const before = rows[0];
    if (before === undefined) throw new Error('the match is not seeded');
    const header = async () => ((await get(MATCH)).json() as MatchCentre).fixture;
    try {
      await pool.query(
        `UPDATE fixture SET status = 'live', minute = 45, at_half_time = true WHERE id = $1`,
        [MATCH],
      );
      expect((await header()).at_half_time).toBe(true);
      // A status another path wrote never shows a stale interval.
      await pool.query(`UPDATE fixture SET status = 'finished', minute = NULL WHERE id = $1`, [
        MATCH,
      ]);
      expect((await header()).at_half_time).toBe(false);
    } finally {
      await pool.query(
        `UPDATE fixture SET status = $2, minute = $3, at_half_time = false WHERE id = $1`,
        [MATCH, before.status, before.minute],
      );
    }
  });

  it('serves the timeline in order with sides by participant and both players of a substitution', async () => {
    const { timeline } = (await get(MATCH)).json() as MatchCentre;
    // The seeded profile says incidents are not supplied for this season, yet rows exist: limited.
    expect(timeline.coverage).toBe('limited');
    expect(
      timeline.data?.map((i) => [
        i.sequence,
        i.kind,
        i.side,
        i.player?.name ?? null,
        i.related_player?.name ?? null,
      ]),
    ).toEqual([
      [1, 'goal', 'home', 'Mohamed Salah', null],
      [2, 'yellow_card', 'away', 'Bruno Fernandes', null],
      [3, 'penalty_goal', 'away', 'Bruno Fernandes', null],
      [4, 'substitution', 'home', 'Mohamed Salah', 'Bruno Fernandes'],
      [5, 'var', null, null, null],
      // The feed named him twice: the second name is left out (T-2435).
      [6, 'yellow_card', 'home', 'Mohamed Salah', null],
    ]);
    expect(timeline.data?.[1]?.added_time).toBe(1);
    // No shoot-out: no incident is a kick (T-1673).
    expect(timeline.data?.map((i) => i.in_shootout)).toEqual(
      Array.from({ length: 6 }, () => false),
    );
    expect(timeline.last_updated_at).not.toBeNull();
  });

  it("maps a detail stored in the provider's words to ours, and passes none of its text (T-1378)", async () => {
    const { timeline } = (await get(MATCH)).json() as MatchCentre;
    // Rows written before T-1378 hold "Normal Goal", "Substitution 1", "Goal
    // cancelled": only what the VAR review decided survives, as our code.
    expect(timeline.data?.map((i) => i.detail)).toEqual([
      null,
      null,
      null,
      null,
      'goal_cancelled',
      null,
    ]);
  });

  it('pairs statistics per metric and leaves an unsupplied side null, never zero', async () => {
    const { statistics } = (await get(MATCH)).json() as MatchCentre;
    expect(statistics.coverage).toBe('limited');
    expect(statistics.data).toEqual([
      { metric: 'expected_goals', home: 2.13, away: null },
      { metric: 'possession_pct', home: 58.5, away: 41.5 },
      { metric: 'shots', home: 14, away: 7 },
    ]);
  });

  /**
   * T-1782: in play the statistics are asked for every few minutes, and an
   * answer that carried them but moved no figure (the half-time interval)
   * still confirms them. An answer without them -- a detail fetch alone --
   * does not, so frozen figures are not shown as current (rule 4).
   */
  it('times the statistics by the last answer that carried them, not by any fetch', async () => {
    const stamp = async () => ((await get(MATCH)).json() as MatchCentre).statistics.last_updated_at;
    const changed = await stamp();
    expect(changed).not.toBeNull();
    const later = (minutes: number) =>
      new Date(Date.parse(changed ?? '') + minutes * 60_000).toISOString();
    try {
      // A fetch whose answer had no statistics: the time stays.
      await pool.query(
        `INSERT INTO fixture_detail_fetch (fixture_id, provider, fetched_at)
         VALUES ($1, 'api_football', $2)`,
        [MATCH, later(5)],
      );
      expect(await stamp()).toBe(changed);
      // An answer that carried them, no figure moved: the time moves.
      await pool.query(`INSERT INTO fixture_stat_check (fixture_id, checked_at) VALUES ($1, $2)`, [
        MATCH,
        later(1),
      ]);
      expect(await stamp()).toBe(later(1));
    } finally {
      await pool.query(`DELETE FROM fixture_detail_fetch WHERE fixture_id = $1`, [MATCH]);
      await pool.query(`DELETE FROM fixture_stat_check WHERE fixture_id = $1`, [MATCH]);
    }
  });

  it('says when an answer last carried the players’ figures, not when one last moved (T-2094)', async () => {
    const stamp = async () =>
      ((await get(MATCH)).json() as MatchCentre).player_statistics.last_updated_at;
    const changed = await stamp();
    const later = new Date(Date.parse(changed!) + 60_000).toISOString();
    try {
      // The teams' answer is not theirs.
      await pool.query(`INSERT INTO fixture_stat_check (fixture_id, checked_at) VALUES ($1, $2)`, [
        MATCH,
        later,
      ]);
      expect(await stamp()).toBe(changed);
      await pool.query(
        `INSERT INTO fixture_player_stat_check (fixture_id, checked_at) VALUES ($1, $2)`,
        [MATCH, later],
      );
      expect(await stamp()).toBe(later);
    } finally {
      await pool.query(`DELETE FROM fixture_stat_check WHERE fixture_id = $1`, [MATCH]);
      await pool.query(`DELETE FROM fixture_player_stat_check WHERE fixture_id = $1`, [MATCH]);
    }
  });

  /**
   * A season backfill writes finished matches with nothing after the whistle,
   * and the post-match job asks about each of them in turn (T-102). Until it
   * has, an empty module is late, not the provider declining; once it has, an
   * empty module is the provider's answer.
   */
  it('says a finished match still waiting for its detail is delayed, not unsupplied', async () => {
    const waiting = EARLIER[0];
    const before = (await get(waiting)).json() as MatchCentre;
    expect(before.timeline.coverage).toBe('delayed');
    expect(before.statistics.coverage).toBe('delayed');
    expect(before.lineups.coverage).toBe('delayed');
    expect(before.player_statistics.coverage).toBe('delayed');
    expect(before.statistics.data).toBeNull();

    await pool.query(
      `INSERT INTO fixture_detail_fetch (fixture_id, provider) VALUES ($1, 'api_football')`,
      [waiting],
    );
    const after = (await get(waiting)).json() as MatchCentre;
    expect(after.timeline.coverage).toBe('not_supplied');
    expect(after.statistics.coverage).toBe('not_supplied');
    expect(after.lineups.coverage).toBe('not_supplied');
    expect(after.player_statistics.coverage).toBe('not_supplied');
  });

  /** T-101: each player's numbers, home first, with nothing invented for what was not sent. */
  it('serves each player’s numbers by side, and leaves what was not supplied out', async () => {
    const { player_statistics } = (await get(MATCH)).json() as MatchCentre;
    expect(player_statistics.coverage).toBe('limited');
    expect(player_statistics.data).toEqual([
      {
        id: SALAH,
        name: 'Mohamed Salah',
        side: 'home',
        stats: { minutes: 90, rating: 7.8, goals: 1 },
      },
      { id: BRUNO, name: 'Bruno Fernandes', side: 'away', stats: { minutes: 90, rating: 6.9 } },
    ]);
  });

  /** T-1432: expected goals from their own source, apart from the provider's numbers, never zeros. */
  it('serves per-player expected goals labelled with their source, apart from the player numbers', async () => {
    const before = ((await get(MATCH)).json() as MatchCentre).player_expected_goals;
    // The competition is not mapped to the source: nothing owed, nothing shown.
    expect(before).toEqual({
      source: 'highlightly',
      unplaced: 0,
      coverage: 'not_supplied',
      last_updated_at: null,
      data: null,
    });
    const { rows } = await pool.query<{ id: string; side: string }>(
      `SELECT id, side FROM fixture_participant WHERE fixture_id = $1`,
      [MATCH],
    );
    const home = rows.find((r) => r.side === 'home')!.id;
    const away = rows.find((r) => r.side === 'away')!.id;
    await pool.query(
      `INSERT INTO fixture_box_score (fixture_id, source, fetched_at, players, unresolved)
       VALUES ($1, 'highlightly', TIMESTAMPTZ '2086-03-16 08:00:00+00', 30, 0)`,
      [MATCH],
    );
    // Answered without a figure: said as such, never a table of zeros.
    expect(((await get(MATCH)).json() as MatchCentre).player_expected_goals).toMatchObject({
      coverage: 'not_supplied',
      last_updated_at: '2086-03-16T08:00:00.000Z',
      data: null,
    });
    await pool.query(
      `INSERT INTO fixture_player_expected (participant_id, person_id, source, metric, value) VALUES
         ($1, $3, 'highlightly', 'xg', 0.38), ($1, $3, 'highlightly', 'xa', 0.12),
         ($2, $4, 'highlightly', 'xa', 0.05)`,
      [home, away, SALAH, BRUNO],
    );
    await pool.query(`UPDATE fixture_box_score SET unresolved = 2 WHERE fixture_id = $1`, [MATCH]);
    const centre = (await get(MATCH)).json() as MatchCentre;
    expect(centre.player_expected_goals).toEqual({
      source: 'highlightly',
      unplaced: 2,
      coverage: 'limited',
      last_updated_at: '2086-03-16T08:00:00.000Z',
      data: [
        { id: SALAH, name: 'Mohamed Salah', side: 'home', figures: { xg: 0.38, xa: 0.12 } },
        { id: BRUNO, name: 'Bruno Fernandes', side: 'away', figures: { xa: 0.05 } },
      ],
    });
    // Never blended into the provider's own numbers.
    expect(centre.player_statistics.data?.[0]?.stats).toEqual({
      minutes: 90,
      rating: 7.8,
      goals: 1,
    });
  });

  /**
   * T-103: never asked is `not_supplied`; asked is answered -- a list of who
   * will miss the match, or an empty one, dated by the ask.
   */
  it('says who will miss a match once the provider has been asked, and says nobody when that is the answer', async () => {
    const never = (await get(MATCH)).json() as MatchCentre;
    expect(never.availability).toEqual({
      coverage: 'not_supplied',
      last_updated_at: null,
      data: null,
      gap: 'not_asked',
    });

    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture_participant WHERE fixture_id = $1 AND side = 'home'`,
      [MATCH],
    );
    await pool.query(
      `INSERT INTO fixture_absence (fixture_id, participant_id, person_id, status, kind, reason)
       VALUES ($1, $2, $3, 'doubtful', 'injury', 'Knock'),
              -- T-2015 (D-485): Salah starts this match, so the pre-match "Out"
              -- the line-up has overtaken is not shown; the row stays stored.
              ($1, $2, $4, 'out', 'injury', 'Back Injury')`,
      [MATCH, rows[0]?.id, VAN_DIJK, SALAH],
    );
    await pool.query(
      `INSERT INTO fixture_availability_fetch (fixture_id, provider)
       VALUES ($1, 'api_football'), ($2, 'api_football')`,
      [MATCH, EARLIER[1]],
    );
    const asked = (await get(MATCH)).json() as MatchCentre;
    expect(asked.availability.coverage).toBe('available');
    expect(asked.availability.last_updated_at).not.toBeNull();
    expect(asked.availability.data).toMatchObject([
      // The provider's words, and ours for a page in any language (T-1601).
      {
        id: VAN_DIJK,
        side: 'home',
        status: 'doubtful',
        kind: 'injury',
        reason: 'Knock',
        reason_code: 'knock',
      },
    ]);
    const stored = await pool.query(
      `SELECT 1 FROM fixture_absence WHERE fixture_id = $1 AND person_id = $2`,
      [MATCH, SALAH],
    );
    expect(stored.rowCount).toBe(1);

    const nobody = (await get(EARLIER[1])).json() as MatchCentre;
    expect(nobody.availability.coverage).toBe('available');
    expect(nobody.availability.data).toEqual([]);

    // T-1364: where the provider says it has no absences for the season, its
    // empty answer is not "nobody", while someone it did list still shows.
    await pool.query(
      `INSERT INTO season_feed_coverage (season_id, provider, absences, answered_at)
       VALUES ($1, 'api_football', false, now())`,
      [PL_2024],
    );
    try {
      const uncovered = (await get(EARLIER[1])).json() as MatchCentre;
      expect(uncovered.availability).toEqual({
        coverage: 'not_supplied',
        last_updated_at: null,
        data: null,
        gap: 'not_covered',
      });
      const listed = (await get(MATCH)).json() as MatchCentre;
      expect(listed.availability.coverage).toBe('available');
    } finally {
      await pool.query(
        `DELETE FROM season_feed_coverage WHERE season_id = $1 AND provider = 'api_football'`,
        [PL_2024],
      );
    }
  });

  it('serves both line-ups with captains, and the season coverage per module', async () => {
    const body = (await get(MATCH)).json() as MatchCentre;
    expect(body.lineups.coverage).toBe('limited');
    expect(body.lineups.data?.home).toEqual([
      {
        id: SALAH,
        name: 'Mohamed Salah',
        role: 'starter',
        shirt_number: 11,
        position: 'forward',
        is_captain: true,
        // Stored without a place: said so, never guessed (T-1397).
        grid: null,
        // No photo stored for him: said so, never left out (T-1320).
        photo: { coverage: 'not_supplied', url: null },
      },
    ]);
    expect(body.lineups.data?.away[0]?.name).toBe('Bruno Fernandes');
    // A place is our pair, row from the goalkeeper and column across (T-1397, D-212).
    expect(body.lineups.data?.away[0]?.grid).toEqual({ row: 4, col: 2 });
    expect(body.coverage).toEqual({
      scores: 'limited',
      incidents: 'not_supplied',
      lineups: 'not_supplied',
      statistics: 'not_supplied',
      standings: 'not_supplied',
      availability: 'not_supplied',
      advanced_statistics: 'not_supplied',
    });
    expect(body.lineups.data?.unidentified).toEqual({ home: [], away: [] });
  });

  // T-2015 (D-485): a place the feed names but nobody has identified is
  // served by the provider's name alone, beside its side, never as a player.
  it('serves a place not yet identified by its name only, on its side', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture_participant WHERE fixture_id = $1 AND side = 'away'`,
      [MATCH],
    );
    const away = rows[0]?.id;
    await pool.query(
      `INSERT INTO lineup_unidentified (participant_id, provider, external_id, name, role,
                                        shirt_number, position)
       VALUES ($1, 'api_football', 'T2015-9', 'Dani Martínez', 'starter', 9, 'forward')`,
      [away],
    );
    try {
      const body = (await get(MATCH)).json() as MatchCentre;
      expect(body.lineups.data?.unidentified).toEqual({
        home: [],
        away: [{ name: 'Dani Martínez', role: 'starter', shirt_number: 9, position: 'forward' }],
      });
      // Nothing that identifies him reaches the page: no id, no provider id.
      expect(JSON.stringify(body)).not.toContain('T2015-9');
      expect(body.lineups.data?.away.map((p) => p.name)).toEqual(['Bruno Fernandes']);
    } finally {
      await pool.query(`DELETE FROM lineup_unidentified WHERE participant_id = $1`, [away]);
    }
  });

  it('refuses a place that is not one: below 1, or half a place (T-1397)', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture_participant WHERE fixture_id = $1 AND side = 'home'`,
      [MATCH],
    );
    const home = rows[0]?.id;
    for (const [row, col] of [
      [0, 1],
      [1, 0],
      [2, null],
      [null, 3],
    ]) {
      await expect(
        pool.query(
          `UPDATE lineup SET grid_row = $3, grid_col = $4 WHERE participant_id = $1 AND person_id = $2`,
          [home, SALAH, row, col],
        ),
      ).rejects.toThrow(/lineup_grid_/);
    }
  });

  it('derives recent form and head-to-head from our own results, newest first', async () => {
    const { form, head_to_head } = (await get(MATCH)).json() as MatchCentre;
    // Real Madrid before this match: W 2-0 v PER (home), W 2-1 at PER after extra time (1-1 at
    // ninety: the result after extra time counts, T-1664), L 0-3 v LIV (home): three of five → limited.
    expect(form.home.coverage).toBe('limited');
    expect(
      form.home.data?.map((f) => [f.result, f.home, f.opponent.name, f.goals_for, f.goals_against]),
    ).toEqual([
      ['W', true, 'Persepolis', 2, 0],
      ['W', false, 'Persepolis', 2, 1],
      ['L', true, 'Liverpool', 0, 3],
    ]);
    expect(form.away.data?.map((f) => [f.result, f.opponent.name])).toEqual([
      ['L', 'Real Madrid'],
      ['L', 'Real Madrid'],
      ['W', 'Liverpool'],
    ]);
    expect(head_to_head.coverage).toBe('limited');
    expect(
      head_to_head.data?.map((m) => [m.home.name, m.full_time.home, m.full_time.away, m.away.name]),
    ).toEqual([
      ['Real Madrid', 2, 0, 'Persepolis'],
      ['Persepolis', 1, 2, 'Real Madrid'],
    ]);
    expect(head_to_head.last_updated_at).toBe('2086-03-08T15:00:00.000Z');
  });

  it('withholds stored scores that contradict each other and says the score is limited (T-1819, D-414)', async () => {
    // "2–0 · 90′ 4–0": after play 2-0, after ninety 4-0, an extra-time line;
    // four goals recorded. Later than MATCH, so no form or meeting above moves.
    const conflicted = randomUUID();
    await pool.query(
      `INSERT INTO fixture (id, season_id, round, kickoff_at, status) VALUES
         ($1, $2, 'Matchweek 31', TIMESTAMPTZ '2086-04-05 15:00:00+00', 'finished')`,
      [conflicted, PL_2024],
    );
    try {
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES
           ($1, $2, 'home'), ($1, $3, 'away')`,
        [conflicted, REAL_MADRID, LIVERPOOL],
      );
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES
           ($1, 'half_time', 1, 0), ($1, 'full_time', 4, 0), ($1, 'extra_time', 0, 0),
           ($1, 'current', 2, 0)`,
        [conflicted],
      );
      const response = await get(conflicted);
      expect(response.statusCode).toBe(200);
      const centre = response.json() as MatchCentre;
      expect(centre.fixture.scores).toMatchObject({
        current: null,
        full_time: null,
        extra_time: null,
        half_time: { home: 1, away: 0 },
      });
      expect(centre.fixture.score_conflict).toEqual({
        coverage: 'limited',
        reasons: ['ninety_exceeds_final', 'extra_time_sum'],
      });
      expect(centre.fixture.score_dispute).toBeNull();
      expect(centre.coverage.scores).toBe('limited');
      // The agreed match beside it keeps its numbers and no conflict.
      const agreed = (await get(MATCH)).json() as MatchCentre;
      expect(agreed.fixture.score_conflict).toBeNull();
      expect(agreed.fixture.scores.current).toEqual({ home: 2, away: 1 });
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [conflicted]);
    }
  });

  it('says a match back on the calendar after play was ever in play, and a fresh one not (T-2043)', async () => {
    // Rayo v Athletic's shape: stopped in play, then scheduled again with a
    // later kick-off. The page locks picks on `ever_in_play` (D-493).
    const resumed = randomUUID();
    await pool.query(
      `INSERT INTO fixture (id, season_id, round, kickoff_at, status) VALUES
         ($1, $2, 'Matchweek 32', TIMESTAMPTZ '2086-04-12 15:00:00+00', 'scheduled')`,
      [resumed, PL_2024],
    );
    try {
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES
           ($1, $2, 'home'), ($1, $3, 'away')`,
        [resumed, REAL_MADRID, LIVERPOOL],
      );
      const header = async () => ((await get(resumed)).json() as MatchCentre).fixture;
      expect((await header()).ever_in_play).toBe(false);
      await pool.query(`UPDATE fixture SET status = 'suspended' WHERE id = $1`, [resumed]);
      await pool.query(
        `UPDATE fixture SET status = 'scheduled', kickoff_at = TIMESTAMPTZ '2086-04-19 15:00:00+00'
          WHERE id = $1`,
        [resumed],
      );
      const back = await header();
      expect(back.status).toBe('scheduled');
      expect(back.ever_in_play).toBe(true);
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [resumed]);
    }
  });

  it("says whose link the match's stage is, and keeps the feed's round as data (T-2191, D-480)", async () => {
    const stage = randomUUID();
    const linked = randomUUID();
    const fed = randomUUID();
    // A sort order no seed or other suite uses in this season.
    const order = 32000 + Math.floor(Math.random() * 700);
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES
         ($1, $2, 'Second Round Proper', 'knockout', $3)`,
      [stage, PL_2024, order],
    );
    try {
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, stage_source, round, kickoff_at, status) VALUES
           ($1, $3, $4, 'editor', 'Round of 128', TIMESTAMPTZ '2086-12-06 15:00:00+00', 'scheduled'),
           ($2, $3, $4, 'provider', 'Round of 128', TIMESTAMPTZ '2086-12-06 17:30:00+00', 'scheduled')`,
        [linked, fed, PL_2024, stage],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES
           ($1, $3, 'home'), ($1, $4, 'away'), ($2, $4, 'home'), ($2, $3, 'away')`,
        [linked, fed, REAL_MADRID, LIVERPOOL],
      );
      const header = async (id: string) => ((await get(id)).json() as MatchCentre).fixture;
      const editor = await header(linked);
      expect(editor.stage).toEqual({
        id: stage,
        name: 'Second Round Proper',
        kind: 'knockout',
        source: 'editor',
      });
      expect(editor.round).toBe('Round of 128');
      expect((await header(fed)).stage?.source).toBe('provider');
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [[linked, fed]]);
      await pool.query(`DELETE FROM stage WHERE id = $1`, [stage]);
    }
  });
});
