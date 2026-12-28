import type { Pool } from 'pg';

/**
 * How long a hook may wait for its turn: the other file holds the owner for all
 * of its tests, on a slow machine too.
 */
export const OWNER_TURN_MS = 180_000;

/**
 * Waits until no other spec file has the console's owner, and keeps it until
 * the function it returns is called (T-2419).
 *
 * The console has one owner at a time, which an index holds, and the spec files
 * run side by side on one database: a file that made its own account the owner
 * lost it whenever another did the same, and was refused what only the owner may
 * do. The lock is on a connection of its own, so it ends with the process too.
 * A spec that names an owner inside a transaction it rolls back needs none.
 */
export async function holdConsoleOwner(pool: Pool): Promise<() => Promise<void>> {
  const client = await pool.connect();
  await client.query(`SELECT pg_advisory_lock(hashtextextended('spec: console owner', 0))`);
  return async () => {
    await client.query(`SELECT pg_advisory_unlock(hashtextextended('spec: console owner', 0))`);
    client.release();
  };
}
