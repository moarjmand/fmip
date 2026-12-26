import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { ApiError, ConsoleMe, ConsoleMemberResponse } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  IdentityService,
  hashPassword,
} from '../identity/identity.service';
import { MAILER, type OutboundMail } from '../identity/internal/mailer';
import { ConsoleMembersModule } from './console-members.module';

/**
 * T-2289 (D-575) against the real schema: what the console does to a member.
 * Without a site administrator behind the console account nothing is done;
 * each action needs a reason, writes both audits in its own transaction and
 * keeps no address; a change of status needs the console password, counted.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const PASSWORD = `a right password ${RUN}`;
const OWNER: ConsoleMe = {
  id: randomUUID(),
  username: `ca_${RUN}_owner`,
  display_name: 'O',
  owner: true,
};
const MATE: ConsoleMe = { id: randomUUID(), username: `ca_${RUN}_mate`, display_name: 'M' };
const ACTIONS = ['status', 'sessions/end', 'verification', 'address'] as const;
const REASON = 'Asked for it by e-mail';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('actions on a member', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let store: PostgresConsoleStore;
  let as: ConsoleMe | null = OWNER;
  /** Who the next requests are from, one each, before `as`. */
  let next: ConsoleMe[] = [];
  let mails: OutboundMail[] = [];
  let mailFails = false;
  const ids: Record<string, string> = {};

  const post = (action: string, id: string, payload: Record<string, unknown> = {}) =>
    app.inject({
      method: 'POST',
      url: `/console/members/${id}/${action}`,
      payload: { reason: REASON, ...payload },
    });
  const suspend = (id: string, more: Record<string, unknown> = {}) =>
    post('status', id, { status: 'suspended', password: PASSWORD, ...more });
  const reopen = (id: string) => post('status', id, { status: 'active', password: PASSWORD });
  const acting = async (id: string) =>
    (
      await app.inject({ method: 'GET', url: `/console/members/${id}` })
    ).json<ConsoleMemberResponse>().acting;
  const statusOf = async (id: string) =>
    (await pool.query<{ status: string }>(`SELECT status FROM user_account WHERE id = $1`, [id]))
      .rows[0]!.status;
  const auditsOf = async (id: string) => {
    const site = await pool.query(
      `SELECT actor_id, action, reason, previous, next FROM audit_log
        WHERE target_id = $1 ORDER BY created_at`,
      [id],
    );
    const console_ = await pool.query(
      `SELECT actor_id, action, reason, previous, next FROM console_audit
        WHERE target_id = $1 ORDER BY created_at`,
      [id],
    );
    return { site: site.rows, console: console_.rows };
  };

  async function member(
    name: string,
    role: string | null = null,
    verified = true,
  ): Promise<string> {
    const username = `ca_${RUN}_${name}`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone,
          accepted_rules_at, email_verified_at)
       VALUES ($1, $1, $2, $3, 'en', 'UTC', now(), CASE WHEN $4 THEN now() END) RETURNING id`,
      [username, `${username}@example.test`, ENGLAND, verified],
    );
    const id = rows[0]!.id;
    ids[name] = id;
    await openSession(id);
    if (role !== null)
      await pool.query(`INSERT INTO user_role (user_id, role, reason) VALUES ($1, $2, 'test')`, [
        id,
        role,
      ]);
    return id;
  }
  const openSession = (id: string) =>
    pool.query(
      `INSERT INTO session (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + interval '1 day')`,
      [id, `hash-${randomUUID()}`],
    );
  const link = (person: ConsoleMe, siteName: string | null) =>
    store.linkMember(
      person.username,
      siteName === null ? null : `ca_${RUN}_${siteName}`,
      'spec',
      'spec',
    );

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
      .useValue({ person: async () => next.shift() ?? as })
      .overrideProvider(MAILER)
      .useValue({
        send: async (mail: OutboundMail) => {
          mails.push(mail);
          return mailFails ? 'failed' : 'sent';
        },
      })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    store = app.get(PostgresConsoleStore);
    const hash = await hashPassword(PASSWORD);
    for (const person of [OWNER, MATE])
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash)
         VALUES ($1, $2, $3, $4)`,
        [person.id, person.username, person.display_name, hash],
      );
    await member('boss', 'admin');
    await member('second', 'admin');
    await member('plain');
    await member('mailless', null, false);
    await member('writer', 'editor');
    await member('gone');
    await pool.query(`UPDATE user_account SET status = 'deleted' WHERE id = $1`, [ids['gone']]);
  }, 60_000);

  beforeEach(async () => {
    as = OWNER;
    next = [];
    mails = [];
    mailFails = false;
    // An hour's ceiling is counted from the audit: each test starts its own.
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM console_audit WHERE actor_id = ANY($1::uuid[])`, [
        [OWNER.id, MATE.id],
      ]);
      await client.query(`DELETE FROM audit_log WHERE target_id = ANY($1::text[])`, [
        Object.values(ids),
      ]);
    });
    await pool.query(
      `UPDATE console_user SET failed_logins = 0, locked_until = NULL WHERE id = ANY($1::uuid[])`,
      [[OWNER.id, MATE.id]],
    );
    await pool.query(`UPDATE user_account SET status = 'active' WHERE id = ANY($1::uuid[])`, [
      Object.values(ids).filter((id) => id !== ids['gone']),
    ]);
    await pool.query(
      `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'test')
       ON CONFLICT DO NOTHING`,
      [ids['boss']],
    );
    await link(OWNER, 'boss');
    await link(MATE, 'second');
  });

  afterAll(async () => {
    const people = [OWNER.id, MATE.id];
    const members = Object.values(ids);
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `DELETE FROM console_audit WHERE actor_id = ANY($1::uuid[]) OR target_id = ANY($1::text[])`,
        [people],
      );
      await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [members]);
    });
    await pool.query(`DELETE FROM console_user WHERE id = ANY($1::uuid[])`, [people]);
    await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [members]);
    await pool.end();
    await app.close();
  });

  it('refuses without a console session, before it judges what was typed', async () => {
    as = null;
    for (const action of ACTIONS)
      expect((await post(action, 'nonsense', { reason: '' })).statusCode, action).toBe(401);
    as = OWNER;
    for (const action of ACTIONS) {
      expect((await post(action, ids['plain']!, { reason: '  ' })).statusCode, action).toBe(400);
      const nobody = action === 'status' ? { status: 'suspended', password: PASSWORD } : {};
      expect((await post(action, 'nonsense', nobody)).statusCode, action).toBe(404);
      expect((await post(action, randomUUID(), nobody)).statusCode, action).toBe(404);
    }
    expect((await auditsOf(ids['plain']!)).console).toEqual([]);
  });

  it('does nothing without an active site administrator behind the console account', async () => {
    const refused = async (why: string) => {
      expect(await acting(ids['plain']!)).toBe(why);
      for (const action of ACTIONS) {
        const more = action === 'status' ? { status: 'suspended', password: PASSWORD } : {};
        const answer = await post(action, ids['plain']!, more);
        expect(answer.statusCode, `${why} ${action}`).toBe(403);
        expect(answer.json<ApiError>().error).toBe('forbidden');
      }
    };
    await link(OWNER, null);
    await refused('not_linked');
    await link(OWNER, 'boss');
    await pool.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [ids['boss']]);
    await refused('link_closed');
    await pool.query(`UPDATE user_account SET status = 'active' WHERE id = $1`, [ids['boss']]);
    await pool.query(`DELETE FROM user_role WHERE user_id = $1`, [ids['boss']]);
    await refused('link_closed');
    await pool.query(`INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'test')`, [
      ids['boss'],
    ]);
    expect(await acting(ids['plain']!)).toBe('ready');
    expect(await statusOf(ids['plain']!)).toBe('active');
    expect(mails).toEqual([]);
    // A password check for each refused change of status: longer than the usual five seconds.
  }, 20_000);

  it('leaves the own account alone, and an account with a role to the owner', async () => {
    expect(await acting(ids['boss']!)).toBe('own_account');
    expect((await suspend(ids['boss']!)).statusCode).toBe(403);
    expect(await acting(ids['writer']!)).toBe('ready');
    as = MATE;
    expect(await acting(ids['writer']!)).toBe('owner_only');
    expect((await suspend(ids['writer']!)).statusCode).toBe(403);
    expect((await post('address', ids['boss']!)).statusCode).toBe(403);
    expect(await acting(ids['plain']!)).toBe('ready');
    expect(await statusOf(ids['writer']!)).toBe('active');
  });

  it('suspends and opens again: sessions ended, the member told, both audits written', async () => {
    const id = ids['plain']!;
    await openSession(id);
    const answer = await suspend(id);
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json()).toMatchObject({
      previous: 'active',
      next: 'suspended',
      member_told: 'sent',
    });
    expect(answer.json<{ sessions_ended: number }>().sessions_ended).toBeGreaterThan(0);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain(REASON);
    const written = await auditsOf(id);
    expect(written.site).toMatchObject([
      { actor_id: ids['boss'], action: 'user.status', reason: REASON },
    ]);
    expect(written.console).toMatchObject([
      {
        actor_id: OWNER.id,
        action: 'member.status',
        reason: REASON,
        previous: { status: 'active' },
      },
    ]);
    // Said twice, it is said to stand so already, and nothing more is written.
    expect((await suspend(id)).statusCode).toBe(409);
    expect((await auditsOf(id)).console).toHaveLength(1);
    expect((await reopen(id)).json()).toMatchObject({ next: 'active' });
    expect(await statusOf(id)).toBe('active');
  });

  it('asks the console password for a change of status, and counts each wrong one', async () => {
    const id = ids['plain']!;
    await pool.query(
      `INSERT INTO console_session (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + interval '1 day')`,
      [OWNER.id, `hash-${randomUUID()}`],
    );
    const wrong = await suspend(id, { password: 'not it' });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<ApiError>().fields).toHaveProperty('password');
    // Four more at once: each is a try of its own, and the fifth closes the console.
    const rest = await Promise.all([1, 2, 3, 4].map(() => suspend(id, { password: 'not it' })));
    expect(rest.map((r) => r.statusCode).sort()).toEqual([400, 400, 400, 401]);
    const open = await pool.query(
      `SELECT 1 FROM console_session WHERE user_id = $1 AND revoked_at IS NULL`,
      [OWNER.id],
    );
    expect(open.rowCount).toBe(0);
    // The right one is not looked at while the name is locked.
    const locked = await suspend(id);
    expect(locked.statusCode).toBe(429);
    expect(locked.headers['retry-after']).toBeDefined();
    expect(await statusOf(id)).toBe('active');
    const { rows } = await pool.query<{ action: string }>(
      `SELECT action FROM console_audit WHERE actor_id = $1 AND action LIKE 'console.%'`,
      [OWNER.id],
    );
    expect(rows.map((r) => r.action).sort()).toEqual([
      'console.locked',
      ...Array<string>(4).fill('console.password_refused'),
    ]);
  });

  it('ends every sign-in without the password, and says when none is open', async () => {
    const id = ids['writer']!;
    await openSession(id);
    const answer = await post('sessions/end', id);
    expect(answer.json()).toEqual({ sessions_ended: 2 });
    const none = await post('sessions/end', id);
    expect(none.statusCode).toBe(409);
    const written = await auditsOf(id);
    expect(written.site).toMatchObject([{ action: 'user.sessions_ended', actor_id: ids['boss'] }]);
    expect(written.console).toMatchObject([
      {
        action: 'member.sessions_ended',
        previous: { open_sessions: 2 },
        next: { open_sessions: 0 },
      },
    ]);
  });

  it('sends the confirmation mail again, three times a day at most, and only to confirm', async () => {
    const id = ids['mailless']!;
    expect((await post('verification', ids['plain']!)).statusCode).toBe(409);
    expect((await post('verification', id)).json()).toEqual({ sent: true });
    expect(mails[0]!.text).toContain('/en/verify-email?token=');
    mailFails = true;
    expect((await post('verification', id)).json()).toEqual({ sent: false });
    mailFails = false;
    expect((await post('verification', id)).statusCode).toBe(200);
    expect((await post('verification', id)).statusCode).toBe(409);
    expect(mails).toHaveLength(3);
    const written = JSON.stringify(await auditsOf(id));
    expect(written).not.toContain('token=');
    expect(written).not.toContain('@example.test');
  });

  it('shows the whole address for a reason, keeps it nowhere, and five times an hour', async () => {
    const id = ids['plain']!;
    const shown = await post('address', id);
    expect(shown.json()).toEqual({ email: `ca_${RUN}_plain@example.test` });
    expect(shown.headers['cache-control']).toBe('no-store');
    const written = await auditsOf(id);
    expect(written.site).toMatchObject([{ action: 'user.address_shown', reason: REASON }]);
    expect(written.console).toMatchObject([{ action: 'member.address_shown' }]);
    expect(JSON.stringify(written)).not.toContain('@example.test');
    // Asked at the same moment, they are still counted one by one.
    const more = await Promise.all([1, 2, 3, 4, 5, 6].map(() => post('address', id)));
    expect(more.filter((r) => r.statusCode === 200)).toHaveLength(4);
    expect(more.filter((r) => r.statusCode === 429)).toHaveLength(2);
    // A ceiling of its own: the other actions, and the other person, still have room.
    expect((await post('sessions/end', id)).statusCode).not.toBe(429);
    as = MATE;
    expect((await post('address', id)).statusCode).toBe(200);
  });

  it('makes twenty changes an hour at most, whatever they are', async () => {
    const id = ids['plain']!;
    await openSession(id);
    await pool.query(
      `INSERT INTO console_audit (actor_id, actor_name, action, target_type, target_id, reason)
       SELECT $1, $2, 'member.status', 'user_account', $3, 'spec' FROM generate_series(1, 19)`,
      [OWNER.id, OWNER.username, ids['writer']],
    );
    const both = await Promise.all([post('sessions/end', id), suspend(id)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 429]);
    expect((await post('verification', ids['mailless']!)).statusCode).toBe(429);
    expect((await post('address', id)).statusCode).toBe(200);
  });

  it('counts a member’s mails across the people who send them', async () => {
    const id = ids['mailless']!;
    await post('verification', id);
    await post('verification', id);
    next = [OWNER, MATE];
    const answers = await Promise.all([1, 2].map(() => post('verification', id)));
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(mails).toHaveLength(3);
  });

  it('does nothing to a deleted account, and sends a suspended one no confirmation mail', async () => {
    expect(await acting(ids['gone']!)).toBe('deleted');
    for (const action of ACTIONS) {
      const more = action === 'status' ? { status: 'active', password: PASSWORD } : {};
      expect((await post(action, ids['gone']!, more)).statusCode, action).toBe(403);
    }
    expect(await statusOf(ids['gone']!)).toBe('deleted');
    await pool.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [
      ids['mailless'],
    ]);
    expect((await post('verification', ids['mailless']!)).statusCode).toBe(409);
    expect(mails).toEqual([]);
  });

  it('undoes an action whose maker lost the right to it meanwhile', async () => {
    const id = ids['plain']!;
    await openSession(id);
    const identity = app.get(IdentityService);
    const end = identity.endSessionsWithin.bind(identity);
    const slow = vi.spyOn(identity, 'endSessionsWithin').mockImplementation(async (...args) => {
      await pool.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [ids['boss']]);
      return end(...args);
    });
    try {
      expect((await post('sessions/end', id)).statusCode).toBe(403);
    } finally {
      slow.mockRestore();
    }
    const open = await pool.query(
      `SELECT 1 FROM session WHERE user_id = $1 AND revoked_at IS NULL`,
      [id],
    );
    expect(open.rowCount).toBeGreaterThan(0);
    expect(await auditsOf(id)).toEqual({ site: [], console: [] });
  });

  it('takes the power of a disabled console account, and lets it be unlinked', async () => {
    await pool.query(`UPDATE console_user SET disabled_at = now() WHERE id = $1`, [MATE.id]);
    try {
      as = MATE;
      expect(await acting(ids['plain']!)).toBe('not_linked');
      expect((await post('address', ids['plain']!)).statusCode).toBe(403);
      expect(await link(MATE, 'boss')).toEqual({ kind: 'missing' });
      expect(await link(MATE, null)).toEqual({ kind: 'ok', previous: `ca_${RUN}_second` });
    } finally {
      await pool.query(`UPDATE console_user SET disabled_at = NULL WHERE id = $1`, [MATE.id]);
    }
  });

  it('takes no address and no blank as a reason', async () => {
    for (const reason of ['Wrote from sara@example.org', '\u200c\u200c\u200c', 'nul\0nul', 'ab'])
      expect(
        (await post('address', ids['plain']!, { reason })).statusCode,
        JSON.stringify(reason),
      ).toBe(400);
    expect((await auditsOf(ids['plain']!)).console).toEqual([]);
  });

  it('links a console account to an active site administrator only, one to one', async () => {
    expect(await link(OWNER, 'plain')).toEqual({ kind: 'not_admin' });
    expect(await link(OWNER, 'second')).toEqual({ kind: 'taken' });
    expect(await link(OWNER, 'boss')).toEqual({ kind: 'already' });
    expect(await link(OWNER, null)).toEqual({ kind: 'ok', previous: `ca_${RUN}_boss` });
    expect(await link(OWNER, 'boss')).toEqual({ kind: 'ok', previous: null });
    const { rows } = await pool.query(
      `SELECT actor_name, action, previous, next FROM console_audit
        WHERE target_id = $1 AND action LIKE 'console.member_%' ORDER BY created_at DESC LIMIT 2`,
      [OWNER.id],
    );
    expect(rows).toMatchObject([
      { actor_name: 'spec (server)', action: 'console.member_linked', previous: { member: null } },
      { action: 'console.member_unlinked', next: { member: null } },
    ]);
  });

  it('undoes the change when its audit row cannot be written', async () => {
    const id = ids['plain']!;
    const write = vi.spyOn(app.get(ConsoleAudit), 'write').mockRejectedValue(new Error('spec'));
    try {
      await openSession(id);
      expect((await post('sessions/end', id)).statusCode).toBe(500);
      const open = await pool.query(
        `SELECT 1 FROM session WHERE user_id = $1 AND revoked_at IS NULL`,
        [id],
      );
      expect(open.rowCount).toBeGreaterThan(0);
      expect((await auditsOf(id)).site).toEqual([]);
    } finally {
      write.mockRestore();
    }
  });
});
