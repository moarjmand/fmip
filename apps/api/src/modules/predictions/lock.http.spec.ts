import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { PredictionResponse } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { PredictionsModule } from './predictions.module';
import { PredictionsService, SettlementService } from './predictions.service';
import { withTriggersOff } from '../../testing/cleanup';

// The kick-off lock (T-051). The acceptance criterion is "no write succeeds
// after kick-off, verified by clock skew test": the API's clock is made to
// lie in both directions and the database must still have the last word.
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
// Two clubs that exist only for this run: nothing else can add results to them.
const HOME_TEAM = randomUUID();
const AWAY_TEAM = randomUUID();
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const match = /^fmip_session=([^;]*)/.exec(header ?? '');
  return match?.[1] ?? '';
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('kick-off lock', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let service: PredictionsService;
  let settlements: SettlementService;
  let cookie = '';
  let userId = '';
  const fixtures: string[] = [];

  const put = (fixtureId: string, payload: unknown) =>
    app.inject({
      method: 'PUT',
      url: `/fixtures/${fixtureId}/prediction`,
      payload: payload as Record<string, unknown>,
      headers: { cookie: `fmip_session=${cookie}` },
    });

  /** A two throwaway clubs fixture kicking off at `kickoff` (SQL expression, DB clock). */
  async function fixtureAt(kickoff: string): Promise<string> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status) VALUES ($1, $2, ${kickoff}, 'scheduled')`,
      [id, PL_2025],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, HOME_TEAM, AWAY_TEAM],
    );
    return id;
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
    service = moduleRef.get(PredictionsService);
    settlements = moduleRef.get(SettlementService);
    pool = new Pool({ connectionString: DATABASE_URL });
    await pool.query(
      `INSERT INTO team (id, name, kind, gender) VALUES ($1, $3, 'club', 'men'), ($2, $4, 'club', 'men')`,
      [HOME_TEAM, AWAY_TEAM, `Test Home ${RUN}`, `Test Away ${RUN}`],
    );

    const registered = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: `lk_${RUN}`,
        display_name: 'Lock Tester',
        email: `lk_${RUN}@example.test`,
        password: 'correct horse battery staple',
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      },
    });
    cookie = cookieValue(registered.headers['set-cookie']);
    userId = (registered.json() as { user: { id: string } }).user.id;
    await pool.query(`UPDATE user_account SET email_verified_at = now() WHERE id = $1`, [userId]);
  });

  afterAll(async () => {
    service.clock = () => new Date();
    // The versions first, on a session of their own. The account follows,
    // outside that block: `replica` turns off foreign-key triggers too, so the
    // cascade that takes `user_prediction` does not run while it is set.
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM settlement WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
      await client.query(`DELETE FROM settlement_run WHERE fixture_id = ANY($1::uuid[])`, [
        fixtures,
      ]);
      await client.query(
        `DELETE FROM prediction_version WHERE prediction_id IN
           (SELECT id FROM user_prediction WHERE user_id = $1)`,
        [userId],
      );
    });
    await pool.query(`DELETE FROM user_account WHERE id = $1`, [userId]);
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[HOME_TEAM, AWAY_TEAM]]);
    await pool.end();
    await app.close();
  });

  const call = { outcome: 'home', confidence: 3 };

  it('accepts a prediction right up to kick-off and refuses the next write after it', async () => {
    // Wide enough that a loaded machine still gets the first write in before kick-off.
    const id = await fixtureAt(`now() + interval '4 seconds'`);
    const before = await put(id, call);
    expect(before.statusCode).toBe(200);
    expect((before.json() as PredictionResponse).prediction.locked).toBe(false);

    await sleep(4_500);
    const after = await put(id, { outcome: 'draw', confidence: 3 });
    expect(after.statusCode).toBe(409);
    expect(after.json()).toMatchObject({ error: 'locked' });

    const own = await app.inject({
      method: 'GET',
      url: `/fixtures/${id}/prediction`,
      headers: { cookie: `fmip_session=${cookie}` },
    });
    const prediction = (own.json() as PredictionResponse).prediction;
    expect(prediction.versions).toHaveLength(1);
    expect(prediction.locked).toBe(true);
  }, 15_000);

  it('clock skew: an API clock that lags behind cannot slip a write past the database', async () => {
    // Kicked off ten seconds ago by the database clock; the API believes it is
    // still a minute early.
    const id = await fixtureAt(`now() - interval '10 seconds'`);
    service.clock = () => new Date(Date.now() - 70_000);
    try {
      const response = await put(id, call);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: 'locked' });
    } finally {
      service.clock = () => new Date();
    }
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM user_prediction WHERE user_id = $1 AND fixture_id = $2`,
      [userId, id],
    );
    // The transaction rolled back whole: no prediction row was left behind either.
    expect(rows[0]?.n).toBe('0');
  });

  it('clock skew: an API clock that runs ahead refuses a match the database still has open', async () => {
    const id = await fixtureAt(`now() + interval '1 hour'`);
    service.clock = () => new Date(Date.now() + 2 * 3_600_000);
    try {
      const response = await put(id, call);
      expect(response.statusCode).toBe(409);
    } finally {
      service.clock = () => new Date();
    }
    // With an honest clock the same write goes through.
    expect((await put(id, call)).statusCode).toBe(200);
  });

  it('is enforced on a direct write to the table as well', async () => {
    const id = await fixtureAt(`now() - interval '1 day'`);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id`,
      [userId, id],
    );
    await expect(
      pool.query(
        `INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
         VALUES ($1, 1, 'home', 3)`,
        [rows[0]?.id],
      ),
    ).rejects.toMatchObject({ code: 'PL001' });
  });
  // T-2026, D-493 (sec-2026-12-06-01): the lock is the match's state as well
  // as its kick-off, so a kick-off moved later never reopens a match that has
  // been in play.
  describe('by the match state', () => {
    it('refuses a suspended match whose kick-off was moved later, and keeps refusing it', async () => {
      const id = await fixtureAt(`now() + interval '1 hour'`);
      expect((await put(id, call)).statusCode).toBe(200);

      await pool.query(`UPDATE fixture SET status = 'live', minute = 25 WHERE id = $1`, [id]);
      await pool.query(
        `UPDATE fixture SET status = 'suspended', minute = NULL,
                            kickoff_at = now() + interval '3 days' WHERE id = $1`,
        [id],
      );
      const suspended = await put(id, { outcome: 'draw', confidence: 3 });
      expect(suspended.statusCode).toBe(409);
      expect(suspended.json()).toMatchObject({ error: 'locked' });

      // Even read back as scheduled, the match has been in play: still locked.
      await pool.query(`UPDATE fixture SET status = 'scheduled' WHERE id = $1`, [id]);
      const { rows } = await pool.query<{ first_live_at: Date | null }>(
        `SELECT first_live_at FROM fixture WHERE id = $1`,
        [id],
      );
      expect(rows[0]?.first_live_at).not.toBeNull();
      expect((await put(id, { outcome: 'away', confidence: 3 })).statusCode).toBe(409);

      const own = await app.inject({
        method: 'GET',
        url: `/fixtures/${id}/prediction`,
        headers: { cookie: `fmip_session=${cookie}` },
      });
      const prediction = (own.json() as PredictionResponse).prediction;
      expect(prediction.versions).toHaveLength(1);
      expect(prediction.locked).toBe(true);
    });

    it('refuses a live match whose kick-off reads in the future, through the API and directly', async () => {
      const id = await fixtureAt(`now() + interval '2 hours'`);
      await pool.query(`UPDATE fixture SET status = 'live' WHERE id = $1`, [id]);
      expect((await put(id, call)).statusCode).toBe(409);

      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id`,
        [userId, id],
      );
      await expect(
        pool.query(
          `INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
           VALUES ($1, 1, 'home', 3)`,
          [rows[0]?.id],
        ),
      ).rejects.toMatchObject({ code: 'PL001' });
    });

    it('accepts a match postponed before it was ever played, at its new date', async () => {
      const id = await fixtureAt(`now() + interval '1 hour'`);
      await pool.query(
        `UPDATE fixture SET status = 'postponed', kickoff_at = now() + interval '7 days' WHERE id = $1`,
        [id],
      );
      const response = await put(id, call);
      expect(response.statusCode).toBe(200);
      expect((response.json() as PredictionResponse).prediction.locked).toBe(false);
    });

    it('settles the newest version submitted before the match was first in play', async () => {
      const id = await fixtureAt(`now() + interval '1 hour'`);
      expect((await put(id, { outcome: 'home', confidence: 3 })).statusCode).toBe(200);
      await pool.query(`UPDATE fixture SET status = 'live', minute = 10 WHERE id = $1`, [id]);

      // A version the lock would refuse, written past it (as one written
      // before this fix could have been): it must never be judged.
      await withTriggersOff(pool, async (client) => {
        await client.query(
          `INSERT INTO prediction_version
             (prediction_id, version_number, outcome, confidence, submitted_at)
           SELECT p.id, 2, 'away', 3, f.first_live_at + interval '1 minute'
             FROM user_prediction p JOIN fixture f ON f.id = p.fixture_id
            WHERE p.user_id = $1 AND p.fixture_id = $2`,
          [userId, id],
        );
      });
      await pool.query(
        `UPDATE fixture SET status = 'finished', minute = NULL,
                            kickoff_at = now() - interval '2 hours' WHERE id = $1`,
        [id],
      );
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 0, 2)`,
        [id],
      );

      expect((await settlements.settleFixture(id)).kind).toBe('settled');
      const { rows } = await pool.query<{ version_number: number; outcome_correct: boolean }>(
        `SELECT v.version_number, s.outcome_correct
           FROM settlement s JOIN prediction_version v ON v.id = s.version_id
          WHERE s.fixture_id = $1`,
        [id],
      );
      expect(rows).toEqual([{ version_number: 1, outcome_correct: false }]);

      // The rating's difficulty cuts at LEAST(first_live_at, kickoff_at)
      // (T-2062): here the kick-off was written back before the stamp, so the
      // cut is the kick-off, and a forecast made after it would not count.
      const stamp = await pool.query<{ first_live_at: Date; kickoff_at: Date }>(
        `SELECT first_live_at, kickoff_at FROM fixture WHERE id = $1`,
        [id],
      );
      const { first_live_at: firstLive, kickoff_at: kickoff } = stamp.rows[0]!;
      expect(firstLive.getTime()).toBeGreaterThan(kickoff.getTime());
      const record = (await settlements.settledHistory(userId)).find((r) => r.fixtureId === id);
      expect(record?.forecastCutAt).toBe(kickoff.toISOString());
    });

    it('lets no write set or clear the stamp: the trigger is its only writer (sec-2026-12-06-05)', async () => {
      const id = await fixtureAt(`now() + interval '2 days'`);
      await pool.query(
        `UPDATE fixture SET first_live_at = now() - interval '1 day' WHERE id = $1`,
        [id],
      );
      const before = await pool.query<{ first_live_at: Date | null }>(
        `SELECT first_live_at FROM fixture WHERE id = $1`,
        [id],
      );
      expect(before.rows[0]?.first_live_at).toBeNull();
      expect((await put(id, { outcome: 'home', confidence: 3 })).statusCode).toBe(200);

      await pool.query(`UPDATE fixture SET status = 'live' WHERE id = $1`, [id]);
      await pool.query(
        `UPDATE fixture SET status = 'scheduled', first_live_at = NULL WHERE id = $1`,
        [id],
      );
      const after = await pool.query<{ first_live_at: Date | null }>(
        `SELECT first_live_at FROM fixture WHERE id = $1`,
        [id],
      );
      expect(after.rows[0]?.first_live_at).not.toBeNull();
    });

    it("the migration's one stamp locks a match put back on the calendar with a score (sec-2026-12-06-04)", async () => {
      // The stamp as the migration runs it, before its trigger existed: read
      // from the file, narrowed to this run's fixture, triggers off.
      const migration = readFileSync(
        join(
          __dirname,
          '..',
          '..',
          '..',
          '..',
          '..',
          'packages',
          'db',
          'migrations',
          '1765901902400_prediction-lock-by-state.sql',
        ),
        'utf8',
      );
      const stamp = /UPDATE fixture f[\s\S]*?;/.exec(migration)?.[0];
      expect(stamp).toBeDefined();
      const id = await fixtureAt(`now() + interval '90 days'`);
      const open = await fixtureAt(`now() + interval '90 days'`);
      await pool.query(
        `INSERT INTO fixture_period (fixture_id, kind, sequence, started_at, ended_at)
         VALUES ($1, 'first_half', 1, now() - interval '30 days', now() - interval '29 days')`,
        [id],
      );
      await withTriggersOff(pool, async (client) => {
        await client.query(
          stamp!.replace(
            'WHERE f.first_live_at IS NULL',
            'WHERE f.first_live_at IS NULL AND f.id = ANY($1)',
          ),
          [[id, open]],
        );
      });
      expect((await put(id, { outcome: 'home', confidence: 3 })).statusCode).toBe(409);
      expect((await put(open, { outcome: 'home', confidence: 3 })).statusCode).toBe(200);
    });

    it('the repair migration dates a stamp of the run time by its first in-play score, and only that stamp (T-2040)', async () => {
      // The repair as the migration runs it, narrowed to this run's fixtures.
      const migration = readFileSync(
        join(
          __dirname,
          '..',
          '..',
          '..',
          '..',
          '..',
          'packages',
          'db',
          'migrations',
          '1765901902600_first-live-repair.sql',
        ),
        'utf8',
      );
      const repair = /UPDATE fixture f[\s\S]*?;/.exec(migration)?.[0];
      expect(repair).toBeDefined();
      const stamped = await fixtureAt(`now() + interval '2 days'`);
      const later = await fixtureAt(`now() + interval '2 days'`);
      for (const id of [stamped, later]) {
        await pool.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away, created_at, updated_at)
           VALUES ($1, 'current', 0, 0, now() - interval '58 days', now() - interval '58 days')`,
          [id],
        );
      }
      await withTriggersOff(pool, async (client) => {
        await client.query(
          `UPDATE fixture SET first_live_at = (SELECT run_on FROM schema_migration
             WHERE name = '1765901902400_prediction-lock-by-state') WHERE id = $1`,
          [stamped],
        );
        await client.query(
          `UPDATE fixture SET first_live_at = now() - interval '1 day' WHERE id = $1`,
          [later],
        );
        await client.query(repair!.replace(/;$/, ' AND f.id = ANY($1);'), [[stamped, later]]);
      });
      const { rows } = await pool.query<{ id: string; days: number }>(
        `SELECT id, extract(day FROM now() - first_live_at)::int AS days
           FROM fixture WHERE id = ANY($1)`,
        [[stamped, later]],
      );
      const days = new Map(rows.map((r) => [r.id, r.days]));
      expect(days.get(stamped)).toBe(58);
      expect(days.get(later)).toBe(1);
      expect((await put(stamped, { outcome: 'home', confidence: 3 })).statusCode).toBe(409);
    });
  });
});
