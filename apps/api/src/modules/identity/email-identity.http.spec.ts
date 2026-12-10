import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { IdentityModule } from './identity.module';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  type IdentityOptions,
} from './identity.service';
import { subjectOf } from './internal/auth-rate-limit';
import { canonicalEmail, deletedEmailKeyOf } from './internal/email-identity';
import { CaptureMailer, MAILER } from './internal/mailer';

// The sign-up identity rules against the real schema (T-2069, D-506;
// sec-2026-12-06-03): one mailbox opens one account however it is spelled, a
// deleted account's address is held for 30 days as an HMAC, and the sign-up
// counters key an IPv6 address by its /64. Skipped, visibly, without
// DATABASE_URL.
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

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return /^fmip_session=([^;]*)/.exec(header ?? '')?.[1] ?? '';
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'sign-up identity (T-2069)',
  { timeout: 120_000 },
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    const holds: string[] = [];
    // The deleted account's id: its tombstone no longer carries this run's name.
    const tombstones: string[] = [];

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
      await pool.query(`DELETE FROM deleted_email_hold WHERE email_hmac = ANY($1::text[])`, [
        holds,
      ]);
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM user_account WHERE username LIKE $1`,
        [`si\\_${RUN}%`],
      );
      const ids = [...rows.map((r) => r.id), ...tombstones];
      await withTriggersOff(pool, async (c) => {
        await c.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [ids]);
        await c.query(`DELETE FROM retired_username WHERE username LIKE $1`, [`si\\_${RUN}%`]);
      });
      await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [ids]);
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

    it('holds a deleted account’s address for 30 days as an HMAC, and refuses it at sign-up', async () => {
      const typed = `si_${RUN}_gone+x@example.test`;
      const created = await post('/auth/register', registration('gone', typed));
      expect(created.statusCode).toBe(201);
      const key = deletedEmailKeyOf(typed, options.sessionSecret);
      holds.push(key);
      const gone = await pool.query<{ id: string }>(
        `SELECT id FROM user_account WHERE username = $1`,
        [`si_${RUN}_gone`],
      );
      tombstones.push(gone.rows[0]?.id ?? '');

      const deleted = await post(
        '/auth/account/delete',
        { password: PASSWORD, confirm: `si_${RUN}_gone` },
        { cookie: `fmip_session=${cookieValue(created.headers['set-cookie'])}` },
      );
      expect(deleted.statusCode).toBe(204);

      const held = await pool.query<{ email_hmac: string; days: number }>(
        `SELECT email_hmac, round(extract(epoch FROM held_until - now()) / 86400)::int AS days
           FROM deleted_email_hold WHERE email_hmac = $1`,
        [key],
      );
      expect(held.rows).toEqual([{ email_hmac: key, days: 30 }]);
      // Nothing in the table is the address, or any spelling of it, in clear.
      const clear = await pool.query(`SELECT 1 FROM deleted_email_hold WHERE email_hmac ILIKE $1`, [
        `%si\\_${RUN}\\_gone%`,
      ]);
      expect(clear.rowCount).toBe(0);

      // The address, and another spelling of it, is answered as a taken one.
      for (const [n, spelling] of [
        ['a', typed],
        ['b', `si_${RUN}_gone@example.test`],
      ] as const) {
        const again = await post('/auth/register', registration(`back${n}`, spelling));
        expect(again.statusCode).toBe(409);
        expect(again.json().fields).toEqual({ email: 'already taken' });
      }

      // Once the hold has ended the address may open an account again.
      await pool.query(
        `UPDATE deleted_email_hold SET held_until = now() - interval '1 second' WHERE email_hmac = $1`,
        [key],
      );
      expect((await post('/auth/register', registration('backc', typed))).statusCode).toBe(201);
    });

    it('counts sign-ups by an IPv6 address’s /64 and by the canonical address', async () => {
      const hex = randomBytes(4).toString('hex');
      const prefix = `2001:db8:${hex.slice(0, 4)}:${hex.slice(4, 8)}`;
      const subject = subjectOf('ip', `${prefix}::/64`, options.sessionSecret);
      const account = subjectOf('account', `si_${RUN}_count@example.test`, options.sessionSecret);
      const count = async (s: string, action: string) =>
        (
          await pool.query<{ count: number }>(
            `SELECT count FROM auth_rate_window
              WHERE subject = $1 AND action = $2 AND window_start = date_trunc('hour', now())`,
            [s, action],
          )
        ).rows[0]?.count ?? 0;

      for (const [i, host] of ['1', 'ffff:0:2'].entries()) {
        const response = await post(
          '/auth/register',
          registration(`cnt${i}`, `si_${RUN}_count+${i}@example.test`, {
            country_id: NO_COUNTRY,
          }),
          { 'x-fmip-client-ip': `${prefix}::${host}` },
        );
        expect(response.statusCode).toBe(400);
      }
      // Two addresses in one /64 are one counter; two plus-tags are one mailbox.
      expect(await count(subject, 'register_ip')).toBe(2);
      expect(await count(account, 'register_account')).toBe(2);
    });
  },
);
