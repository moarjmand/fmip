import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  APPEAL_ANSWER_OUTCOMES,
  type AnswerAppealRequest,
  type AppealAnswer,
  type AppealAnswerOutcome,
  type AppealNote,
  type AppealableDecisionOutcome,
  type DecideRequest,
  MAX_APPEAL,
  MAX_APPEAL_ANSWER_REASON,
  MAX_REPORT_DETAIL,
  MEMBER_ITEMS_SHOWN,
  MODERATION_OUTCOMES,
  type MemberItem,
  type MemberModerationHistory,
  type ModerationDecision,
  type ModerationOutcome,
  type ModerationQueueResponse,
  type OwnDecision,
  type OwnSanction,
  type QueuedAppeal,
  REMOVABLE_ITEM_KINDS,
  REPORT_REASONS,
  ROBOT_OUTCOMES,
  type RemovableItem,
  type RemovableItemKind,
  type Report,
  type ReportReason,
  SANCTION_SCOPES,
  isCrewMember,
  isRobotMember,
  type Sanction,
  type SanctionScope,
  type SubmitReportRequest,
} from '@fmip/contracts';
import { PG_POOL } from '../../database/database.module';
import {
  type AppealOutcome,
  type DecisionRow,
  type LiftOutcome,
  type MemberItemRow,
  ModerationQueueStore,
  ModerationStore,
  type OwnAnswerColumns,
  type OwnSanctionRow,
  type QueueRow,
  type QueuedAppealRow,
  type SanctionRow,
} from './internal/moderation-store';
import { ModerationAssistService } from '../moderation-assist/moderation-assist.service';
import { GroupModerationService } from './group-moderation.service';
import { NotificationsService } from '../notifications/notifications.service';

export type ModerationOutcomeResult =
  | { ok: true; filed: boolean }
  | { ok: false; reason: 'unknown_subject' | 'self' | 'invalid'; fields?: Record<string, string> };

export type DecideResult =
  | { ok: true; decision_id: string; answered: number }
  | {
      ok: false;
      reason:
        | 'unknown_subject'
        | 'invalid'
        | 'self'
        | 'item_not_found'
        | 'item_removed'
        | 'private_unreported';
      fields?: Record<string, string>;
    };

export type AnswerAppealResult =
  | { ok: true; answer_id: string; lifted: boolean; restored: boolean }
  | {
      ok: false;
      reason: 'unknown' | 'already_answered' | 'invalid' | 'self';
      fields?: Record<string, string>;
    };

export type AppealResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'unknown' | 'already_appealed' | 'invalid';
      fields?: Record<string, string>;
    };

const MAX_DETAIL = MAX_REPORT_DETAIL;

/** A sanction's or decision's id as the routes take it; anything else names none. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function queued(row: QueueRow) {
  return {
    id: row.report_id,
    reporter: row.reporter,
    subject_type: 'member' as const,
    subject_id: row.subject_id,
    reason: row.reason as ReportReason,
    detail: row.detail,
    created_at: row.created_at.toISOString(),
    decision_id: row.decision_id ?? null,
    // Filled in by the queue from the assistant's rows; a history has no assistant beside it.
    suggestion: null,
  };
}

function itemShape(row: MemberItemRow): MemberItem {
  return {
    kind: row.kind,
    id: row.id,
    body: row.body,
    created_at: row.created_at.toISOString(),
    place:
      row.kind === 'message'
        ? { kind: 'group', slug: row.group_slug ?? '', name: row.group_name ?? '' }
        : { kind: 'match', fixture_id: row.fixture_id ?? '' },
  };
}

function decisionShape(row: DecisionRow): ModerationDecision {
  return {
    id: row.id,
    moderator: row.moderator,
    subject_type: 'member',
    subject_id: row.subject_id,
    outcome: row.outcome as ModerationOutcome,
    reason: row.reason,
    created_at: row.created_at.toISOString(),
    item:
      row.item_kind !== null && row.item_id !== null
        ? { kind: row.item_kind as RemovableItemKind, id: row.item_id }
        : null,
  };
}

function shape(row: SanctionRow): Sanction {
  return {
    id: row.id,
    username: row.username,
    scope: row.scope as SanctionScope,
    scope_id: row.scope_id,
    starts_at: row.starts_at.toISOString(),
    ends_at: row.ends_at?.toISOString() ?? null,
    permanent: row.permanent,
    active: row.active,
    lifted_at: row.lifted_at?.toISOString() ?? null,
    lifted_by: row.lifted_by,
    lift_reason: row.lift_reason,
    decision_id: row.decision_id,
  };
}

/**
 * An appeal's answer as the member reads it (T-2060): what and why, never who
 * -- the row it is read from carries no moderator at all.
 */
function ownAnswer(row: OwnAnswerColumns): AppealAnswer | null {
  if (row.answer_outcome === null || row.answer_reason === null || row.answered_at === null) {
    return null;
  }
  return {
    outcome: row.answer_outcome as AppealAnswerOutcome,
    reason: row.answer_reason,
    answered_at: row.answered_at.toISOString(),
  };
}

/** A member's appeal as a moderator reads it (T-1973), with its answer (T-2060). */
function appealShape(row: QueuedAppealRow): QueuedAppeal {
  return {
    id: row.id,
    username: row.username,
    sanction_id: row.sanction_id,
    scope: row.scope as SanctionScope | null,
    active: row.active,
    decision_id: row.decision_id,
    outcome: row.outcome as ModerationOutcome,
    decision_reason: row.decision_reason,
    body: row.body,
    created_at: row.created_at.toISOString(),
    answer:
      row.answer_outcome === null ||
      row.answer_reason === null ||
      row.answered_at === null ||
      row.answered_by === null
        ? null
        : {
            outcome: row.answer_outcome as AppealAnswerOutcome,
            reason: row.answer_reason,
            answered_at: row.answered_at.toISOString(),
            moderator: row.answered_by,
            own_decision: row.answer_own_decision === true,
          },
    overdue: row.overdue,
  };
}

/**
 * A sanction as the member it is on reads it (T-1973): with the decision's
 * reason, since they are told "which and why", and when they appealed it --
 * and never who lifted it. Written out field by field, not spread from
 * `shape`, so a moderator's name cannot arrive here by a column added later.
 */
function ownShape(row: OwnSanctionRow): OwnSanction {
  return {
    id: row.id,
    username: row.username,
    scope: row.scope as SanctionScope,
    scope_id: row.scope_id,
    starts_at: row.starts_at.toISOString(),
    ends_at: row.ends_at?.toISOString() ?? null,
    permanent: row.permanent,
    active: row.active,
    lifted_at: row.lifted_at?.toISOString() ?? null,
    lift_reason: row.lift_reason,
    decision_id: row.decision_id,
    reason: row.reason,
    appealed_at: row.appealed_at?.toISOString() ?? null,
    appeal_answer: ownAnswer(row),
  };
}

/**
 * The moderation boundary (blueprint 10.4, T-211).
 *
 * **Reporting is never gated.** Filing a report needs a session and nothing
 * else — no verified e-mail, and emphatically not an unsanctioned account. It
 * is the same rule the social boundary follows in the other direction: reaching
 * another member is gated, getting help about one is not. A member who has been
 * restricted for something unrelated must still be able to report the person
 * harassing them, and a product that got this backwards would silence exactly
 * the people who most need to be heard.
 *
 * **A member can always read their own standing.** Blueprint 10.4 asks for
 * appeals, and a restriction the member cannot see is one they cannot appeal.
 */
@Injectable()
export class ModerationService {
  private readonly store: ModerationStore;
  private readonly queueStore: ModerationQueueStore;

  constructor(
    @Inject(PG_POOL) pool: Pool,
    private readonly notifications: NotificationsService,
    private readonly assist: ModerationAssistService,
    private readonly groupModeration: GroupModerationService,
  ) {
    this.store = new ModerationStore(pool);
    this.queueStore = new ModerationQueueStore(pool);
  }

  async report(reporterId: string, body: SubmitReportRequest): Promise<ModerationOutcomeResult> {
    const fields: Record<string, string> = {};

    // `member` and, since T-1025, `group` are the subjects that exist, and the
    // contract says so; a request naming another kind is refused rather than
    // stored against a table nothing can open.
    if (body.subject_type !== 'member' && body.subject_type !== 'group') {
      fields.subject_type = 'Must be "member" or "group".';
    }
    if (!(REPORT_REASONS as readonly string[]).includes(body.reason)) {
      fields.reason = `Must be one of ${REPORT_REASONS.join(', ')}.`;
    }
    const detail = typeof body.detail === 'string' ? body.detail.trim() : '';
    if (body.reason === 'other' && detail === '') {
      fields.detail = 'Say what happened: "other" on its own is a report nobody can act on.';
    }
    if (detail.length > MAX_DETAIL) fields.detail = `At most ${MAX_DETAIL} characters.`;
    if (typeof body.subject !== 'string' || body.subject.trim() === '') {
      fields.subject = body.subject_type === 'group' ? 'Name the group.' : 'Name the member.';
    }
    if (Object.keys(fields).length > 0) return { ok: false, reason: 'invalid', fields };

    if (body.subject_type === 'group') {
      // A group the reporter can find, or is in or invited to (T-1025); an
      // invite-only group nobody told them about is unknown, as everywhere.
      const group = await this.groupModeration.reportable(body.subject.trim(), reporterId);
      if (group === null) return { ok: false, reason: 'unknown_subject' };
      const filed = await this.store.file(
        reporterId,
        'group',
        group.id,
        body.reason as ReportReason,
        detail === '' ? null : detail,
      );
      return { ok: true, filed };
    }

    const subject = await this.store.memberByUsername(body.subject.trim());
    if (subject === null) return { ok: false, reason: 'unknown_subject' };
    if (subject.id === reporterId) return { ok: false, reason: 'self' };

    const filed = await this.store.file(
      reporterId,
      'member',
      subject.id,
      body.reason as ReportReason,
      detail === '' ? null : detail,
    );
    // `filed: false` means an open report about this subject already stands.
    // It is not an error: the member has reported them, which is what they
    // wanted, and a second identical complaint is not a second complaint.
    return { ok: true, filed };
  }

  async ownReports(reporterId: string): Promise<Report[]> {
    const rows = await this.store.filedBy(reporterId);
    return rows.map((row) => ({
      id: row.id,
      subject_type: row.subject_type === 'group' ? 'group' : 'member',
      subject_id: row.subject_id,
      reason: row.reason as ReportReason,
      detail: row.detail,
      created_at: row.created_at.toISOString(),
      decision_id: row.decision_id,
    }));
  }

  async standing(userId: string): Promise<OwnSanction[]> {
    return (await this.store.ownSanctions(userId)).map(ownShape);
  }

  /**
   * The active sanction of a scope, if there is one.
   *
   * Read by the social boundary after the database has already refused a write
   * (SQLSTATE PL004), so that the member is told what stopped them rather than
   * being handed a bare failure. The refusal is still the database's: this is
   * the explanation, not the check, and asking first would be a check that a
   * sanction expiring in between could make wrong.
   */
  async activeSanction(userId: string, scope: SanctionScope): Promise<Sanction | null> {
    const rows = await this.store.sanctionsOn(userId);
    return rows.filter((row) => row.active && row.scope === scope).map(shape)[0] ?? null;
  }

  /** A sanction on the member, appealed once (T-1973). */
  appeal(userId: string, sanctionId: string, body: string): Promise<AppealResult> {
    return this.appealOnce(sanctionId, body, (text) =>
      this.store.appealOnce(sanctionId, userId, text),
    );
  }

  /**
   * A decision about the member with no sanction -- a warning, content
   * removed -- appealed once, the same way (T-1973). A `sanctioned` decision
   * is appealed through its sanction and `no_action` has nothing to appeal:
   * both are "not found" here, like a decision about somebody else.
   */
  appealDecision(userId: string, decisionId: string, body: string): Promise<AppealResult> {
    return this.appealOnce(decisionId, body, (text) =>
      this.store.appealDecisionOnce(decisionId, userId, text),
    );
  }

  /**
   * The checks every appeal shares, then the write. Once per sanction or
   * decision: the platform rules promise "every decision can be appealed
   * once, in writing", and the store holds that under a lock.
   */
  private async appealOnce(
    id: string,
    body: string,
    write: (text: string) => Promise<AppealOutcome | 'not_appealable'>,
  ): Promise<AppealResult> {
    const text = typeof body === 'string' ? body.trim() : '';
    if (text === '') {
      return { ok: false, reason: 'invalid', fields: { body: 'Say why you are appealing.' } };
    }
    if (text.length > MAX_APPEAL) {
      return {
        ok: false,
        reason: 'invalid',
        fields: { body: `At most ${MAX_APPEAL} characters.` },
      };
    }
    if (!UUID.test(id)) return { ok: false, reason: 'unknown' };

    const outcome = await write(text);
    if (outcome === 'appealed') return { ok: true };
    if (outcome === 'already_appealed') return { ok: false, reason: 'already_appealed' };
    // Somebody else's, unknown, or not a kind that is appealed here: all one
    // answer, so the caller learns nothing about an id that is not theirs.
    return { ok: false, reason: 'unknown' };
  }

  /** The decisions against the member that carry no sanction (T-1973). Never who decided. */
  async ownDecisions(userId: string): Promise<OwnDecision[]> {
    return (await this.store.ownDecisions(userId)).map((row) => ({
      id: row.id,
      outcome: row.outcome as AppealableDecisionOutcome,
      reason: row.reason,
      created_at: row.created_at.toISOString(),
      appealed_at: row.appealed_at?.toISOString() ?? null,
      appeal_answer: ownAnswer(row),
      item_kind: row.item_kind as RemovableItemKind | null,
    }));
  }

  // -------------------------------------------------------------------------
  // The moderator's half (T-212)
  // -------------------------------------------------------------------------

  /**
   * The queue, grouped by subject.
   *
   * Grouped rather than listed because three members reporting one person is
   * three reports and one judgement. A moderator shown them one at a time
   * either decides three times or decides once and leaves two behind in a queue
   * nobody looks at again.
   */
  async queue(limit: number): Promise<ModerationQueueResponse> {
    const { rows, total, byRobots } = await this.queueStore.queue(limit);
    // The assistant's suggestions beside the reports (T-441): read with the
    // queue, never a hand on it, and the queue says whether there is an
    // assistant at all so an empty one is read the right way.
    const suggestions = await this.assist.forReports(rows.map((row) => row.report_id));
    const bySubject = new Map<string, ModerationQueueResponse['subjects'][number]>();

    for (const row of rows) {
      const existing = bySubject.get(row.subject_id);
      const report = { ...queued(row), suggestion: suggestions.get(row.report_id) ?? null };
      if (existing === undefined) {
        bySubject.set(row.subject_id, {
          subject_type: 'member',
          subject_id: row.subject_id,
          username: row.username,
          display_name: row.display_name,
          reports: [report],
          waiting_since: report.created_at,
          active_sanctions: Number(row.active_sanctions),
        });
      } else {
        existing.reports.push(report);
      }
    }

    // The rows arrive oldest first, a robot's after every person's, so the
    // insertion order is already "who has waited longest".
    return {
      subjects: [...bySubject.values()],
      // Reports about groups reach the queue beside them (T-1025, D-135).
      groups: await this.groupModeration.queue(limit),
      open_total: total,
      open_by_robots: byRobots,
      assistant: this.assist.assistant(),
      // Members' appeals beside the reports (T-1973): a person reads them here.
      appeals: (await this.store.appeals(limit)).map(appealShape),
    };
  }

  async history(username: string): Promise<MemberModerationHistory | null> {
    const member = await this.store.memberForModerators(username);
    return member === null ? null : this.historyOf(member);
  }

  /**
   * The same for an account already found, whatever its status (T-2288): the
   * agents console's page of a suspended member needs it most.
   */
  async historyOf(member: { id: string; username: string }): Promise<MemberModerationHistory> {
    const [reports, decisions, sanctions, appeals, items] = await Promise.all([
      this.queueStore.reportsAbout(member.id),
      this.queueStore.decisionsAbout(member.id),
      this.store.sanctionsOn(member.id),
      this.store.appeals(100, member.id),
      this.queueStore.recentItems(member.id, MEMBER_ITEMS_SHOWN),
    ]);
    return {
      username: member.username,
      reports_about_them: reports.map(queued),
      decisions: decisions.map(decisionShape),
      sanctions: sanctions.map(shape),
      appeals: appeals.map(appealShape),
      recent_items: items.map(itemShape),
    };
  }

  /**
   * Record a decision, answer the reports it names, apply any sanction and
   * write the audit row: one transaction (D-046).
   *
   * The outcome and the sanction must agree. An outcome of `sanctioned` with no
   * restriction is a record of something that did not happen, and a restriction
   * under any other outcome is one nobody decided.
   */
  async decide(moderatorId: string, body: DecideRequest): Promise<DecideResult> {
    const fields: Record<string, string> = {};

    if (!(MODERATION_OUTCOMES as readonly string[]).includes(body?.outcome)) {
      fields.outcome = `Must be one of ${MODERATION_OUTCOMES.join(', ')}.`;
    }
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason === '') fields.reason = 'Say why. A decision with no reason cannot be reviewed.';

    const wantsSanction = body?.sanction !== undefined && body.sanction !== null;
    if (body?.outcome === 'sanctioned' && !wantsSanction) {
      fields.sanction = 'An outcome of "sanctioned" has to carry the restriction it applied.';
    }
    if (body?.outcome !== 'sanctioned' && wantsSanction) {
      fields.sanction = 'Only an outcome of "sanctioned" carries a restriction.';
    }

    // The one item a removal takes down (T-2078): only under `content_removed`.
    let item: RemovableItem | null = null;
    if (body?.item !== undefined && body.item !== null) {
      const raw = body.item as Partial<RemovableItem>;
      if (body.outcome !== 'content_removed') {
        fields.item = 'Only an outcome of "content_removed" takes down an item.';
      } else if (!(REMOVABLE_ITEM_KINDS as readonly unknown[]).includes(raw.kind)) {
        fields.item = `The item's kind must be one of ${REMOVABLE_ITEM_KINDS.join(', ')}.`;
      } else if (typeof raw.id !== 'string' || !UUID.test(raw.id.trim())) {
        fields.item = "The item's id must be the message's or post's id.";
      } else {
        item = { kind: raw.kind as RemovableItemKind, id: raw.id.trim().toLowerCase() };
      }
    }

    let endsAt: string | null = null;
    let permanent = false;
    if (wantsSanction) {
      const request = body.sanction as NonNullable<DecideRequest['sanction']>;
      if (!(SANCTION_SCOPES as readonly string[]).includes(request.scope)) {
        fields.scope = `Must be one of ${SANCTION_SCOPES.join(', ')}.`;
      }
      permanent = request.permanent === true;
      const days = typeof request.days === 'number' ? request.days : null;
      if (permanent && days !== null) {
        fields.days = 'A permanent restriction has no end date.';
      } else if (!permanent) {
        if (days === null || !Number.isInteger(days) || days < 1 || days > 3650) {
          fields.days = 'Whole days from 1 to 3650, or mark it permanent.';
        } else {
          endsAt = new Date(Date.now() + days * 86_400_000).toISOString();
        }
      }
    }

    if (Object.keys(fields).length > 0) return { ok: false, reason: 'invalid', fields };

    const subject = await this.store.memberForModerators(String(body.subject ?? ''));
    if (subject === null) return { ok: false, reason: 'unknown_subject' };
    // Nobody decides their own case (sec-2026-12-08-04).
    if (subject.id === moderatorId) return { ok: false, reason: 'self' };
    // A robot is hidden on the console, never warned or restricted here
    // (D-650); the database refuses it a sanction too. The twelve write no
    // message and no post; what one of the crew wrote is taken down like
    // anybody's (T-2449, D-658).
    const allowed: readonly ModerationOutcome[] = ROBOT_OUTCOMES;
    const wroteNothing = !isCrewMember(subject.username);
    if (
      isRobotMember(subject.username) &&
      (!allowed.includes(body.outcome) || (item !== null && wroteNothing))
    ) {
      return {
        ok: false,
        reason: 'invalid',
        fields: { outcome: `A robot of the site: one of ${ROBOT_OUTCOMES.join(', ')}.` },
      };
    }

    const decided = await this.queueStore.decide({
      moderatorId,
      subjectId: subject.id,
      reportIds: Array.isArray(body.report_ids) ? body.report_ids : [],
      outcome: body.outcome as ModerationOutcome,
      reason,
      sanction: wantsSanction
        ? {
            scope: (body.sanction as NonNullable<DecideRequest['sanction']>).scope,
            endsAt,
            permanent,
          }
        : null,
      item,
    });
    if (decided.status !== 'decided') return { ok: false, reason: decided.status };
    const { decisionId, answered } = decided;

    // **The source is deliberately null.** Policy section 2 promises the member
    // is told *which* decision was made and *why*, not who made it: a
    // notification naming the moderator would hand a sanctioned member a person
    // to blame, and the whole point of a moderation queue is that the decision
    // belongs to the platform. The audit row names them, where it is read by
    // people who can be held responsible for reading it (rule 10).
    await this.notifications.emit({
      userId: subject.id,
      kind: 'moderation_decision',
      subjectType: 'member',
      subjectId: subject.id,
      dedupeKey: `moderation_decision:${decisionId}`,
    });
    return { ok: true, decision_id: decisionId, answered };
  }

  /** `none` when no sanction of that id was still in force; `self` when it is the moderator's own. */
  lift(moderatorId: string, sanctionId: string, reason: string): Promise<LiftOutcome> {
    return this.queueStore.lift(moderatorId, sanctionId, reason.trim());
  }

  /**
   * A moderator's one answer to a member's appeal (T-2060, D-499): upheld or
   * overturned, with a reason the member reads. `overturned` lifts a sanction
   * still in force; a warning or a content removal is marked overturned by the
   * answer itself (a content removal names no item, so nothing is restored).
   * The member is notified like a decision, without a source: never who.
   */
  async answerAppeal(
    moderatorId: string,
    appealId: string,
    body: AnswerAppealRequest,
  ): Promise<AnswerAppealResult> {
    const fields: Record<string, string> = {};
    if (!(APPEAL_ANSWER_OUTCOMES as readonly string[]).includes(body?.outcome)) {
      fields.outcome = `Must be one of ${APPEAL_ANSWER_OUTCOMES.join(', ')}.`;
    }
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason === '') fields.reason = 'Say why. The member reads it.';
    else if (reason.length > MAX_APPEAL_ANSWER_REASON) {
      fields.reason = `At most ${MAX_APPEAL_ANSWER_REASON} characters.`;
    }
    if (Object.keys(fields).length > 0) return { ok: false, reason: 'invalid', fields };
    if (!UUID.test(appealId)) return { ok: false, reason: 'unknown' };

    const result = await this.queueStore.answerAppeal({
      moderatorId,
      appealId,
      outcome: body.outcome,
      reason,
    });
    if (result.status === 'unknown') return { ok: false, reason: 'unknown' };
    if (result.status === 'already_answered') return { ok: false, reason: 'already_answered' };
    if (result.status === 'self') return { ok: false, reason: 'self' };

    await this.notifications.emit({
      userId: result.memberId,
      kind: 'moderation_decision',
      subjectType: 'member',
      subjectId: result.memberId,
      dedupeKey: `appeal_answer:${result.answerId}`,
    });
    return {
      ok: true,
      answer_id: result.answerId,
      lifted: result.lifted,
      restored: result.restored,
    };
  }

  async appealNotes(sanctionId: string): Promise<AppealNote[]> {
    const rows = await this.store.appealNotes(sanctionId);
    return rows.map((row) => ({
      id: row.id,
      sanction_id: sanctionId,
      author: row.author,
      body: row.body,
      created_at: row.created_at.toISOString(),
    }));
  }
}
