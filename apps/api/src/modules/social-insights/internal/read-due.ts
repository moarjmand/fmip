import type { SocialReadRefusal } from '@fmip/contracts';

/**
 * When the counts are read again (T-2331, D-600). The provider takes them from
 * the networks once a day, so two reads a day miss nothing; a refusal waits,
 * the longer when only a person can end it.
 */

const HOUR_MS = 60 * 60 * 1000;
export const READ_EVERY_MS = 11 * HOUR_MS;
export const RETRY_AFTER_MS = 3 * HOUR_MS;
/** A key that is missing, unknown or without the permission does not mend by itself. */
export const KEY_RETRY_AFTER_MS = 24 * HOUR_MS;
/** Requests in any 24 hours: the provider gives the whole account 600 a day, and publishing comes first. */
export const REQUESTS_A_DAY = 40;

const NEEDS_A_KEY: ReadonlySet<SocialReadRefusal> = new Set([
  'not_set',
  'unreadable',
  'rejected',
  'no_permission',
]);

export interface LastRead {
  /** The newest run; null: never. */
  run: { at: Date; refusal: SocialReadRefusal | null } | null;
  /** When the key in use was entered. */
  keySetAt: Date | null;
  /** Requests sent in the last 24 hours. */
  requests: number;
}

export function readDue(last: LastRead, now: Date): boolean {
  if (last.requests >= REQUESTS_A_DAY) return false;
  if (last.run === null) return true;
  if (last.keySetAt !== null && last.keySetAt > last.run.at) return true;
  const { refusal } = last.run;
  const wait =
    refusal === null
      ? READ_EVERY_MS
      : NEEDS_A_KEY.has(refusal)
        ? KEY_RETRY_AFTER_MS
        : RETRY_AFTER_MS;
  return now.getTime() - last.run.at.getTime() >= wait;
}
