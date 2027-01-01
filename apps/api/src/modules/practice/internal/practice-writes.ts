import type { ConsoleMe } from '@fmip/contracts';
import type { Pool, PoolClient } from 'pg';
import { overCeiling } from '../../console-acting/console-acting.service';

/** Why this person changes nothing now. */
export type NoRoom =
  /** The account was closed while its request was on its way. */
  { kind: 'closed' } | { kind: 'limited'; ceiling: string; retryAfterSeconds: number };

/** One transaction; a refusal inside it commits too, for the count of refusals. */
export async function inOneWrite<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const done = await work(client);
    await client.query('COMMIT');
    return done;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Whether the account is still open; held until the end, so that it cannot be closed meanwhile. */
export async function isOpen(client: PoolClient, by: ConsoleMe): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT 1 FROM console_user WHERE id = $1 AND disabled_at IS NULL FOR UPDATE`,
    [by.id],
  );
  return rows.length > 0;
}

/** Null when this person may do one more of these this hour. */
export async function roomFor(
  client: PoolClient,
  by: ConsoleMe,
  ceiling: string,
  action: string,
): Promise<NoRoom | null> {
  if (!(await isOpen(client, by))) return { kind: 'closed' };
  const wait = await overCeiling(client, by, ceiling, [action]);
  return wait === null ? null : { kind: 'limited', ceiling, retryAfterSeconds: wait };
}
