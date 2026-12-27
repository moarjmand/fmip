import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ActivityStore } from './modules/activity/internal/activity-store';
import { changeUserStatus, PostgresAdminStore } from './modules/admin/internal/admin-store';
import { PostgresCampaignStore } from './modules/campaigns/internal/campaign-store';
import { ConsoleMembersStore } from './modules/console-members/internal/members-store';
import { PostgresIdentityStore } from './modules/identity/internal/identity-store';
import { PostgresNotificationsStore } from './modules/notifications/internal/notifications-store';
import { PostgresProfileStore } from './modules/profile/internal/profile-store';
import { PostgresContributorStore } from './modules/reputation/internal/contributor-store';
import { withTriggersOff } from './testing/cleanup';
import { insertRobot } from './testing/robot';

/**
 * Every count and list of accounts is of people (T-2353, D-610): one robot
 * and one person who are alike in all a query could tell, and each reader
 * finds the person only.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
/** A language and a day no other row has, so a site-wide count is this spec's. */
const LANGUAGE = 'qab';
const DAY = '2098-02-03';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('counts of people only', () => {
  let pool: Pool;
  let person = '';
  let robot = '';
  const fixture = randomUUID();

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    robot = await insertRobot(pool, `count-${RUN}`);
    const made = await pool.query<{ id: string }>(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone,
          accepted_rules_at, email_verified_at)
       VALUES ($1, 'Spec robot', $2, $3, 'en', 'UTC', now(), now()) RETURNING id`,
      [`count_${RUN}`, `count_${RUN}@example.test`, ENGLAND],
    );
    person = made.rows[0]!.id;
    await pool.query(
      `UPDATE user_account SET preferred_language = $2, created_at = $3 WHERE id = ANY($1::uuid[])`,
      [[person, robot], LANGUAGE, `${DAY}T12:00:00Z`],
    );
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       VALUES ($1, $2, TIMESTAMPTZ '2099-01-01T12:00:00Z', 'scheduled')`,
      [fixture, PL_2025],
    );
    for (const user of [person, robot]) {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO user_prediction (user_id, fixture_id, created_at)
         VALUES ($1, $2, $3) RETURNING id`,
        [user, fixture, `${DAY}T13:00:00Z`],
      );
      await pool.query(
        `INSERT INTO prediction_version
           (prediction_id, version_number, outcome, confidence, submitted_at)
         VALUES ($1, 1, 'home', 3, $2)`,
        [rows[0]!.id, `${DAY}T13:00:00Z`],
      );
    }
  });

  afterAll(async () => {
    if (pool === undefined) return;
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `DELETE FROM prediction_version WHERE prediction_id IN
           (SELECT id FROM user_prediction WHERE fixture_id = $1)`,
        [fixture],
      );
    });
    await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [[person, robot]]);
    await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
    await pool.end();
  });

  it('the activity report, and so the days it keeps for good', async () => {
    const rows = await new ActivityStore(pool).counts(new Date(`${DAY}T00:00:00Z`));
    const day = Object.fromEntries(
      rows.filter((row) => row.day === DAY).map((row) => [row.metric, row.n]),
    );
    expect(day).toMatchObject({ registrations: 1, active_members: 1, predictions: 1 });
  });

  it('a campaign’s audience', async () => {
    const campaigns = new PostgresCampaignStore(pool);
    expect(await campaigns.size({ language: LANGUAGE })).toBe(1);
    expect(await campaigns.members({ language: LANGUAGE })).toEqual([person]);
  });

  it('who a notification to many was written for', async () => {
    const written = await new PostgresNotificationsStore(pool).writeForAudience({
      userIds: [robot, person],
      kind: 'campaign',
      category: 'account',
      wantedByDefault: true,
      subjectType: 'campaign',
      subjectId: fixture,
      dedupeKey: `count:${RUN}`,
      quietHoursHold: false,
    });
    expect(written.map((one) => one.userId)).toEqual([person]);
  });

  it('the readers of a language', async () => {
    expect(await new PostgresProfileStore(pool).idsByLanguage(LANGUAGE)).toEqual([person]);
  });

  it('the administrators’ search, and an account’s suspension', async () => {
    const admin = new PostgresAdminStore(pool);
    const found = await admin.searchUsers('Spec robot', 50);
    expect(found.map((user) => user.id)).toContain(person);
    expect(await admin.searchUsers(`agent-count-${RUN}`, 50)).toEqual([]);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const outcome = await changeUserStatus(client, robot, 'suspended', {
        actorId: person,
        reason: 'spec',
      });
      expect(outcome).toEqual({ kind: 'missing' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('the console’s members', async () => {
    // Nothing here writes, so the audit is never reached.
    const members = new ConsoleMembersStore(pool, undefined as never);
    const list = await members.list({ filter: 'all', sort: 'joined', query: RUN, page: 1 });
    expect(list.members.map((member) => member.id)).toEqual([person]);
    expect(await members.member(robot)).toBeNull();
    expect((await members.member(person))?.member.predictions).toBe(1);
  });

  it('a sign-in, and an account’s mailbox', async () => {
    const identity = new PostgresIdentityStore(pool);
    expect(await identity.findForLogin(`agent-count-${RUN}`)).toBeNull();
    expect((await identity.findForLogin(`count_${RUN}`))?.user.id).toBe(person);
    expect(await identity.mailboxOf(robot)).toBeNull();
    expect(await identity.mailboxOf(person)).not.toBeNull();
  });

  it('who could be invited to write in a match’s conversation', async () => {
    const contributors = new PostgresContributorStore(pool);
    expect(await contributors.factsFor(robot, 90)).toBeNull();
    expect(await contributors.factsFor(person, 90)).not.toBeNull();
  });
});
