import { Inject, Injectable } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** How the console last left sign-ups; `by` is the site account's name. */
export interface SignupSwitch {
  closed: boolean;
  by: string;
  at: string;
  reason: string;
}

export type CloseOutcome = 'closed' | 'already';
/** `stale`: the closing the caller showed is no longer the one in force. */
export type OpenOutcome = 'opened' | 'not_closed' | 'stale';

/**
 * The one row that says whether the agents console closed sign-ups (T-2308,
 * D-592), read afresh each time: a copy kept in memory would let sign-ups
 * through after they were closed. The changes are functions of a client, for
 * the console's transaction (D-591), each with its `audit_log` row (rule 10).
 */
@Injectable()
export class PostgresSignupSwitchStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The door's own question, of this row and nothing else. */
  async closed(): Promise<boolean> {
    const { rows } = await this.pool.query<{ closed: boolean }>(`SELECT closed FROM signup_switch`);
    return rows[0]?.closed === true;
  }

  /** The console's last change; null when nobody ever closed them here. */
  async read(): Promise<SignupSwitch | null> {
    const { rows } = await this.pool.query<Omit<SignupSwitch, 'at'> & { at: Date }>(
      `SELECT s.closed, u.username AS by, s.changed_at AS at, s.reason
         FROM signup_switch s JOIN user_account u ON u.id = s.changed_by`,
    );
    const row = rows[0];
    return row === undefined ? null : { ...row, at: row.at.toISOString() };
  }
}

export async function closeSignups(
  client: PoolClient,
  actorId: string,
  reason: string,
): Promise<CloseOutcome> {
  const before = await held(client);
  if (before?.closed === true) return 'already';
  await set(client, before, { closed: true, actorId, reason });
  return 'closed';
}

/** `seen` is the `changed_at` of the closing the caller showed. */
export async function openSignups(
  client: PoolClient,
  actorId: string,
  reason: string,
  seen: string,
): Promise<OpenOutcome> {
  const before = await held(client);
  if (before?.closed !== true) return 'not_closed';
  if (before.changed_at.toISOString() !== seen) return 'stale';
  await set(client, before, { closed: false, actorId, reason });
  return 'opened';
}

interface Row {
  closed: boolean;
  reason: string;
  changed_at: Date;
}

/** The row, held for the transaction; the lock orders the first change too, when there is none. */
async function held(client: PoolClient): Promise<Row | undefined> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('signup_switch'))`);
  const { rows } = await client.query<Row>(
    `SELECT closed, reason, changed_at FROM signup_switch FOR UPDATE`,
  );
  return rows[0];
}

async function set(
  client: PoolClient,
  before: Row | undefined,
  change: { closed: boolean; actorId: string; reason: string },
): Promise<void> {
  const { closed, actorId, reason } = change;
  await client.query(
    `INSERT INTO signup_switch (closed, reason, changed_by, changed_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (only_row) DO UPDATE
       SET closed = EXCLUDED.closed, reason = EXCLUDED.reason,
           changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at`,
    [closed, reason, actorId],
  );
  const previous =
    before === undefined
      ? { closed: false }
      : {
          closed: before.closed,
          reason: before.reason,
          changed_at: before.changed_at.toISOString(),
        };
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, 'signup_switch', 'signups', $3, $4::jsonb, $5::jsonb)`,
    [
      actorId,
      closed ? 'signups.close' : 'signups.open',
      reason,
      JSON.stringify(previous),
      JSON.stringify({ closed }),
    ],
  );
}
