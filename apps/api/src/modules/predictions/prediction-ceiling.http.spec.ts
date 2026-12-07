import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { ApiError, PredictionResponse } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { PredictionsModule } from './predictions.module';
import { withTriggersOff } from '../../testing/cleanup';

/**
 * The same prediction again appends nothing, and a member's versions are
 * held to the hour's `prediction` ceiling across all their matches (T-2037,
 * sec-2026-12-06-02). Against the real schema only (CI has it).
 */
const DATABASE_URL = process.env.DATABASE_URL;

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';
const MAN_UNITED = '00000000-0000-4000-8000-000000000601';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);

const FIRST = randomUUID();
const SECOND = randomUUID();

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const match = /^fmip_session=([^;]*)/.exec(header ?? '');
  return match?.[1] ?? '';
}

type Who = 'busy' | 'calm';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the prediction ceiling (T-2037)',
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    const members: Record<Who, { id: string; cookie: string }> = {
      busy: { id: '', cookie: '' },
      calm: { id: '', cookie: '' },
    };

    const put = (who: Who, fixtureId: string, payload: unknown) =>
      app.inject({
        method: 'PUT',
        url: `/fixtures/${fixtureId}/prediction`,
        payload: payload as Record<string, unknown>,
        headers: { cookie: `fmip_session=${members[who].cookie}` },
      });

    const versions = async (who: Who, fixtureId: string): Promise<number> => {
      const { rows } = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM prediction_version v
           JOIN user_prediction p ON p.id = v.prediction_id
          WHERE p.user_id = $1 AND p.fixture_id = $2`,
        [members[who].id, fixtureId],
      );
      return rows[0]?.n ?? 0;
    };

    const counted = async (who: Who): Promise<number> => {
      const { rows } = await pool.query<{ n: number }>(
        `SELECT COALESCE(sum(count), 0)::int AS n FROM rate_window
          WHERE user_id = $1 AND action = 'prediction'`,
        [members[who].id],
      );
      return rows[0]?.n ?? 0;
    };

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
        `INSERT INTO fixture (id, season_id, kickoff_at, status) VALUES
         ($1, $3, TIMESTAMPTZ '2088-05-05 15:00:00+00', 'scheduled'),
         ($2, $3, TIMESTAMPTZ '2088-05-06 15:00:00+00', 'scheduled')`,
        [FIRST, SECOND, PL_2025],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES
         ($1, $3, 'home'), ($1, $4, 'away'), ($2, $4, 'home'), ($2, $3, 'away')`,
        [FIRST, SECOND, LIVERPOOL, MAN_UNITED],
      );

      for (const who of ['busy', 'calm'] as const) {
        const registered = await app.inject({
          method: 'POST',
          url: '/auth/register',
          payload: {
            username: `pc_${who}_${RUN}`,
            display_name: 'Ceiling Tester',
            email: `pc_${who}_${RUN}@example.test`,
            password: 'correct horse battery staple',
            country_id: ENGLAND,
            preferred_language: 'en',
            timezone: 'Europe/London',
            accept_rules: true,
          },
        });
        expect(registered.statusCode).toBe(201);
        members[who] = {
          id: (registered.json() as { user: { id: string } }).user.id,
          cookie: cookieValue(registered.headers['set-cookie']),
        };
      }
      await pool.query(
        `UPDATE user_account SET email_verified_at = now() WHERE id = ANY($1::uuid[])`,
        [[members.busy.id, members.calm.id]],
      );
    });

    afterAll(async () => {
      const ids = [members.busy.id, members.calm.id].filter((id) => id !== '');
      // Versions refuse DELETE; they go first with triggers off, then the
      // account cascade (which needs foreign-key triggers on) takes the rest.
      await withTriggersOff(pool, async (client) => {
        await client.query(
          `DELETE FROM prediction_version WHERE prediction_id IN
           (SELECT id FROM user_prediction WHERE user_id = ANY($1::uuid[]))`,
          [ids],
        );
      });
      await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [ids]);
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [[FIRST, SECOND]]);
      await pool.end();
      await app.close();
    });

    const call = {
      outcome: 'home',
      score: { home: 2, away: 1 },
      confidence: 4,
      reason_tags: ['form', 'injuries'],
      explanation: 'Flying at home.',
    };

    it('ships the ceiling at sixty an hour', async () => {
      const { rows } = await pool.query<{ per_hour: number }>(
        `SELECT per_hour FROM rate_limit WHERE action = 'prediction'`,
      );
      expect(rows[0]?.per_hour).toBe(60);
    });

    it('stores one version for the same prediction sent twice, and counts it once', async () => {
      const first = await put('busy', FIRST, call);
      expect(first.statusCode, first.body).toBe(200);
      const again = await put('busy', FIRST, { ...call, explanation: '  Flying at home.  ' });
      expect(again.statusCode, again.body).toBe(200);
      // The same answer as the first: nothing appended, nothing moved.
      expect((again.json() as PredictionResponse).prediction).toEqual(
        (first.json() as PredictionResponse).prediction,
      );
      expect(await versions('busy', FIRST)).toBe(1);
      expect(await counted('busy')).toBe(1);
    });

    it('refuses the version past sixty in an hour across matches, storing nothing', async () => {
      const { rows } = await pool.query<{ per_hour: number }>(
        `SELECT per_hour FROM rate_limit WHERE action = 'prediction'`,
      );
      const ceiling = rows[0]?.per_hour ?? 0;
      // A fixed hour (T-213): start from a clean count so the hour the
      // previous test spent does not decide where the loop ends.
      await pool.query(`DELETE FROM rate_window WHERE user_id = $1 AND action = 'prediction'`, [
        members.busy.id,
      ]);
      const before = (await versions('busy', FIRST)) + (await versions('busy', SECOND));
      // Each change of mind is a version; they alternate between two matches.
      for (let n = 0; n < ceiling; n += 1) {
        const fixture = n % 2 === 0 ? SECOND : FIRST;
        const confidence = (n % 5) + 1;
        const response = await put('busy', fixture, {
          outcome: 'draw',
          confidence,
          explanation: `Change ${n + 1}.`,
        });
        expect(response.statusCode, `version ${n + 1}: ${response.body}`).toBe(200);
      }
      expect((await versions('busy', FIRST)) + (await versions('busy', SECOND))).toBe(
        before + ceiling,
      );

      const standing = (
        (await (
          await app.inject({
            method: 'GET',
            url: `/fixtures/${FIRST}/prediction`,
            headers: { cookie: `fmip_session=${members.busy.cookie}` },
          })
        ).json()) as PredictionResponse
      ).prediction;

      const refused = await put('busy', FIRST, { outcome: 'away', confidence: 1 });
      expect(refused.statusCode, refused.body).toBe(429);
      expect(refused.json() as ApiError).toMatchObject({ error: 'rate_limited' });
      // Nothing stored: the versions and the standing prediction are as they were.
      expect((await versions('busy', FIRST)) + (await versions('busy', SECOND))).toBe(
        before + ceiling,
      );
      const after = await app.inject({
        method: 'GET',
        url: `/fixtures/${FIRST}/prediction`,
        headers: { cookie: `fmip_session=${members.busy.cookie}` },
      });
      expect((after.json() as PredictionResponse).prediction).toEqual(standing);

      // The same prediction again is still answered: it writes nothing.
      const latest = standing.latest;
      const same = await put('busy', FIRST, {
        outcome: latest.outcome,
        confidence: latest.confidence,
        explanation: latest.explanation,
      });
      expect(same.statusCode, same.body).toBe(200);
    });

    it('leaves a different member free to predict', async () => {
      const response = await put('calm', FIRST, call);
      expect(response.statusCode, response.body).toBe(200);
      expect(await versions('calm', FIRST)).toBe(1);
    });

    it('is enforced after the lock, by the trigger on prediction_version', async () => {
      const { rows } = await pool.query<{ tgname: string }>(
        `SELECT tgname FROM pg_trigger
          WHERE tgrelid = 'prediction_version'::regclass AND NOT tgisinternal
            AND tgname IN ('prediction_version_lock', 'prediction_version_volume_guard')
          ORDER BY tgname`,
      );
      expect(rows.map((r) => r.tgname)).toEqual([
        'prediction_version_lock',
        'prediction_version_volume_guard',
      ]);
    });
  },
);
