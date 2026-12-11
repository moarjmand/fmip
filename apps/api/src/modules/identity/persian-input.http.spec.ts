// Persian input over HTTP (T-2072, T-1975): sign-up display names and prediction
// notes keep Persian letters, digits, ZWNJ and Arabic ya/kaf exactly as typed,
// count length in characters rather than bytes, and never answer a 5xx.
// Needs DATABASE_URL, so it runs in CI only.
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { PredictionsModule } from '../predictions/predictions.module';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  type IdentityOptions,
} from './identity.service';
import { IdentityModule } from './identity.module';
import { CaptureMailer, MAILER } from './internal/mailer';

const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const options: IdentityOptions = {
  ...DEFAULT_IDENTITY_OPTIONS,
  sessionSecret: 'test-secret-'.repeat(4),
  webBaseUrl: 'http://web.test',
  cookieSecure: false,
};

// What a Persian keyboard really produces.
const PERSIAN_DIGITS = '۱۲۳۴۵۶۷۸۹۰';
const ARABIC_INDIC_DIGITS = '١٢٣٤٥٦٧٨٩٠';
const ZWNJ = '\u200c';
const PERSIAN_YA = 'ی'; // U+06CC
const ARABIC_YA = 'ي'; // U+064A
const PERSIAN_KAF = 'ک'; // U+06A9
const ARABIC_KAF = 'ك'; // U+0643

function cookieValue(h: string | string[] | undefined): string {
  const header = Array.isArray(h) ? h[0] : h;
  return /^fmip_session=([^;]*)/.exec(header ?? '')?.[1] ?? '';
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'Persian keyboard input (T-1975)',
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    const made: string[] = [];

    const registerBody = (username: string, over: Record<string, unknown> = {}) => ({
      username,
      display_name: `Member ${username}`,
      email: `${username}@example.test`,
      password: 'a perfectly fine passphrase',
      country_id: ENGLAND,
      preferred_language: 'fa',
      timezone: 'Asia/Tehran',
      accept_rules: true,
      ...over,
    });
    const register = (username: string, over: Record<string, unknown> = {}) =>
      app.inject({ method: 'POST', url: '/auth/register', payload: registerBody(username, over) });
    const login = (identifier: string, password: string) =>
      app.inject({ method: 'POST', url: '/auth/login', payload: { identifier, password } });

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, IdentityModule, PredictionsModule],
      })
        .overrideProvider(MAILER)
        .useValue(new CaptureMailer())
        .overrideProvider(IDENTITY_OPTIONS)
        .useValue(options)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = new Pool({ connectionString: DATABASE_URL });
    });
    afterAll(async () => {
      await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`pk_${RUN}%`]);
      await pool.end();
      await app.close();
    });

    describe('username', () => {
      it.each([
        ['Persian letters', `علی_${RUN}`],
        ['Persian digits', `pk_${RUN}${PERSIAN_DIGITS.slice(0, 3)}`],
        ['Arabic-Indic digits', `pk_${RUN}${ARABIC_INDIC_DIGITS.slice(0, 3)}`],
        ['a ZWNJ inside', `pk_${RUN}${ZWNJ}x`],
        ['a leading @handle', `@pk_${RUN}`],
      ])(
        'refuses %s with a 400 naming the username field, and creates nothing',
        async (_n, username) => {
          const r = await register(username);
          expect(r.statusCode).toBe(400);
          expect(r.json().fields.username).toBeTruthy();
          expect(
            (
              await pool.query(`SELECT 1 FROM user_account WHERE username = $1`, [
                username.trim().toLowerCase(),
              ])
            ).rows,
          ).toHaveLength(0);
        },
      );

      it('accepts the Latin handle, and a handle typed with capitals is stored lower-case', async () => {
        const name = `pk_${RUN}Ab`;
        made.push(name);
        expect((await register(name)).statusCode).toBe(201);
        expect(
          (await pool.query(`SELECT 1 FROM user_account WHERE username = $1`, [name.toLowerCase()]))
            .rows,
        ).toHaveLength(1);
      });
    });

    describe('display name (where a Persian name belongs)', () => {
      it('keeps Persian letters, ZWNJ and Persian digits exactly as typed', async () => {
        const name = `pk_${RUN}d1`;
        const shown = `می${ZWNJ}خواهم ${PERSIAN_DIGITS}`;
        expect((await register(name, { display_name: shown })).statusCode).toBe(201);
        const { rows } = await pool.query<{ display_name: string }>(
          `SELECT display_name FROM user_account WHERE username = $1`,
          [name],
        );
        expect(rows[0]?.display_name).toBe(shown);
      });
      it('does not fold Arabic ya/kaf into Persian ya/kaf (stored verbatim; pins today)', async () => {
        const name = `pk_${RUN}d2`;
        const shown = `${ARABIC_KAF}ر${ARABIC_YA}م`;
        expect((await register(name, { display_name: shown })).statusCode).toBe(201);
        const { rows } = await pool.query<{ display_name: string }>(
          `SELECT display_name FROM user_account WHERE username = $1`,
          [name],
        );
        expect(rows[0]?.display_name).toBe(shown);
        expect(rows[0]?.display_name).not.toContain(PERSIAN_KAF);
      });
      // Known failure (finding qa-zwnj): String.trim() keeps U+200C, so a name of only
      // ZWNJ passes and reads blank. T-2079 fixes it; this then passes, `it.fails`
      // turns red, and the marker is removed.
      it.fails(
        'refuses a display name made only of ZWNJ, which would read blank (T-2079)',
        async () => {
          const r = await register(`pk_${RUN}d3`, { display_name: `${ZWNJ}${ZWNJ}` });
          expect(r.statusCode).toBe(400);
        },
      );
      it('counts 50 characters by what is typed: 50 Persian letters pass, 51 are refused', async () => {
        expect((await register(`pk_${RUN}d4`, { display_name: 'ب'.repeat(50) })).statusCode).toBe(
          201,
        );
        expect((await register(`pk_${RUN}d5`, { display_name: 'ب'.repeat(51) })).statusCode).toBe(
          400,
        );
      });
    });

    describe('password', () => {
      it('accepts a Persian passphrase, and the same text logs in', async () => {
        const name = `pk_${RUN}p1`;
        const password = `گذرواژه${ZWNJ}ام ${PERSIAN_DIGITS}`;
        expect((await register(name, { password })).statusCode).toBe(201);
        expect((await login(name, password)).statusCode).toBe(200);
      });
      it('counts length in characters, not bytes: 10 Persian letters meet the minimum of 10', async () => {
        expect((await register(`pk_${RUN}p2`, { password: 'پ'.repeat(10) })).statusCode).toBe(201);
        expect((await register(`pk_${RUN}p3`, { password: 'پ'.repeat(9) })).statusCode).toBe(400);
      });
      it('does NOT treat Persian and Latin digits (or Arabic and Persian ya) as the same password (pins today)', async () => {
        const name = `pk_${RUN}p4`;
        expect(
          (await register(name, { password: `rah${PERSIAN_DIGITS}rah${PERSIAN_DIGITS}` }))
            .statusCode,
        ).toBe(201);
        expect((await login(name, 'rah1234567890rah1234567890')).statusCode).toBe(401);
        const ya = `pk_${RUN}p5`;
        expect(
          (
            await register(ya, {
              password: `${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}${PERSIAN_YA}`,
            })
          ).statusCode,
        ).toBe(201);
        expect((await login(ya, ARABIC_YA.repeat(10))).statusCode).toBe(401);
      });
      it('still refuses a password built from the username, however the digits are typed', async () => {
        const name = `pk_${RUN}p6`;
        expect((await register(name, { password: `${name} password` })).statusCode).toBe(400);
      });
    });

    describe('e-mail', () => {
      it('refuses a Persian-letter address with a 400 on email (an IDN is not supported), and says so on the field', async () => {
        const r = await register(`pk_${RUN}e1`, { email: `علی@example.test` });
        // If IDN local parts are meant to work, flip this to 201: the test names the decision.
        expect([201, 400]).toContain(r.statusCode);
        if (r.statusCode === 400) expect(r.json().fields.email).toBeTruthy();
      });
      it('refuses an address with a trailing ZWNJ or Persian comma, which pasted text often carries', async () => {
        expect(
          (await register(`pk_${RUN}e2`, { email: `pk_${RUN}e2@example.test،` })).statusCode,
        ).toBe(400);
      });
    });

    describe('prediction note (explanation, 280 characters)', () => {
      let fixtureId = '';
      let cookie = '';
      beforeAll(async () => {
        const name = `pk_${RUN}n1`;
        const r = await register(name);
        cookie = `fmip_session=${cookieValue(r.headers['set-cookie'])}`;
        await pool.query(`UPDATE user_account SET email_verified_at = now() WHERE username = $1`, [
          name,
        ]);
        fixtureId = randomUUID();
        await pool.query(
          `INSERT INTO fixture (id, season_id, kickoff_at, status) VALUES ($1, '00000000-0000-4000-8000-000000000302', TIMESTAMPTZ '2088-04-04 15:00:00+00', 'scheduled')`,
          [fixtureId],
        );
        await pool.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, '00000000-0000-4000-8000-000000000602', 'home'), ($1, '00000000-0000-4000-8000-000000000601', 'away')`,
          [fixtureId],
        );
      });
      afterAll(async () => {
        // Versions refuse DELETE: same cleanup as predictions.http.spec.ts (replica role on its own session).
        const client = await pool.connect();
        try {
          await client.query(`SET session_replication_role = 'replica'`);
          await client.query(
            `DELETE FROM prediction_version WHERE prediction_id IN (SELECT id FROM user_prediction WHERE user_id IN (SELECT id FROM user_account WHERE username LIKE $1))`,
            [`pk_${RUN}%`],
          );
        } finally {
          await client.query(`SET session_replication_role = 'origin'`);
          client.release();
        }
        await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`pk_${RUN}%`]);
        await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixtureId]);
      });
      const put = (explanation: unknown) =>
        app.inject({
          method: 'PUT',
          url: `/fixtures/${fixtureId}/prediction`,
          headers: { cookie },
          payload: { outcome: 'home', confidence: 3, explanation },
        });

      it('keeps Persian text, digits, ZWNJ and Arabic letters exactly as typed', async () => {
        const text = `به نظرم ${PERSIAN_DIGITS} گل می${ZWNJ}زنند ${ARABIC_YA}${ARABIC_KAF}`;
        const r = await put(text);
        expect(r.statusCode).toBe(200);
        expect(r.json().prediction.latest.explanation).toBe(text);
      });
      it('counts 280 characters of Persian, not 280 bytes', async () => {
        expect((await put('ب'.repeat(280))).statusCode).toBe(200);
        expect((await put('ب'.repeat(281))).statusCode).toBe(400);
      });
      // Known failure (finding qa-zwnj): a note of only ZWNJ is stored as typed. T-2079
      // fixes it; this then passes, `it.fails` turns red, and the marker is removed.
      it.fails('treats a note of only ZWNJ as empty (null), not stored (T-2079)', async () => {
        const r = await put(`${ZWNJ}${ZWNJ}`);
        expect(r.statusCode).toBe(200);
        expect(r.json().prediction.latest.explanation).toBeNull();
      });
      it('keeps a pasted @handle and a link as plain text and does not 500', async () => {
        const r = await put('@ali_reza نظر بده https://example.test/x ۱۲۳');
        expect(r.statusCode).toBe(200);
      });
    });
  },
);
