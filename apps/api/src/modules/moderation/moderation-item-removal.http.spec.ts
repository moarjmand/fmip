import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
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
import { ModerationModule } from './moderation.module';

/**
 * A moderator removes one named item (T-2078, biz-2026-12-10-01): a message
 * or a match-panel post, by a `content_removed` decision about its author.
 *
 * What is checked is what the finding asked for: the item is hidden for
 * everyone as a moderator's tombstone (rule 3), the removal is audited with
 * actor, reason and the words as they were (rule 10), the decision names the
 * item and stays immutable, and the member can appeal it like any decision.
 *
 * And the maintainer's choices of 2026-12-11 (D-512): a direct message is
 * removed only from a report its recipient filed about its author, and an
 * `overturned` answer to the appeal puts the item back, audited, while the
 * rewrite guards still refuse any other edit of a removed item.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const HOME = '00000000-0000-4000-8000-000000000601';
const AWAY = '00000000-0000-4000-8000-000000000602';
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

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'a moderator removes one item (T-2078)',
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    const moderator = `mr_${RUN}m`;
    const author = `mr_${RUN}a`;
    const other = `mr_${RUN}o`;
    const cookies = new Map<string, string>();
    const ids = new Map<string, string>();
    const match = randomUUID();
    let conversation = '';
    let message = '';
    let othersMessage = '';
    let post = '';

    const as = (who: string) => ({ cookie: `fmip_session=${cookies.get(who) ?? ''}` });
    const decide = (payload: Record<string, unknown>, who = moderator) =>
      app.inject({
        method: 'POST',
        url: '/admin/moderation/decisions',
        payload,
        headers: as(who),
      });
    const removal = (kind: string, id: string, reportIds: string[] = []) => ({
      subject: author,
      outcome: 'content_removed',
      reason: `Abusive words (${kind})`,
      item: { kind, id },
      ...(reportIds.length > 0 ? { report_ids: reportIds } : {}),
    });
    const fileReport = async (who: string) => {
      const filed = await app.inject({
        method: 'POST',
        url: '/reports',
        payload: { subject_type: 'member', subject: author, reason: 'abuse' },
        headers: as(who),
      });
      expect(filed.statusCode).toBeLessThan(300);
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM report WHERE reporter_id = $1 AND subject_id = $2
          ORDER BY created_at DESC LIMIT 1`,
        [ids.get(who), ids.get(author)],
      );
      return rows[0]?.id ?? '';
    };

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

    const say = async (who: string, body: string) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO message (conversation_id, author_id, body) VALUES ($1, $2, $3) RETURNING id`,
        [conversation, ids.get(who), body],
      );
      return rows[0]?.id ?? '';
    };

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, IdentityModule, ModerationModule],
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

      for (const username of [moderator, author, other]) await register(username);
      await pool.query(
        `INSERT INTO user_role (user_id, role, granted_by, reason)
         VALUES ($1, 'moderator', $1, 'the item removal test')`,
        [ids.get(moderator)],
      );

      const a = ids.get(author) ?? '';
      const o = ids.get(other) ?? '';
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO conversation (kind, pair_low, pair_high)
         VALUES ('direct', LEAST($1::uuid, $2::uuid), GREATEST($1::uuid, $2::uuid))
         RETURNING id`,
        [a, o],
      );
      conversation = rows[0]?.id ?? '';
      for (const user of [a, o]) {
        await pool.query(
          `INSERT INTO conversation_participant (conversation_id, user_id) VALUES ($1, $2)`,
          [conversation, user],
        );
      }
      message = await say(author, 'Something nobody should read.');
      othersMessage = await say(other, 'A reply of their own.');

      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, TIMESTAMPTZ '2088-05-05 15:00:00+00', 'scheduled')`,
        [match, PL_2025],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [match, HOME, AWAY],
      );
      const client = await pool.connect();
      try {
        // The panel's own guards (grant, open panel) are its tests; here the post is the fact.
        await client.query(`SET session_replication_role = 'replica'`);
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO panel_post (fixture_id, author_id, body) VALUES ($1, $2, $3) RETURNING id`,
          [match, a, 'A post to take down.'],
        );
        post = inserted.rows[0]?.id ?? '';
      } finally {
        await client.query(`SET session_replication_role = 'origin'`);
        client.release();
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
        await client.query(`DELETE FROM appeal_note WHERE author_id = ANY($1::uuid[])`, [everyone]);
        await client.query(`DELETE FROM report WHERE reporter_id = ANY($1::uuid[])`, [everyone]);
        await client.query(`DELETE FROM moderation_decision WHERE moderator_id = ANY($1::uuid[])`, [
          everyone,
        ]);
        await client.query(`DELETE FROM panel_post WHERE fixture_id = $1`, [match]);
        await client.query(`DELETE FROM message WHERE conversation_id = $1`, [conversation]);
        await client.query(`DELETE FROM user_role WHERE user_id = ANY($1::uuid[])`, [everyone]);
      } finally {
        await client.query(`SET session_replication_role = 'origin'`);
        client.release();
      }
      await pool.query(`DELETE FROM conversation WHERE id = $1`, [conversation]);
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [match]);
      await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`mr_${RUN}%`]);
      await pool.end();
      await app.close();
    });

    it('refuses an item under any outcome but content_removed, and a malformed one', async () => {
      const warned = await decide({ ...removal('message', message), outcome: 'warned' });
      expect(warned.statusCode).toBe(400);
      expect(warned.json().fields.item).toMatch(/content_removed/);
      expect((await decide(removal('comment', message))).statusCode).toBe(400);
      expect((await decide(removal('message', 'not-an-id'))).statusCode).toBe(400);
    });

    it("refuses somebody else's item and an unknown one, deciding nothing", async () => {
      expect((await decide(removal('message', othersMessage))).statusCode).toBe(404);
      expect((await decide(removal('panel_post', randomUUID()))).statusCode).toBe(404);
      const { rows } = await pool.query(`SELECT 1 FROM moderation_decision WHERE subject_id = $1`, [
        ids.get(author),
      ]);
      expect(rows).toHaveLength(0);
      const kept = await pool.query<{ body: string | null }>(
        `SELECT body FROM message WHERE id = $1`,
        [othersMessage],
      );
      expect(kept.rows[0]?.body).toBe('A reply of their own.');
    });

    it("lists the member's shown panel posts for the moderators, never a direct message", async () => {
      const history = await app.inject({
        method: 'GET',
        url: `/admin/moderation/members/${author}`,
        headers: as(moderator),
      });
      const items = history.json().recent_items as {
        kind: string;
        id: string;
        body: string;
        place: { kind: string; fixture_id?: string };
      }[];
      expect(items).toEqual([
        expect.objectContaining({
          kind: 'panel_post',
          id: post,
          body: 'A post to take down.',
          place: { kind: 'match', fixture_id: match },
        }),
      ]);
      expect(JSON.stringify(items)).not.toContain('Something nobody should read.');
    });

    it('refuses a direct message without a report from its recipient (D-512)', async () => {
      // No report at all.
      expect((await decide(removal('message', message))).statusCode).toBe(403);
      // A report about the author, but not from the conversation's other member.
      const notTheRecipient = await fileReport(moderator);
      expect((await decide(removal('message', message, [notTheRecipient]))).statusCode).toBe(403);
      const { rows } = await pool.query<{ body: string | null; removed_at: Date | null }>(
        `SELECT body, removed_at FROM message WHERE id = $1`,
        [message],
      );
      expect(rows[0]).toEqual({ body: 'Something nobody should read.', removed_at: null });
      const decided = await pool.query(`SELECT 1 FROM moderation_decision WHERE subject_id = $1`, [
        ids.get(author),
      ]);
      expect(decided.rows).toHaveLength(0);
    });

    it("takes a direct message down from its recipient's report, names it on the decision and audits the words", async () => {
      const report = await fileReport(other);
      const response = await decide(removal('message', message, [report]));
      expect(response.statusCode).toBe(201);
      expect(response.json().answered).toBe(1);
      const decisionId = response.json().decision_id as string;

      const { rows } = await pool.query<{
        body: string | null;
        removed_kind: string | null;
        removed_by: string | null;
      }>(`SELECT body, removed_kind, removed_by FROM message WHERE id = $1`, [message]);
      expect(rows[0]).toEqual({
        body: null,
        removed_kind: 'moderator',
        removed_by: ids.get(moderator),
      });

      const decision = await pool.query<{ item_kind: string; item_id: string }>(
        `SELECT item_kind, item_id FROM moderation_decision WHERE id = $1`,
        [decisionId],
      );
      expect(decision.rows[0]).toEqual({ item_kind: 'message', item_id: message });

      const audit = await pool.query<{
        actor_id: string;
        reason: string;
        previous: { body: string; author_id: string };
        next: { removed_kind: string; decision_id: string };
        created_at: Date;
      }>(
        `SELECT actor_id, reason, previous, next, created_at FROM audit_log
          WHERE action = 'message.remove' AND target_type = 'message' AND target_id = $1`,
        [message],
      );
      expect(audit.rows).toHaveLength(1);
      const row = audit.rows[0];
      expect(row?.actor_id).toBe(ids.get(moderator));
      expect(row?.reason).toBe('Abusive words (message)');
      expect(row?.previous.body).toBe('Something nobody should read.');
      expect(row?.previous.author_id).toBe(ids.get(author));
      expect(row?.next).toMatchObject({ removed_kind: 'moderator', decision_id: decisionId });
      expect(row?.created_at).toBeInstanceOf(Date);

      // The history shows the moderators which item the decision took down.
      const history = await app.inject({
        method: 'GET',
        url: `/admin/moderation/members/${author}`,
        headers: as(moderator),
      });
      const shown = (history.json().decisions as { id: string; item: unknown }[]).find(
        (d) => d.id === decisionId,
      );
      expect(shown?.item).toEqual({ kind: 'message', id: message });

      // The answered report opens nothing more: a later message needs a new one (T-2099).
      const later = await say(author, 'A later message.');
      expect((await decide(removal('message', later, [report]))).statusCode).toBe(403);
      const kept = await pool.query<{ removed_at: Date | null }>(
        `SELECT removed_at FROM message WHERE id = $1`,
        [later],
      );
      expect(kept.rows[0]?.removed_at).toBeNull();
    });

    it('refuses to remove the same item twice', async () => {
      const again = await decide(removal('message', message));
      expect(again.statusCode).toBe(409);
    });

    it('takes a panel post down the same way', async () => {
      const response = await decide(removal('panel_post', post));
      expect(response.statusCode).toBe(201);
      const { rows } = await pool.query<{ body: string | null; removed_kind: string | null }>(
        `SELECT body, removed_kind FROM panel_post WHERE id = $1`,
        [post],
      );
      expect(rows[0]).toEqual({ body: null, removed_kind: 'moderator' });
      // A panel post is public: no report is needed.
      const audit = await pool.query<{ previous: { body: string } }>(
        `SELECT previous FROM audit_log WHERE action = 'panel_post.remove' AND target_id = $1`,
        [post],
      );
      expect(audit.rows[0]?.previous.body).toBe('A post to take down.');
      // Gone from the moderators' list of what is still shown.
      const history = await app.inject({
        method: 'GET',
        url: `/admin/moderation/members/${author}`,
        headers: as(moderator),
      });
      expect(history.json().recent_items).toEqual([]);
    });

    it('tells the member which kind of item went, and lets them appeal it once', async () => {
      const standing = await app.inject({
        method: 'GET',
        url: '/me/standing',
        headers: as(author),
      });
      const decisions = standing.json().decisions as {
        id: string;
        outcome: string;
        item_kind: string | null;
      }[];
      expect(decisions.map((d) => d.item_kind).sort()).toEqual(['message', 'panel_post']);
      expect(JSON.stringify(standing.json())).not.toContain('Something nobody should read.');

      for (const target of decisions) {
        const appeal = await app.inject({
          method: 'POST',
          url: `/me/decisions/${target.id}/appeal`,
          payload: { body: 'It was a joke between friends.' },
          headers: as(author),
        });
        expect(appeal.statusCode).toBeLessThan(300);
      }
    });

    const appealOf = async (kind: string) => {
      const { rows } = await pool.query<{ id: string; decision_id: string }>(
        `SELECT n.id, d.id AS decision_id
           FROM appeal_note n JOIN moderation_decision d ON d.id = n.decision_id
          WHERE d.subject_id = $1 AND d.item_kind = $2`,
        [ids.get(author), kind],
      );
      return rows[0] as { id: string; decision_id: string };
    };
    const answer = (appealId: string, outcome: string, reason: string) =>
      app.inject({
        method: 'POST',
        url: `/admin/moderation/appeals/${appealId}/answer`,
        payload: { outcome, reason },
        headers: as(moderator),
      });

    it('refuses to put a removed item back outside an overturned answer', async () => {
      // The words as they were, but no overturned answer: the guard refuses.
      await expect(
        pool.query(
          `UPDATE message SET body = 'Something nobody should read.',
                  removed_at = NULL, removed_by = NULL, removed_kind = NULL
            WHERE id = $1`,
          [message],
        ),
      ).rejects.toThrow(/already been removed/);
    });

    it('puts the message back when its appeal is overturned, and audits the restore (D-512)', async () => {
      const appeal = await appealOf('message');
      const response = await answer(appeal.id, 'overturned', 'Read in context it was fine.');
      expect(response.statusCode).toBeLessThan(300);
      expect(response.json()).toMatchObject({ lifted: false, restored: true });

      const { rows } = await pool.query<{
        body: string | null;
        removed_at: Date | null;
        removed_by: string | null;
        removed_kind: string | null;
      }>(`SELECT body, removed_at, removed_by, removed_kind FROM message WHERE id = $1`, [message]);
      expect(rows[0]).toEqual({
        body: 'Something nobody should read.',
        removed_at: null,
        removed_by: null,
        removed_kind: null,
      });

      const audit = await pool.query<{
        actor_id: string;
        reason: string;
        previous: { removed_kind: string; decision_id: string; removed_at: string };
        next: { body: string; removed_kind: null; appeal_id: string; answer_id: string };
        created_at: Date;
      }>(
        `SELECT actor_id, reason, previous, next, created_at FROM audit_log
          WHERE action = 'message.restore' AND target_type = 'message' AND target_id = $1`,
        [message],
      );
      expect(audit.rows).toHaveLength(1);
      const row = audit.rows[0];
      expect(row?.actor_id).toBe(ids.get(moderator));
      expect(row?.reason).toBe('Read in context it was fine.');
      expect(row?.previous).toMatchObject({
        removed_kind: 'moderator',
        decision_id: appeal.decision_id,
      });
      expect(row?.next).toMatchObject({
        body: 'Something nobody should read.',
        removed_kind: null,
        appeal_id: appeal.id,
      });
      expect(row?.created_at).toBeInstanceOf(Date);
    });

    it('keeps a restored message from being edited, as any shown one', async () => {
      await expect(
        pool.query(`UPDATE message SET body = 'Rewritten afterwards.' WHERE id = $1`, [message]),
      ).rejects.toThrow(/only be removed/);
    });

    it('leaves the panel post removed when its appeal is upheld', async () => {
      const appeal = await appealOf('panel_post');
      const response = await answer(appeal.id, 'upheld', 'It stays down.');
      expect(response.statusCode).toBeLessThan(300);
      expect(response.json()).toMatchObject({ restored: false });
      const { rows } = await pool.query<{ body: string | null; removed_kind: string | null }>(
        `SELECT body, removed_kind FROM panel_post WHERE id = $1`,
        [post],
      );
      expect(rows[0]).toEqual({ body: null, removed_kind: 'moderator' });
    });

    it('keeps the decision immutable', async () => {
      await expect(
        pool.query(`UPDATE moderation_decision SET item_id = NULL WHERE subject_id = $1`, [
          ids.get(author),
        ]),
      ).rejects.toThrow();
    });
  },
);
