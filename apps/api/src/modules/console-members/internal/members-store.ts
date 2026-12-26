import { Inject, Injectable } from '@nestjs/common';
import type { ConsoleMe, ConsoleMemberResponse, ConsoleMemberRow } from '@fmip/contracts';
import {
  CONSOLE_MEMBER_FILTERS,
  CONSOLE_MEMBERS_PAGE_SIZE,
  type ConsoleMemberFilter,
  type ConsoleMemberSort,
} from '@fmip/contracts/console';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import { type MembersQuery, maskEmail } from './members-rules';

/** The `rate_limit` row of a lookup by a whole address (T-2288). */
export const LOOKUP_CEILING = 'console_member_lookup';
export const LOOKUP_ACTION = 'member.email_lookup';

/**
 * Every account with what the list says about it. Counts only: which match
 * was picked, what was reported and by whom are not read here. An appeal
 * waits, and a restriction is in force, by the moderation module's own rules
 * (`ModerationStore.appeals`): a group owner's appeal of its closing is not
 * one that is answered, so it does not wait here for ever.
 */
const MEMBERS = `
  SELECT u.id, u.username, u.display_name, u.status, u.created_at,
         u.email_verified_at IS NOT NULL AS email_verified,
         COALESCE(role.names, '{}') AS roles,
         visit.last_seen_at,
         COALESCE(pick.n, 0) AS predictions,
         pick.last_at AS predicted_at,
         COALESCE(report.n, 0) AS open_reports,
         COALESCE(appeal.n, 0) AS open_appeals,
         COALESCE(held.n, 0) AS restrictions
    FROM user_account u
    LEFT JOIN (SELECT user_id, array_agg(role ORDER BY role) AS names
                 FROM user_role GROUP BY user_id) role ON role.user_id = u.id
    LEFT JOIN (SELECT user_id, max(last_seen_at) AS last_seen_at
                 FROM session GROUP BY user_id) visit ON visit.user_id = u.id
    LEFT JOIN (SELECT p.user_id, count(DISTINCT p.id)::int AS n, max(v.submitted_at) AS last_at
                 FROM user_prediction p JOIN prediction_version v ON v.prediction_id = p.id
                GROUP BY p.user_id) pick ON pick.user_id = u.id
    LEFT JOIN (SELECT subject_id, count(*)::int AS n FROM report
                WHERE decision_id IS NULL AND subject_type = 'member'
                GROUP BY subject_id) report ON report.subject_id = u.id::text
    LEFT JOIN (SELECT n.author_id, count(*)::int AS n
                 FROM appeal_note n LEFT JOIN appeal_answer a ON a.appeal_id = n.id
                 LEFT JOIN sanction s ON s.id = n.sanction_id
                 JOIN moderation_decision d ON d.id = COALESCE(s.decision_id, n.decision_id)
                WHERE a.id IS NULL AND d.subject_type = 'member'
                  AND d.subject_id = n.author_id::text
                GROUP BY n.author_id) appeal ON appeal.author_id = u.id
    LEFT JOIN (SELECT user_id, count(*)::int AS n FROM sanction
                WHERE lifted_at IS NULL AND starts_at <= now()
                  AND (ends_at IS NULL OR ends_at > now())
                GROUP BY user_id) held ON held.user_id = u.id`;

/** Each filter's one rule, for its count and for its list. */
const FILTERS: Record<ConsoleMemberFilter, string> = {
  all: `m.status <> 'deleted'`,
  new: `m.status <> 'deleted' AND m.created_at >= now() - interval '7 days'`,
  active: `m.status = 'active' AND m.last_seen_at >= now() - interval '7 days'`,
  predicted: `m.status = 'active' AND m.predicted_at >= now() - interval '7 days'`,
  unverified: `m.status = 'active' AND NOT m.email_verified`,
  no_prediction: `m.status = 'active' AND m.email_verified AND m.predictions = 0`,
  quiet: `m.status = 'active' AND m.created_at < now() - interval '30 days'
          AND (m.last_seen_at IS NULL OR m.last_seen_at < now() - interval '30 days')`,
  review: `m.status <> 'deleted' AND m.open_reports + m.open_appeals > 0`,
  restricted: `m.status = 'suspended' OR (m.status = 'active' AND m.restrictions > 0)`,
  roles: `m.status <> 'deleted' AND cardinality(m.roles) > 0`,
  deleted: `m.status = 'deleted'`,
};

const ORDERS: Record<ConsoleMemberSort, string> = {
  joined: 'm.created_at DESC, m.id DESC',
  seen: 'm.last_seen_at DESC NULLS LAST, m.id DESC',
  predictions: 'm.predictions DESC, m.id DESC',
  name: 'm.username, m.id',
};

/** The columns of `MEMBERS` an answer carries, in the contract's names. */
const ROW = `m.id, m.username, m.display_name, m.status, m.email_verified, m.roles, m.created_at,
  m.last_seen_at, m.predictions, m.open_reports, m.open_appeals, m.restrictions`;

type StoredRow = Omit<ConsoleMemberRow, 'created_at' | 'last_seen_at'> & {
  created_at: Date;
  last_seen_at: Date | null;
};

const rowShape = (row: StoredRow): ConsoleMemberRow => ({
  id: row.id,
  username: row.username,
  display_name: row.display_name,
  status: row.status,
  email_verified: row.email_verified,
  roles: row.roles,
  created_at: row.created_at.toISOString(),
  last_seen_at: row.last_seen_at?.toISOString() ?? null,
  predictions: row.predictions,
  open_reports: row.open_reports,
  open_appeals: row.open_appeals,
  restrictions: row.restrictions,
});

/** What the store knows of one member; the moderation and the audit come from their own services. */
export type MemberFacts = Omit<ConsoleMemberResponse, 'generated_at' | 'moderation' | 'history'>;

export type LookupOutcome =
  { kind: 'ok'; id: string | null } | { kind: 'limited'; retryAfterSeconds: number };

/** The console's reads of the site's members (T-2288, D-575). */
@Injectable()
export class ConsoleMembersStore {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly consoleAudit: ConsoleAudit,
  ) {}

  async counts(): Promise<Record<ConsoleMemberFilter, number>> {
    const { rows } = await this.pool.query<Record<ConsoleMemberFilter, number>>(
      `SELECT ${CONSOLE_MEMBER_FILTERS.map(
        (filter) => `(count(*) FILTER (WHERE ${FILTERS[filter]}))::int AS "${filter}"`,
      ).join(', ')}
         FROM (${MEMBERS}) m`,
    );
    return rows[0]!;
  }

  /** One page; a page past the last answers the last. */
  async list(
    query: MembersQuery,
  ): Promise<{ total: number; page: number; pages: number; members: ConsoleMemberRow[] }> {
    const where = `(${FILTERS[query.filter]})
      AND ($1 = '' OR m.username ILIKE $2 OR m.display_name ILIKE $2)`;
    const found = [query.query, `%${query.query.replace(/[%_\\]/g, '\\$&')}%`];
    const counted = await this.pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM (${MEMBERS}) m WHERE ${where}`,
      found,
    );
    const total = counted.rows[0]!.total;
    const pages = Math.max(1, Math.ceil(total / CONSOLE_MEMBERS_PAGE_SIZE));
    const page = Math.min(query.page, pages);
    if (total === 0) return { total, page, pages, members: [] };
    const { rows } = await this.pool.query<StoredRow>(
      `SELECT ${ROW} FROM (${MEMBERS}) m
        WHERE ${where}
        ORDER BY ${ORDERS[query.sort]}
        LIMIT ${CONSOLE_MEMBERS_PAGE_SIZE} OFFSET $3`,
      [...found, (page - 1) * CONSOLE_MEMBERS_PAGE_SIZE],
    );
    return { total, page, pages, members: rows.map(rowShape) };
  }

  /** One member by id, or null. The whole address stops here: only its mask goes on. */
  async member(id: string): Promise<MemberFacts | null> {
    const { rows } = await this.pool.query<
      StoredRow & {
        email: string;
        email_verified_at: Date | null;
        language: string;
        predicted_at: Date | null;
        sessions: number;
        push_devices: number;
        predictions_28d: number;
        follows: number;
        friends: number;
        groups: number;
        mail: { outcome: 'sent' | 'failed' | 'absent' | 'skipped'; at: string } | null;
        grants: MemberFacts['role_grants'];
      }
    >(
      `SELECT ${ROW}, m.predicted_at, u.email, u.email_verified_at,
              u.preferred_language AS language,
              (SELECT count(*) FROM session
                WHERE user_id = u.id AND revoked_at IS NULL AND expires_at > now())::int AS sessions,
              (SELECT count(*) FROM push_subscription WHERE user_id = u.id)::int AS push_devices,
              (SELECT count(DISTINCT p.id)
                 FROM user_prediction p JOIN prediction_version v ON v.prediction_id = p.id
                WHERE p.user_id = u.id AND v.submitted_at >= now() - interval '28 days')::int
                AS predictions_28d,
              (SELECT count(*) FROM followed_entity WHERE user_id = u.id)::int AS follows,
              (SELECT count(*) FROM friendship WHERE u.id IN (low_id, high_id))::int AS friends,
              (SELECT count(*) FROM group_member WHERE user_id = u.id)::int AS groups,
              (SELECT jsonb_build_object('outcome', mail_outcome, 'at', mailed_at)
                 FROM email_token
                WHERE user_id = u.id AND kind = 'verify_email' AND mailed_at IS NOT NULL
                ORDER BY mailed_at DESC LIMIT 1) AS mail,
              COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                  'role', role, 'granted_at', granted_at, 'reason', reason)
                                ORDER BY granted_at)
                          FROM user_role WHERE user_id = u.id), '[]') AS grants
         FROM (${MEMBERS}) m JOIN user_account u ON u.id = m.id
        WHERE u.id = $1`,
      [id],
    );
    const row = rows[0];
    if (row === undefined) return null;
    const iso = (at: string) => new Date(at).toISOString();
    return {
      member: rowShape(row),
      // Deletion leaves an address nobody has (D-094).
      email_masked: row.status === 'deleted' ? null : maskEmail(row.email),
      email_verified_at: row.email_verified_at?.toISOString() ?? null,
      verification_mail:
        row.mail === null ? null : { outcome: row.mail.outcome, at: iso(row.mail.at) },
      // Deletion sets it back, so what is stored then is nobody's choice.
      language: row.status === 'deleted' ? null : row.language,
      sessions: row.sessions,
      push_devices: row.push_devices,
      role_grants: row.grants.map((grant) => ({ ...grant, granted_at: iso(grant.granted_at) })),
      activity: {
        predictions_28d: row.predictions_28d,
        last_predicted_at: row.predicted_at?.toISOString() ?? null,
        follows: row.follows,
        friends: row.friends,
        groups: row.groups,
      },
    };
  }

  /**
   * The member behind a whole address, written in the console's audit and
   * counted against its ceiling (T-1880's pattern): the person's own row is
   * locked first, so two at once are counted one after the other. The audit
   * says whom it found, never the address.
   */
  async lookup(email: string, by: ConsoleMe): Promise<LookupOutcome> {
    return this.transaction(async (client) => {
      const limited = await overCeiling(client, by, LOOKUP_ACTION, LOOKUP_CEILING);
      if (limited !== null) return { kind: 'limited', retryAfterSeconds: limited };
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM user_account
          WHERE email_canonical = canonical_email($1) AND status <> 'deleted'`,
        [email],
      );
      const id = rows[0]?.id ?? null;
      await this.consoleAudit.write(client, {
        actorId: by.id,
        actorName: by.username,
        action: LOOKUP_ACTION,
        targetType: 'user_account',
        targetId: id ?? 'none',
        reason: 'looked up by a whole address',
        previous: null,
      });
      return { kind: 'ok', id };
    });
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

/**
 * Whether a console person has used up an action's hour, counted from their
 * own audit rows; the seconds to wait, or null when there is room. The refusal
 * is counted for the day like the API's other ceilings (T-811).
 */
async function overCeiling(
  client: PoolClient,
  by: ConsoleMe,
  action: string,
  ceiling: string,
): Promise<number | null> {
  await client.query(`SELECT 1 FROM console_user WHERE id = $1 FOR UPDATE`, [by.id]);
  const { rows } = await client.query<{ per_hour: number | null; used: number; wait: number }>(
    `SELECT (SELECT per_hour FROM rate_limit WHERE action = $3) AS per_hour,
            count(*)::int AS used,
            ceil(extract(epoch FROM date_trunc('hour', now()) + interval '1 hour' - now()))::int AS wait
       FROM console_audit
      WHERE actor_id = $1 AND action = $2 AND created_at >= date_trunc('hour', now())`,
    [by.id, action, ceiling],
  );
  const counted = rows[0]!;
  if (counted.per_hour === null || counted.used < counted.per_hour) return null;
  await client.query(
    `INSERT INTO rate_refusal (action, day, count) VALUES ($1, $2::date, 1)
     ON CONFLICT (action, day) DO UPDATE SET count = rate_refusal.count + 1`,
    [ceiling, new Date().toISOString().slice(0, 10)],
  );
  return Math.max(1, counted.wait);
}
