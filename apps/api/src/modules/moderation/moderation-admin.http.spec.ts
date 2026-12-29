import type { ModerationQueueResponse } from '@fmip/contracts';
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
import { ModerationModule } from './moderation.module';

/**
 * The moderation queue (T-212).
 *
 * The acceptance criterion is rule 10: **every action records actor, time,
 * reason and previous value**. So the tests do not stop at the status code —
 * they read `audit_log` afterwards and check that the row is there, in the same
 * transaction as the change that produced it (D-046).
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);

const options: IdentityOptions = {
  ...DEFAULT_IDENTITY_OPTIONS,
  sessionSecret: 'test-secret-'.repeat(4),
  webBaseUrl: 'http://web.test',
  cookieSecure: false,
};

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return /^fmip_session=([^;]*)/.exec(header ?? '')?.[1] ?? '';
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the moderation queue', () => {
  let app: NestFastifyApplication;
  let pool: Pool;

  const moderator = `mq_${RUN}m`;
  const offender = `mq_${RUN}o`;
  const first = `mq_${RUN}a`;
  const second = `mq_${RUN}b`;
  // A second moderator (T-2060): somebody has to decide about the first.
  const colleague = `mq_${RUN}n`;
  const cookies = new Map<string, string>();
  const ids = new Map<string, string>();

  const register = async (username: string) => {
    const response = await app.inject({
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
      },
    });
    expect(response.statusCode).toBe(201);
    cookies.set(username, cookieValue(response.headers['set-cookie']));
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE user_account SET email_verified_at = now() WHERE username = $1 RETURNING id`,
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

  const auditFor = (targetId: string) =>
    pool
      .query<{ action: string; reason: string; next: unknown }>(
        `SELECT action, reason, next FROM audit_log
          WHERE target_id = $1 ORDER BY created_at DESC`,
        [targetId],
      )
      .then(({ rows }) => rows);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, IdentityModule, ModerationModule, SocialModule],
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

    for (const username of [moderator, offender, first, second, colleague])
      await register(username);
    for (const who of [moderator, colleague]) {
      await pool.query(
        `INSERT INTO user_role (user_id, role, granted_by, reason)
         VALUES ($1, 'moderator', $1, 'the moderation queue test')`,
        [ids.get(who)],
      );
    }

    // Two members report the same person: three reports and one judgement is
    // the case the queue is shaped around.
    for (const reporter of [first, second]) {
      expect(
        (
          await post(
            '/reports',
            { subject_type: 'member', subject: offender, reason: 'spam' },
            reporter,
          )
        ).statusCode,
      ).toBe(200);
    }
  });

  afterAll(async () => {
    const everyone = [...ids.values()];
    const client = await pool.connect();
    try {
      await client.query(`SET session_replication_role = 'replica'`);
      await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [everyone]);
      await client.query(`DELETE FROM appeal_answer WHERE moderator_id = ANY($1::uuid[])`, [
        everyone,
      ]);
      await client.query(
        `DELETE FROM appeal_note WHERE sanction_id IN
           (SELECT id FROM sanction WHERE user_id = ANY($1::uuid[]))
            OR author_id = ANY($1::uuid[])`,
        [everyone],
      );
      await client.query(`DELETE FROM sanction WHERE user_id = ANY($1::uuid[])`, [everyone]);
      // Reports go before the decisions they name. Nulling `decision_id`
      // instead would make two reports from one reporter about one subject open
      // at once, which the one-open-report index refuses -- a cleanup that
      // fails is a suite that fails for a reason nobody can read.
      await client.query(`DELETE FROM report WHERE reporter_id = ANY($1::uuid[])`, [everyone]);
      await client.query(`DELETE FROM moderation_decision WHERE moderator_id = ANY($1::uuid[])`, [
        everyone,
      ]);
      await client.query(`DELETE FROM user_role WHERE user_id = ANY($1::uuid[])`, [everyone]);
    } finally {
      await client.query(`SET session_replication_role = 'origin'`);
      client.release();
    }
    // The account delete is outside the replica block on purpose:
    // `session_replication_role = 'replica'` turns off **foreign-key**
    // triggers too, so a cascade does not run while it is set and the
    // account's credentials, sessions and tokens would be left behind. The
    // setting is only for the rows a cascade cannot reach -- the immutable
    // ones -- and it is put back before the account goes.
    await pool.query(`DELETE FROM user_account WHERE username LIKE $1 OR username = $2`, [
      `mq_${RUN}%`,
      `agent-${RUN}`,
    ]);
    await pool.end();
    await app.close();
  });

  it('is closed to a guest and to an ordinary member', async () => {
    expect((await get('/admin/moderation/queue')).statusCode).toBe(401);
    expect((await get('/admin/moderation/queue', first)).statusCode).toBe(403);
    expect(
      (await post('/admin/moderation/decisions', { subject: offender }, first)).statusCode,
    ).toBe(403);
  });

  it('groups the open reports by subject, oldest waiter first', async () => {
    const queue = (await get('/admin/moderation/queue', moderator)).json();
    const subject = queue.subjects.find((s: { username: string }) => s.username === offender) as {
      reports: { reporter: string }[];
      waiting_since: string;
      active_sanctions: number;
    };

    expect(subject).toBeDefined();
    // Two reports, one row. A moderator shown them separately either decides
    // twice or leaves one behind in a queue nobody looks at again.
    expect(subject.reports.map((r) => r.reporter).sort()).toEqual([first, second].sort());
    expect(subject.waiting_since).toBeTruthy();
    expect(subject.active_sanctions).toBe(0);
    expect(queue.open_total).toBeGreaterThanOrEqual(2);
  });

  it('refuses a decision whose outcome and restriction disagree', async () => {
    const missing = await post(
      '/admin/moderation/decisions',
      { subject: offender, outcome: 'sanctioned', reason: 'spam' },
      moderator,
    );
    // An outcome that says a restriction was applied and applies none is a
    // record of something that did not happen.
    expect(missing.statusCode).toBe(400);
    expect(missing.json().fields.sanction).toBeTruthy();

    const stray = await post(
      '/admin/moderation/decisions',
      {
        subject: offender,
        outcome: 'warned',
        reason: 'first warning',
        sanction: { scope: 'contact', days: 7 },
      },
      moderator,
    );
    expect(stray.statusCode).toBe(400);

    const unreasoned = await post(
      '/admin/moderation/decisions',
      { subject: offender, outcome: 'no_action', reason: '  ' },
      moderator,
    );
    expect(unreasoned.statusCode).toBe(400);
    expect(unreasoned.json().fields.reason).toBeTruthy();
  });

  it('answers both reports with one decision, applies the sanction, and records all of it', async () => {
    const queue = (await get('/admin/moderation/queue', moderator)).json();
    const subject = queue.subjects.find((s: { username: string }) => s.username === offender) as {
      reports: { id: string }[];
    };

    const decided = await post(
      '/admin/moderation/decisions',
      {
        subject: offender,
        report_ids: subject.reports.map((r) => r.id),
        outcome: 'sanctioned',
        reason: 'unsolicited requests to two members after being asked to stop',
        sanction: { scope: 'contact', days: 7 },
      },
      moderator,
    );

    expect(decided.statusCode).toBe(201);
    expect(decided.json().answered).toBe(2);

    // Gone from the queue: one judgement closed both.
    const after = (await get('/admin/moderation/queue', moderator)).json();
    expect(after.subjects.some((s: { username: string }) => s.username === offender)).toBe(false);

    // The restriction is in force, and the member can see it.
    expect((await get('/me/standing', offender)).json().sanctions[0]).toMatchObject({
      scope: 'contact',
      active: true,
      permanent: false,
    });
    expect((await post(`/me/friend-requests/${first}`, null, offender)).statusCode).toBe(403);

    // Rule 10: actor, time, reason, and what changed — written in the same
    // transaction as the decision (D-046), so there is no version of this where
    // the sanction exists and the record does not.
    const audit = await auditFor(ids.get(offender) ?? '');
    expect(audit[0]?.action).toBe('moderation.decide');
    expect(audit[0]?.reason).toMatch(/unsolicited requests/);
    expect(audit[0]?.next).toMatchObject({ outcome: 'sanctioned', reports_answered: 2 });
  });

  it('shows a moderator the member’s whole history before they decide again', async () => {
    const history = (await get(`/admin/moderation/members/${offender}`, moderator)).json();

    expect(history.username).toBe(offender);
    expect(history.reports_about_them.length).toBeGreaterThanOrEqual(2);
    expect(history.decisions[0]).toMatchObject({ outcome: 'sanctioned', moderator });
    expect(history.sanctions[0]).toMatchObject({ scope: 'contact', active: true });
    expect((await get(`/admin/moderation/members/nobody_${RUN}`, moderator)).statusCode).toBe(404);
  });

  it('still reads and decides on a member who was suspended since, never a deleted one (T-2289)', async () => {
    const gone = `gone_${RUN}`.slice(0, 20);
    await register(gone);
    await pool.query(`UPDATE user_account SET status = 'deleted' WHERE username = $1`, [gone]);
    const history = (name: string) => get(`/admin/moderation/members/${name}`, moderator);
    const decide = (subject: string) =>
      post(
        '/admin/moderation/decisions',
        { subject, outcome: 'no_action', reason: 'Suspended already.' },
        moderator,
      );
    try {
      await pool.query(`UPDATE user_account SET status = 'suspended' WHERE username = $1`, [
        offender,
      ]);
      expect((await history(offender)).statusCode).toBe(200);
      expect((await decide(offender)).statusCode).toBe(201);
      expect((await history(gone)).statusCode).toBe(404);
      expect((await decide(gone)).statusCode).toBe(404);
    } finally {
      await pool.query(`UPDATE user_account SET status = 'active' WHERE username = $1`, [offender]);
    }
  });

  it('lifts a sanction with a reason, records it, and refuses a second lift', async () => {
    const sanctionId = (await get('/me/standing', offender)).json().sanctions[0].id;

    expect(
      (await post(`/admin/moderation/sanctions/${sanctionId}/lift`, { reason: '  ' }, moderator))
        .statusCode,
    ).toBe(400);

    expect(
      (
        await post(
          `/admin/moderation/sanctions/${sanctionId}/lift`,
          { reason: 'appeal upheld: the messages were replies' },
          moderator,
        )
      ).statusCode,
    ).toBe(204);

    // The member is told it was lifted and why -- never who lifted it (T-1973).
    const own = (await get('/me/standing', offender)).json().sanctions[0];
    expect(own).toMatchObject({
      active: false,
      lift_reason: 'appeal upheld: the messages were replies',
    });
    expect(own).not.toHaveProperty('lifted_by');
    expect(JSON.stringify(own)).not.toContain(moderator);
    // Moderators still read who lifted it, in the member's history.
    const history = (await get(`/admin/moderation/members/${offender}`, moderator)).json();
    expect(history.sanctions.find((s: { id: string }) => s.id === sanctionId)).toMatchObject({
      active: false,
      lifted_by: moderator,
    });
    // The member can reach people again.
    expect((await post(`/me/friend-requests/${second}`, null, offender)).statusCode).toBe(204);

    const audit = await auditFor(ids.get(offender) ?? '');
    expect(audit[0]?.action).toBe('moderation.lift');
    expect(audit[0]?.reason).toMatch(/appeal upheld/);

    // Already lifted, expired or never there: all the same answer.
    expect(
      (await post(`/admin/moderation/sanctions/${sanctionId}/lift`, { reason: 'again' }, moderator))
        .statusCode,
    ).toBe(404);
  });

  it('puts a warning before the member, takes their appeal once, and shows it to moderators (T-1973)', async () => {
    const decided = await post(
      '/admin/moderation/decisions',
      { subject: offender, outcome: 'warned', reason: 'Spam links, a second time.' },
      moderator,
    );
    expect(decided.statusCode).toBe(201);
    const decisionId = decided.json().decision_id as string;

    // The member reads what and why, never who.
    const standing = (await get('/me/standing', offender)).json();
    expect(standing.decisions.find((d: { id: string }) => d.id === decisionId)).toMatchObject({
      outcome: 'warned',
      reason: 'Spam links, a second time.',
      appealed_at: null,
    });
    expect(JSON.stringify(standing)).not.toContain(moderator);

    const url = `/me/decisions/${decisionId}/appeal`;
    expect((await post(url, { body: 'Those links were replies.' }, offender)).statusCode).toBe(204);
    expect((await post(url, { body: 'and again' }, offender)).statusCode).toBe(409);

    // A person reads it: in the queue, and in the member's history.
    const queue = (await get('/admin/moderation/queue?limit=200', moderator)).json();
    expect(
      queue.appeals.find((a: { decision_id: string }) => a.decision_id === decisionId),
    ).toMatchObject({
      username: offender,
      sanction_id: null,
      scope: null,
      active: null,
      outcome: 'warned',
      decision_reason: 'Spam links, a second time.',
      body: 'Those links were replies.',
    });
    const history = (await get(`/admin/moderation/members/${offender}`, moderator)).json();
    expect(history.appeals.map((a: { decision_id: string }) => a.decision_id)).toContain(
      decisionId,
    );
    // A member's appeal is not for another member to read.
    expect((await get('/admin/moderation/queue', first)).statusCode).toBe(403);
  });

  // ---------------------------------------------------------------------------
  // Answering an appeal (T-2060, D-499)
  // ---------------------------------------------------------------------------

  type Appeal = {
    id: string;
    decision_id: string;
    sanction_id: string | null;
    answer: { outcome: string; reason: string; moderator: string } | null;
    overdue: boolean;
  };
  const appealOf = async (decisionId: string): Promise<Appeal | undefined> =>
    ((await get('/admin/moderation/queue?limit=200', moderator)).json().appeals as Appeal[]).find(
      (a) => a.decision_id === decisionId,
    );

  it('upholds a warning once, with a reason the member reads and no name, audited (T-2060)', async () => {
    const decisionId = (await get('/me/standing', offender))
      .json()
      .decisions.find((d: { outcome: string }) => d.outcome === 'warned').id as string;
    const appeal = await appealOf(decisionId);
    expect(appeal).toMatchObject({ answer: null, overdue: false });
    const url = `/admin/moderation/appeals/${appeal?.id ?? ''}/answer`;

    // Only a moderator answers, with an outcome and a reason.
    expect((await post(url, { outcome: 'upheld', reason: 'x' }, offender)).statusCode).toBe(403);
    const invalid = await post(url, { outcome: 'maybe', reason: '  ' }, moderator);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().fields).toMatchObject({
      outcome: expect.any(String),
      reason: expect.any(String),
    });
    expect(
      (await post(url, { outcome: 'upheld', reason: 'x'.repeat(2001) }, moderator)).statusCode,
    ).toBe(400);
    expect(
      (
        await post(
          '/admin/moderation/appeals/00000000-0000-4000-8000-000000000000/answer',
          { outcome: 'upheld', reason: 'nothing here' },
          moderator,
        )
      ).statusCode,
    ).toBe(404);

    const answered = await post(
      url,
      { outcome: 'upheld', reason: 'The links went to the same shop each time.' },
      moderator,
    );
    expect(answered.statusCode).toBe(201);
    expect(answered.json()).toMatchObject({ lifted: false });

    // Once: a second answer, either way, is refused and the first stands.
    const again = await post(url, { outcome: 'overturned', reason: 'second thoughts' }, moderator);
    expect(again.statusCode).toBe(409);

    // The member reads what and why and when -- never who.
    const standing = (await get('/me/standing', offender)).json();
    const decision = standing.decisions.find((d: { id: string }) => d.id === decisionId);
    expect(decision.appeal_answer).toMatchObject({
      outcome: 'upheld',
      reason: 'The links went to the same shop each time.',
    });
    expect(decision.appeal_answer.answered_at).toBeTruthy();
    expect(JSON.stringify(standing)).not.toContain(moderator);

    // Moderators read who answered, in the queue.
    expect((await appealOf(decisionId))?.answer).toMatchObject({ outcome: 'upheld', moderator });

    // Rule 10: actor, reason, the state before and after.
    const audit = await pool.query<{
      actor_id: string;
      action: string;
      reason: string;
      previous: { answer: unknown; decision_outcome: string } | null;
      next: { outcome: string; sanction_lifted: boolean };
    }>(
      `SELECT actor_id, action, reason, previous, next FROM audit_log
        WHERE target_id = $1 AND action = 'moderation.appeal_answer'`,
      [ids.get(offender)],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      actor_id: ids.get(moderator),
      reason: 'The links went to the same shop each time.',
      previous: { answer: null, decision_outcome: 'warned' },
      next: { outcome: 'upheld', sanction_lifted: false, own_decision: true },
    });
    // The same moderator decided and answered: allowed, and flagged (D-499).
    expect((await appealOf(decisionId))?.answer).toMatchObject({ own_decision: true });
  });

  it('overturning a sanction in force lifts it now, and the member is told so (T-2060)', async () => {
    const decided = await post(
      '/admin/moderation/decisions',
      {
        subject: offender,
        outcome: 'sanctioned',
        reason: 'Requests to a member who asked to be left alone.',
        sanction: { scope: 'contact', days: 30 },
      },
      moderator,
    );
    expect(decided.statusCode).toBe(201);
    const decisionId = decided.json().decision_id as string;
    const sanction = (await get('/me/standing', offender))
      .json()
      .sanctions.find((s: { decision_id: string }) => s.decision_id === decisionId);
    expect(sanction).toMatchObject({ active: true, appeal_answer: null });
    expect(
      (
        await post(
          `/me/sanctions/${sanction.id}/appeal`,
          { body: 'They asked me to add them.' },
          offender,
        )
      ).statusCode,
    ).toBe(204);

    const appeal = await appealOf(decisionId);
    expect(appeal).toMatchObject({ sanction_id: sanction.id, answer: null });
    const answered = await post(
      `/admin/moderation/appeals/${appeal?.id ?? ''}/answer`,
      { outcome: 'overturned', reason: 'The messages show they asked first.' },
      moderator,
    );
    expect(answered.statusCode).toBe(201);
    expect(answered.json()).toMatchObject({ lifted: true });

    const own = (await get('/me/standing', offender))
      .json()
      .sanctions.find((s: { id: string }) => s.id === sanction.id);
    expect(own).toMatchObject({
      active: false,
      lift_reason: 'The messages show they asked first.',
      appeal_answer: { outcome: 'overturned', reason: 'The messages show they asked first.' },
    });
    expect(JSON.stringify(own)).not.toContain(moderator);
    // The restriction is gone: the member can reach people again.
    expect((await post(`/me/friend-requests/${first}`, null, offender)).statusCode).toBe(204);

    const { rows } = await pool.query<{ next: { sanction_lifted: boolean } }>(
      `SELECT next FROM audit_log
        WHERE target_id = $1 AND action = 'moderation.appeal_answer'
        ORDER BY created_at DESC LIMIT 1`,
      [ids.get(offender)],
    );
    expect(rows[0]?.next.sanction_lifted).toBe(true);
  });

  it('flags an appeal unanswered for longer than 7 days, first in the queue (T-2060)', async () => {
    // Its own decision and appeal, back-dated: the rule is the database's clock.
    const decided = await post(
      '/admin/moderation/decisions',
      { subject: second, outcome: 'warned', reason: 'Off-topic posting.' },
      moderator,
    );
    const decisionId = decided.json().decision_id as string;
    expect(
      (await post(`/me/decisions/${decisionId}/appeal`, { body: 'It was on topic.' }, second))
        .statusCode,
    ).toBe(204);
    const client = await pool.connect();
    try {
      await client.query(`SET session_replication_role = 'replica'`);
      await client.query(
        `UPDATE appeal_note SET created_at = now() - interval '8 days' WHERE decision_id = $1`,
        [decisionId],
      );
    } finally {
      await client.query(`SET session_replication_role = 'origin'`);
      client.release();
    }

    const appeals = (await get('/admin/moderation/queue?limit=200', moderator)).json()
      .appeals as Appeal[];
    const late = appeals.find((a) => a.decision_id === decisionId);
    expect(late).toMatchObject({ overdue: true, answer: null });
    // Unanswered before answered, so a short page cannot hide it.
    const firstAnswered = appeals.findIndex((a) => a.answer !== null);
    expect(firstAnswered === -1 || appeals.indexOf(late as Appeal) < firstAnswered).toBe(true);

    // Two moderators answering at once: exactly one answer is recorded.
    const url = `/admin/moderation/appeals/${late?.id ?? ''}/answer`;
    const answers = await Promise.all([
      post(url, { outcome: 'upheld', reason: 'Off topic, as the thread shows.' }, moderator),
      post(url, { outcome: 'overturned', reason: 'It was on topic.' }, colleague),
    ]);
    expect(answers.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const { rows } = await pool.query(`SELECT 1 FROM appeal_answer WHERE appeal_id = $1`, [
      late?.id,
    ]);
    expect(rows).toHaveLength(1);
  });

  it('never lets a moderator decide, lift or answer their own case (sec-2026-12-08-04)', async () => {
    // Deciding about yourself.
    expect(
      (
        await post(
          '/admin/moderation/decisions',
          { subject: moderator, outcome: 'warned', reason: 'self' },
          moderator,
        )
      ).statusCode,
    ).toBe(403);

    // A colleague restricts the moderator, who appeals like any member.
    const decided = await post(
      '/admin/moderation/decisions',
      {
        subject: moderator,
        outcome: 'sanctioned',
        reason: 'Requests to a member who asked to be left alone.',
        sanction: { scope: 'contact', days: 3 },
      },
      colleague,
    );
    expect(decided.statusCode).toBe(201);
    const decisionId = decided.json().decision_id as string;
    const sanction = (await get('/me/standing', moderator))
      .json()
      .sanctions.find((x: { decision_id: string }) => x.decision_id === decisionId);
    expect(
      (await post(`/admin/moderation/sanctions/${sanction.id}/lift`, { reason: 'mine' }, moderator))
        .statusCode,
    ).toBe(403);
    expect(
      (await post(`/me/sanctions/${sanction.id}/appeal`, { body: 'Not fair.' }, moderator))
        .statusCode,
    ).toBe(204);

    const appeal = await appealOf(decisionId);
    const url = `/admin/moderation/appeals/${appeal?.id ?? ''}/answer`;
    const own = await post(url, { outcome: 'overturned', reason: 'I disagree.' }, moderator);
    expect(own.statusCode).toBe(403);
    expect(own.json().error).toBe('forbidden');
    // Still in force and unanswered: the refusal changed nothing.
    expect(await appealOf(decisionId)).toMatchObject({ answer: null });

    // Another moderator may answer it; the decision was the colleague's own.
    expect(
      (await post(url, { outcome: 'upheld', reason: 'The record holds.' }, colleague)).statusCode,
    ).toBe(201);
    expect((await appealOf(decisionId))?.answer).toMatchObject({
      moderator: colleague,
      own_decision: true,
    });
  });

  it('takes a report of a robot, and neither warns nor restricts it (D-650)', async () => {
    const robot = `agent-${RUN}`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO user_account (kind, username, display_name, preferred_language, timezone,
                                 accepted_rules_version, status)
       VALUES ('robot', $1, 'Queue spec', 'en', 'UTC', NULL, 'suspended') RETURNING id`,
      [robot],
    );
    ids.set(robot, rows[0]!.id);
    const report = { subject_type: 'member', subject: robot, reason: 'other', detail: 'Rude.' };
    // Hidden, it is nobody a reader could have met.
    expect((await post('/reports', report, first)).statusCode).toBe(404);
    await pool.query(`UPDATE user_account SET status = 'active' WHERE id = $1`, [rows[0]!.id]);
    expect((await post('/reports', report, first)).statusCode).toBe(200);

    const waiting = async () =>
      (await get('/admin/moderation/queue', moderator))
        .json<ModerationQueueResponse>()
        .subjects.find((subject) => subject.username === robot);
    const reports = (await waiting())!.reports.map((filed) => filed.id);
    expect(reports).toHaveLength(1);
    const decide = (outcome: string, extra: object = {}) =>
      post(
        '/admin/moderation/decisions',
        { subject: robot, outcome, reason: 'Read it.', report_ids: reports, ...extra },
        moderator,
      );
    for (const answer of [
      await decide('warned'),
      await decide('sanctioned', { sanction: { scope: 'contact', days: 3 } }),
      await decide('content_removed', { item: { kind: 'message', id: rows[0]!.id } }),
    ]) {
      expect(answer.statusCode).toBe(400);
      expect(answer.json().fields.outcome).toContain('no_action, content_removed');
    }
    expect(await waiting()).toBeDefined();
    expect((await decide('content_removed')).statusCode).toBe(201);
    expect(await waiting()).toBeUndefined();
    // The answer is kept with the moderator's name, and nobody is told: a robot reads nothing.
    const { rows: audited } = await pool.query(
      `SELECT actor_id, reason FROM audit_log WHERE target_id = $1`,
      [rows[0]!.id],
    );
    expect(audited).toEqual([{ actor_id: ids.get(moderator), reason: 'Read it.' }]);
    const { rowCount } = await pool.query(`SELECT 1 FROM notification WHERE user_id = $1`, [
      rows[0]!.id,
    ]);
    expect(rowCount).toBe(0);
  });
});
