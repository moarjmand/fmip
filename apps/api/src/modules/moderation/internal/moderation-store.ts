/**
 * The SQL for moderation (T-211). All of it, and nothing else.
 *
 * The rules are not here. A decision's immutability, a sanction's end, the
 * refusal of a friend request from a restricted member: all of that is the
 * schema's (T-210). This file writes what the service decided and reads back
 * what the tables say, and never re-implements a refusal — two copies of a
 * safety rule are one copy and one decoration.
 */

import type { Pool, PoolClient } from 'pg';
import { APPEALABLE_DECISION_OUTCOMES, APPEAL_RESPONSE_DAYS } from '@fmip/contracts';

export interface MemberRow {
  id: string;
  username: string;
}

export interface SanctionRow {
  id: string;
  username: string;
  scope: string;
  scope_id: string | null;
  starts_at: Date;
  ends_at: Date | null;
  permanent: boolean;
  active: boolean;
  lifted_at: Date | null;
  lifted_by: string | null;
  lift_reason: string | null;
  decision_id: string;
}

/** An appeal's answer, as the member's rows carry it (T-2060): never who answered. */
export interface OwnAnswerColumns {
  answer_outcome: string | null;
  answer_reason: string | null;
  answered_at: Date | null;
}

export interface OwnSanctionRow extends Omit<SanctionRow, 'lifted_by'>, OwnAnswerColumns {
  reason: string;
  appealed_at: Date | null;
}

/** What writing an appeal came to. `unknown` and `not_yours` are both "not found" to the caller. */
export type AppealOutcome = 'appealed' | 'unknown' | 'not_yours' | 'already_appealed';

export interface OwnDecisionRow extends OwnAnswerColumns {
  id: string;
  outcome: string;
  reason: string;
  created_at: Date;
  appealed_at: Date | null;
  item_kind: string | null;
}

export interface QueuedAppealRow {
  id: string;
  username: string;
  sanction_id: string | null;
  scope: string | null;
  active: boolean | null;
  decision_id: string;
  outcome: string;
  decision_reason: string;
  body: string;
  created_at: Date;
  answer_outcome: string | null;
  answer_reason: string | null;
  answered_at: Date | null;
  answered_by: string | null;
  answer_own_decision: boolean | null;
  overdue: boolean;
}

export interface ReportRow {
  id: string;
  subject_type: string;
  subject_id: string;
  reason: string;
  detail: string | null;
  created_at: Date;
  decision_id: string | null;
}

export class ModerationStore {
  constructor(private readonly pool: Pool) {}

  async memberByUsername(username: string): Promise<MemberRow | null> {
    const { rows } = await this.pool.query<MemberRow>(
      `SELECT id, username FROM user_account WHERE username = lower($1) AND status = 'active'`,
      [username],
    );
    return rows[0] ?? null;
  }

  /**
   * An account whatever its status but deleted, for a moderator (T-2289): what
   * was reported of a member is still answered after they are suspended.
   */
  async memberForModerators(username: string): Promise<MemberRow | null> {
    const { rows } = await this.pool.query<MemberRow>(
      `SELECT id, username FROM user_account WHERE username = lower($1) AND status <> 'deleted'`,
      [username],
    );
    return rows[0] ?? null;
  }

  /**
   * File a report. `false` when this reporter already has an open one about
   * this subject — the partial unique index of T-210 decides that, not a
   * lookup-then-insert that two taps could both pass.
   */
  async file(
    reporterId: string,
    subjectType: string,
    subjectId: string,
    reason: string,
    detail: string | null,
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO report (reporter_id, subject_type, subject_id, reason, detail)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [reporterId, subjectType, subjectId, reason, detail],
    );
    return rowCount === 1;
  }

  /** The reports this member has filed, newest first. Never anybody else's. */
  async filedBy(reporterId: string): Promise<ReportRow[]> {
    const { rows } = await this.pool.query<ReportRow>(
      `SELECT id, subject_type, subject_id, reason, detail, created_at, decision_id
         FROM report
        WHERE reporter_id = $1
        ORDER BY created_at DESC
        LIMIT 100`,
      [reporterId],
    );
    return rows;
  }

  /**
   * Every sanction on a member, active or not, newest first.
   *
   * `active` is computed by the database rather than by comparing dates in
   * TypeScript, so that the answer a member is shown and the answer the
   * `friend_request` trigger acts on come from the same clock.
   */
  async sanctionsOn(userId: string): Promise<SanctionRow[]> {
    const { rows } = await this.pool.query<SanctionRow>(
      `SELECT s.id,
              u.username,
              s.scope,
              s.scope_id,
              s.starts_at,
              s.ends_at,
              s.permanent,
              (s.lifted_at IS NULL
                 AND s.starts_at <= now()
                 AND (s.ends_at IS NULL OR s.ends_at > now())) AS active,
              s.lifted_at,
              lifter.username AS lifted_by,
              s.lift_reason,
              s.decision_id
         FROM sanction s
         JOIN user_account u ON u.id = s.user_id
         LEFT JOIN user_account lifter ON lifter.id = s.lifted_by
        WHERE s.user_id = $1
        ORDER BY s.starts_at DESC`,
      [userId],
    );
    return rows;
  }

  /**
   * The sanctions on a member as they read them (T-1973): each with its
   * decision's written reason and when they appealed it.
   *
   * `appealed_at` is the member's own first note on it; the moderator's notes
   * that may sit beside it are not the member's appeal. Who lifted it is not
   * read at all, nor who answered the appeal (T-2060): the member is told
   * which and why, never who.
   */
  async ownSanctions(userId: string): Promise<OwnSanctionRow[]> {
    const { rows } = await this.pool.query<OwnSanctionRow>(
      `SELECT s.id,
              u.username,
              s.scope,
              s.scope_id,
              s.starts_at,
              s.ends_at,
              s.permanent,
              (s.lifted_at IS NULL
                 AND s.starts_at <= now()
                 AND (s.ends_at IS NULL OR s.ends_at > now())) AS active,
              s.lifted_at,
              s.lift_reason,
              s.decision_id,
              d.reason,
              ap.created_at AS appealed_at,
              aa.outcome AS answer_outcome,
              aa.reason AS answer_reason,
              aa.created_at AS answered_at
         FROM sanction s
         JOIN user_account u ON u.id = s.user_id
         JOIN moderation_decision d ON d.id = s.decision_id
         LEFT JOIN LATERAL (
           SELECT n.id, n.created_at FROM appeal_note n
            WHERE n.sanction_id = s.id AND n.author_id = s.user_id
            ORDER BY n.created_at LIMIT 1
         ) ap ON true
         LEFT JOIN appeal_answer aa ON aa.appeal_id = ap.id
        WHERE s.user_id = $1
        ORDER BY s.starts_at DESC`,
      [userId],
    );
    return rows;
  }

  /**
   * The member's appeal of their own sanction, written once (T-1973; the
   * platform rules: "every decision can be appealed once, in writing").
   *
   * The sanction's row is locked for the check and the insert, so two taps
   * cannot both find no appeal and both write one. The lock is `FOR UPDATE`
   * on a read, which no trigger sees: the sanction itself is not changed.
   */
  async appealOnce(
    sanctionId: string,
    userId: string,
    body: string,
  ): Promise<AppealOutcome | 'not_appealable'> {
    return this.appealUnderLock(
      // A member appeals their own sanction. A moderator's note on somebody
      // else's is part of the queue (T-212), not of this route.
      `SELECT user_id = $2 AS mine, true AS appealable FROM sanction WHERE id = $1 FOR UPDATE`,
      'sanction_id',
      sanctionId,
      userId,
      body,
    );
  }

  /**
   * The member's appeal of a decision about them that carries no sanction --
   * a warning, content removed -- written once, the same way (T-1973). The
   * decision's row is the one locked: it is immutable, and `FOR UPDATE` on a
   * read changes nothing its trigger would refuse.
   */
  async appealDecisionOnce(
    decisionId: string,
    userId: string,
    body: string,
  ): Promise<AppealOutcome | 'not_appealable'> {
    return this.appealUnderLock(
      `SELECT (subject_type = 'member' AND subject_id = $2::text) AS mine,
              outcome = ANY($3::text[]) AS appealable
         FROM moderation_decision WHERE id = $1 FOR UPDATE`,
      'decision_id',
      decisionId,
      userId,
      body,
      [APPEALABLE_DECISION_OUTCOMES],
    );
  }

  /**
   * Lock the appealed row, check it is the member's and that they have not
   * appealed it, and write the note: one transaction, so two taps cannot both
   * find no appeal and both write one.
   */
  private async appealUnderLock(
    lockSql: string,
    column: 'sanction_id' | 'decision_id',
    id: string,
    userId: string,
    body: string,
    extra: unknown[] = [],
  ): Promise<AppealOutcome | 'not_appealable'> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ mine: boolean; appealable: boolean }>(lockSql, [
        id,
        userId,
        ...extra,
      ]);
      const found = rows[0];
      let outcome: AppealOutcome | 'not_appealable';
      if (found === undefined) {
        outcome = 'unknown';
      } else if (!found.mine) {
        outcome = 'not_yours';
      } else if (!found.appealable) {
        outcome = 'not_appealable';
      } else {
        const { rowCount } = await client.query(
          `SELECT 1 FROM appeal_note WHERE ${column} = $1 AND author_id = $2 LIMIT 1`,
          [id, userId],
        );
        if ((rowCount ?? 0) > 0) {
          outcome = 'already_appealed';
        } else {
          await client.query(
            `INSERT INTO appeal_note (${column}, author_id, body) VALUES ($1, $2, $3)`,
            [id, userId, body],
          );
          outcome = 'appealed';
        }
      }
      await client.query(outcome === 'appealed' ? 'COMMIT' : 'ROLLBACK');
      return outcome;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * The decisions about a member that carry no sanction and are shown to them
   * (T-1973): what, why, when, when they appealed it and the answer (T-2060).
   * Never who decided, nor who answered.
   */
  async ownDecisions(userId: string): Promise<OwnDecisionRow[]> {
    const { rows } = await this.pool.query<OwnDecisionRow>(
      `SELECT d.id,
              d.outcome,
              d.reason,
              d.created_at,
              d.item_kind,
              ap.created_at AS appealed_at,
              aa.outcome AS answer_outcome,
              aa.reason AS answer_reason,
              aa.created_at AS answered_at
         FROM moderation_decision d
         LEFT JOIN LATERAL (
           SELECT n.id, n.created_at FROM appeal_note n
            WHERE n.decision_id = d.id AND n.author_id = $1
            ORDER BY n.created_at LIMIT 1
         ) ap ON true
         LEFT JOIN appeal_answer aa ON aa.appeal_id = ap.id
        WHERE d.subject_type = 'member'
          AND d.subject_id = $1::text
          AND d.outcome = ANY($2::text[])
        ORDER BY d.created_at DESC`,
      [userId, APPEALABLE_DECISION_OUTCOMES],
    );
    return rows;
  }

  /**
   * Members' own appeals of sanctions and decisions about them (T-1973): for
   * the moderators' queue, or one member's history. A note by anybody but the
   * member the decision is about is not their appeal, and a group's closure
   * has its own page.
   *
   * Each with its answer and whether it is overdue (T-2060, D-499: unanswered
   * for longer than `APPEAL_RESPONSE_DAYS`, by the database's clock). The
   * queue puts the unanswered first, the longest waiting first, so a short
   * page cannot hide one; a member's history is newest first.
   */
  async appeals(limit: number, memberId: string | null = null): Promise<QueuedAppealRow[]> {
    const { rows } = await this.pool.query<QueuedAppealRow>(
      `SELECT n.id,
              u.username,
              n.sanction_id,
              s.scope,
              CASE WHEN s.id IS NULL THEN NULL
                   ELSE (s.lifted_at IS NULL
                           AND s.starts_at <= now()
                           AND (s.ends_at IS NULL OR s.ends_at > now()))
              END AS active,
              d.id AS decision_id,
              d.outcome,
              d.reason AS decision_reason,
              n.body,
              n.created_at,
              aa.outcome AS answer_outcome,
              aa.reason AS answer_reason,
              aa.created_at AS answered_at,
              answerer.username AS answered_by,
              CASE WHEN aa.id IS NULL THEN NULL ELSE aa.moderator_id = d.moderator_id END
                AS answer_own_decision,
              (aa.id IS NULL
                 AND n.created_at < now() - make_interval(days => $3::int)) AS overdue
         FROM appeal_note n
         JOIN user_account u ON u.id = n.author_id
         LEFT JOIN sanction s ON s.id = n.sanction_id
         JOIN moderation_decision d ON d.id = COALESCE(s.decision_id, n.decision_id)
         LEFT JOIN appeal_answer aa ON aa.appeal_id = n.id
         LEFT JOIN user_account answerer ON answerer.id = aa.moderator_id
        WHERE d.subject_type = 'member'
          AND d.subject_id = n.author_id::text
          AND ($2::uuid IS NULL OR n.author_id = $2::uuid)
        ORDER BY CASE WHEN $2::uuid IS NULL THEN (aa.id IS NULL) ELSE false END DESC,
                 CASE WHEN $2::uuid IS NULL AND aa.id IS NULL THEN n.created_at END ASC,
                 n.created_at DESC
        LIMIT $1`,
      [limit, memberId, APPEAL_RESPONSE_DAYS],
    );
    return rows;
  }

  async appealNotes(
    sanctionId: string,
  ): Promise<{ id: string; author: string; body: string; created_at: Date }[]> {
    const { rows } = await this.pool.query<{
      id: string;
      author: string;
      body: string;
      created_at: Date;
    }>(
      `SELECT n.id, u.username AS author, n.body, n.created_at
         FROM appeal_note n
         JOIN user_account u ON u.id = n.author_id
        WHERE n.sanction_id = $1
        ORDER BY n.created_at`,
      [sanctionId],
    );
    return rows;
  }
}

export interface QueueRow {
  report_id: string;
  reporter: string;
  subject_id: string;
  username: string;
  display_name: string;
  reason: string;
  detail: string | null;
  created_at: Date;
  active_sanctions: string;
  /** The decision that answered it; the open queue's rows have none. */
  decision_id?: string | null;
}

export interface DecisionRow {
  id: string;
  moderator: string;
  subject_type: string;
  subject_id: string;
  outcome: string;
  reason: string;
  created_at: Date;
  item_kind: string | null;
  item_id: string | null;
}

export interface MemberItemRow {
  kind: 'message' | 'panel_post';
  id: string;
  body: string;
  created_at: Date;
  group_slug: string | null;
  group_name: string | null;
  fixture_id: string | null;
}

export interface AuditEntry {
  actorId: string;
  action: string;
  /** What `targetId` names; a member's account unless said otherwise. */
  targetType?: string;
  targetId: string;
  reason: string;
  /** The state before, where the action changes one (rule 10); null when it only adds. */
  previous?: unknown;
  next: unknown;
}

export interface AnswerAppealInput {
  moderatorId: string;
  appealId: string;
  outcome: 'upheld' | 'overturned';
  reason: string;
}

/** What answering an appeal came to (T-2060). */
export type AnswerAppealOutcome =
  | {
      status: 'answered';
      answerId: string;
      memberId: string;
      lifted: boolean;
      /** Whether an `overturned` answer put a removed item back (D-512). */
      restored: boolean;
      ownDecision: boolean;
    }
  | { status: 'unknown' }
  | { status: 'already_answered' }
  /** The appeal is about the answerer: nobody judges their own case (sec-2026-12-08-04). */
  | { status: 'self' };

/** What lifting a sanction came to; `self` when it is on the moderator lifting it. */
export type LiftOutcome = 'lifted' | 'none' | 'self';

export interface DecideInput {
  moderatorId: string;
  subjectId: string;
  reportIds: string[];
  outcome: string;
  reason: string;
  sanction: { scope: string; endsAt: string | null; permanent: boolean } | null;
  /** The one item a `content_removed` decision takes down (T-2078), or null. */
  item: { kind: 'message' | 'panel_post'; id: string } | null;
}

/**
 * What a decision came to (T-2078): recorded, or refused because the item it
 * names is not a shown item of this member's (`item_not_found`, also for an
 * item of somebody else's: a moderator learns nothing by guessing ids) or has
 * already been taken down (`item_removed`), or refused because it is a
 * direct message that its conversation's other member has not reported in a
 * report the decision answers (`private_unreported`, D-512).
 */
export type DecideOutcome =
  | { status: 'decided'; decisionId: string; answered: number }
  | { status: 'item_not_found' }
  | { status: 'item_removed' }
  | { status: 'private_unreported' };

/** The item as it was, for the audit row of its removal (rule 10). */
interface ItemBefore {
  author_id: string;
  removed_at: Date | null;
  /** For a direct message, the conversation's other member (D-512); otherwise null. */
  other_member: string | null;
  previous: Record<string, unknown>;
}

/**
 * The moderator's half of the store (T-212).
 *
 * `decide` is one transaction on purpose (D-046). A decision that is visible in
 * the product and absent from the audit log is the gap rule 10 exists to close,
 * and four statements outside a transaction leave it open on any error between
 * them — a sanction with no decision, a decision with no audit row, reports
 * closed by a judgement that was rolled back.
 */
export class ModerationQueueStore {
  constructor(private readonly pool: Pool) {}

  /**
   * What is open about members, the longest wait first, a robot's reports after
   * every person's; and how many are open in all, in two numbers (T-2448).
   */
  async queue(limit: number): Promise<{ rows: QueueRow[]; total: number; byRobots: number }> {
    const { rows } = await this.pool.query<QueueRow>(
      `SELECT r.id AS report_id,
              reporter.username AS reporter,
              r.subject_id,
              subject.username,
              subject.display_name,
              r.reason,
              r.detail,
              r.created_at,
              (SELECT count(*) FROM sanction s
                WHERE s.user_id = subject.id
                  AND s.lifted_at IS NULL
                  AND s.starts_at <= now()
                  AND (s.ends_at IS NULL OR s.ends_at > now())) AS active_sanctions
         FROM report r
         JOIN user_account reporter ON reporter.id = r.reporter_id
         JOIN user_account subject ON subject.id = r.subject_id::uuid
        WHERE r.decision_id IS NULL AND r.subject_type = 'member'
        ORDER BY (reporter.kind = 'person') DESC, r.created_at
        LIMIT $1`,
      [limit],
    );
    const { rows: counted } = await this.pool.query<{ people: number; robots: number }>(
      `SELECT count(*) FILTER (WHERE u.kind = 'person')::int AS people,
              count(*) FILTER (WHERE u.kind <> 'person')::int AS robots
         FROM report r JOIN user_account u ON u.id = r.reporter_id
        WHERE r.decision_id IS NULL`,
    );
    return { rows, total: counted[0]?.people ?? 0, byRobots: counted[0]?.robots ?? 0 };
  }

  async decisionsAbout(subjectId: string): Promise<DecisionRow[]> {
    const { rows } = await this.pool.query<DecisionRow>(
      `SELECT d.id, u.username AS moderator, d.subject_type, d.subject_id, d.outcome, d.reason,
              d.created_at, d.item_kind, d.item_id
         FROM moderation_decision d
         JOIN user_account u ON u.id = d.moderator_id
        WHERE d.subject_type = 'member' AND d.subject_id = $1
        ORDER BY d.created_at DESC`,
      [subjectId],
    );
    return rows;
  }

  /**
   * The member's items others read that are still shown, newest first (T-2078):
   * group messages and panel posts. Direct conversations are private and are
   * never listed here.
   */
  async recentItems(authorId: string, limit: number): Promise<MemberItemRow[]> {
    const { rows } = await this.pool.query<MemberItemRow>(
      `SELECT * FROM (
         SELECT 'message' AS kind, m.id, m.body, m.created_at,
                g.slug AS group_slug, g.name AS group_name, NULL::uuid AS fixture_id
           FROM message m
           JOIN conversation c ON c.id = m.conversation_id
           JOIN user_group g ON g.id = c.group_id
          WHERE m.author_id = $1 AND m.removed_at IS NULL AND m.body IS NOT NULL
         UNION ALL
         SELECT 'panel_post', p.id, p.body, p.created_at, NULL, NULL, p.fixture_id
           FROM panel_post p
          WHERE p.author_id = $1 AND p.removed_at IS NULL AND p.body IS NOT NULL
       ) items
       ORDER BY created_at DESC, id
       LIMIT $2`,
      [authorId, limit],
    );
    return rows;
  }

  async reportsAbout(subjectId: string): Promise<QueueRow[]> {
    const { rows } = await this.pool.query<QueueRow>(
      `SELECT r.id AS report_id, reporter.username AS reporter, r.subject_id,
              subject.username, subject.display_name, r.reason, r.detail, r.created_at,
              '0' AS active_sanctions, r.decision_id
         FROM report r
         JOIN user_account reporter ON reporter.id = r.reporter_id
         JOIN user_account subject ON subject.id = r.subject_id::uuid
        WHERE r.subject_type = 'member' AND r.subject_id = $1
        ORDER BY r.created_at DESC
        LIMIT 100`,
      [subjectId],
    );
    return rows;
  }

  /**
   * The decision, the reports it answers, any sanction, the item it removes
   * (T-2078), and the audit rows — one transaction.
   */
  async decide(input: DecideInput): Promise<DecideOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // The item first, under a lock: it must be the member's own and still
      // shown, or nothing is decided.
      let before: ItemBefore | null = null;
      if (input.item !== null) {
        before = await this.itemBefore(client, input.item);
        if (before === null || before.author_id !== input.subjectId) {
          await client.query('ROLLBACK');
          return { status: 'item_not_found' };
        }
        if (before.removed_at !== null) {
          await client.query('ROLLBACK');
          return { status: 'item_removed' };
        }
        // A direct message is private (D-512): a moderator takes one down
        // only from a report its recipient filed about its author, named
        // among the reports this decision answers: one no earlier decision
        // has answered, so an old report cannot open every later message.
        if (before.other_member !== null) {
          const { rowCount: reported } = await client.query(
            `SELECT 1 FROM report
              WHERE id = ANY($1::uuid[])
                AND reporter_id = $2
                AND subject_type = 'member'
                AND subject_id = $3
                AND decision_id IS NULL
                FOR UPDATE`,
            [input.reportIds, before.other_member, input.subjectId],
          );
          if ((reported ?? 0) === 0) {
            await client.query('ROLLBACK');
            return { status: 'private_unreported' };
          }
        }
      }

      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO moderation_decision
           (moderator_id, subject_type, subject_id, outcome, reason, item_kind, item_id)
         VALUES ($1, 'member', $2, $3, $4, $5, $6) RETURNING id`,
        [
          input.moderatorId,
          input.subjectId,
          input.outcome,
          input.reason,
          input.item?.kind ?? null,
          input.item?.id ?? null,
        ],
      );
      const decisionId = rows[0]?.id ?? '';

      // Only reports that are still open and are actually about this subject.
      // A moderator cannot close somebody else's queue item by naming its id.
      const { rowCount } = await client.query(
        `UPDATE report SET decision_id = $1
          WHERE id = ANY($2::uuid[]) AND decision_id IS NULL AND subject_id = $3`,
        [decisionId, input.reportIds, input.subjectId],
      );

      if (input.sanction !== null) {
        await client.query(
          `INSERT INTO sanction (user_id, decision_id, scope, ends_at, permanent)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            input.subjectId,
            decisionId,
            input.sanction.scope,
            input.sanction.endsAt,
            input.sanction.permanent,
          ],
        );
      }

      await this.record(client, {
        actorId: input.moderatorId,
        action: 'moderation.decide',
        targetId: input.subjectId,
        reason: input.reason,
        next: {
          decision_id: decisionId,
          outcome: input.outcome,
          reports_answered: rowCount ?? 0,
          sanction: input.sanction,
          item: input.item,
        },
      });

      if (input.item !== null && before !== null) {
        await this.removeItem(client, input, decisionId, before);
      }

      await client.query('COMMIT');
      return { status: 'decided', decisionId, answered: rowCount ?? 0 };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * `none` when there was no sanction of that id still in force; `self` when
   * it is on the moderator lifting it (sec-2026-12-08-04): nobody lifts their
   * own restriction.
   */
  async lift(moderatorId: string, sanctionId: string, reason: string): Promise<LiftOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: found } = await client.query<{ user_id: string }>(
        `SELECT user_id FROM sanction WHERE id = $1 AND lifted_at IS NULL FOR UPDATE`,
        [sanctionId],
      );
      if (found[0]?.user_id === moderatorId) {
        await client.query('ROLLBACK');
        return 'self';
      }
      const { rows } = await client.query<{ user_id: string }>(
        `UPDATE sanction
            SET lifted_at = now(), lifted_by = $1, lift_reason = $2
          WHERE id = $3 AND lifted_at IS NULL
        RETURNING user_id`,
        [moderatorId, reason, sanctionId],
      );
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return 'none';
      }
      await this.record(client, {
        actorId: moderatorId,
        action: 'moderation.lift',
        targetId: rows[0]?.user_id ?? '',
        reason,
        next: { sanction_id: sanctionId, lifted: true },
      });
      await client.query('COMMIT');
      return 'lifted';
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * A moderator's one answer to a member's appeal (T-2060, D-499): the answer,
   * what an `overturned` one lifts, and the audit row -- one transaction
   * (D-046), under a lock on the appeal so two moderators cannot both answer.
   *
   * `overturned` on a sanction still in force lifts it now, through the same
   * columns as `lift` (who, when, why: the answer's reason). On a sanction
   * that has already ended or been lifted, and on a warning or a content
   * removal that named no item, the answer itself is the mark: the decision is
   * immutable. On a content removal that named one item (T-2078), `overturned`
   * puts it back as it was written, from its removal's audit row, with its own
   * audit row (D-512); the rewrite guards allow that one UPDATE only inside
   * this transaction, after the answer is written.
   */
  async answerAppeal(input: AnswerAppealInput): Promise<AnswerAppealOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Only a member's own appeal of a decision about them is answered here:
      // the same rows `appeals` lists. A group closure's notes have their page.
      const { rows } = await client.query<{
        member_id: string;
        sanction_id: string | null;
        decision_id: string;
        decision_outcome: string;
        decided_by: string;
        item_kind: 'message' | 'panel_post' | null;
        item_id: string | null;
        ends_at: Date | null;
        lifted_at: Date | null;
        active: boolean | null;
      }>(
        `SELECT n.author_id AS member_id,
                n.sanction_id,
                d.id AS decision_id,
                d.outcome AS decision_outcome,
                d.moderator_id AS decided_by,
                d.item_kind,
                d.item_id,
                s.ends_at,
                s.lifted_at,
                CASE WHEN s.id IS NULL THEN NULL
                     ELSE (s.lifted_at IS NULL
                             AND s.starts_at <= now()
                             AND (s.ends_at IS NULL OR s.ends_at > now()))
                END AS active
           FROM appeal_note n
           LEFT JOIN sanction s ON s.id = n.sanction_id
           JOIN moderation_decision d ON d.id = COALESCE(s.decision_id, n.decision_id)
          WHERE n.id = $1
            AND d.subject_type = 'member'
            AND d.subject_id = n.author_id::text
            FOR UPDATE OF n`,
        [input.appealId],
      );
      const appeal = rows[0];
      if (appeal === undefined) {
        await client.query('ROLLBACK');
        return { status: 'unknown' };
      }
      // A moderator never answers an appeal about themselves (sec-2026-12-08-04).
      if (appeal.member_id === input.moderatorId) {
        await client.query('ROLLBACK');
        return { status: 'self' };
      }
      // The moderator who made the decision may answer its appeal, flagged
      // (the maintainer's choice of 2026-12-08, D-499, sec-2026-12-08-05).
      const ownDecision = appeal.decided_by === input.moderatorId;
      const { rowCount: answered } = await client.query(
        `SELECT 1 FROM appeal_answer WHERE appeal_id = $1`,
        [input.appealId],
      );
      if ((answered ?? 0) > 0) {
        await client.query('ROLLBACK');
        return { status: 'already_answered' };
      }

      let lifted = false;
      if (input.outcome === 'overturned' && appeal.sanction_id !== null && appeal.active === true) {
        const { rowCount } = await client.query(
          `UPDATE sanction
              SET lifted_at = now(), lifted_by = $1, lift_reason = $2
            WHERE id = $3 AND lifted_at IS NULL`,
          [input.moderatorId, input.reason, appeal.sanction_id],
        );
        lifted = (rowCount ?? 0) > 0;
      }

      const { rows: inserted } = await client.query<{ id: string }>(
        `INSERT INTO appeal_answer (appeal_id, moderator_id, outcome, reason)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [input.appealId, input.moderatorId, input.outcome, input.reason],
      );
      const answerId = inserted[0]?.id ?? '';

      // After the answer: the rewrite guard looks for it (D-512).
      let restored = false;
      if (input.outcome === 'overturned' && appeal.item_kind !== null && appeal.item_id !== null) {
        restored = await this.restoreItem(client, {
          moderatorId: input.moderatorId,
          reason: input.reason,
          kind: appeal.item_kind,
          id: appeal.item_id,
          decisionId: appeal.decision_id,
          appealId: input.appealId,
          answerId,
        });
      }

      await this.record(client, {
        actorId: input.moderatorId,
        action: 'moderation.appeal_answer',
        targetId: appeal.member_id,
        reason: input.reason,
        previous: {
          appeal_id: input.appealId,
          answer: null,
          decision_id: appeal.decision_id,
          decision_outcome: appeal.decision_outcome,
          sanction:
            appeal.sanction_id === null
              ? null
              : {
                  id: appeal.sanction_id,
                  active: appeal.active,
                  ends_at: appeal.ends_at?.toISOString() ?? null,
                  lifted_at: appeal.lifted_at?.toISOString() ?? null,
                },
        },
        next: {
          answer_id: answerId,
          appeal_id: input.appealId,
          decision_id: appeal.decision_id,
          outcome: input.outcome,
          sanction_lifted: lifted,
          item_restored: restored,
          own_decision: ownDecision,
        },
      });
      await client.query('COMMIT');
      return {
        status: 'answered',
        answerId,
        memberId: appeal.member_id,
        lifted,
        restored,
        ownDecision,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      // The unique index is the last word on "one answer per appeal".
      if ((error as { code?: string }).code === '23505') return { status: 'already_answered' };
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Puts back an item an overturned decision removed (T-2078, D-512): the
   * words, and a message's card, exactly as the removal's audit row kept them,
   * with the tombstone cleared, so every reader sees it again with no label.
   * Audited as `message.restore` / `panel_post.restore` with the tombstone
   * before and the words after (rule 10). False when there is nothing to put
   * back: no moderator's tombstone on the item, or no audit row of its removal.
   */
  private async restoreItem(
    client: PoolClient,
    input: {
      moderatorId: string;
      reason: string;
      kind: 'message' | 'panel_post';
      id: string;
      decisionId: string;
      appealId: string;
      answerId: string;
    },
  ): Promise<boolean> {
    const { rows: kept } = await client.query<{ previous: Record<string, unknown> | null }>(
      `SELECT previous FROM audit_log
        WHERE action = $1 AND target_type = $2 AND target_id = $3
          AND next ->> 'decision_id' = $4
        ORDER BY created_at
        LIMIT 1`,
      [`${input.kind}.remove`, input.kind, input.id, input.decisionId],
    );
    const previous = kept[0]?.previous ?? null;
    if (previous === null) return false;
    const body = typeof previous.body === 'string' ? previous.body : null;
    const cardKind = typeof previous.card_kind === 'string' ? previous.card_kind : null;
    const cardId = typeof previous.card_id === 'string' ? previous.card_id : null;

    const table = input.kind === 'message' ? 'message' : 'panel_post';
    const { rows: tomb } = await client.query<{
      removed_at: Date;
      removed_by: string | null;
    }>(
      `SELECT removed_at, removed_by FROM ${table}
        WHERE id = $1 AND removed_kind = 'moderator' AND removed_at IS NOT NULL
          FOR UPDATE`,
      [input.id],
    );
    const before = tomb[0];
    if (before === undefined) return false;

    if (input.kind === 'message') {
      await client.query(
        `UPDATE message
            SET body = $2, card_kind = $3, card_id = $4,
                removed_at = NULL, removed_by = NULL, removed_kind = NULL
          WHERE id = $1`,
        [input.id, body, cardKind, cardId],
      );
    } else {
      await client.query(
        `UPDATE panel_post
            SET body = $2, removed_at = NULL, removed_by = NULL, removed_kind = NULL
          WHERE id = $1`,
        [input.id, body],
      );
    }
    await this.record(client, {
      actorId: input.moderatorId,
      action: `${input.kind}.restore`,
      targetType: input.kind,
      targetId: input.id,
      reason: input.reason,
      previous: {
        removed_kind: 'moderator',
        removed_at: before.removed_at.toISOString(),
        removed_by: before.removed_by,
        decision_id: input.decisionId,
      },
      next: {
        body,
        ...(input.kind === 'message' ? { card_kind: cardKind, card_id: cardId } : {}),
        removed_kind: null,
        appeal_id: input.appealId,
        answer_id: input.answerId,
      },
    });
    return true;
  }

  /** The item a decision names, locked, with what its removal's audit row keeps (T-2078). */
  private async itemBefore(
    client: PoolClient,
    item: NonNullable<DecideInput['item']>,
  ): Promise<ItemBefore | null> {
    if (item.kind === 'message') {
      const { rows } = await client.query<{
        author_id: string;
        removed_at: Date | null;
        conversation_id: string;
        seq: string;
        body: string | null;
        card_kind: string | null;
        card_id: string | null;
        created_at: Date;
        other_member: string | null;
      }>(
        `SELECT m.author_id, m.removed_at, m.conversation_id, m.seq, m.body, m.card_kind,
                m.card_id, m.created_at,
                CASE WHEN c.kind = 'direct'
                     THEN CASE WHEN c.pair_low = m.author_id THEN c.pair_high ELSE c.pair_low END
                END AS other_member
           FROM message m
           JOIN conversation c ON c.id = m.conversation_id
          WHERE m.id = $1
            FOR UPDATE OF m`,
        [item.id],
      );
      const row = rows[0];
      if (row === undefined) return null;
      return {
        author_id: row.author_id,
        removed_at: row.removed_at,
        other_member: row.other_member,
        previous: {
          author_id: row.author_id,
          conversation_id: row.conversation_id,
          seq: Number(row.seq),
          body: row.body,
          card_kind: row.card_kind,
          card_id: row.card_id,
          created_at: row.created_at.toISOString(),
        },
      };
    }
    const { rows } = await client.query<{
      author_id: string;
      removed_at: Date | null;
      fixture_id: string;
      body: string | null;
      link_kind: string | null;
      created_at: Date;
    }>(
      `SELECT author_id, removed_at, fixture_id, body, link_kind, created_at
         FROM panel_post WHERE id = $1 FOR UPDATE`,
      [item.id],
    );
    const row = rows[0];
    if (row === undefined) return null;
    return {
      author_id: row.author_id,
      removed_at: row.removed_at,
      other_member: null,
      previous: {
        author_id: row.author_id,
        fixture_id: row.fixture_id,
        body: row.body,
        link_kind: row.link_kind,
        created_at: row.created_at.toISOString(),
      },
    };
  }

  /**
   * The moderator's tombstone on the item (T-2078), the one way it leaves the
   * page: the body (and a message's card) gone, `removed_kind = 'moderator'`,
   * which every reader is shown as "removed by a moderator" (rule 3). Its own
   * audit row keeps the words as they were (rule 10), under the action a
   * group moderator's removal uses (`message.remove`), so the author is told
   * the reason beside their message the same way.
   */
  private async removeItem(
    client: PoolClient,
    input: DecideInput,
    decisionId: string,
    before: ItemBefore,
  ): Promise<void> {
    const item = input.item as NonNullable<DecideInput['item']>;
    if (item.kind === 'message') {
      await client.query(
        `UPDATE message
            SET body = NULL, card_kind = NULL, card_id = NULL,
                removed_at = now(), removed_by = $2, removed_kind = 'moderator'
          WHERE id = $1`,
        [item.id, input.moderatorId],
      );
    } else {
      await client.query(
        `UPDATE panel_post
            SET body = NULL, removed_at = now(), removed_by = $2, removed_kind = 'moderator'
          WHERE id = $1`,
        [item.id, input.moderatorId],
      );
    }
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       VALUES ($1::uuid, $2::text, $3::text, $4::text, $5::text, $6::jsonb, $7::jsonb)`,
      [
        input.moderatorId,
        `${item.kind}.remove`,
        item.kind,
        item.id,
        input.reason,
        JSON.stringify(before.previous),
        JSON.stringify({
          removed_kind: 'moderator',
          by_role: 'site_moderator',
          decision_id: decisionId,
        }),
      ],
    );
  }

  private async record(client: PoolClient, entry: AuditEntry): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
      [
        entry.actorId,
        entry.action,
        entry.targetType ?? 'user_account',
        entry.targetId,
        entry.reason,
        entry.previous === undefined ? null : JSON.stringify(entry.previous),
        JSON.stringify(entry.next),
      ],
    );
  }
}
