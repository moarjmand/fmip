import { Injectable, Logger } from '@nestjs/common';
import type {
  AccountStatus,
  ConsoleMe,
  ConsoleMemberModeration,
  ConsoleMemberResponse,
  MemberModerationHistory,
} from '@fmip/contracts';
import { CONSOLE_MEMBER_HISTORY_SHOWN } from '@fmip/contracts/console';
import { AdminService } from '../admin/admin.service';
import { ModerationService } from '../moderation/moderation.service';
import { ConsoleMemberActions } from './internal/member-actions';
import { isMemberId } from './internal/members-rules';
import { ConsoleMembersStore } from './internal/members-store';

/** One member's page (T-2288, D-575), from the store and the modules that own the rest. */
@Injectable()
export class ConsoleMembersService {
  private readonly logger = new Logger(ConsoleMembersService.name);

  constructor(
    private readonly store: ConsoleMembersStore,
    private readonly moderation: ModerationService,
    private readonly admin: AdminService,
    private readonly actions: ConsoleMemberActions,
  ) {}

  /** Null for an id nobody has, whatever its shape. */
  async member(id: string, by: ConsoleMe): Promise<ConsoleMemberResponse | null> {
    if (!isMemberId(id)) return null;
    const facts = await this.store.member(id);
    if (facts === null) return null;
    const [acting, history, audit] = await Promise.all([
      this.actions.acting(by, facts.member.id),
      this.part('moderation', this.moderation.historyOf(facts.member)),
      this.part('audit', this.admin.audit(CONSOLE_MEMBER_HISTORY_SHOWN, facts.member.id)),
    ]);
    return {
      generated_at: new Date().toISOString(),
      ...facts,
      acting,
      moderation:
        history === null ? null : moderationShape(history, facts.member.status === 'deleted'),
      history:
        audit?.map((entry) => ({
          at: entry.created_at,
          actor: entry.actor.id === facts.member.id ? null : entry.actor.username,
          action: entry.action,
          reason: entry.reason,
          status: entry.action === 'user.status' ? statusOf(entry.next) : null,
        })) ?? null,
    };
  }

  /** A part that fails leaves the page standing and is said as unread, not as nothing (rule 3). */
  private async part<T>(name: string, read: Promise<T>): Promise<T | null> {
    try {
      return await read;
    } catch (error: unknown) {
      this.logger.error(
        `A member's ${name} could not be read: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      return null;
    }
  }
}

/** The status an audited change wrote; null when the row says none. */
function statusOf(next: unknown): AccountStatus | null {
  const status = (next as { status?: unknown } | null)?.status;
  return status === 'active' || status === 'suspended' || status === 'deleted' ? status : null;
}

/**
 * The moderators' history without who reported, what a reporter wrote and what
 * the member said elsewhere: the page for deciding a report has those
 * (`/admin/moderation` on the site).
 */
function moderationShape(
  history: MemberModerationHistory,
  deleted: boolean,
): ConsoleMemberModeration {
  return {
    reports: history.reports_about_them.map((report) => ({
      reason: report.reason,
      // Its day alone: the hour, beside the members' last visits, could point at its writer.
      day: report.created_at.slice(0, 10),
      answered: report.decision_id !== null,
    })),
    decisions: history.decisions.map((decision) => ({
      id: decision.id,
      moderator: decision.moderator,
      outcome: decision.outcome,
      reason: decision.reason,
      created_at: decision.created_at,
      subject_type: decision.subject_type,
    })),
    sanctions: history.sanctions.map((sanction) => ({
      id: sanction.id,
      scope: sanction.scope,
      starts_at: sanction.starts_at,
      ends_at: sanction.ends_at,
      active: sanction.active,
      lifted_at: sanction.lifted_at,
      lift_reason: sanction.lift_reason,
    })),
    appeals: history.appeals.map((appeal) => ({
      id: appeal.id,
      // Deletion takes a member's own words from view (D-094).
      body: deleted ? null : appeal.body,
      created_at: appeal.created_at,
      overdue: appeal.overdue,
      answer:
        appeal.answer === null
          ? null
          : {
              outcome: appeal.answer.outcome,
              reason: appeal.answer.reason,
              answered_at: appeal.answer.answered_at,
            },
    })),
  };
}
