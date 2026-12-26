import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { ApiError, ConsoleMemberResponse, ConsoleMembersResponse } from '@fmip/contracts';
import { CONSOLE_MEMBER_FILTERS } from '@fmip/contracts/console';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { SettledPicks } from '../../testing/settled-pick';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { ModerationService } from '../moderation/moderation.service';
import { ConsoleMembersModule } from './console-members.module';

/**
 * T-2288 against the real schema: `GET /console/members` and the lookup by
 * address refuse without a console session; each filter lists whom it says
 * and no one else, and counts what it lists; nothing in an answer is an
 * address, a token or a device; a lookup is audited without the address.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const OPERATOR = { id: randomUUID(), username: `cm_${RUN}`, display_name: 'CM' };

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('console members', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let picks: SettledPicks;
  let signedIn = true;
  const ids: Record<string, string> = {};

  const get = (query: string) => app.inject({ method: 'GET', url: `/console/members?${query}` });
  const lookup = (payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/console/members/lookup', payload });
  /** This spec's own members in a filter, by their short names. */
  const listed = async (filter: string, sort = 'name') => {
    const answer = await get(`q=cm_${RUN}&filter=${filter}&sort=${sort}`);
    expect(answer.statusCode, answer.body).toBe(200);
    return answer
      .json<ConsoleMembersResponse>()
      .members.map((member) => member.username.replace(`cm_${RUN}_`, ''));
  };

  async function member(
    name: string,
    input: { verified?: boolean; days?: number; seen?: number | null; status?: string } = {},
  ): Promise<void> {
    const username = `cm_${RUN}_${name}`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone,
          accepted_rules_at, email_verified_at, created_at, status)
       VALUES ($1, $2, $3, $4, 'en', 'UTC', now(), CASE WHEN $5 THEN now() END,
               now() - make_interval(days => $6), $7) RETURNING id`,
      [
        username,
        `Member ${name}`,
        `${username}@example.test`,
        ENGLAND,
        input.verified ?? true,
        input.days ?? 0,
        input.status ?? 'active',
      ],
    );
    ids[name] = rows[0]!.id;
    const seen = input.seen === undefined ? 0 : input.seen;
    if (seen !== null) {
      await pool.query(
        `INSERT INTO session (user_id, token_hash, created_at, last_seen_at, expires_at, user_agent)
         VALUES ($1, $2, now() - make_interval(days => $3), now() - make_interval(days => $3),
                 now() + interval '1 day', 'Spec browser')`,
        [ids[name], `hash-${username}`, seen],
      );
    }
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    const module = await Test.createTestingModule({
      imports: [DatabaseModule, ConsoleMembersModule],
    })
      .overrideProvider(CONSOLE_OPTIONS)
      .useValue({ secret: 'console-members-secret-'.repeat(3), cookieSecure: false })
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'http://web.test',
        cookieSecure: false,
      })
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => (signedIn ? OPERATOR : null) })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await pool.query(
      `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, $3, 'x')`,
      [OPERATOR.id, OPERATOR.username, OPERATOR.display_name],
    );
    await member('keen', { days: 40 });
    await member('fresh', { days: 1 });
    await member('mailless', { verified: false, days: 3 });
    await member('quiet', { days: 90, seen: 45 });
    await member('unseen', { days: 90, seen: null });
    await member('out', { status: 'suspended', days: 10, seen: 9 });
    await member('gone', { status: 'deleted', days: 60, seen: null });
    picks = new SettledPicks(pool, `cm ${RUN}`);
    await picks.add(ids['keen']!, new Date());
    await pool.query(
      `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'moderator', 'test')`,
      [ids['keen']],
    );
    await pool.query(
      `INSERT INTO report (reporter_id, subject_type, subject_id, reason, detail)
       VALUES ($1, 'member', $2, 'abuse', 'What the reporter wrote')`,
      [ids['keen'], ids['fresh']],
    );
    const decision = await pool.query<{ id: string }>(
      `INSERT INTO moderation_decision (moderator_id, subject_type, subject_id, outcome, reason)
       VALUES ($1, 'member', $2, 'sanctioned', 'test') RETURNING id`,
      [ids['keen'], ids['quiet']],
    );
    await pool.query(
      `INSERT INTO sanction (user_id, decision_id, scope, ends_at, permanent)
       VALUES ($1, $2, 'contact', now() + interval '3 days', false)`,
      [ids['quiet'], decision.rows[0]!.id],
    );
    // The owner of a closed group appeals: nothing answers that, so nothing waits (rev. of T-2288).
    const closing = await pool.query<{ id: string }>(
      `INSERT INTO moderation_decision (moderator_id, subject_type, subject_id, outcome, reason)
       VALUES ($1, 'group', $2, 'group_closed', 'test') RETURNING id`,
      [ids['keen'], randomUUID()],
    );
    await pool.query(
      `INSERT INTO appeal_note (decision_id, author_id, body) VALUES ($1, $2, 'Open it again')`,
      [closing.rows[0]!.id, ids['unseen']],
    );
    // A decision about a member who is suspended since: their page still has it.
    await pool.query(
      `INSERT INTO moderation_decision (moderator_id, subject_type, subject_id, outcome, reason)
       VALUES ($1, 'member', $2, 'warned', 'test')`,
      [ids['keen'], ids['out']],
    );
    // Signed out of, and run out: neither is a sign-in still open.
    await pool.query(
      `INSERT INTO session (user_id, token_hash, created_at, last_seen_at, expires_at, revoked_at)
       VALUES ($1, $2, now() - interval '2 days', now() - interval '2 days',
               now() + interval '1 day', now()),
              ($1, $3, now() - interval '2 days', now() - interval '2 days',
               now() - interval '1 day', NULL)`,
      [ids['keen'], `hash-${RUN}-out`, `hash-${RUN}-old`],
    );
    await pool.query(
      `INSERT INTO email_token (user_id, kind, token_hash, expires_at, mail_outcome, mailed_at)
       VALUES ($1, 'verify_email', $2, now() + interval '1 day', 'failed', now())`,
      [ids['mailless'], `token-${RUN}`],
    );
    await pool.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, next)
       VALUES ($1, 'user.status', 'user_account', $2, 'Spam in two groups',
               '{"status": "suspended", "sessions_ended": 1}'),
              ($3::uuid, 'account.delete', 'user_account', $3::uuid::text, 'Deleted by the member', NULL)`,
      [ids['keen'], ids['out'], ids['gone']],
    );
  }, 60_000);

  afterAll(async () => {
    const all = Object.values(ids);
    await picks.remove();
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM appeal_note WHERE author_id = ANY($1::uuid[])`, [all]);
      await client.query(`DELETE FROM sanction WHERE user_id = ANY($1::uuid[])`, [all]);
      await client.query(`DELETE FROM report WHERE reporter_id = ANY($1::uuid[])`, [all]);
      await client.query(`DELETE FROM moderation_decision WHERE moderator_id = ANY($1::uuid[])`, [
        all,
      ]);
      await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [all]);
      await client.query(`DELETE FROM console_audit WHERE actor_id = $1`, [OPERATOR.id]);
    });
    await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [all]);
    await pool.query(`DELETE FROM console_user WHERE id = $1`, [OPERATOR.id]);
    await pool.end();
    await app.close();
  });

  it('refuses without a console session, before it judges what was typed', async () => {
    signedIn = false;
    expect((await get('filter=nonsense')).statusCode).toBe(401);
    expect((await lookup({ email: 'nonsense' })).statusCode).toBe(401);
    signedIn = true;
    expect((await get('filter=nonsense')).statusCode).toBe(400);
    expect((await get('q=sara%40example.test')).json<ApiError>().fields?.q).toContain('URL');
    for (const typed of ['a%00b', 'sara%EF%BC%A0example.test', 'sara%2540example.test'])
      expect((await get(`q=${typed}`)).statusCode, typed).toBe(400);
  });

  it('lists in each filter whom it says, and no one else', async () => {
    expect(await listed('all')).toEqual(['fresh', 'keen', 'mailless', 'out', 'quiet', 'unseen']);
    expect(await listed('new')).toEqual(['fresh', 'mailless']);
    expect(await listed('active')).toEqual(['fresh', 'keen', 'mailless']);
    expect(await listed('predicted')).toEqual(['keen']);
    expect(await listed('unverified')).toEqual(['mailless']);
    expect(await listed('no_prediction')).toEqual(['fresh', 'quiet', 'unseen']);
    expect(await listed('quiet')).toEqual(['quiet', 'unseen']);
    expect(await listed('review')).toEqual(['fresh']);
    expect(await listed('restricted')).toEqual(['out', 'quiet']);
    expect(await listed('roles')).toEqual(['keen']);
    expect(await listed('deleted')).toEqual(['gone']);
  });

  it('orders by joining, by the last visit with the unseen last, and by predictions', async () => {
    expect((await listed('all', 'joined')).slice(0, 2)).toEqual(['fresh', 'mailless']);
    expect((await listed('all', 'seen')).slice(-3)).toEqual(['out', 'quiet', 'unseen']);
    expect((await listed('all', 'predictions'))[0]).toBe('keen');
  });

  it('counts in a tile exactly what its list holds', async () => {
    for (const filter of CONSOLE_MEMBER_FILTERS) {
      // Another spec may add an account between the two reads: asked again.
      await vi.waitFor(async () => {
        const answer = (await get(`filter=${filter}`)).json<ConsoleMembersResponse>();
        expect(answer.counts[filter], filter).toBe(answer.total);
      });
    }
  });

  it('answers the last page for one past it, and says nobody was found', async () => {
    const past = (await get(`q=cm_${RUN}&page=900`)).json<ConsoleMembersResponse>();
    expect(past).toMatchObject({ page: 1, pages: 1, total: 6 });
    const none = (await get(`q=nobody_${RUN}`)).json<ConsoleMembersResponse>();
    expect(none).toMatchObject({ total: 0, members: [] });
    // A wildcard is a letter like any other.
    expect((await get(`q=cm%25${RUN}`)).json<ConsoleMembersResponse>().total).toBe(0);
  });

  it('carries no address, token, device or report text', async () => {
    const answer = await get(`q=cm_${RUN}`);
    for (const secret of ['example.test', 'hash-', 'Spec browser', 'What the reporter wrote']) {
      expect(answer.body).not.toContain(secret);
    }
    const [row] = answer.json<ConsoleMembersResponse>().members;
    expect(Object.keys(row!).sort()).toEqual([
      'created_at',
      'display_name',
      'email_verified',
      'id',
      'last_seen_at',
      'open_appeals',
      'open_reports',
      'predictions',
      'restrictions',
      'roles',
      'status',
      'username',
    ]);
  });

  describe('one member', () => {
    const one = async (name: string) => {
      const answer = await app.inject({ method: 'GET', url: `/console/members/${ids[name]}` });
      expect(answer.statusCode, answer.body).toBe(200);
      return { body: answer.body, page: answer.json<ConsoleMemberResponse>() };
    };

    it('answers a stranger 401 and an id nobody has 404, whatever its shape', async () => {
      signedIn = false;
      const url = `/console/members/${ids['keen']}`;
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
      signedIn = true;
      for (const id of [randomUUID(), 'sara', '%27']) {
        const answer = await app.inject({ method: 'GET', url: `/console/members/${id}` });
        expect(answer.statusCode, id).toBe(404);
        expect(answer.json<ApiError>().message).toBe('No such member.');
      }
    });

    it('counts what a member does, and names their roles', async () => {
      const { page } = await one('keen');
      expect(page.member).toMatchObject({ predictions: 1, roles: ['moderator'] });
      expect(page.role_grants).toMatchObject([{ role: 'moderator', reason: 'test' }]);
      expect(page).toMatchObject({ sessions: 1, push_devices: 0, language: 'en' });
      expect(page.activity).toMatchObject({ predictions_28d: 1, follows: 0, groups: 0 });
      expect(page.activity.last_predicted_at).not.toBeNull();
    });

    it('masks the address and says what became of the confirmation mail', async () => {
      const { body, page } = await one('mailless');
      expect(page.email_masked).toBe('c***@example.test');
      expect(page.email_verified_at).toBeNull();
      expect(page.verification_mail).toMatchObject({ outcome: 'failed' });
      for (const secret of [`cm_${RUN}_mailless@`, 'hash-', 'token-', 'Spec browser']) {
        expect(body).not.toContain(secret);
      }
      expect((await one('gone')).page.email_masked).toBeNull();
    });

    it('shows reports without who reported and what they wrote', async () => {
      const { body, page } = await one('fresh');
      expect(page.moderation?.reports).toEqual([
        { reason: 'abuse', day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), answered: false },
      ]);
      expect(body).not.toContain('What the reporter wrote');
      expect(body).not.toContain(`cm_${RUN}_keen`);
      const { page: quiet } = await one('quiet');
      expect(quiet.moderation?.sanctions).toMatchObject([{ scope: 'contact', active: true }]);
      expect(quiet.moderation?.decisions).toMatchObject([{ outcome: 'sanctioned' }]);
    });

    it('has the reports and decisions of a suspended and of a deleted member too', async () => {
      expect((await one('out')).page.moderation?.decisions).toMatchObject([{ outcome: 'warned' }]);
      const { page: gone } = await one('gone');
      expect(gone.moderation).toEqual({ reports: [], decisions: [], sanctions: [], appeals: [] });
      expect(gone.language).toBeNull();
    });

    it('says no appeal waits that nothing can answer', async () => {
      const { page } = await one('unseen');
      expect(page.member.open_appeals).toBe(0);
      expect(page.moderation?.appeals).toEqual([]);
    });

    it('lists what administrators did to the account', async () => {
      const { page } = await one('out');
      expect(page.history).toMatchObject([
        {
          action: 'user.status',
          actor: `cm_${RUN}_keen`,
          reason: 'Spam in two groups',
          status: 'suspended',
        },
      ]);
    });

    it('names nobody for what the member did themselves, whose handle is then a made-up one', async () => {
      const { page } = await one('gone');
      expect(page.history).toMatchObject([{ action: 'account.delete', actor: null }]);
    });

    it('says a part that failed was not read, and shows the rest', async () => {
      const read = vi
        .spyOn(app.get(ModerationService), 'historyOf')
        .mockRejectedValue(new Error('down'));
      const { page } = await one('fresh');
      read.mockRestore();
      expect(page.moderation).toBeNull();
      expect(page.history).toEqual([]);
      expect(page.member.open_reports).toBe(1);
    });
  });

  it('finds a member by the whole address only, audits it without the address, and stops at the ceiling', async () => {
    const address = `cm_${RUN}_fresh@example.test`;
    expect((await lookup({ email: `cm_${RUN}_fresh@example` })).statusCode).toBe(400);
    expect((await lookup({ email: `CM_${RUN}_Fresh@example.test` })).json()).toEqual({
      id: ids['fresh'],
    });
    expect((await lookup({ email: `nobody_${RUN}@example.test` })).json()).toEqual({ id: null });
    const { rows } = await pool.query<{ target_id: string; row: string }>(
      `SELECT target_id, to_jsonb(a)::text AS row FROM console_audit a
        WHERE actor_id = $1 AND action = 'member.email_lookup' ORDER BY created_at`,
      [OPERATOR.id],
    );
    expect(rows.map((row) => row.target_id)).toEqual([ids['fresh'], 'none']);
    expect(rows.every((row) => !row.row.toLowerCase().includes(address))).toBe(true);

    // The hour's ceiling: the rest of it in one burst, then one more.
    const { rows: ceiling } = await pool.query<{ per_hour: number }>(
      `SELECT per_hour FROM rate_limit WHERE action = 'console_member_lookup'`,
    );
    const burst = await Promise.all(
      Array.from({ length: ceiling[0]!.per_hour }, () => lookup({ email: address })),
    );
    expect(burst.filter((answer) => answer.statusCode === 200)).toHaveLength(
      ceiling[0]!.per_hour - 2,
    );
    const refused = burst.find((answer) => answer.statusCode === 429);
    expect(refused?.headers['retry-after']).toBeTruthy();
  });
});
