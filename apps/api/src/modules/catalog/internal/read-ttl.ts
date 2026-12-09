import { AWAITING_UPDATE_AFTER_MS } from '../../fixtures/fixtures.service';

/**
 * How long a catalog page may be shared from the read cache (T-2065, D-503):
 * 30 seconds while it holds a match that is live or near, else 5 minutes
 * (the maintainer's answer, 2026-12-09).
 */
export const NEAR_TTL_MS = 30_000;
export const QUIET_TTL_MS = 5 * 60_000;

/** How close a kick-off, or the end of a match, makes it near: 15 minutes. */
export const NEAR_WINDOW_MS = 15 * 60_000;

/**
 * The longest a match can run from its kick-off (D-343's three hours: ninety
 * minutes, half-time, added time, extra time with its break and a shoot-out).
 * We store no end time, so "ended under 15 minutes ago" is read as "kicked
 * off under three hours and 15 minutes ago", whatever the status says.
 */
const LONGEST_MATCH_MS = AWAITING_UPDATE_AFTER_MS;

const IN_PLAY: ReadonlySet<string> = new Set(['live', 'suspended']);

/**
 * Whether anything in the answer is a match that is live or suspended, kicks
 * off within 15 minutes, or ended (by the bound above) under 15 minutes ago.
 * Walks the whole answer: every object with a `kickoff_at` is a match, on any
 * of the three pages (lists, the bracket, a player's recent matches and his
 * next one), so a new list on a page is covered without a change here.
 */
export function holdsNearMatch(value: unknown, now: number): boolean {
  const seen = new Set<object>();
  const walk = (node: unknown): boolean => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) return node.some(walk);
    const record = node as Record<string, unknown>;
    if (typeof record.kickoff_at === 'string') {
      if (typeof record.status === 'string' && IN_PLAY.has(record.status)) return true;
      const kickoff = Date.parse(record.kickoff_at);
      if (
        !Number.isNaN(kickoff) &&
        kickoff <= now + NEAR_WINDOW_MS &&
        kickoff >= now - LONGEST_MATCH_MS - NEAR_WINDOW_MS
      ) {
        return true;
      }
    }
    return Object.values(record).some(walk);
  };
  return walk(value);
}

/**
 * The TTL of a catalog outcome: only a found page is kept (D-503 point 3);
 * not found, an unknown season and the like are answered and forgotten.
 */
export function catalogTtlMs(outcome: { kind: string; page?: unknown }, now: number): number {
  if (outcome.kind !== 'ok') return 0;
  return holdsNearMatch(outcome.page, now) ? NEAR_TTL_MS : QUIET_TTL_MS;
}
