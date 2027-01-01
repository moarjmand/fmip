import type { Pool } from 'pg';
import { TURN_MS, holdTurn } from './one-at-a-time';

export const OWNER_TURN_MS = TURN_MS;

/**
 * Waits until no other spec file has the console's owner, and keeps it until
 * the function it returns is called (T-2419).
 *
 * The console has one owner at a time, which an index holds: a file that made
 * its own account the owner lost it whenever another did the same, and was
 * refused what only the owner may do. A spec that names an owner inside a
 * transaction it rolls back needs none.
 */
export const holdConsoleOwner = (pool: Pool): Promise<() => Promise<void>> =>
  holdTurn(pool, 'console owner');
