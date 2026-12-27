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
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import { ConsolePeople } from '../../agents-console/console-people.service';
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

export type ActionOutcome<T> =
  | { kind: 'done'; value: T }
  | { kind: 'missing' }
  /** The person may not act on this member, and why. */
  | { kind: 'refused'; acting: Exclude<ConsoleMemberActing, 'ready'> }
  /** The member does not stand as the page said. */
  | { kind: 'conflict'; message: string }
  | { kind: 'limited'; retryAfterSeconds: number };

/** What an action's own step did: its answer, and what both audits keep. */
type Step<T> =
  | { kind: 'done'; value: T; previous: unknown; next: unknown }
  | { kind: 'conflict'; message: string };

interface Target {
  id: string;
  status: string;
  holdsRole: boolean;
  email: string;
  unconfirmed: boolean;
}

/**
 * What a console person does to a site member (T-2289, D-575). Every action is
 * one transaction: the right to act is read, the ceiling counted, the change
 * made, the right read once more, and a row written in the site's audit under the person's own site
 * account and in the console's under their console account (rule 10). Mail goes
 * once that has committed.
 */
@Injectable()
export class ConsoleMemberActions {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly people: ConsolePeople,
    private readonly consoleAudit: ConsoleAudit,
    private readonly admin: AdminService,
    private readonly identity: IdentityService,
  ) {}

  /** For the member's page: whether this person may act on them. */
  async acting(by: ConsoleMe, memberId: string): Promise<ConsoleMemberActing> {
    const target = await this.target(this.pool, memberId);
    return target === null ? 'deleted' : (await this.right(by, target)).acting;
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
    step: (client: PoolClient, actorId: string, target: Target) => Promise<Step<T>>,
  ): Promise<ActionOutcome<T>> {
    const { console: name, site, ceiling } = ACTIONS[action];
    return this.transaction<ActionOutcome<T>>(async (client) => {
      // One action on a member at a time, whoever makes it: what one counts, the next has seen.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('console_member:' || $1::text))`, [
        memberId.toLowerCase(),
      ]);
      const target = await this.target(client, memberId);
      if (target === null) return { kind: 'missing' };
      const right = await this.right(by, target, client);
      if (right.acting !== 'ready') return { kind: 'refused', acting: right.acting };
      const limited = await this.consoleAudit.overCeiling(
        client,
        by.id,
        ceiling,
        coveredBy(ceiling),
      );
      if (limited !== null) return { kind: 'limited', retryAfterSeconds: limited };
      const done = await step(client, right.actorId, target);
      if (done.kind === 'conflict') return done;
      // The step may have waited for a lock: a right lost meanwhile undoes it.
      const still = await this.right(by, target, client);
      if (still.acting !== 'ready') return { kind: 'refused', acting: still.acting };
      const audited = {
        targetType: 'user_account',
        targetId: memberId,
        reason,
        previous: done.previous,
        next: done.next,
      };
      // The change of status writes the site's row itself (`changeUserStatus`).
      if (site !== null)
        await this.admin.recordWithin(client, {
          ...audited,
          actorId: right.actorId,
          action: site,
        });
      await this.consoleAudit.write(client, {
        ...audited,
        actorId: by.id,
        actorName: by.username,
        action: name,
      });
      return { kind: 'done', value: done.value };
    });
  }

  private async right(
    by: ConsoleMe,
    target: Target,
    client?: PoolClient,
  ): Promise<
    { acting: 'ready'; actorId: string } | { acting: Exclude<ConsoleMemberActing, 'ready'> }
  > {
    if (target.status === 'deleted') return { acting: 'deleted' };
    const actorId = await this.people.siteAccount(by.id, client);
    if (actorId === null) return { acting: 'not_linked' };
    const { rowCount } = await (client ?? this.pool).query(
      `SELECT 1 FROM user_account u JOIN user_role r ON r.user_id = u.id AND r.role = 'admin'
        WHERE u.id = $1 AND u.status = 'active'`,
      [actorId],
    );
    if (rowCount === 0) return { acting: 'link_closed' };
    if (actorId === target.id) return { acting: 'own_account' };
    if (target.holdsRole && by.owner !== true) return { acting: 'owner_only' };
    return { acting: 'ready', actorId };
  }

  private async target(db: Pool | PoolClient, memberId: string): Promise<Target | null> {
    const { rows } = await db.query<Target>(
      `SELECT u.id, u.status, u.email, u.email_verified_at IS NULL AS unconfirmed,
              EXISTS (SELECT 1 FROM user_role WHERE user_id = u.id) AS "holdsRole"
         FROM user_account u WHERE u.id = $1`,
      [memberId],
    );
    return rows[0] ?? null;
  }

  /** Kept for a change made and for a ceiling's refusal, which is counted; undone for the rest. */
  private async transaction<T extends { kind: string }>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query(
        result.kind === 'done' || result.kind === 'limited' ? 'COMMIT' : 'ROLLBACK',
      );
      return result;
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
