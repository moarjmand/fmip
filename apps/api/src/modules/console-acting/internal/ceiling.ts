import type { ConsoleMe } from '@fmip/contracts';
import type { PoolClient } from 'pg';

/**
 * Whether a console person has used up a ceiling's hour, counted from their
 * own audit rows of the actions it covers; the seconds to wait, or null when
 * there is room. The refusal is counted for the day like the API's other
 * ceilings (T-811).
 */
export async function overCeiling(
  client: PoolClient,
  by: Pick<ConsoleMe, 'id'>,
  ceiling: string,
  actions: readonly string[],
): Promise<number | null> {
  await client.query(`SELECT 1 FROM console_user WHERE id = $1 FOR UPDATE`, [by.id]);
  const { rows } = await client.query<{ per_hour: number | null; used: number; wait: number }>(
    `SELECT (SELECT per_hour FROM rate_limit WHERE action = $3) AS per_hour,
            count(*)::int AS used,
            ceil(extract(epoch FROM date_trunc('hour', now()) + interval '1 hour' - now()))::int AS wait
       FROM console_audit
      WHERE actor_id = $1 AND action = ANY($2) AND created_at >= date_trunc('hour', now())`,
    [by.id, actions, ceiling],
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
