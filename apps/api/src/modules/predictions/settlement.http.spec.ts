import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  FixtureSettlementsResponse,
  PredictionResponse,
  SettlementRunResponse,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { PostgresSettlementStore } from './internal/settlement-store';
import { PredictionsModule } from './predictions.module';
import { SettlementService } from './settlement.service';
import { withTriggersOff } from '../../testing/cleanup';
import { insertRobot } from '../../testing/robot';

// Settlement is decided by rows in the database and must be safe to re-run:
// these tests run only against the real schema (CI has it).
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
// Two clubs that exist only for this run: nothing else can add results to them.
const HOME_TEAM = randomUUID();
const AWAY_TEAM = randomUUID();
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const match = /^fmip_session=([^;]*)/.exec(header ?? '');
  return match?.[1] ?? '';
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('settlement', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  const users: { id: string; cookie: string }[] = [];
  let admin = '';
  const fixtures: string[] = [];
  let robot = '';

  const put = (fixtureId: string, cookie: string, payload: unknown) =>
    app.inject({
      method: 'PUT',
      url: `/fixtures/${fixtureId}/prediction`,
      payload: payload as Record<string, unknown>,
      headers: { cookie: `fmip_session=${cookie}` },
    });
  const settle = (fixtureId: string, cookie?: string) =>
    app.inject({
      method: 'POST',
      url: `/fixtures/${fixtureId}/settle`,
      headers: cookie === undefined ? {} : { cookie: `fmip_session=${cookie}` },
    });
  const own = (fixtureId: string, cookie: string) =>
    app.inject({
      method: 'GET',
      url: `/fixtures/${fixtureId}/prediction`,
      headers: { cookie: `fmip_session=${cookie}` },
    });

  /** A two throwaway clubs fixture; predictions are placed while it is open, then it is moved into the past. */
  async function openFixture(): Promise<string> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status) VALUES ($1, $2, now() + interval '1 hour', 'scheduled')`,
      [id, PL_2025],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, HOME_TEAM, AWAY_TEAM],
    );
    return id;
  }

  /**
   * The match happened: kick-off now (after every version this spec wrote,
   * which settlement requires of a match never in play: T-2026, D-493),
   * status set, optional full-time score.
   */
  async function finish(
    id: string,
    status: string,
    score: { home: number; away: number } | null,
  ): Promise<void> {
    await pool.query(`UPDATE fixture SET kickoff_at = now(), status = $2 WHERE id = $1`, [
      id,
      status,
    ]);
    if (score !== null) {
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', $2, $3)
           ON CONFLICT (fixture_id, kind) DO UPDATE SET home = EXCLUDED.home, away = EXCLUDED.away`,
        [id, score.home, score.away],
      );
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, PredictionsModule],
    })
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
      `INSERT INTO team (id, name, kind, gender) VALUES ($1, $3, 'club', 'men'), ($2, $4, 'club', 'men')`,
      [HOME_TEAM, AWAY_TEAM, `Test Home ${RUN}`, `Test Away ${RUN}`],
    );

    for (const suffix of ['a', 'b', 'c']) {
      const registered = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          username: `st_${RUN}${suffix}`,
          display_name: 'Settlement Tester',
          email: `st_${RUN}${suffix}@example.test`,
          password: 'correct horse battery staple',
          country_id: ENGLAND,
          preferred_language: 'en',
          timezone: 'Europe/London',
          accept_rules: true,
        },
      });
      const id = (registered.json() as { user: { id: string } }).user.id;
      users.push({ id, cookie: cookieValue(registered.headers['set-cookie']) });
      await pool.query(`UPDATE user_account SET email_verified_at = now() WHERE id = $1`, [id]);
    }
    admin = users[2]?.cookie ?? '';
    await pool.query(
      `INSERT INTO user_role (user_id, role, granted_by, reason) VALUES ($1, 'admin', $1, 'settlement test')`,
      [users[2]?.id],
    );
  });

  afterAll(async () => {
    // Five immutable tables, one block. The setting belongs to the session, not
    // to a table, so there is nothing to turn off and on again per table --
    // which is most of what this cleanup used to be.
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `DELETE FROM points_transaction WHERE user_id IN (SELECT id FROM user_account WHERE username LIKE $1)`,
        [`st_${RUN}%`],
      );
      await client.query(
        `DELETE FROM rating_snapshot WHERE user_id IN (SELECT id FROM user_account WHERE username LIKE $1)`,
        [`st_${RUN}%`],
      );
      await client.query(`DELETE FROM settlement WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
      await client.query(`DELETE FROM settlement_run WHERE fixture_id = ANY($1::uuid[])`, [
        fixtures,
      ]);
      await client.query(
        `DELETE FROM prediction_version WHERE prediction_id IN
           (SELECT id FROM user_prediction WHERE fixture_id = ANY($1::uuid[]))`,
        [fixtures],
      );
    });
    // Accounts after, with foreign-key triggers back on, so the cascade runs.
    await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`st_${RUN}%`]);
    if (robot !== '') await pool.query(`DELETE FROM user_account WHERE id = $1`, [robot]);
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[HOME_TEAM, AWAY_TEAM]]);
    await pool.end();
    await app.close();
  });

  it('is an operator action: guests and members are refused, a live match is not settleable', async () => {
    const id = await openFixture();
    expect((await settle(id)).statusCode).toBe(401);
    expect((await settle(id, users[0]?.cookie)).statusCode).toBe(403);
    const early = await settle(id, admin);
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({ error: 'conflict' });
    expect((await settle(randomUUID(), admin)).statusCode).toBe(404);
  });

  it('settles every prediction once against the full-time score, and a re-run changes nothing', async () => {
    const id = await openFixture();
    const [a, b] = users;
    expect(
      (await put(id, a!.cookie, { outcome: 'home', score: { home: 2, away: 1 }, confidence: 5 }))
        .statusCode,
    ).toBe(200);
    expect((await put(id, b!.cookie, { outcome: 'draw', confidence: 2 })).statusCode).toBe(200);
    // b changes their mind before kick-off: version 2 is what gets settled.
    expect(
      (await put(id, b!.cookie, { outcome: 'away', score: { home: 0, away: 1 }, confidence: 3 }))
        .statusCode,
    ).toBe(200);
    await finish(id, 'finished', { home: 2, away: 1 });

    const first = await settle(id, admin);
    expect(first.statusCode).toBe(200);
    expect(first.json() as SettlementRunResponse).toMatchObject({
      settled: 2,
      void: 0,
      unchanged: 0,
    });

    const again = await settle(id, admin);
    expect(again.json() as SettlementRunResponse).toMatchObject({
      settled: 0,
      void: 0,
      unchanged: 2,
    });
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM settlement WHERE fixture_id = $1`,
      [id],
    );
    expect(rows[0]?.n).toBe('2');

    const mine = (await own(id, a!.cookie)).json() as PredictionResponse;
    expect(mine.prediction.settlement).toMatchObject({
      status: 'settled',
      actual: { home: 2, away: 1 },
      outcome_correct: true,
      score_predicted: true,
      score_correct: true,
      confidence: 5,
      version_number: 1,
    });
    const theirs = (await own(id, b!.cookie)).json() as PredictionResponse;
    expect(theirs.prediction.settlement).toMatchObject({
      status: 'settled',
      outcome_correct: false,
      score_correct: false,
      version_number: 2,
    });

    const summary = (
      await app.inject({ method: 'GET', url: `/fixtures/${id}/settlements` })
    ).json() as FixtureSettlementsResponse;
    expect(summary).toMatchObject({
      fixture_status: 'finished',
      predictions: 2,
      settled: 2,
      void: 0,
      outcome_correct: 1,
      score_correct: 1,
    });
  });

  it('leaves a pick set aside when its match was turned round, whatever is played after', async () => {
    const id = await openFixture();
    const [a, b] = users;
    await put(id, a!.cookie, { outcome: 'home', confidence: 3 });
    // As `fixture-turn.mjs` writes it (T-2392).
    await pool.query(
      `WITH run AS (INSERT INTO settlement_run (fixture_id, voided) VALUES ($1, 1) RETURNING id)
       INSERT INTO settlement (run_id, prediction_id, version_id, fixture_id, status, void_reason,
                               score_predicted, confidence)
       SELECT run.id, p.id, v.id, $1, 'void', 'sides_turned', false, v.confidence
         FROM run, user_prediction p JOIN prediction_version v ON v.prediction_id = p.id
        WHERE p.fixture_id = $1`,
      [id],
    );
    // Another's, made after the turn, is judged as any.
    await put(id, b!.cookie, { outcome: 'home', confidence: 3 });
    await finish(id, 'finished', { home: 1, away: 0 });
    const store = app.get(PostgresSettlementStore, { strict: false });
    expect(await store.due(100_000)).toContain(id);
    // A run that read the pick before it was set aside finds it so under the lock.
    const rows = (await store.settleables(id)).map((one) => ({
      predictionId: one.predictionId,
      versionId: one.versionId,
      status: 'settled' as const,
      voidReason: null,
      actual: { home: 1, away: 0 },
      outcomeCorrect: true,
      scorePredicted: false,
      scoreCorrect: null,
      confidence: one.confidence,
    }));
    expect(rows).toHaveLength(2);
    expect(await store.record(id, rows, 0)).toMatchObject({ settled: 1, unchanged: 1 });
    expect((await settle(id, admin)).json() as SettlementRunResponse).toMatchObject({
      settled: 0,
      void: 0,
      unchanged: 2,
    });
    expect(await store.due(100_000)).not.toContain(id);
    const mine = (await own(id, a!.cookie)).json() as PredictionResponse;
    expect(mine.prediction.settlement).toMatchObject({
      status: 'void',
      void_reason: 'sides_turned',
    });
  });

  it('voids a postponed match with the reason, once, then supersedes the void when it is played', async () => {
    const id = await openFixture();
    const [a] = users;
    await put(id, a!.cookie, { outcome: 'home', confidence: 3 });
    await finish(id, 'postponed', null);

    expect((await settle(id, admin)).json() as SettlementRunResponse).toMatchObject({
      settled: 0,
      void: 1,
    });
    expect((await settle(id, admin)).json() as SettlementRunResponse).toMatchObject({
      void: 0,
      unchanged: 1,
    });
    let mine = (await own(id, a!.cookie)).json() as PredictionResponse;
    expect(mine.prediction.settlement).toMatchObject({ status: 'void', void_reason: 'postponed' });

    // The rearranged match is played and finished 0-0: the void is superseded.
    await finish(id, 'finished', { home: 0, away: 0 });
    expect((await settle(id, admin)).json() as SettlementRunResponse).toMatchObject({ settled: 1 });
    mine = (await own(id, a!.cookie)).json() as PredictionResponse;
    expect(mine.prediction.settlement).toMatchObject({
      status: 'settled',
      outcome_correct: false,
      score_predicted: false,
      score_correct: null,
    });
    const { rows } = await pool.query<{ status: string }>(
      `SELECT status FROM settlement WHERE fixture_id = $1 ORDER BY settled_at`,
      [id],
    );
    // Both rows remain: the history is never rewritten.
    expect(rows.map((r) => r.status)).toEqual(['void', 'settled']);
  });

  it('settles a robot like everybody, and counts it among nobody (T-2352, D-610)', async () => {
    const id = await openFixture();
    const member = users[0]!;
    robot = await insertRobot(pool, `st-${RUN}`);
    expect((await put(id, member.cookie, { outcome: 'draw', confidence: 4 })).statusCode).toBe(200);
    await pool.query(
      `WITH pick AS (
         INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id
       )
       INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
       SELECT id, 1, 'home', 3 FROM pick`,
      [robot, id],
    );
    await finish(id, 'finished', { home: 1, away: 0 });
    expect((await settle(id, admin)).json()).toMatchObject({ settled: 2, void: 0 });

    // Its own record is there to be read by its id...
    const service = app.get(SettlementService);
    expect(await service.settledHistory(robot)).toMatchObject([
      { fixtureId: id, outcomeCorrect: true },
    ]);

    // ...and it is in no count, on no board, in no recompute, and told nothing.
    const summary = (
      await app.inject({ method: 'GET', url: `/fixtures/${id}/settlements` })
    ).json() as FixtureSettlementsResponse;
    expect(summary).toMatchObject({ predictions: 1, settled: 1, outcome_correct: 0 });
    expect(await service.predictors(id)).toEqual([member.id]);
    const recent = await service.recentlySettledUsers(Number.MAX_SAFE_INTEGER);
    expect(recent).toContain(member.id);
    expect(recent).not.toContain(robot);
    const board = await service.settledInPeriod({ among: null, from: '2000-01-01T00:00:00Z' });
    expect(board.some((row) => row.userId === member.id)).toBe(true);
    expect(board.some((row) => row.userId === robot)).toBe(false);
    expect(await service.settledInPeriod({ among: [robot] })).toEqual([]);
    const told = await pool.query(`SELECT 1 FROM notification WHERE user_id = $1`, [robot]);
    expect(told.rowCount).toBe(0);
  });

  it('offers no period and no competition only a robot has settled in (T-2352)', async () => {
    const service = app.get(SettlementService);
    const [competition, season, fixture] = [randomUUID(), randomUUID(), randomUUID()];
    const label = `R${RUN}`;
    await pool.query(
      `INSERT INTO competition (id, country_id, name, kind, scope, gender)
       VALUES ($1, $2, $3, 'league', 'domestic', 'men')`,
      [competition, ENGLAND, `Robot League ${RUN}`],
    );
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, $3, DATE '2025-08-01', DATE '2026-05-31', false)`,
      [season, competition, label],
    );
    fixtures.push(fixture);
    try {
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, now() + interval '1 hour', 'scheduled')`,
        [fixture, season],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [fixture, HOME_TEAM, AWAY_TEAM],
      );
      await pool.query(
        `WITH pick AS (
           INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id
         )
         INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
         SELECT id, 1, 'home', 3 FROM pick`,
        [robot, fixture],
      );
      await finish(fixture, 'finished', { home: 1, away: 0 });
      expect((await settle(fixture, admin)).json()).toMatchObject({ settled: 1 });
      const boards = await service.settledCompetitions(1000);
      expect(boards.map((row) => row.id)).not.toContain(competition);
      expect((await service.settledPeriods(1000)).seasons).not.toContain(label);
    } finally {
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM settlement WHERE fixture_id = $1`, [fixture]);
        await client.query(`DELETE FROM settlement_run WHERE fixture_id = $1`, [fixture]);
        await client.query(
          `DELETE FROM prediction_version WHERE prediction_id IN
             (SELECT id FROM user_prediction WHERE fixture_id = $1)`,
          [fixture],
        );
      });
      await pool.query(`DELETE FROM user_prediction WHERE fixture_id = $1`, [fixture]);
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
    }
  });

  it('is refused by the database on any edit of a settlement or a run', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM settlement WHERE fixture_id = ANY($1::uuid[]) LIMIT 1`,
      [fixtures],
    );
    await expect(
      pool.query(`UPDATE settlement SET outcome_correct = true WHERE id = $1`, [rows[0]?.id]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      pool.query(`DELETE FROM settlement_run WHERE fixture_id = ANY($1::uuid[])`, [fixtures]),
    ).rejects.toMatchObject({ code: '23001' });
  });

  it('two runs at once settle each prediction once, and neither fails (T-1476)', async () => {
    const id = await openFixture();
    await put(id, users[0]!.cookie, { outcome: 'home', confidence: 4 });
    await put(id, users[1]!.cookie, { outcome: 'draw', confidence: 1 });
    await finish(id, 'finished', { home: 3, away: 1 });
    const service = app.get(SettlementService);
    const runs = await Promise.all([service.settleFixture(id), service.settleFixture(id)]);
    const settled = runs.map((r) => (r.kind === 'settled' ? r.settled : -1)).sort();
    // One run wrote both; the other found them settled under the lock.
    expect(settled).toEqual([0, 2]);
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM settlement WHERE fixture_id = $1 AND status = 'settled'`,
      [id],
    );
    expect(rows[0]?.n).toBe('2');
  });

  it('settleDue settles every final fixture that still owes a settlement', async () => {
    const id = await openFixture();
    await put(id, users[1]!.cookie, { outcome: 'away', confidence: 1 });
    await finish(id, 'abandoned', null);
    const run = await app.inject({
      method: 'POST',
      url: '/settlements/run',
      headers: { cookie: `fmip_session=${admin}` },
    });
    expect(run.statusCode).toBe(200);
    expect((run.json() as { fixtures: number; void: number }).void).toBeGreaterThanOrEqual(1);
    const mine = (await own(id, users[1]!.cookie)).json() as PredictionResponse;
    expect(mine.prediction.settlement).toMatchObject({ status: 'void', void_reason: 'abandoned' });
  });

  it('settleDue names the fixtures it settled, and a second pass no longer finds them (T-1380)', async () => {
    const id = await openFixture();
    await put(id, users[0]!.cookie, { outcome: 'home', confidence: 2 });
    await finish(id, 'finished', { home: 1, away: 0 });
    const service = app.get(SettlementService);
    let first = await service.settleDue();
    // Other specs' fixtures may be due too; drain until this one is reached.
    while (!first.fixtureIds.includes(id) && first.fixtures > 0) first = await service.settleDue();
    expect(first.fixtureIds).toContain(id);
    const second = await service.settleDue();
    expect(second.fixtureIds).not.toContain(id);
    const mine = (await own(id, users[0]!.cookie)).json() as PredictionResponse;
    expect(mine.prediction.settlement).toMatchObject({ status: 'settled', outcome_correct: true });
  });
});
