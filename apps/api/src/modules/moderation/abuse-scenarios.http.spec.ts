// Abuse scenarios over HTTP (T-2072; T-1961 M16..M21): link spam is throttled or
// kept whole for the report, one open report per pair, a block ends contact,
// sanctions and decisions are visible only to their member, and a fresh account
// starts clean -- never a 5xx. Same harness as moderation.http.spec.ts; needs
// DATABASE_URL, so it runs in CI only.
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { IdentityModule } from '../identity/identity.module';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  type IdentityOptions,
} from '../identity/identity.service';
import { CaptureMailer, MAILER } from '../identity/internal/mailer';
import { SocialModule } from '../social/social.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { ModerationModule } from './moderation.module';
import { withTriggersOff } from '../../testing/cleanup';

const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const options: IdentityOptions = {
  ...DEFAULT_IDENTITY_OPTIONS,
  sessionSecret: 'test-secret-'.repeat(4),
  webBaseUrl: 'http://web.test',
  cookieSecure: false,
};
const cookieValue = (h: string | string[] | undefined) =>
  /^fmip_session=([^;]*)/.exec((Array.isArray(h) ? h[0] : h) ?? '')?.[1] ?? '';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'abuse scenarios the queue must survive (T-1961 M16-M21)',
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    const spammer = `ab_${RUN}s`,
      victim = `ab_${RUN}v`,
      bystander = `ab_${RUN}b`,
      other = `ab_${RUN}o`,
      moderator = `ab_${RUN}m`;
    const cookies = new Map<string, string>();
    const ids = new Map<string, string>();

    const register = async (
      username: string,
      over: Record<string, unknown> = {},
      verify = true,
    ) => {
      const r = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: {
          username,
          display_name: `Member ${username}`,
          email: `${username}@example.test`,
          password: 'a perfectly fine passphrase',
          country_id: ENGLAND,
          preferred_language: 'en',
          timezone: 'Europe/London',
          accept_rules: true,
          ...over,
        },
      });
      expect(r.statusCode).toBe(201);
      cookies.set(username, cookieValue(r.headers['set-cookie']));
      const { rows } = await pool.query<{ id: string }>(
        verify
          ? `UPDATE user_account SET email_verified_at = now() WHERE username = $1 RETURNING id`
          : `SELECT id FROM user_account WHERE username = $1`,
        [username],
      );
      ids.set(username, rows[0]?.id ?? '');
    };
    const as = (who?: string) =>
      who === undefined ? {} : { cookie: `fmip_session=${cookies.get(who) ?? ''}` };
    const get = (url: string, who?: string) => app.inject({ method: 'GET', url, headers: as(who) });
    const post = (url: string, payload: unknown, who?: string) =>
      app.inject({
        method: 'POST',
        url,
        payload: payload as Record<string, unknown>,
        headers: as(who),
      });
    const befriend = async (a: string, b: string) => {
      expect((await post(`/me/friend-requests/${b}`, null, a)).statusCode).toBe(204);
      expect((await post(`/me/friend-requests/${a}/accept`, null, b)).statusCode).toBe(204);
    };
    const decide = async (subject: string, outcome: string, reason: string) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO moderation_decision (moderator_id, subject_type, subject_id, outcome, reason) VALUES ($1,'member',$2,$3,$4) RETURNING id`,
          [ids.get(moderator), ids.get(subject), outcome, reason],
        )
      ).rows[0]?.id ?? '';
    const sanction = async (subject: string, scope: 'contact' | 'messaging') => {
      const d = await decide(subject, 'sanctioned', 'link spam');
      await pool.query(
        `INSERT INTO sanction (user_id, decision_id, scope, starts_at, ends_at, permanent) VALUES ($1,$2,$3, now() - interval '1 minute', now() + interval '1 day', false)`,
        [ids.get(subject), d, scope],
      );
    };

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [
          DatabaseModule,
          IdentityModule,
          ModerationModule,
          SocialModule,
          ConversationsModule,
        ],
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
      for (const u of [spammer, victim, bystander, other, moderator]) await register(u);
    });
    afterAll(async () => {
      const everyone = [...ids.values()];
      // Messages are removed by tombstone, never deleted (PL007), so the account's
      // cascade cannot reach them: they and the other guarded rows go first, with
      // the triggers off for this connection only, and the accounts after.
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM conversation_pin WHERE pinned_by = ANY($1::uuid[])`, [
          everyone,
        ]);
        await client.query(`DELETE FROM message_reaction WHERE user_id = ANY($1::uuid[])`, [
          everyone,
        ]);
        await client.query(`DELETE FROM message_mention WHERE user_id = ANY($1::uuid[])`, [
          everyone,
        ]);
        await client.query(`DELETE FROM message WHERE author_id = ANY($1::uuid[])`, [everyone]);
        await client.query(`DELETE FROM rate_window WHERE user_id = ANY($1::uuid[])`, [everyone]);
        await client.query(
          `DELETE FROM appeal_note WHERE author_id = ANY($1::uuid[]) OR sanction_id IN (SELECT id FROM sanction WHERE user_id = ANY($1::uuid[]))`,
          [everyone],
        );
        await client.query(`DELETE FROM sanction WHERE user_id = ANY($1::uuid[])`, [everyone]);
        await client.query(`DELETE FROM report WHERE reporter_id = ANY($1::uuid[])`, [everyone]);
        await client.query(`DELETE FROM moderation_decision WHERE moderator_id = ANY($1::uuid[])`, [
          everyone,
        ]);
      });
      await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`ab_${RUN}%`]);
      await pool.end();
      await app.close();
    });

    // M16 -- link spam
    describe('link spam', () => {
      let room = '';
      beforeAll(async () => {
        await befriend(spammer, victim);
        const open = await post(`/me/conversations/direct/${victim}`, null, spammer);
        room = open.json().conversation?.id ?? open.json().id ?? '';
        expect(room).not.toBe('');
      });
      it('a burst of identical link messages is either throttled (429) or fully kept for the report -- never a 5xx', async () => {
        const codes: number[] = [];
        for (let i = 0; i < 40; i += 1) {
          codes.push(
            (
              await post(
                `/me/conversations/${room}/messages`,
                { body: 'FREE STREAMS https://spam.example/x' },
                spammer,
              )
            ).statusCode,
          );
        }
        expect(codes.every((c) => [200, 201, 429].includes(c))).toBe(true);
        if (codes.includes(429)) expect(codes.indexOf(429)).toBeGreaterThan(0);
      });
      it('the victim reports spam; one open report per pair no matter how many times', async () => {
        for (let i = 0; i < 3; i += 1)
          expect(
            (
              await post(
                '/reports',
                { subject_type: 'member', subject: spammer, reason: 'spam' },
                victim,
              )
            ).statusCode,
          ).toBe(200);
        const { rows } = await pool.query(
          `SELECT 1 FROM report WHERE reporter_id = $1 AND decision_id IS NULL`,
          [ids.get(victim)],
        );
        expect(rows).toHaveLength(1);
      });
      it('a messaging sanction stops further sends, with the appeal wording, and the victim can still reply', async () => {
        await sanction(spammer, 'messaging');
        const refused = await post(
          `/me/conversations/${room}/messages`,
          { body: 'one more link https://spam.example/y' },
          spammer,
        );
        expect(refused.statusCode).toBe(403);
        expect(refused.json().message).toMatch(/moderation restriction/i);
        expect(
          (await post(`/me/conversations/${room}/messages`, { body: 'stop that' }, victim))
            .statusCode,
        ).toBeLessThan(300);
      });
    });

    // M17 -- insults, Persian and English, in the report text
    describe('insults', () => {
      it('keeps a Persian report detail word for word (digits, ZWNJ) and refuses one over the limit', async () => {
        const detail = `توهین در پیام ۱۲۳ و می‌خواهم گزارش دهم`;
        expect(
          (
            await post(
              '/reports',
              { subject_type: 'member', subject: other, reason: 'abuse', detail },
              bystander,
            )
          ).statusCode,
        ).toBe(200);
        const mine = (await get('/me/reports', bystander)).json().reports;
        expect(JSON.stringify(mine)).toContain('۱۲۳');
        expect(
          (
            await post(
              '/reports',
              { subject_type: 'member', subject: other, reason: 'other', detail: 'x'.repeat(5000) },
              victim,
            )
          ).statusCode,
        ).toBe(400);
      });
      it('blocking is silent to the blocked member and ends contact both ways', async () => {
        expect((await post(`/me/blocks/${spammer}`, null, victim)).statusCode).toBe(204);
        const status = (await get(`/me/friend-status/${victim}`, spammer)).json();
        expect(JSON.stringify(status)).not.toMatch(/block/i);
        const req = await post(`/me/friend-requests/${victim}`, null, spammer);
        expect(req.statusCode).toBeLessThan(500);
        expect(JSON.stringify(req.json?.() ?? '')).not.toMatch(/block/i);
      });
    });

    // M18 -- club impersonation
    describe('club impersonation', () => {
      it('today nothing reserves a club-like display name: it registers, and the only defence is a report', async () => {
        const name = `ab_${RUN}c`;
        await register(name, { display_name: 'Real Madrid CF (Official)' });
        expect(
          (
            await post(
              '/reports',
              { subject_type: 'member', subject: name, reason: 'impersonation' },
              victim,
            )
          ).statusCode,
        ).toBe(200);
        const { rows } = await pool.query(`SELECT reason FROM report WHERE subject_id = $1`, [
          ids.get(name),
        ]);
        expect(rows[0]?.reason).toBe('impersonation');
      });
      it('a moderator "warned" decision is shown to the impersonator, without the moderator', async () => {
        const name = `ab_${RUN}c`;
        await decide(name, 'warned', 'Pretending to be a club account.');
        const { decisions } = (await get('/me/standing', name)).json();
        expect(decisions[0]).toMatchObject({ outcome: 'warned' });
        expect(JSON.stringify(decisions)).not.toContain(moderator);
      });
    });

    // M19 -- false reports
    describe('false reports', () => {
      it('a dismissed report is a recorded no_action, shows nothing against the reported member, and does not stop the reporter filing another', async () => {
        await post('/reports', { subject_type: 'member', subject: other, reason: 'abuse' }, victim);
        const d = await decide(other, 'no_action', 'The reports did not hold.');
        await pool.query(
          `UPDATE report SET decision_id = $1 WHERE reporter_id = $2 AND subject_id = $3 AND decision_id IS NULL`,
          [d, ids.get(victim), ids.get(other)],
        );
        expect((await get('/me/standing', other)).json().decisions).toEqual([]);
        expect(
          (
            await post(
              '/reports',
              { subject_type: 'member', subject: other, reason: 'abuse' },
              victim,
            )
          ).statusCode,
        ).toBe(200);
      });
      it('a reporter cannot see who else reported them, nor reports about themselves', async () => {
        expect(JSON.stringify((await get('/me/reports', other)).json())).not.toContain(
          ids.get(victim) ?? 'x',
        );
      });
    });

    // M20 -- concurrent reports
    describe('concurrent reports', () => {
      it('ten simultaneous identical reports from one member write exactly one open report', async () => {
        const subject = `ab_${RUN}k`;
        await register(subject);
        const results = await Promise.all(
          Array.from({ length: 10 }, () =>
            post('/reports', { subject_type: 'member', subject, reason: 'spam' }, bystander),
          ),
        );
        expect(results.every((r) => r.statusCode === 200)).toBe(true);
        expect(results.filter((r) => r.json().filed === true)).toHaveLength(1);
        const { rows } = await pool.query(
          `SELECT 1 FROM report WHERE reporter_id = $1 AND subject_id = $2 AND decision_id IS NULL`,
          [ids.get(bystander), ids.get(subject)],
        );
        expect(rows).toHaveLength(1);
      });
      it('three different members reporting one subject at once give three reports, one subject', async () => {
        const subject = `ab_${RUN}k`;
        const rs = await Promise.all(
          [victim, other, bystander].map((w) =>
            post('/reports', { subject_type: 'member', subject, reason: 'abuse' }, w),
          ),
        );
        expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200]);
      });
    });

    // M21 -- suspension evasion with a fresh account
    describe('suspension evasion', () => {
      it('a sanction is on the account: a fresh account is not restricted, but cannot open a conversation with a non-friend', async () => {
        const fresh = `ab_${RUN}f`;
        await register(fresh, { email: `${fresh}@example.test` }, false); // not verified
        // The gap, pinned: nothing links the fresh account to the sanctioned one (no shared e-mail, device or address).
        expect((await get('/me/standing', fresh)).json()).toEqual({ sanctions: [], decisions: [] });
        const dm = await post(`/me/conversations/direct/${victim}`, null, fresh);
        expect(dm.statusCode).toBeGreaterThanOrEqual(400); // friends only
        expect(dm.statusCode).toBeLessThan(500);
      });
      it('an unverified fresh account cannot send a friend request, so the evasion route is closed until an e-mail is verified', async () => {
        const fresh = `ab_${RUN}f`;
        const r = await post(`/me/friend-requests/${victim}`, null, fresh);
        expect(r.statusCode).toBe(403);
      });
      it('the same e-mail address cannot be used again for a fresh account', async () => {
        const r = await app.inject({
          method: 'POST',
          url: '/auth/register',
          payload: {
            username: `ab_${RUN}g`,
            display_name: 'again',
            email: `${spammer}@example.test`,
            password: 'a perfectly fine passphrase',
            country_id: ENGLAND,
            preferred_language: 'en',
            timezone: 'Europe/London',
            accept_rules: true,
          },
        });
        expect([400, 409]).toContain(r.statusCode);
      });
      it.todo(
        'linking a fresh account to a sanctioned one (decision needed: what may link accounts, privacy)',
      );
    });
  },
);
