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
import { CaptureMailer, MAILER } from './internal/mailer';

// T-2000: changing the password while signed in, against the real schema.
// The current password is held to the sign-in ceilings at the numbers the
// migration ships (read from `rate_limit`, never lowered here); on success
// every other session of the account ends and the one that asked stays.
// Skipped, visibly, without DATABASE_URL.
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const PASSWORD = 'correct horse battery staple';
const NEW_PASSWORD = 'a brand new passphrase';

const options: IdentityOptions = {
  ...DEFAULT_IDENTITY_OPTIONS,
  sessionSecret: 'password-change-secret-'.repeat(2),
  webBaseUrl: 'http://web.test',
  cookieSecure: false,
};

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const match = /^fmip_session=([^;]*)/.exec(header ?? '');
  return match?.[1] ?? '';
}

/** A documentation-range IPv6 address nobody else's run will use. */
function freshIp(): string {
  const hex = randomBytes(8).toString('hex');
  return `2001:db8:${hex.slice(0, 4)}:${hex.slice(4, 8)}::${hex.slice(8, 12)}`;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'POST /auth/password/change',
  { timeout: 120_000 },
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    let ceiling = 0;

    const post = (url: string, payload: Record<string, unknown>, session?: string, ip?: string) =>
      app.inject({
        method: 'POST',
        url,
        payload,
        headers: {
          ...(session === undefined ? {} : { cookie: `fmip_session=${session}` }),
          ...(ip === undefined ? {} : { 'x-fmip-client-ip': ip }),
        },
      });
    const me = (session: string) =>
      app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { cookie: `fmip_session=${session}` },
      });
    const change = (session: string | undefined, current: string, next: string, ip?: string) =>
      post('/auth/password/change', { current_password: current, new_password: next }, session, ip);
    const login = async (username: string, password: string): Promise<string | null> => {
      const response = await post('/auth/login', { identifier: username, password });
      return response.statusCode === 200 ? cookieValue(response.headers['set-cookie']) : null;
    };

    /** A fresh member, signed in twice: two sessions of one account. */
    async function member(
      tag: string,
      mailbox = `pc_${RUN}_${tag}`,
    ): Promise<{ username: string; a: string; b: string }> {
      const username = `pc_${RUN}_${tag}`;
      const created = await post('/auth/register', {
        username,
        display_name: 'Password Changer',
        email: `${mailbox}@example.test`,
        password: PASSWORD,
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      });
      expect(created.statusCode, created.body).toBe(201);
      const b = await login(username, PASSWORD);
      expect(b).not.toBeNull();
      return { username, a: cookieValue(created.headers['set-cookie']), b: b! };
    }

    const idOf = async (username: string): Promise<string> =>
      (
        await pool.query<{ id: string }>(`SELECT id FROM user_account WHERE username = $1`, [
          username,
        ])
      ).rows[0]!.id;

    /** The account's password-change audit rows. */
    const audits = async (username: string) =>
      (
        await pool.query<{
          actor_id: string;
          action: string;
          target_type: string;
          target_id: string;
          reason: string;
          previous: unknown;
          next: unknown;
        }>(
          `SELECT actor_id, action, target_type, target_id, reason, previous, next
             FROM audit_log WHERE action = 'identity.password_changed' AND target_id = $1`,
          [await idOf(username)],
        )
      ).rows;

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

      const { rows } = await pool.query<{ per_hour: number }>(
        `SELECT per_hour FROM rate_limit WHERE action = 'login_failure_account'`,
      );
      ceiling = rows[0]?.per_hour ?? 0;
      expect(ceiling).toBeGreaterThan(0);
    });

    afterAll(async () => {
      // The audit rows hold the accounts (ON DELETE RESTRICT) and refuse a
      // delete by trigger: they go first, with the triggers off.
      await withTriggersOff(pool, async (c) => {
        await c.query(
          `DELETE FROM audit_log WHERE actor_id IN
             (SELECT id FROM user_account WHERE username LIKE $1)`,
          [`pc_${RUN}%`],
        );
      });
      await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`pc_${RUN}%`]);
      await pool.end();
      await app.close();
    });

    it('is 401 without a session, and changes nothing', async () => {
      const response = await change(undefined, PASSWORD, NEW_PASSWORD);
      expect(response.statusCode).toBe(401);
    });

    it('signs out the other session, keeps this one, and swaps the passwords', async () => {
      const { username, a, b } = await member('two');

      const response = await change(a, PASSWORD, NEW_PASSWORD, freshIp());
      expect(response.statusCode, response.body).toBe(204);

      expect((await me(a)).statusCode).toBe(200);
      expect((await me(b)).statusCode).toBe(401);
      expect(await login(username, PASSWORD)).toBeNull();
      expect(await login(username, NEW_PASSWORD)).not.toBeNull();

      // Rule 10: one audit row, the member as actor and target, how many
      // sessions ended, and nothing of either password.
      const rows = await audits(username);
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row).toMatchObject({
        action: 'identity.password_changed',
        target_type: 'user_account',
        reason: 'self-service password change',
        previous: null,
        next: { sessions_signed_out: 1 },
      });
      expect(row!.actor_id).toBe(row!.target_id);
      expect(row!.target_id).toBe(await idOf(username));
      expect(JSON.stringify(row)).not.toMatch(/scrypt|passphrase|secret_hash/i);
    });

    it("refuses a new password built from the account's username or address, and changes nothing", async () => {
      for (const [tag, mailbox, word] of [
        ['user', undefined, `pc_${RUN}_user`],
        ['mail', `box${RUN}`, `box${RUN}`],
      ] as const) {
        const { username, a, b } = await member(tag, mailbox);
        const response = await change(a, PASSWORD, `my ${word} rocks`, freshIp());
        expect(response.statusCode, response.body).toBe(400);
        expect(response.json()).toEqual({
          error: 'validation',
          message: 'The password was not changed.',
          fields: { new_password: 'must not contain your username or e-mail' },
        });
        expect((await me(b)).statusCode).toBe(200);
        expect(await login(username, PASSWORD)).not.toBeNull();
        expect(await audits(username)).toHaveLength(0);
      }
    });

    it('refuses a wrong current password as a field error, and changes nothing', async () => {
      const { username, a, b } = await member('wrong');

      const response = await change(a, 'not the password', NEW_PASSWORD, freshIp());
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: 'validation',
        message: 'The password was not changed.',
        fields: { current_password: 'is not right' },
      });
      expect((await me(b)).statusCode).toBe(200);
      expect(await login(username, PASSWORD)).not.toBeNull();
      expect(await audits(username)).toHaveLength(0);
    });

    it('refuses a new password that is too short or is the current one', async () => {
      const { a, b } = await member('rules');

      const short = await change(a, PASSWORD, 'short', freshIp());
      expect(short.statusCode).toBe(400);
      expect(Object.keys((short.json() as { fields: object }).fields)).toEqual(['new_password']);
      const same = await change(a, PASSWORD, PASSWORD, freshIp());
      expect(same.statusCode).toBe(400);
      expect((same.json() as { fields: Record<string, string> }).fields.new_password).toBe(
        'must differ from the current password',
      );
      expect((await me(b)).statusCode).toBe(200);
    });

    it('holds wrong current passwords to the sign-in ceiling, sharing its lock', async () => {
      const { username, a, b } = await member('limit');
      for (let n = 1; n <= ceiling; n += 1) {
        expect((await change(a, `wrong guess ${n}`, NEW_PASSWORD, freshIp())).statusCode).toBe(400);
      }
      // Past the ceiling even the right one is refused, from any address.
      const refused = await change(a, PASSWORD, NEW_PASSWORD, freshIp());
      expect(refused.statusCode).toBe(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(
        (await post('/auth/login', { identifier: username, password: PASSWORD })).statusCode,
      ).toBe(429);
      expect((await me(b)).statusCode).toBe(200);
    });
  },
);
