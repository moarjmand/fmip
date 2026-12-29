import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from './database/database.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { GroupsModule } from './modules/groups/groups.module';
import { IdentityModule } from './modules/identity/identity.module';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  type IdentityOptions,
} from './modules/identity/identity.service';
import { CaptureMailer, MAILER } from './modules/identity/internal/mailer';
import { ModerationModule } from './modules/moderation/moderation.module';
import { ReputationModule } from './modules/reputation/reputation.module';
import { SocialModule } from './modules/social/social.module';
import { AllExceptionsFilter } from './observability/http-observability';
import { JsonLogger } from './observability/json-logger';
import { withTriggersOff } from './testing/cleanup';
import { insertRobot } from './testing/robot';

/**
 * Naming a robot is refused in words (T-2357, D-610): over HTTP, with the
 * filter the live API answers through. The database refuses the rows
 * (T-2351); this is that nobody who tries reads "something went wrong".
 */

const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const ONLY_PREDICTS = {
  error: 'conflict',
  message: 'That account is one of the site’s robots. A robot only predicts.',
};

const options: IdentityOptions = {
  ...DEFAULT_IDENTITY_OPTIONS,
  sessionSecret: 'test-secret-'.repeat(4),
  webBaseUrl: 'http://web.test',
  cookieSecure: false,
};

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('naming a robot', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  const member = `rn_${RUN}`;
  const robot = `agent-rn${RUN}`;
  let memberId = '';
  let robotId = '';
  let cookie = '';

  const call = (method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: { cookie }, ...(payload === undefined ? {} : { payload }) });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        DatabaseModule,
        IdentityModule,
        SocialModule,
        GroupsModule,
        ConversationsModule,
        ModerationModule,
        ReputationModule,
      ],
    })
      .overrideProvider(MAILER)
      .useValue(new CaptureMailer())
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue(options)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalFilters(new AllExceptionsFilter(new JsonLogger('json', () => undefined)));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = new Pool({ connectionString: DATABASE_URL });

    const made = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username: member,
        display_name: 'Named robot spec',
        email: `${member}@example.test`,
        password: 'a perfectly fine passphrase',
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      },
    });
    expect(made.statusCode).toBe(201);
    const set = made.headers['set-cookie'];
    cookie = (Array.isArray(set) ? set[0]! : set!).split(';')[0]!;
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE user_account SET email_verified_at = now() WHERE username = $1 RETURNING id`,
      [member],
    );
    memberId = rows[0]!.id;
    await pool.query(
      `INSERT INTO user_role (user_id, role, granted_by, reason)
       VALUES ($1, 'moderator', $1, 'the named robot spec')`,
      [memberId],
    );
    robotId = await insertRobot(pool, `rn${RUN}`);
  });

  afterAll(async () => {
    if (pool === undefined) return;
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [memberId]);
      await client.query(`DELETE FROM report WHERE reporter_id = $1`, [memberId]);
      await client.query(`DELETE FROM group_member WHERE user_id = $1`, [memberId]);
    });
    await pool.query(`DELETE FROM user_group WHERE created_by = $1`, [memberId]);
    await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [[memberId, robotId]]);
    await pool.end();
    await app.close();
  });

  it('a friend request', async () => {
    const asked = await call('POST', `/me/friend-requests/${robot}`);
    expect(asked.statusCode).toBe(409);
    expect(asked.json()).toMatchObject(ONLY_PREDICTS);
  });

  it('a direct message: only friends open one, and a robot is nobody’s friend', async () => {
    const opened = await call('POST', `/me/conversations/direct/${robot}`);
    expect(opened.statusCode).toBe(409);
    expect(opened.json().message).toMatch(/friends/i);
  });

  it('an invitation to a group', async () => {
    const group = await call('POST', '/groups', {
      slug: `rn-${RUN}`,
      name: 'Named robot spec',
      visibility: 'public',
      description: 'a test group',
    });
    expect(group.statusCode).toBe(201);
    const invited = await call('POST', `/groups/rn-${RUN}/invites/${robot}`);
    expect(invited.statusCode).toBe(409);
    expect(invited.json()).toMatchObject(ONLY_PREDICTS);
  });

  it('a sanction, and the decision it came with is not kept either', async () => {
    const decided = await call('POST', '/admin/moderation/decisions', {
      subject: robot,
      outcome: 'sanctioned',
      reason: 'the named robot spec',
      sanction: { scope: 'contact', days: 7 },
    });
    // Refused by the rule of what can be decided of a robot (D-650), before the
    // table's own refusal is reached (`robot-guards.spec.ts`).
    expect(decided.statusCode).toBe(400);
    expect(decided.json().fields.outcome).toContain('A robot of the site');
    const { rows } = await pool.query(
      `SELECT 1 FROM moderation_decision WHERE subject_type = 'member' AND subject_id = $1`,
      [robotId],
    );
    expect(rows).toEqual([]);
  });

  it('a rating, its history, points and achievements: none, and never zero', async () => {
    for (const what of ['rating', 'rating/history', 'points', 'achievements']) {
      const answer = await call('GET', `/users/${robot}/${what}`);
      expect([what, answer.statusCode, answer.json()]).toEqual([
        what,
        404,
        expect.objectContaining({
          error: 'not_found',
          message:
            'That account is one of the site’s robots: it has no rating, points or achievements.',
        }),
      ]);
      expect((await call('GET', `/users/${member}/${what}`)).statusCode).toBe(200);
      expect((await call('GET', `/users/nobody_${RUN}/${what}`)).json().message).toBe(
        'No such member.',
      );
    }
  });

  it('a person may block a robot, and report it', async () => {
    expect((await call('POST', `/me/blocks/${robot}`)).statusCode).toBe(204);
    const { rows } = await pool.query(
      `SELECT 1 FROM user_block WHERE blocker_id = $1 AND blocked_id = $2`,
      [memberId, robotId],
    );
    expect(rows).toHaveLength(1);
    const reported = await call('POST', '/reports', {
      subject_type: 'member',
      subject: robot,
      reason: 'spam',
    });
    expect(reported.statusCode).toBe(200);
  });
});
