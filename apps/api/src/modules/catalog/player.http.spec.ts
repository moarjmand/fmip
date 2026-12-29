import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { PlayerPage } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { PostgresStandingsStore } from '../standings/internal/standings-store';
import { CatalogModule } from './catalog.module';

// The player page against the real schema: a player with a closed spell and
// an open one, named in two line-ups (a start and a bench appearance that
// became a substitution), with a goal, an assist received and a yellow card.
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const COMPETITION = randomUUID();
const SEASON = randomUUID();
const STAGE = randomUUID();
const TEAMS = { alpha: randomUUID(), beta: randomUUID() };
const PLAYER = randomUUID();
const PROVIDER = randomUUID();
const BYSTANDER = randomUUID();
const TIMED = randomUUID();
const MOVER = randomUUID();
const CAPPED = randomUUID();
const ENGLAND_TEAM = '00000000-0000-4000-8000-000000000606';
const IRAN_TEAM = '00000000-0000-4000-8000-000000000607';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('player page', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  const fixtures: string[] = [];

  async function fixture(
    kickoff: string,
    score: [number, number],
  ): Promise<{ id: string; alpha: string; beta: string }> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
       VALUES ($1, $2, $3, $4::timestamptz, 'finished')`,
      [id, SEASON, STAGE, kickoff],
    );
    const participants = await pool.query<{ id: string; side: 'home' | 'away' }>(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
      [id, TEAMS.alpha, TEAMS.beta],
    );
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', $2, $3)`,
      [id, score[0], score[1]],
    );
    return {
      id,
      alpha: participants.rows.find((p) => p.side === 'home')!.id,
      beta: participants.rows.find((p) => p.side === 'away')!.id,
    };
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
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2025/26', DATE '2025-08-01', DATE '2026-05-31', true)`,
      [SEASON, COMPETITION],
    );
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES ($1, $2, 'Regular season', 'league', 1)`,
      [STAGE, SEASON],
    );
    await pool.query(
      `INSERT INTO team (id, name, short_name, kind, gender) VALUES
         ($1, $3, 'ALP', 'club', 'men'), ($2, $4, 'BET', 'club', 'men')`,
      [TEAMS.alpha, TEAMS.beta, `Test Alpha ${RUN}`, `Test Beta ${RUN}`],
    );
    await pool.query(
      `INSERT INTO person (id, full_name, known_as, date_of_birth, nationality_id, height_cm, preferred_foot) VALUES
         ($1, 'Test Player ${RUN}', 'Player', DATE '2000-02-29', $4, 181, 'left'),
         ($2, 'Test Provider ${RUN}', NULL, NULL, NULL, NULL, NULL),
         ($3, 'Test Bystander ${RUN}', NULL, NULL, NULL, NULL, NULL),
         ($5, 'Test Timed ${RUN}', NULL, NULL, NULL, NULL, NULL)`,
      [PLAYER, PROVIDER, BYSTANDER, ENGLAND, TIMED],
    );
    await pool.query(
      `INSERT INTO player_spell (person_id, team_id, start_date, end_date, shirt_number, position, on_loan) VALUES
         ($1, $2, DATE '2022-07-01', DATE '2025-06-30', 14, 'midfielder', false),
         ($1, $3, DATE '2025-07-01', NULL, 8, 'midfielder', false),
         ($4, $3, DATE '2024-07-01', NULL, 7, 'forward', false)`,
      [PLAYER, TEAMS.beta, TEAMS.alpha, PROVIDER],
    );

    // Match one: the player starts for alpha, scores from the provider's assist, is booked.
    const one = await fixture('2025-09-01T15:00:00Z', [1, 0]);
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position) VALUES
         ($1, $2, 'starter', 8, 'midfielder'), ($1, $3, 'starter', 7, 'forward')`,
      [one.alpha, PLAYER, PROVIDER],
    );
    await pool.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, related_person_id, kind, minute, sequence) VALUES
         ($1, $2, $3, $4, 'goal', 30, 1),
         ($1, $2, $3, NULL, 'yellow_card', 70, 2)`,
      [one.id, one.alpha, PLAYER, PROVIDER],
    );
    // Match two: on the bench, brought on for the provider; no goals.
    const two = await fixture('2025-09-08T15:00:00Z', [0, 0]);
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position) VALUES
         ($1, $2, 'bench', 8, 'midfielder'), ($1, $3, 'starter', 7, 'forward')`,
      [two.alpha, PLAYER, PROVIDER],
    );
    await pool.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, related_person_id, kind, minute, sequence) VALUES
         ($1, $2, $3, $4, 'substitution', 60, 1)`,
      [two.id, two.alpha, PROVIDER, PLAYER],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM player_spell WHERE person_id = ANY($1::uuid[])`, [
      [PLAYER, PROVIDER],
    ]);
    await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [
      [PLAYER, PROVIDER, BYSTANDER, TIMED, MOVER, CAPPED],
    ]);
    await pool.query(`DELETE FROM stage WHERE id = $1`, [STAGE]);
    await pool.query(`DELETE FROM season WHERE id = $1`, [SEASON]);
    await pool.query(`DELETE FROM competition WHERE id = $1`, [COMPETITION]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [Object.values(TEAMS)]);
    await pool.end();
    await app.close();
  });

  it('shows identity, the current spell and the career, newest first', async () => {
    const response = await app.inject({ method: 'GET', url: `/players/${PLAYER}` });
    expect(response.statusCode).toBe(200);
    const page = response.json() as PlayerPage;
    expect(page.person).toEqual({
      id: PLAYER,
      full_name: `Test Player ${RUN}`,
      known_as: 'Player',
      localised_name: null,
      date_of_birth: '2000-02-29',
      // No flag stored for the country either (T-1611): said so the same way.
      nationality: {
        id: ENGLAND,
        name: 'England',
        code: 'ENG',
        flag: { coverage: 'not_supplied', url: null },
      },
      height_cm: 181,
      preferred_foot: 'left',
      // No photo stored: said so, never left out (T-1320).
      photo: { coverage: 'not_supplied', url: null },
    });
    expect(page.current_spell).toMatchObject({
      team: { id: TEAMS.alpha, short_name: 'ALP' },
      shirt_number: 8,
      position: 'midfielder',
      end_date: null,
    });
    expect(page.spells.map((s) => [s.team.id, s.start_date, s.end_date])).toEqual([
      [TEAMS.alpha, '2025-07-01', null],
      [TEAMS.beta, '2022-07-01', '2025-06-30'],
    ]);
  });

  it('builds the record and the match log from line-ups and incidents', async () => {
    const page = (
      await app.inject({ method: 'GET', url: `/players/${PLAYER}` })
    ).json() as PlayerPage;
    expect(page.record.coverage).toBe('available');
    // The open spell names the position (T-1603).
    expect(page.position).toMatchObject({
      coverage: 'available',
      data: { value: 'midfielder', basis: 'spell' },
    });
    expect(page.record.data).toEqual([
      {
        season: { id: SEASON, label: '2025/26' },
        // Our catalogue's kind and scope, the comparison's order (T-1857, D-379).
        competition: {
          id: COMPETITION,
          name: `Test League ${RUN}`,
          short_name: 'TL',
          kind: 'league',
          scope: 'domestic',
        },
        // The club's crest from our own origin, or said not supplied (T-1617).
        team: {
          id: TEAMS.alpha,
          name: `Test Alpha ${RUN}`,
          crest: { coverage: 'not_supplied', url: null },
        },
        starts: 1,
        sub_appearances: 1,
        goals: 1,
        assists: 0,
        yellow_cards: 1,
        red_cards: 0,
        // Two matches played, and the feed sent minutes for neither (T-823).
        minutes: {
          coverage: 'not_supplied',
          total: null,
          matches: 2,
          matches_with_minutes: 0,
          supplied_minutes: 0,
        },
      },
    ]);
    expect(page.recent_matches.coverage).toBe('available');
    const matches = page.recent_matches.data!;
    expect(matches.map((m) => [m.role, m.came_on, m.goals, m.yellow_cards])).toEqual([
      ['bench', true, 0, 0],
      ['starter', false, 1, 1],
    ]);
    expect(matches[1]!.fixture).toMatchObject({
      score: { home: 1, away: 0 },
      competition: { id: COMPETITION },
      season: { label: '2025/26' },
    });
    expect(matches[0]!.team).toEqual({ id: TEAMS.alpha, name: `Test Alpha ${RUN}` });
    expect(page.last_updated_at).not.toBeNull();

    // The assist provider: two starts, one assist, no goals.
    const provider = (
      await app.inject({ method: 'GET', url: `/players/${PROVIDER}` })
    ).json() as PlayerPage;
    expect(provider.record.data![0]).toMatchObject({ starts: 2, goals: 0, assists: 1 });
  });

  it('counts no assist for a goal the feed gives him twice (T-2435)', async () => {
    const match = await fixture('2025-09-20T15:00:00Z', [1, 0]);
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position)
       VALUES ($1, $2, 'starter', 7, 'forward')`,
      [match.alpha, PROVIDER],
    );
    await pool.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, related_person_id, kind, minute, sequence)
       VALUES ($1, $2, $3, $3, 'goal', 12, 1)`,
      [match.id, match.alpha, PROVIDER],
    );
    const page = (
      await app.inject({ method: 'GET', url: `/players/${PROVIDER}` })
    ).json() as PlayerPage;
    // One goal, and still only the assist of match one.
    expect(page.record.data![0]).toMatchObject({ starts: 3, goals: 1, assists: 1 });
    expect(page.recent_matches.data!.map((m) => [m.goals, m.assists])).toEqual([
      [1, 0],
      [0, 0],
      [0, 1],
    ]);
    const season = await pool.query<{ season_id: string }>(
      `SELECT season_id FROM fixture WHERE id = $1`,
      [match.id],
    );
    const boards = await new PostgresStandingsStore(pool).assisters(season.rows[0]!.season_id);
    expect(boards.rows.map((r) => [r.person.id, r.assists])).toEqual([[PROVIDER, 1]]);
    expect([boards.goals, boards.assisted]).toEqual([2, 1]);
    await pool.query(`DELETE FROM fixture WHERE id = $1`, [match.id]);
  });

  it('counts a match only its events prove, apart from the line-ups (T-2220, D-537)', async () => {
    // Three matches with no line-up: a goal and coming on prove he played, a card does not.
    const [goal, on, card] = [
      await fixture('2025-10-01T15:00:00Z', [1, 0]),
      await fixture('2025-10-08T15:00:00Z', [0, 0]),
      await fixture('2025-10-15T15:00:00Z', [0, 0]),
    ];
    try {
      await pool.query(
        `INSERT INTO incident (fixture_id, participant_id, person_id, related_person_id, kind, minute, sequence) VALUES
           ($1, $2, $7, NULL, 'goal', 10, 1), ($1, $2, $7, NULL, 'yellow_card', 20, 2),
           ($3, $4, $8, $7, 'substitution', 60, 1),
           ($5, $6, $7, NULL, 'yellow_card', 80, 1)`,
        [goal!.id, goal!.alpha, on!.id, on!.alpha, card!.id, card!.alpha, BYSTANDER, PROVIDER],
      );
      const page = (
        await app.inject({ method: 'GET', url: `/players/${BYSTANDER}` })
      ).json() as PlayerPage;
      expect(page.record.data).toHaveLength(1);
      expect(page.record.data![0]).toMatchObject({
        starts: 0,
        sub_appearances: 0,
        events_only: 2,
        goals: 1,
        yellow_cards: 1,
        minutes: { coverage: 'not_supplied', total: null, matches: 2, matches_with_minutes: 0 },
      });
      expect(page.record.coverage).toBe('limited');
    } finally {
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [
        [goal!.id, on!.id, card!.id],
      ]);
    }
  });

  it('is honest about a person with no line-ups, and answers 404 for an unknown id', async () => {
    const page = (
      await app.inject({ method: 'GET', url: `/players/${BYSTANDER}` })
    ).json() as PlayerPage;
    expect(page.current_spell).toBeNull();
    expect(page.spells).toEqual([]);
    expect(page.club).toEqual({ coverage: 'not_supplied', last_updated_at: null, data: null });
    expect(page.national_team).toBeNull();
    expect(page.record).toEqual({ coverage: 'not_supplied', last_updated_at: null, data: null });
    expect(page.recent_matches.coverage).toBe('not_supplied');
    expect(page.last_updated_at).toBeNull();

    expect((await app.inject({ method: 'GET', url: `/players/${randomUUID()}` })).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'GET', url: `/players/nobody` })).statusCode).toBe(404);
  });

  it('logs a match with the score after extra time, and the shoot-out beside it (T-822)', async () => {
    // A cup-style tie in this season: 1-1 at ninety, 2-1 to alpha after extra time.
    const aet = await fixture('2025-10-01T19:00:00Z', [1, 1]);
    // And one level after extra time, 2-2, beta winning the shoot-out 4-3.
    const pens = await fixture('2025-10-08T19:00:00Z', [1, 1]);
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES
         ($1, 'extra_time', 1, 0), ($1, 'current', 2, 1),
         ($2, 'extra_time', 1, 1), ($2, 'current', 2, 2), ($2, 'penalties', 3, 4)`,
      [aet.id, pens.id],
    );
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position) VALUES
         ($1, $3, 'starter', 8, 'midfielder'), ($2, $3, 'starter', 8, 'midfielder')`,
      [aet.alpha, pens.alpha, PLAYER],
    );

    const page = (
      await app.inject({ method: 'GET', url: `/players/${PLAYER}` })
    ).json() as PlayerPage;
    const log = page.recent_matches.data!.map((m) => [
      m.fixture.id,
      m.fixture.score,
      m.fixture.after_extra_time,
      m.fixture.penalties,
    ]);
    // Newest first; the ninety-minute 1-1 never reaches the log.
    expect(log.slice(0, 2)).toEqual([
      [pens.id, { home: 2, away: 2 }, true, { home: 3, away: 4 }],
      [aet.id, { home: 2, away: 1 }, true, null],
    ]);
    // A league match without extra time says so.
    expect(page.recent_matches.data![2]!.fixture).toMatchObject({
      after_extra_time: false,
      penalties: null,
    });
  });

  it('carries minutes whole only when every match played has them (T-823)', async () => {
    const minutes = async (participant: string, value: number) =>
      pool.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value)
         VALUES ($1, $2, 'minutes', $3)`,
        [participant, TIMED, value],
      );
    const lineup = async (participant: string, role: 'starter' | 'bench') =>
      pool.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position)
         VALUES ($1, $2, $3, 20, 'defender')`,
        [participant, TIMED, role],
      );
    const record = async () =>
      ((await app.inject({ method: 'GET', url: `/players/${TIMED}` })).json() as PlayerPage).record
        .data![0]!.minutes;

    // A start with 90, on from the bench with 25, and an unused substitute:
    // two matches played, both with minutes.
    const start = await fixture('2025-11-01T15:00:00Z', [0, 0]);
    await lineup(start.alpha, 'starter');
    await minutes(start.alpha, 90);
    const sub = await fixture('2025-11-08T15:00:00Z', [0, 0]);
    await lineup(sub.alpha, 'bench');
    await pool.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, related_person_id, kind, minute, sequence)
       VALUES ($1, $2, $3, $4, 'substitution', 65, 1)`,
      [sub.id, sub.alpha, PROVIDER, TIMED],
    );
    await minutes(sub.alpha, 25);
    const unused = await fixture('2025-11-15T15:00:00Z', [0, 0]);
    await lineup(unused.alpha, 'bench');
    // No spell and no squad listing: the line-ups say defender, as played (T-1603).
    expect(
      ((await app.inject({ method: 'GET', url: `/players/${TIMED}` })).json() as PlayerPage)
        .position,
    ).toMatchObject({ coverage: 'limited', data: { value: 'defender', basis: 'lineup' } });
    expect(await record()).toEqual({
      coverage: 'available',
      total: 115,
      matches: 2,
      matches_with_minutes: 2,
      supplied_minutes: 115,
    });
    // A finished match with no event stored at all (the start): its goals
    // and cards are "at least", so the record is not whole (T-1579).
    expect(
      ((await app.inject({ method: 'GET', url: `/players/${TIMED}` })).json() as PlayerPage).record
        .coverage,
    ).toBe('limited');

    // Another start the feed sent no minutes for: the 115 is no longer the season.
    const silent = await fixture('2025-11-22T15:00:00Z', [0, 0]);
    await lineup(silent.alpha, 'starter');
    expect(await record()).toEqual({
      coverage: 'limited',
      total: null,
      matches: 3,
      matches_with_minutes: 2,
      supplied_minutes: 115,
    });
  });

  it("logs each match's expected goals from their own source, null where it has none (T-1432)", async () => {
    const log = async () =>
      ((await app.inject({ method: 'GET', url: `/players/${PLAYER}` })).json() as PlayerPage)
        .recent_matches.data!;
    expect((await log()).every((m) => m.expected_goals === null)).toBe(true);
    const { rows } = await pool.query<{ participant_id: string }>(
      `SELECT l.participant_id FROM lineup l
         JOIN fixture_participant p ON p.id = l.participant_id
         JOIN fixture f ON f.id = p.fixture_id
        WHERE l.person_id = $1 ORDER BY f.kickoff_at DESC LIMIT 1`,
      [PLAYER],
    );
    await pool.query(
      `INSERT INTO fixture_player_expected (participant_id, person_id, source, metric, value)
       VALUES ($1, $2, 'highlightly', 'xg', 0.38), ($1, $2, 'highlightly', 'xgot', 0.21)`,
      [rows[0]!.participant_id, PLAYER],
    );
    const [newest, ...older] = await log();
    expect(newest!.expected_goals).toEqual({
      source: 'highlightly',
      figures: { xg: 0.38, xgot: 0.21 },
    });
    expect(older.length).toBeGreaterThan(0);
    expect(older.every((m) => m.expected_goals === null)).toBe(true);
  });

  it('names the club by the newest record of one, and the national team apart (T-1629)', async () => {
    await pool.query(
      `INSERT INTO person (id, full_name) VALUES ($1, 'Test Mover ${RUN}'), ($2, 'Test Capped ${RUN}')`,
      [MOVER, CAPPED],
    );
    // The mover's last line-up was for alpha; beta's squad list, read since, names him.
    const club = await fixture('2025-10-15T19:00:00Z', [0, 0]);
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role) VALUES ($1, $2, 'starter')`,
      [club.alpha, MOVER],
    );
    await pool.query(
      `INSERT INTO team_squad_member (team_id, person_id, provider, listed_at)
       VALUES ($1, $2, 'api_football', timestamptz '2025-11-02T03:00:00Z')`,
      [TEAMS.beta, MOVER],
    );
    // Both were then named for England: a national team, never their club.
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       VALUES ($1, $2, timestamptz '2025-11-14T19:45:00Z', 'finished')`,
      [id, SEASON],
    );
    await pool.query(
      `WITH side AS (
         INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side)
       INSERT INTO lineup (participant_id, person_id, role)
       SELECT side.id, p.id, 'starter' FROM side, unnest($4::uuid[]) AS p(id) WHERE side.side = 'home'`,
      [id, ENGLAND_TEAM, IRAN_TEAM, [MOVER, CAPPED]],
    );
    const page = async (person: string) =>
      (await app.inject({ method: 'GET', url: `/players/${person}` })).json() as PlayerPage;

    const mover = await page(MOVER);
    expect(mover.club).toEqual({
      coverage: 'available',
      last_updated_at: '2025-11-02T03:00:00.000Z',
      data: {
        team: {
          id: TEAMS.beta,
          name: `Test Beta ${RUN}`,
          short_name: 'BET',
          colour: null,
          crest: { coverage: 'not_supplied', url: null },
        },
        basis: 'squad',
        since: '2025-11-02',
        on_loan: false,
      },
    });
    expect(mover.national_team).toEqual({
      team: {
        id: ENGLAND_TEAM,
        name: 'England',
        short_name: null,
        crest: { coverage: 'not_supplied', url: null },
      },
      last_lineup: '2025-11-14',
    });

    // Only a national team's line-up: no club to name, and the national team.
    const capped = await page(CAPPED);
    expect(capped.club).toEqual({ coverage: 'not_supplied', last_updated_at: null, data: null });
    expect(capped.national_team?.team.id).toBe(ENGLAND_TEAM);

    // An open spell is the club.
    expect((await page(PLAYER)).club?.data).toMatchObject({
      team: { id: TEAMS.alpha },
      basis: 'spell',
      since: '2025-07-01',
    });
  });
});
