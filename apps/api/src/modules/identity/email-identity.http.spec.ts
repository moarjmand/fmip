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
import { canonicalEmail } from './internal/email-identity';
import { CaptureMailer, MAILER } from './internal/mailer';

// The sign-up identity rules against the real schema (T-2069, D-506;
// sec-2026-12-06-03, sec-2026-12-10-01): one mailbox opens one account
// however it is spelled, every spelling signs in to it and can reset it, and
// the sign-up counters key an IPv6 address by its /64 and its /48. Skipped,
// visibly, without DATABASE_URL.
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
// Registration counts the attempt, then refuses the country: the counters
// move without creating an account.
const NO_COUNTRY = '00000000-0000-4000-8000-00000000ffff';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const PASSWORD = 'correct horse battery staple';

const options: IdentityOptions = {
  ...DEFAULT_IDENTITY_OPTIONS,
  sessionSecret: 'signup-identity-secret-'.repeat(2),
  webBaseUrl: 'http://web.test',
  cookieSecure: false,
};

function tokenFromMail(text: string): string {
  const match = /token=([A-Za-z0-9_-]+)/.exec(text);
  if (match?.[1] === undefined) throw new Error(`no token in mail:\n${text}`);
  return match[1];
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'sign-up identity (T-2069)',
  { timeout: 120_000 },
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    const mailer = new CaptureMailer();

    const post = (url: string, payload: unknown, extra: Record<string, string> = {}) =>
      app.inject({
        method: 'POST',
        url,
        payload: payload as Record<string, unknown>,
        headers: extra,
      });

    const registration = (n: string, email: string, over: Record<string, unknown> = {}) => ({
      username: `si_${RUN}_${n}`,
      display_name: 'Identity Tester',
      email,
      password: PASSWORD,
      country_id: ENGLAND,
      preferred_language: 'en',
      timezone: 'Europe/London',
      accept_rules: true,
      ...over,
    });

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, IdentityModule],
      })
        .overrideProvider(MAILER)
        .useValue(mailer)
        .overrideProvider(IDENTITY_OPTIONS)
        .useValue(options)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = new Pool({ connectionString: DATABASE_URL });
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`si\\_${RUN}%`]);
      await pool.end();
      await app.close();
    });

    it('computes in the database the canonical address the API computes', async () => {
      const cases = [
        'name@example.com',
        'name+farm1@example.com',
        'name+a+b@example.org',
        'first.last@example.com',
        'first.last+x@example.com',
        'first.last@gmail.com',
        'f.i.r.s.t.last+tag@gmail.com',
        'first.last@googlemail.com',
        'first.last@gmail.co',
        'first.last@mail.gmail.com',
        '+tag@example.com',
        '...@gmail.com',
        'deleted-0b5c1e7e-4d1a-4f39-9f7e-0f7a1c2b3d4e@deleted.invalid',
      ];
      const { rows } = await pool.query<{ typed: string; canonical: string }>(
        `SELECT typed, canonical_email(typed) AS canonical FROM unnest($1::text[]) AS typed`,
        [cases],
      );
      expect(rows.map((r) => [r.typed, r.canonical])).toEqual(
        cases.map((typed) => [typed, canonicalEmail(typed)]),
      );
    });

    it('refuses a second account for one mailbox, as a taken address, and keeps the address as typed', async () => {
      const typed = `si.${RUN}.one@gmail.com`;
      const first = await post('/auth/register', registration('one', typed));
      expect(first.statusCode).toBe(201);
      const stored = await pool.query<{ email: string; email_canonical: string }>(
        `SELECT email, email_canonical FROM user_account WHERE username = $1`,
        [`si_${RUN}_one`],
      );
      expect(stored.rows[0]).toEqual({ email: typed, email_canonical: `si${RUN}one@gmail.com` });

      for (const [n, spelling] of [
        ['p', `si.${RUN}.one+second@gmail.com`],
        ['d', `si${RUN}one@gmail.com`],
        ['g', `s.i.${RUN}.one@googlemail.com`],
      ] as const) {
        const again = await post('/auth/register', registration(`one${n}`, spelling));
        expect(again.statusCode).toBe(409);
        expect(again.json()).toEqual({
          error: 'conflict',
          message: 'Already taken.',
          fields: { email: 'already taken' },
        });
      }

      // A plus-tag is cut on every domain; dots elsewhere are a different mailbox.
      const plain = `si_${RUN}_two@example.test`;
      expect((await post('/auth/register', registration('two', plain))).statusCode).toBe(201);
      const tagged = await post(
        '/auth/register',
        registration('twot', `si_${RUN}_two+farm@example.test`),
      );
      expect(tagged.statusCode).toBe(409);
      expect(tagged.json().fields).toEqual({ email: 'already taken' });
      const dotted = await post(
        '/auth/register',
        registration('twod', `si_${RUN}.two@example.test`),
      );
      expect(dotted.statusCode).toBe(201);
    });

    it('signs every spelling in to the one account, and lets the real owner reset it (sec-2026-12-10-01)', async () => {
      // Somebody opens the account with a dotted, tagged spelling of a mailbox.
      const opened = `s.i.${RUN}.own+x@gmail.com`;
      expect((await post('/auth/register', registration('own', opened))).statusCode).toBe(201);

      // Every spelling of the mailbox signs in to it.
      for (const identifier of [opened, `si${RUN}own@gmail.com`, `S.I${RUN}OWN+y@googlemail.com`]) {
        const login = await post('/auth/login', { identifier, password: PASSWORD });
        expect(login.statusCode).toBe(200);
        expect(login.json().user.username).toBe(`si_${RUN}_own`);
      }

      // The mailbox's owner, typing the plain address, gets a reset e-mail at
      // the address the account holds (the same mailbox) and can take it back.
      const before = mailer.sent.length;
      const forgot = await post('/auth/password/forgot', { email: `si${RUN}own@gmail.com` });
      expect(forgot.statusCode).toBe(202);
      const mail = mailer.sent.slice(before).find((m) => m.to === opened);
      expect(mail).toBeDefined();
      const newPassword = 'a different horse battery staple';
      const reset = await post('/auth/password/reset', {
        token: tokenFromMail(mail?.text ?? ''),
        password: newPassword,
      });
      expect(reset.statusCode).toBe(200);
      expect(
        (await post('/auth/login', { identifier: `si${RUN}own@gmail.com`, password: newPassword }))
          .statusCode,
      ).toBe(200);
    });

    it('counts wrong passwords for every spelling of a mailbox under one counter', async () => {
      const typed = `si_${RUN}_guess@example.test`;
      const account = subjectOf('account', typed, options.sessionSecret);
      for (const identifier of [
        `si_${RUN}_guess+1@example.test`,
        `si_${RUN}_guess+2@example.test`,
      ]) {
        const wrong = await post('/auth/login', { identifier, password: 'not the password' });
        expect(wrong.statusCode).toBe(401);
      }
      const { rows } = await pool.query<{ count: number }>(
        `SELECT count FROM auth_rate_window
          WHERE subject = $1 AND action = 'login_failure_account'
            AND window_start = date_trunc('hour', now())`,
        [account],
      );
      expect(rows[0]?.count).toBe(2);
    });

    it('counts sign-ups by an IPv6 address’s /64 and /48 and by the canonical address', async () => {
      // 3fff::/20 (RFC 9637, documentation): no other suite's addresses, so
      // this run's /48 is its own.
      const hex = randomBytes(4).toString('hex');
      const prefix = `3fff:${hex.slice(0, 4)}:${hex.slice(4, 8)}:1`;
      const subject = subjectOf('ip', signupAddressOf(`${prefix}::1`), options.sessionSecret);
      const wide = subjectOf(
        'ip',
        signupWideNetworkOf(`${prefix}::1`) ?? '',
        options.sessionSecret,
      );
      const account = subjectOf('account', `si_${RUN}_count@example.test`, options.sessionSecret);
      const count = async (s: string, action: string) =>
        (
          await pool.query<{ count: number }>(
            `SELECT count FROM auth_rate_window
              WHERE subject = $1 AND action = $2 AND window_start = date_trunc('hour', now())`,
            [s, action],
          )
        ).rows[0]?.count ?? 0;

      const other64 = `${prefix.slice(0, -1)}2`;
      for (const [i, ip] of [`${prefix}::1`, `${prefix}::ffff:0:2`, `${other64}::3`].entries()) {
        const response = await post(
          '/auth/register',
          registration(`cnt${i}`, `si_${RUN}_count+${i}@example.test`, {
            country_id: NO_COUNTRY,
          }),
          { 'x-fmip-client-ip': ip },
        );
        expect(response.statusCode).toBe(400);
      }
      // Two addresses in one /64 are one counter; three plus-tags are one mailbox.
      expect(await count(subject, 'register_ip')).toBe(2);
      expect(await count(account, 'register_account')).toBe(3);
      // The /48 counts all three, the other /64 too, under its own, higher ceiling.
      expect(await count(wide, 'register_ip48')).toBe(3);
      const ceilings = await pool.query<{ action: string; per_hour: number }>(
        `SELECT action, per_hour FROM rate_limit WHERE action IN ('register_ip', 'register_ip48')`,
      );
      const perHour = Object.fromEntries(ceilings.rows.map((r) => [r.action, r.per_hour]));
      expect(perHour.register_ip48).toBe(4 * (perHour.register_ip ?? 0));
    });
  },
);
