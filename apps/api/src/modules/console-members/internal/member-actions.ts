import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsoleMe,
  ConsoleMemberActing,
  ConsoleMemberAddressResponse,
  ConsoleMemberSessionsResponse,
  ConsoleMemberStatusResponse,
  ConsoleMemberVerificationResponse,
} from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { AdminService } from '../../admin/admin.service';
import {
  type ActOutcome,
  type ActStep,
  ConsoleActing,
  type SiteRight,
} from '../../console-acting/console-acting.service';
import { IdentityService } from '../../identity/identity.service';

/** Confirmation mails a member is sent from here in 24 hours. */
export const RESENDS_A_DAY = 3;

/**
 * Each action's name in the console's audit, in the site's, and its ceiling:
 * the whole address is counted apart from the changes.
 */
const ACTIONS = {
  status: { console: 'member.status', site: null, ceiling: 'console_member_change' },
  sessions: {
    console: 'member.sessions_ended',
    site: 'user.sessions_ended',
    ceiling: 'console_member_change',
  },
  verification: {
    console: 'member.verification_resent',
    site: 'user.verification_resent',
    ceiling: 'console_member_change',
  },
  address: {
    console: 'member.address_shown',
    site: 'user.address_shown',
    ceiling: 'console_member_reveal',
  },
} as const;
type Action = keyof typeof ACTIONS;

/** The names a ceiling covers, from the one table above. */
const coveredBy = (ceiling: string): string[] =>
  Object.values(ACTIONS)
    .filter((action) => action.ceiling === ceiling)
    .map((action) => action.console);

/** Why this person may not act on this member, whatever stands behind their account. */
type Refusal = 'deleted' | 'own_account' | 'owner_only';

/** An act's outcome, or no such member. */
export type ActionOutcome<T> = ActOutcome<T, Refusal> | { kind: 'missing' };

interface Target {
  id: string;
  status: string;
  holdsRole: boolean;
  email: string;
  unconfirmed: boolean;
}

/**
 * What a console person does to a site member (T-2289, D-575). Every action is
 * one transaction of `ConsoleActing` (D-591), with this member's own rules as
 * its guard, and a row in the site's audit under the person's own site account
 * beside the console's under their console account (rule 10). Mail goes once
 * that has committed.
 */
@Injectable()
export class ConsoleMemberActions {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly console: ConsoleActing,
    private readonly admin: AdminService,
    private readonly identity: IdentityService,
  ) {}

  /** For the member's page: whether this person may act on them. */
  async acting(by: ConsoleMe, memberId: string): Promise<ConsoleMemberActing> {
    const target = await this.target(this.pool, memberId);
    if (target === null) return 'deleted';
    const right = await this.console.right(by);
    return refusal(by, target, right) ?? (right.kind === 'ready' ? 'ready' : right.kind);
  }

  async setStatus(
    by: ConsoleMe,
    memberId: string,
    status: 'active' | 'suspended',
    reason: string,
  ): Promise<ActionOutcome<ConsoleMemberStatusResponse>> {
    const outcome = await this.act(by, memberId, 'status', reason, async (client, actorId) => {
      const changed = await this.admin.setUserStatusWithin(
        client,
        actorId,
        memberId,
        status,
        reason,
      );
      if (changed.kind !== 'changed')
        return { kind: 'conflict', message: `The account is already ${status}.` };
      const value = {
        previous: changed.previous,
        next: changed.next,
        sessions_ended: changed.sessionsEnded,
      };
      return {
        kind: 'done',
        value,
        previous: { status: value.previous },
        next: { status: value.next, sessions_ended: value.sessions_ended },
      };
    });
    if (outcome.kind !== 'done') return outcome;
    const told = await this.identity.tellStatusChanged(memberId, status, reason);
    return { kind: 'done', value: { ...outcome.value, member_told: told } };
  }

  endSessions(
    by: ConsoleMe,
    memberId: string,
    reason: string,
  ): Promise<ActionOutcome<ConsoleMemberSessionsResponse>> {
    return this.act(by, memberId, 'sessions', reason, async (client) => {
      const ended = await this.identity.endSessionsWithin(client, memberId);
      if (ended === 0) return { kind: 'conflict', message: 'No sign-in is open.' };
      return {
        kind: 'done',
        value: { sessions_ended: ended },
        previous: { open_sessions: ended },
        next: { open_sessions: 0 },
      };
    });
  }

  async resendVerification(
    by: ConsoleMe,
    memberId: string,
    reason: string,
  ): Promise<ActionOutcome<ConsoleMemberVerificationResponse>> {
    const outcome = await this.act(
      by,
      memberId,
      'verification',
      reason,
      async (client, _, target) => {
        if (target.status !== 'active' || !target.unconfirmed)
          return { kind: 'conflict', message: 'There is no address to confirm.' };
        const { rows } = await client.query<{ sent: number }>(
          `SELECT count(*)::int AS sent FROM console_audit
            WHERE action = $1 AND target_id = $2 AND created_at > now() - interval '24 hours'`,
          [ACTIONS.verification.console, memberId],
        );
        const sent = rows[0]!.sent;
        if (sent >= RESENDS_A_DAY)
          return {
            kind: 'conflict',
            message: `This member was sent ${RESENDS_A_DAY} mails in the last 24 hours.`,
          };
        return {
          kind: 'done',
          value: null,
          previous: { sent_24h: sent },
          next: { sent_24h: sent + 1 },
        };
      },
    );
    if (outcome.kind !== 'done') return outcome;
    const sent = await this.identity.resendVerification(memberId);
    return { kind: 'done', value: { sent: sent === true } };
  }

  /** The whole address. Both audits say that it was shown and to whom, and neither keeps it. */
  address(
    by: ConsoleMe,
    memberId: string,
    reason: string,
  ): Promise<ActionOutcome<ConsoleMemberAddressResponse>> {
    return this.act(by, memberId, 'address', reason, async (_client, _actorId, target) => ({
      kind: 'done',
      value: { email: target.email },
      previous: null,
      next: null,
    }));
  }

  private async act<T>(
    by: ConsoleMe,
    memberId: string,
    action: Action,
    reason: string,
    step: (client: PoolClient, actorId: string, target: Target) => Promise<ActStep<T>>,
  ): Promise<ActionOutcome<T>> {
    const { console: name, site, ceiling } = ACTIONS[action];
    const of = { targetType: 'user_account', targetId: memberId, reason };
    let target: Target | null = null;
    const outcome = await this.console.act<T, 'missing' | Refusal>(
      by,
      {
        ...of,
        action: name,
        ceiling: { name: ceiling, covers: coveredBy(ceiling) },
        lock: `console_member:${memberId.toLowerCase()}`,
        guard: async (client, right) => {
          target = await this.target(client, memberId);
          return target === null ? 'missing' : refusal(by, target, right);
        },
      },
      async (client, actorId) => {
        const done = await step(client, actorId, target!);
        // The change of status writes the site's row itself (`changeUserStatus`).
        if (done.kind === 'done' && site !== null)
          await this.admin.recordWithin(client, {
            ...of,
            actorId,
            action: site,
            previous: done.previous,
            next: done.next,
          });
        return done;
      },
    );
    if (outcome.kind !== 'refused') return outcome;
    const { why } = outcome;
    return why === 'missing' ? { kind: 'missing' } : { kind: 'refused', why };
  }

  private async target(db: Pool | PoolClient, memberId: string): Promise<Target | null> {
    const { rows } = await db.query<Target>(
      `SELECT u.id, u.status, u.email, u.email_verified_at IS NULL AS unconfirmed,
              EXISTS (SELECT 1 FROM user_role WHERE user_id = u.id) AS "holdsRole"
         FROM person_account u WHERE u.id = $1`,
      [memberId],
    );
    return rows[0] ?? null;
  }
}

function refusal(by: ConsoleMe, target: Target, right: SiteRight): Refusal | null {
  if (target.status === 'deleted') return 'deleted';
  if (right.kind !== 'ready') return null;
  if (right.actorId === target.id) return 'own_account';
  return target.holdsRole && by.owner !== true ? 'owner_only' : null;
}
