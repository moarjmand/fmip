import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser, SignupSource } from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { LOCKED_CURRENT_RULES_VERSION_SQL } from './platform-rules-store';

/** The audit action of a member changing their own password (T-2000). */
export const PASSWORD_CHANGE_ACTION = 'identity.password_changed';

/** A `user_account` row as the queries below return it. */
export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  email: string;
  email_verified_at: Date | null;
  country_id: string;
  preferred_language: string;
  timezone: string;
  status: 'active' | 'suspended' | 'deleted';
  created_at: Date;
}

/** The account behind a session: a person's, or one of the crew's, which has no address and no country (T-2454). */
export interface SessionRow extends Omit<UserRow, 'email' | 'country_id'> {
  email: string | null;
  country_id: string | null;
  crew?: boolean;
}

/** What the crew's sessions say of the browser there is none of. */
export const CREW_USER_AGENT = 'fmip-crew';

/** What anybody may know of the account behind a username: no address, and whether it is a robot (T-2357, D-610). */
export interface FoundMember {
  id: string;
  username: string;
  display_name: string;
  kind: 'person' | 'robot' | 'crew';
}

export interface NewUser {
  username: string;
  displayName: string;
  email: string;
  countryId: string;
  preferredLanguage: string;
  timezone: string;
  passwordHash: string;
}

export type CreateUserResult =
  | { ok: true; user: UserRow }
  | { ok: false; conflict: 'username' | 'email' }
  | { ok: false; conflict: 'country' };

export type EmailTokenKind = 'verify_email' | 'reset_password';

/**
 * One of the crew has no address to confirm and may do what a confirmed member
 * may (D-658 point 4). Its address and country are empty, never made up.
 */
export function toAuthUser(row: SessionRow): AuthUser {
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    email: row.email ?? '',
    email_verified: row.email_verified_at !== null || row.crew === true,
    country_id: row.country_id ?? '',
    preferred_language: row.preferred_language,
    timezone: row.timezone,
    created_at: row.created_at.toISOString(),
  };
}

const USER_COLUMNS = `u.id, u.username, u.display_name, u.email, u.email_verified_at, u.country_id,
  u.preferred_language, u.timezone, u.status, u.created_at`;

function pgError(error: unknown): { code: string; constraint: string | undefined } | null {
  if (typeof error !== 'object' || error === null) return null;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  if (typeof code !== 'string') return null;
  return { code, constraint: typeof constraint === 'string' ? constraint : undefined };
}

/**
 * SQL for the identity tables (D-025). Uniqueness and existence are decided by
 * the database and translated here into results the service can act on: the
 * unique-violation on a username is a 409 to the client, not a 500.
 */
@Injectable()
export class PostgresIdentityStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The user and their password credential, in one transaction: neither exists without the other. */
  /**
   * One more sign-up in this month's count for where it started (T-1821,
   * D-415): an aggregate with no account id and no time finer than the month.
   * Its own statement, committed after the account's transaction and never
   * inside it, so the row's version never carries the account's transaction
   * id; the daily retention run then rewrites every row in one transaction
   * (`RetentionStore.restampSignupSources`).
   */
  async countSignupSource(source: SignupSource): Promise<void> {
    await this.pool.query(
      `INSERT INTO signup_source_monthly (month, entry, referrer_host, sign_ups)
       VALUES (date_trunc('month', now() AT TIME ZONE 'UTC')::date, $1, $2, 1)
       ON CONFLICT (month, entry, referrer_host)
       DO UPDATE SET sign_ups = signup_source_monthly.sign_ups + 1`,
      [source.entry, source.referrer_host ?? ''],
    );
  }

  async createUser(input: NewUser): Promise<CreateUserResult> {
    const client: PoolClient = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // Read and locked before the insert, not as its subquery: a version
      // read in the insert's own snapshot could be deleted before its foreign
      // key check (T-1604).
      const rules = await client.query<{ version: string }>(LOCKED_CURRENT_RULES_VERSION_SQL);
      const { rows } = await client.query<UserRow>(
        `INSERT INTO user_account AS u
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, accepted_rules_version)
         VALUES ($1, $2, $3, $4, $5, $6, now(), $7)
         RETURNING ${USER_COLUMNS}`,
        [
          input.username,
          input.displayName,
          input.email,
          input.countryId,
          input.preferredLanguage,
          input.timezone,
          rules.rows[0]?.version ?? null,
        ],
      );
      const user = rows[0];
      if (user === undefined) throw new Error('user_account insert returned no row');

      await client.query(
        `INSERT INTO credential (user_id, kind, secret_hash) VALUES ($1, 'password', $2)`,
        [user.id, input.passwordHash],
      );
      // The version accepted at registration, beside when (T-931, D-113).
      await client.query(
        `INSERT INTO platform_rules_acceptance (user_id, version, accepted_at)
         SELECT id, accepted_rules_version, accepted_rules_at FROM user_account WHERE id = $1`,
        [user.id],
      );

      await client.query('COMMIT');
      return { ok: true, user };
    } catch (error: unknown) {
      await client.query('ROLLBACK');

      const known = pgError(error);
      if (known?.code === '23505') {
        if (known.constraint === 'user_account_username_unique')
          return { ok: false, conflict: 'username' };
        // The same mailbox under another spelling (T-2069, D-506) is the same address.
        if (
          known.constraint === 'user_account_email_unique' ||
          known.constraint === 'user_account_email_canonical_unique'
        )
          return { ok: false, conflict: 'email' };
      }
      if (known?.code === '23503' && known.constraint === 'user_account_country_id_fkey') {
        return { ok: false, conflict: 'country' };
      }

      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * By username, or by e-mail in any spelling of the mailbox (T-2069, D-506:
   * one mailbox is one account, so `n.ame+x@gmail.com` signs in to the account
   * `name@gmail.com` opened, through the unique `email_canonical`), with the
   * password hash if one exists. A person's: nobody signs in as a robot (D-610).
   */
  async findForLogin(
    identifier: string,
  ): Promise<{ user: UserRow; passwordHash: string | null } | null> {
    const { rows } = await this.pool.query<UserRow & { secret_hash: string | null }>(
      `SELECT ${USER_COLUMNS}, c.secret_hash
         FROM person_account u
         LEFT JOIN credential c ON c.user_id = u.id AND c.kind = 'password'
        WHERE (u.username = $1 OR u.email_canonical = canonical_email($1))
          AND u.status = 'active'`,
      [identifier],
    );
    const row = rows[0];
    if (row === undefined) return null;

    const { secret_hash: passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  async findById(userId: string): Promise<UserRow | null> {
    const { rows } = await this.pool.query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM user_account u WHERE u.id = $1 AND u.status = 'active'`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async findByUsername(username: string): Promise<FoundMember | null> {
    const { rows } = await this.pool.query<FoundMember>(
      `SELECT u.id, u.username, u.display_name, u.kind
         FROM user_account u WHERE u.username = $1 AND u.status = 'active'`,
      [username],
    );
    return rows[0] ?? null;
  }

  /** Where a person's mail goes, whatever the account's status but deleted (T-2287); a robot has no address. */
  async mailboxOf(
    userId: string,
  ): Promise<{ email: string; displayName: string; language: string; verified: boolean } | null> {
    const { rows } = await this.pool.query<{
      email: string;
      display_name: string;
      preferred_language: string;
      verified: boolean;
    }>(
      `SELECT email, display_name, preferred_language, email_verified_at IS NOT NULL AS verified
         FROM person_account WHERE id = $1 AND status <> 'deleted'`,
      [userId],
    );
    const row = rows[0];
    if (row === undefined) return null;
    return {
      email: row.email,
      displayName: row.display_name,
      language: row.preferred_language,
      verified: row.verified,
    };
  }

  async hasRole(userId: string, role: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      'SELECT 1 FROM user_role WHERE user_id = $1 AND role = $2',
      [userId, role],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Active accounts holding a role, oldest grant first. */
  async holdersOf(role: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ user_id: string }>(
      `SELECT r.user_id FROM user_role r
         JOIN user_account u ON u.id = r.user_id
        WHERE r.role = $1 AND u.status = 'active'
        ORDER BY r.granted_at, r.user_id`,
      [role],
    );
    return rows.map((row) => row.user_id);
  }

  async updateDisplayName(userId: string, displayName: string): Promise<void> {
    await this.pool.query(`UPDATE user_account SET display_name = $2 WHERE id = $1`, [
      userId,
      displayName,
    ]);
  }

  /**
   * The active account of this mailbox, whatever spelling opened it (T-2069,
   * sec-2026-12-10-01): whoever owns `name@gmail.com` can reset the account
   * somebody opened as `n.ame+x@gmail.com`, and the mail goes to the address
   * that account holds, which is the same mailbox.
   */
  async findByEmail(email: string): Promise<UserRow | null> {
    const { rows } = await this.pool.query<UserRow>(
      `SELECT ${USER_COLUMNS} FROM user_account u
        WHERE u.email_canonical = canonical_email($1) AND u.status = 'active'`,
      [email],
    );
    return rows[0] ?? null;
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    userAgent: string | null,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO session (user_id, token_hash, expires_at, user_agent) VALUES ($1, $2, $3, $4)`,
      [userId, tokenHash, expiresAt, userAgent],
    );
  }

  /**
   * A session for one of the crew, and for no other account (T-2454, D-658):
   * whoever asks, a person's or a robot's id writes nothing. Whether it was
   * written.
   */
  async createCrewSession(userId: string, tokenHash: string, expiresAt: Date): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO session (user_id, token_hash, expires_at, user_agent)
       SELECT id, $2, $3, $4 FROM user_account
        WHERE id = $1 AND kind = 'crew' AND status = 'active'`,
      [userId, tokenHash, expiresAt, CREW_USER_AGENT],
    );
    return rowCount === 1;
  }

  /**
   * The live session's user, or `null`. Touches `last_seen_at` at most every
   * five minutes so a busy client does not turn every read into a write.
   */
  async findSessionUser(tokenHash: string): Promise<SessionRow | null> {
    const { rows } = await this.pool.query<SessionRow>(
      `WITH touched AS (
         UPDATE session SET last_seen_at = now()
          WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
            AND last_seen_at < now() - interval '5 minutes'
       )
       SELECT ${USER_COLUMNS}, u.kind = 'crew' AS crew
         FROM session s
         JOIN user_account u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
          AND u.status = 'active'`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  async revokeSession(tokenHash: string): Promise<void> {
    await this.pool.query(
      `UPDATE session SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash],
    );
  }

  /** Ends the sessions still open, in the caller's transaction (T-2289); how many. */
  async endOpenSessions(client: PoolClient, userId: string): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE session SET revoked_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [userId],
    );
    return rowCount ?? 0;
  }

  /** Every live session of the user. Returns how many were ended. */
  async revokeAllSessions(userId: string): Promise<number> {
    const { rowCount } = await this.pool.query(
      `UPDATE session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    return rowCount ?? 0;
  }

  /**
   * A member's own password change (T-2000), in one transaction: the new
   * hash, every live session of the account but the one named ended, and
   * the audit row (rule 10) with the member as actor and target and the
   * number of sessions ended -- never a hash. Returns that number.
   */
  async changePassword(
    userId: string,
    passwordHash: string,
    keepTokenHash: string,
    reason: string,
  ): Promise<number> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO credential (user_id, kind, secret_hash) VALUES ($1, 'password', $2)
           ON CONFLICT (user_id, kind) DO UPDATE SET secret_hash = EXCLUDED.secret_hash`,
        [userId, passwordHash],
      );
      const { rowCount } = await client.query(
        `UPDATE session SET revoked_at = now()
          WHERE user_id = $1 AND token_hash <> $2 AND revoked_at IS NULL`,
        [userId, keepTokenHash],
      );
      const signedOut = rowCount ?? 0;
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         VALUES ($1, $2, 'user_account', $3, $4, NULL, $5::jsonb)`,
        [
          userId,
          PASSWORD_CHANGE_ACTION,
          userId,
          reason,
          JSON.stringify({ sessions_signed_out: signedOut }),
        ],
      );
      await client.query('COMMIT');
      return signedOut;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createEmailToken(
    userId: string,
    kind: EmailTokenKind,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO email_token (user_id, kind, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
      [userId, kind, tokenHash, expiresAt],
    );
  }

  /** What became of the token's mail (T-1967): `sent`, `failed`, `absent` or `skipped`, and when. */
  async recordMailOutcome(
    tokenHash: string,
    outcome: 'sent' | 'failed' | 'absent' | 'skipped',
  ): Promise<void> {
    await this.pool.query(
      `UPDATE email_token SET mail_outcome = $2, mailed_at = now() WHERE token_hash = $1`,
      [tokenHash, outcome],
    );
  }

  /**
   * The user behind a live token, without spending it (T-2003): a reset reads
   * the account to check the new password against it before it consumes the
   * link, so a refused password never uses the link up.
   */
  async peekEmailToken(tokenHash: string, kind: EmailTokenKind): Promise<string | null> {
    const { rows } = await this.pool.query<{ user_id: string }>(
      `SELECT user_id FROM email_token
        WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()`,
      [tokenHash, kind],
    );
    return rows[0]?.user_id ?? null;
  }

  /**
   * Marks the token used and returns its user, or `null` if it is unknown,
   * expired, of another kind, or already used. Single-use is decided by this
   * one UPDATE, so two concurrent submissions cannot both succeed.
   */
  async consumeEmailToken(tokenHash: string, kind: EmailTokenKind): Promise<string | null> {
    const { rows } = await this.pool.query<{ user_id: string }>(
      `UPDATE email_token SET used_at = now()
        WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()
        RETURNING user_id`,
      [tokenHash, kind],
    );
    return rows[0]?.user_id ?? null;
  }

  async markEmailVerified(userId: string): Promise<void> {
    await this.pool.query(
      `UPDATE user_account SET email_verified_at = now() WHERE id = $1 AND email_verified_at IS NULL`,
      [userId],
    );
  }

  async setPassword(userId: string, passwordHash: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO credential (user_id, kind, secret_hash) VALUES ($1, 'password', $2)
         ON CONFLICT (user_id, kind) DO UPDATE SET secret_hash = EXCLUDED.secret_hash`,
      [userId, passwordHash],
    );
  }
}
