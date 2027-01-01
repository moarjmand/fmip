import type { Pool } from 'pg';

/** How long a hook may wait for its turn: the other file keeps it for all of its tests. */
export const TURN_MS = 180_000;

/**
 * Waits until no other spec file has `what`, and keeps it until the function it
 * returns is called. The spec files run side by side on one database, and some
 * things are there once for everybody. The lock is on a connection of its own,
 * so it ends with the process too.
 */
export async function holdTurn(pool: Pool, what: string): Promise<() => Promise<void>> {
  const client = await pool.connect();
  await client.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [`spec: ${what}`]);
  return async () => {
    await client.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [`spec: ${what}`]);
    client.release();
  };
}
