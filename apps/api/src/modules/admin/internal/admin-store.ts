import { Inject, Injectable } from '@nestjs/common';
import {
  type AccountStatus,
  type AdminUser,
  type AuditRecord,
  type CoverageState,
  type CoverageStatusRow,
  type FreshnessRow,
  STALE_LIVE_AFTER_MS,
} from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** What an audit record says (rule 10): who, what, on which record, why, before and after. */
export interface AuditEntry {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  previous: unknown;
  next: unknown;
}

/** What became of a change of status (T-2287). */
export type StatusOutcome =
  | {
      kind: 'changed';
      previous: AccountStatus;
      next: AccountStatus;
      sessionsEnded: number;
      auditId: string;
    }
  /** No such account, or a deleted one: deletion is final (T-812, D-094). */
  | { kind: 'missing' }
  /** It already had that status: nothing is written. */
  | { kind: 'unchanged' }
  /** The last active administrator is not suspended: nobody could undo it. */
  | { kind: 'last_admin' };

/** Who changes a status and why; the store writes the rest of the audit row. */
export type StatusAudit = Pick<AuditEntry, 'actorId' | 'reason'>;

/**
 * Changes an account's status inside the caller's transaction, with its
 * audit row. A suspension also ends every session and spends every unused
 * password-reset link of the account (T-2287): without it an old cookie or an
 * old reset link would work again on the day the account is opened. A link
 * that confirms the address signs nobody in, and is the only one a new member
 * gets: it is left to work.
 */
export async function changeUserStatus(
  client: PoolClient,
  userId: string,
  status: Exclude<AccountStatus, 'deleted'>,
  audit: StatusAudit,
): Promise<StatusOutcome> {
  if (status === 'suspended') {
    // One suspension at a time, so two administrators who suspend each
    // other at the same moment cannot both pass the check below. A lock
    // of its own: the next statement then reads what the other committed.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('user_account.suspend'))`);
  }
  const current = await client.query<{ status: AccountStatus }>(
    // A robot is not suspended here: it has its own switch (D-610).
    `SELECT status FROM user_account
      WHERE id = $1 AND kind = 'person' AND status <> 'deleted' FOR UPDATE`,
    [userId],
  );
  const previous = current.rows[0]?.status;
  if (previous === undefined) return { kind: 'missing' };
  if (previous === status) return { kind: 'unchanged' };
  if (status === 'suspended') {
    const admins = await client.query<{ is_admin: boolean; others: number }>(
      `SELECT coalesce(bool_or(r.user_id = $1), false) AS is_admin,
              count(*) FILTER (WHERE r.user_id <> $1)::int AS others
         FROM user_role r JOIN user_account u ON u.id = r.user_id
        WHERE r.role = 'admin' AND u.status = 'active'`,
      [userId],
    );
    if (admins.rows[0]!.is_admin && admins.rows[0]!.others === 0) return { kind: 'last_admin' };
  }
  // On both ways: a sign-in that was under way during the suspension may have
  // left a session behind, which the opening must not bring to life.
  const ended = await client.query(
    `UPDATE session SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
    [userId],
  );
  const sessionsEnded = ended.rowCount ?? 0;
  await client.query(
    `UPDATE email_token SET used_at = now()
      WHERE user_id = $1 AND kind = 'reset_password' AND used_at IS NULL`,
    [userId],
  );
  await client.query(`UPDATE user_account SET status = $2 WHERE id = $1`, [userId, status]);
  const auditId = await recordAudit(client, {
    ...audit,
    action: 'user.status',
    targetType: 'user_account',
    targetId: userId,
    previous: { status: previous },
    next: status === 'suspended' ? { status, sessions_ended: sessionsEnded } : { status },
  });
  return { kind: 'changed', previous, next: status, sessionsEnded, auditId };
}

/** One audit row, inside the change's own transaction (D-046). */
export async function recordAudit(client: PoolClient, entry: AuditEntry): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb) RETURNING id`,
    [
      entry.actorId,
      entry.action,
      entry.targetType,
      entry.targetId,
      entry.reason,
      entry.previous === null ? null : JSON.stringify(entry.previous),
      entry.next === null ? null : JSON.stringify(entry.next),
    ],
  );
  return rows[0]!.id;
}

/**
 * SQL for the administration area (T-070). Reads cross the boundaries'
 * tables on purpose: the operator's view is the whole platform. Every write
 * here is a high-impact action and happens in one transaction with its
 * audit row, so there is never a change without its record.
 */
@Injectable()
export class PostgresAdminStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async coverage(): Promise<CoverageStatusRow[]> {
    const { rows } = await this.pool.query<{
      season_id: string;
      season_label: string;
      is_current: boolean;
      competition_id: string;
      competition_name: string;
      module: string;
      state: CoverageState;
      provider: string | null;
      note: string | null;
    }>(
      `SELECT se.id AS season_id, se.label AS season_label, se.is_current,
              c.id AS competition_id, c.name AS competition_name,
              cp.module, cp.state, cp.provider, cp.note
         FROM coverage_profile cp
         JOIN season se ON se.id = cp.season_id
         JOIN competition c ON c.id = se.competition_id
        WHERE se.is_current
        ORDER BY c.name, se.label, cp.module`,
    );
    return rows.map((r) => ({
      season: { id: r.season_id, label: r.season_label, is_current: r.is_current },
      competition: { id: r.competition_id, name: r.competition_name },
      module: r.module,
      state: r.state,
      provider: r.provider,
      note: r.note,
    }));
  }

  async freshness(): Promise<FreshnessRow[]> {
    const { rows } = await this.pool.query<{
      season_id: string;
      season_label: string;
      competition_id: string;
      competition_name: string;
      fixtures: string;
      live: string;
      live_behind: string;
      last_change_at: Date | null;
    }>(
      `WITH changed AS (
         SELECT f.id, f.season_id, f.status,
                GREATEST(f.updated_at,
                  (SELECT max(sc.updated_at) FROM fixture_score sc WHERE sc.fixture_id = f.id),
                  (SELECT max(i.updated_at) FROM incident i WHERE i.fixture_id = f.id)) AS changed_at
           FROM fixture f
       )
       SELECT se.id AS season_id, se.label AS season_label,
              c.id AS competition_id, c.name AS competition_name,
              count(ch.id)::text AS fixtures,
              count(ch.id) FILTER (WHERE ch.status = 'live')::text AS live,
              count(ch.id) FILTER (WHERE ch.status IN ('live', 'suspended')
                                     AND ch.changed_at < now() - ($1::int * interval '1 millisecond'))::text AS live_behind,
              max(ch.changed_at) AS last_change_at
         FROM season se
         JOIN competition c ON c.id = se.competition_id
         LEFT JOIN changed ch ON ch.season_id = se.id
        WHERE se.is_current
        GROUP BY se.id, se.label, c.id, c.name
        ORDER BY c.name, se.label`,
      [STALE_LIVE_AFTER_MS],
    );
    return rows.map((r) => ({
      season: { id: r.season_id, label: r.season_label },
      competition: { id: r.competition_id, name: r.competition_name },
      fixtures: Number(r.fixtures),
      live: Number(r.live),
      live_behind: Number(r.live_behind),
      last_change_at: r.last_change_at === null ? null : r.last_change_at.toISOString(),
    }));
  }

  async searchUsers(query: string, limit: number): Promise<AdminUser[]> {
    const { rows } = await this.pool.query<{
      id: string;
      username: string;
      display_name: string;
      email: string;
      status: AccountStatus;
      email_verified: boolean;
      roles: string[] | null;
      created_at: Date;
    }>(
      `SELECT u.id, u.username, u.display_name, u.email, u.status,
              (u.email_verified_at IS NOT NULL) AS email_verified,
              (SELECT array_agg(r.role ORDER BY r.role) FROM user_role r WHERE r.user_id = u.id) AS roles,
              u.created_at
         FROM person_account u
        WHERE u.username ILIKE $1 OR u.email ILIKE $1 OR u.display_name ILIKE $1
        -- The exact username first (T-1164): a member's page finds its account
        -- through this search, and a common name must not push it past the limit.
        ORDER BY (lower(u.username) = lower($3)) DESC, u.username
        LIMIT $2`,
      [`%${query.replace(/[%_\\]/g, '\\$&')}%`, limit, query],
    );
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      display_name: r.display_name,
      email: r.email,
      status: r.status,
      email_verified: r.email_verified,
      roles: r.roles ?? [],
      created_at: r.created_at.toISOString(),
    }));
  }

  setUserStatus(
    userId: string,
    status: Exclude<AccountStatus, 'deleted'>,
    audit: StatusAudit,
  ): Promise<StatusOutcome> {
    return this.transaction((client) => changeUserStatus(client, userId, status, audit));
  }

  /** Sets a season's declared coverage for one module, with the audit row; null for an unknown season. */
  async setCoverage(
    seasonId: string,
    module: string,
    next: { state: CoverageState; provider: string | null; note: string | null },
    audit: Omit<AuditEntry, 'previous' | 'next' | 'targetType' | 'targetId' | 'action'>,
  ): Promise<{
    previous: { state: CoverageState; provider: string | null; note: string | null } | null;
    auditId: string;
  } | null> {
    return this.transaction(async (client) => {
      const season = await client.query<{ id: string }>(`SELECT id FROM season WHERE id = $1`, [
        seasonId,
      ]);
      if (season.rows.length === 0) return null;
      const existing = await client.query<{
        id: string;
        state: CoverageState;
        provider: string | null;
        note: string | null;
      }>(
        `SELECT id, state, provider, note FROM coverage_profile
          WHERE season_id = $1 AND module = $2 FOR UPDATE`,
        [seasonId, module],
      );
      const before = existing.rows[0];
      if (before === undefined) {
        await client.query(
          `INSERT INTO coverage_profile (season_id, module, state, provider, note) VALUES ($1, $2, $3, $4, $5)`,
          [seasonId, module, next.state, next.provider, next.note],
        );
      } else {
        await client.query(
          `UPDATE coverage_profile SET state = $2, provider = $3, note = $4 WHERE id = $1`,
          [before.id, next.state, next.provider, next.note],
        );
      }
      const previous =
        before === undefined
          ? null
          : { state: before.state, provider: before.provider, note: before.note };
      const auditId = await recordAudit(client, {
        ...audit,
        action: 'coverage.set',
        targetType: 'coverage_profile',
        targetId: `${seasonId}:${module}`,
        previous,
        next,
      });
      return { previous, auditId };
    });
  }

  /**
   * The audit log, newest first. `memberId` narrows it to the rows about one
   * account (T-1164): those whose target is the account itself, under either
   * name the writers use for it (`user_account`, and `user` from the role
   * script).
   *
   * One record for each save (T-2408): a save of the competitions' order
   * writes a row for each one that moved, and would push every other action
   * off a page of fifty. The rows about one member are never put together: the
   * save's other rows are about somebody else.
   */
  async audit(limit: number, memberId: string | null = null): Promise<AuditRecord[]> {
    const { rows } = await this.pool.query<{
      id: string;
      actor_id: string;
      actor_username: string;
      action: string;
      target_type: string;
      target_id: string;
      reason: string;
      previous: unknown;
      next: unknown;
      created_at: Date;
      rows: number;
    }>(
      `WITH listed AS (
         SELECT a.*
           FROM audit_log a
          WHERE CASE WHEN $2::text IS NULL
                THEN NOT EXISTS (
                       SELECT 1 FROM audit_log s
                        WHERE s.created_at = a.created_at AND s.actor_id = a.actor_id
                          AND s.action = a.action AND s.reason = a.reason AND s.id > a.id)
                ELSE a.target_type IN ('user_account', 'user') AND a.target_id = $2::text
                END
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT $1
       )
       SELECT a.id, a.actor_id, u.username AS actor_username, a.action, a.target_type, a.target_id,
              a.reason, a.previous, a.next, a.created_at,
              CASE WHEN $2::text IS NULL
              THEN (SELECT count(*)::int FROM audit_log s
                     WHERE s.created_at = a.created_at AND s.actor_id = a.actor_id
                       AND s.action = a.action AND s.reason = a.reason)
              ELSE 1 END AS rows
         FROM listed a JOIN user_account u ON u.id = a.actor_id
        ORDER BY a.created_at DESC, a.id DESC`,
      [limit, memberId],
    );
    return rows.map((r) => ({
      id: r.id,
      actor: { id: r.actor_id, username: r.actor_username },
      action: r.action,
      target_type: r.target_type,
      target_id: r.target_id,
      reason: r.reason,
      previous: r.previous,
      next: r.next,
      created_at: r.created_at.toISOString(),
      rows: r.rows,
    }));
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
