import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { IdentityModule } from './identity.module';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  type IdentityOptions,
} from './identity.service';
import { signupAddressOf, signupWideNetworkOf, subjectOf } from './internal/auth-rate-limit';
import { CaptureMailer, MAILER } from './internal/mailer';

// The daily sign-up ceiling per address and per IPv6 /48 (T-2086, D-515;
// sec-2026-12-06-03), against the real schema: it refuses past its ceiling
// with the hourly ceiling's 429, the hourly ceiling still refuses under it,
// and a new UTC day starts it afresh. The ceiling is lowered to 3 in these
// options (so 12 for a /48); the hourly ones are the shipped `rate_limit`
// rows, never changed here. Skipped, visibly, without DATABASE_URL.
const DATABASE_URL = process.env.DATABASE_URL;

// Registration counts the attempt, then refuses the country: the counters
// move without creating an account.
const NO_COUNTRY = '00000000-0000-4000-8000-00000000ffff';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const PER_DAY = 3;

const options: IdentityOptions = {
  ...DEFAULT_IDENTITY_OPTIONS,
  sessionSecret: 'signup-daily-cap-secret-'.repeat(2),
  webBaseUrl: 'http://web.test',
  cookieSecure: false,
  signupsPerAddressPerDay: PER_DAY,
};

/** A /48 in 3fff::/20 (RFC 9637, documentation) no other run will use. */
function freshNetwork(): string {
  const hex = randomBytes(4).toString('hex');
  return `3fff:${hex.slice(0, 4)}:${hex.slice(4, 8)}`;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'daily sign-up ceiling (T-2086)',
  { timeout: 120_000 },
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    let n = 0;

    const attempt = (ip: string) => {
      n += 1;
      return app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          username: `dc_${RUN}_${String(n)}`,
          display_name: 'Daily Cap Tester',
          email: `dc_${RUN}_${String(n)}@example.test`,
          password: 'correct horse battery staple',
          country_id: NO_COUNTRY,
          preferred_language: 'en',
          timezone: 'Europe/London',
          accept_rules: true,
        },
        headers: { 'x-fmip-client-ip': ip },
      });
    };

    /** Seconds to the end of the current UTC day, as the database has it. */
    const toEndOfDay = async (): Promise<number> =>
      (
        await pool.query<{ s: number }>(
          `SELECT ceil(extract(epoch FROM
                    date_trunc('day', now(), 'UTC') + interval '1 day' - now()))::int AS s`,
        )
      ).rows[0]?.s ?? 0;

    /** The hourly ceilings' refusal, with the wait the window that refused sets. */
    function expectRefusal(
      response: Awaited<ReturnType<typeof attempt>>,
      maxWait: number,
      minWait = 1,
    ): void {
      expect(response.statusCode).toBe(429);
      const retryAfter = Number(response.headers['retry-after']);
      expect(Number.isInteger(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThanOrEqual(minWait);
      expect(retryAfter).toBeLessThanOrEqual(maxWait);
      expect(response.json()).toEqual({
        error: 'rate_limited',
        message: expect.stringMatching(/^Too many attempts\. Try again in \d+ minutes?\.$/),
      });
    }

    /** Moves a subject's daily window to yesterday, as midnight UTC would. */
    const passMidnight = (subject: string, action: string) =>
      pool.query(
        `UPDATE auth_rate_window SET window_start = window_start - interval '1 day'
          WHERE subject = $1 AND action = $2`,
        [subject, action],
      );

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, IdentityModule],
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

      // The hourly ceilings sit above this test's daily one, so only the
      // daily one can refuse the attempts past it below.
      const { rows } = await pool.query<{ action: string; per_hour: number }>(
        `SELECT action, per_hour FROM rate_limit WHERE action IN ('register_ip', 'register_ip48')`,
      );
      const perHour = Object.fromEntries(rows.map((r) => [r.action, r.per_hour]));
      expect(perHour.register_ip).toBeGreaterThan(PER_DAY + 1);
      expect(perHour.register_ip48).toBeGreaterThan(4 * PER_DAY + 2);
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`dc_${RUN}%`]);
      await pool.end();
      await app.close();
    });

    it('refuses an address past its daily ceiling until the UTC day turns; the hourly ceiling still refuses', async () => {
      const ip = `${freshNetwork()}:1::1`;
      const subject = subjectOf('ip', signupAddressOf(ip), options.sessionSecret);

      for (let i = 0; i < PER_DAY; i += 1) expect((await attempt(ip)).statusCode).toBe(400);
      // Another address in the same /64 is the same counter.
      const refused = await attempt(ip.replace(/::1$/, '::2'));
      // The wait runs to midnight UTC: past the hour, unless the day is nearly over.
      const endOfDay = await toEndOfDay();
      expectRefusal(refused, endOfDay + 5, Math.min(endOfDay - 5, 3601));

      // A new day: the address may sign up again.
      await passMidnight(subject, 'register_ip_day');
      expect((await attempt(ip)).statusCode).toBe(400);

      // The hourly ceiling still holds under the daily one: this hour's count
      // set to its ceiling refuses, with a wait within the hour.
      await pool.query(
        `UPDATE auth_rate_window a SET count = l.per_hour
           FROM rate_limit l
          WHERE l.action = a.action AND a.subject = $1 AND a.action = 'register_ip'
            AND a.window_start = date_trunc('hour', now())`,
        [subject],
      );
      expectRefusal(await attempt(ip), 3600);
    });

    it('never counts a refused attempt against a day: one abuser does not use up a shared network (sec-2026-12-11-01)', async () => {
      const network = freshNetwork();
      const ip = `${network}:1::1`;
      const address = subjectOf('ip', signupAddressOf(ip), options.sessionSecret);
      const wide = subjectOf('ip', signupWideNetworkOf(ip) ?? '', options.sessionSecret);
      const today = async (subject: string, action: string) =>
        (
          await pool.query<{ count: number }>(
            `SELECT count FROM auth_rate_window
              WHERE subject = $1 AND action = $2
                AND window_start = date_trunc('day', now(), 'UTC')`,
            [subject, action],
          )
        ).rows[0]?.count ?? 0;

      // One attempt counted, then this /64's hour is full.
      expect((await attempt(ip)).statusCode).toBe(400);
      await pool.query(
        `UPDATE auth_rate_window a SET count = l.per_hour
           FROM rate_limit l
          WHERE l.action = a.action AND a.subject = $1 AND a.action = 'register_ip'
            AND a.window_start = date_trunc('hour', now())`,
        [address],
      );
      // Attempts the hourly ceiling refuses leave both days as they were.
      for (let i = 0; i < 4 * PER_DAY + 2; i += 1) expectRefusal(await attempt(ip), 3600);
      expect(await today(address, 'register_ip_day')).toBe(1);
      expect(await today(wide, 'register_ip48_day')).toBe(1);

      // Another /64 fills its own day; attempts past it leave the /48's day alone.
      const other = `${network}:2::1`;
      for (let i = 0; i < PER_DAY; i += 1) expect((await attempt(other)).statusCode).toBe(400);
      for (let i = 0; i < 4 * PER_DAY; i += 1) {
        expect((await attempt(other)).statusCode).toBe(429);
      }
      expect(await today(wide, 'register_ip48_day')).toBe(1 + PER_DAY);

      // So the rest of the /48 still signs up.
      expect((await attempt(`${network}:3::1`)).statusCode).toBe(400);
    });

    it('counts an IPv4 address whole against the daily ceiling', async () => {
      const b = randomBytes(2);
      const ip = `198.18.${String(b[0] ?? 0)}.${String(b[1] ?? 0)}`;
      for (let i = 0; i < PER_DAY; i += 1) expect((await attempt(ip)).statusCode).toBe(400);
      expect((await attempt(ip)).statusCode).toBe(429);
    });

    it('holds an IPv6 /48 to four times the daily ceiling across its /64s', async () => {
      const network = freshNetwork();
      const wide = subjectOf(
        'ip',
        signupWideNetworkOf(`${network}:1::1`) ?? '',
        options.sessionSecret,
      );
      // Four /64s, each to its own daily ceiling: twelve sign-ups in the /48.
      for (let net = 1; net <= 4; net += 1) {
        for (let i = 0; i < PER_DAY; i += 1) {
          expect((await attempt(`${network}:${String(net)}::1`)).statusCode).toBe(400);
        }
      }
      // A fifth, fresh /64 is refused by the /48's daily ceiling alone.
      expectRefusal(await attempt(`${network}:5::1`), (await toEndOfDay()) + 5);

      // A new day for the /48 lets a fresh /64 in.
      await passMidnight(wide, 'register_ip48_day');
      expect((await attempt(`${network}:6::1`)).statusCode).toBe(400);
    });
  },
);
