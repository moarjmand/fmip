import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../database/database.module';
import { writeConsoleAudit } from './internal/console-store';

/**
 * One `console_audit` row (rule 10: actor, time, reason, previous value), for
 * a module whose console actions the agents console does not perform itself
 * (T-1838, D-427 point 8: the social posts). Written inside the caller's own
 * transaction, so the change and its audit row commit or roll back together.
 * The time is the row's `created_at`.
 */
export interface ConsoleAuditEntry {
  /** The console person, or null for the job's own action (`actorName` then names it, e.g. `automation`). */
  actorId: string | null;
  actorName: string;
  /** `<area>.<verb>`, e.g. `social.approve`. */
  action: string;
  targetType: string;
  targetId: string;
  /** Never blank (the table refuses it). */
  reason: string;
  /** What it was before; null only when there was nothing. */
  previous: unknown;
  next?: unknown;
}

/** One audit row as read back, for that module's own console page (T-1836). */
export interface ConsoleAuditRecord {
  created_at: Date;
  actor_name: string;
  action: string;
  target_type: string;
  target_id: string;
  reason: string;
  previous: unknown;
}

/** An action area: lower-case letters and underscores, as the table's `action` CHECK has them. */
const AREA = /^[a-z_]+$/;

@Injectable()
export class ConsoleAudit {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async write(client: PoolClient, entry: ConsoleAuditEntry): Promise<void> {
    if (entry.reason.trim() === '') throw new Error('a console audit row needs a reason');
    await writeConsoleAudit(client, entry);
  }

  /**
   * The newest rows of one area (`social` for `social.*`), newest first, with
   * the previous value; `next` is not read. For the social tab's own trail
   * (T-1836), so it is not drowned by the console's other rows.
   */
  async recent(area: string, limit: number): Promise<ConsoleAuditRecord[]> {
    if (!AREA.test(area)) throw new Error(`not an audit area: ${area}`);
    const { rows } = await this.pool.query<ConsoleAuditRecord>(
      `SELECT created_at, actor_name, action, target_type, target_id, reason, previous
         FROM console_audit WHERE action LIKE $1
        ORDER BY created_at DESC, id DESC LIMIT $2`,
      [`${area}.%`, limit],
    );
    return rows;
  }

  /**
   * Whether a console person has used up a ceiling's clock hour, counted from
   * their own audit rows of the actions it covers; the seconds to wait, or
   * null when there is room (T-2288; here since T-2333). The person's row is
   * locked, so two writes at once are counted one after the other, and the
   * refusal is counted for the day like the API's other ceilings (T-811): the
   * caller commits it.
   */
  async overCeiling(
    client: PoolClient,
    personId: string,
    ceiling: string,
    actions: readonly string[],
  ): Promise<number | null> {
    await client.query(`SELECT 1 FROM console_user WHERE id = $1 FOR UPDATE`, [personId]);
    const { rows } = await client.query<{ per_hour: number | null; used: number; wait: number }>(
      `SELECT (SELECT per_hour FROM rate_limit WHERE action = $3) AS per_hour,
              count(*)::int AS used,
              ceil(extract(epoch FROM date_trunc('hour', now()) + interval '1 hour' - now()))::int AS wait
         FROM console_audit
        WHERE actor_id = $1 AND action = ANY($2) AND created_at >= date_trunc('hour', now())`,
      [personId, actions, ceiling],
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

  /** Every row of some actions since a time, oldest first, with what each changed (T-2332). */
  async history(
    actions: readonly string[],
    since: Date,
  ): Promise<(Omit<ConsoleAuditRecord, 'target_type'> & { next: unknown })[]> {
    const { rows } = await this.pool.query<ConsoleAuditRecord & { next: unknown }>(
      `SELECT created_at, actor_name, action, target_id, reason, previous, next
         FROM console_audit WHERE created_at >= $1 AND action = ANY ($2)
        ORDER BY created_at, id`,
      [since.toISOString(), actions],
    );
    return rows;
  }
}
