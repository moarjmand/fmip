import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/**
 * Rate limits before signing in (T-810, D-093).
 *
 * The ceilings are rows in `rate_limit` (T-213); the counts are fixed hourly
 * windows in `auth_rate_window`, keyed by an HMAC of the address or of the
 * identifier typed, so the table never holds either in clear. A missing
 * `rate_limit` row means "not limited", as everywhere else.
 */

export type AuthRateAction =
  | 'login_failure_account'
  | 'login_failure_ip'
  | 'register_account'
  | 'register_ip'
  /** Sign-ups per IPv6 /48, a higher ceiling over the /64 one (T-2069, D-506). */
  | 'register_ip48'
  /**
   * Sign-ups per address (an IPv6 /64) and per IPv6 /48 in a UTC day, over the
   * hourly ceilings (T-2086). Their ceilings come with the check (`perDay`),
   * from `REGISTER_IP_PER_DAY`, not from `rate_limit`.
   */
  | 'register_ip_day'
  | 'register_ip48_day'
  | 'password_forgot_account'
  | 'password_forgot_ip'
  | 'email_token_ip'
  /** A signed-out reader's questions to `GET /ask` (T-838): the model's cost, per address. */
  | 'ask_ip';

/** One counter to take from: an action and whose it is. */
export interface AuthRateCheck {
  action: AuthRateAction;
  /** The subject as an opaque HMAC, from `subjectOf`. */
  subject: string;
  /**
   * A ceiling of the check's own, counted in a fixed UTC-day window (T-2086).
   * Absent: the hourly ceiling is the action's `rate_limit` row.
   */
  perDay?: number;
}

export type AuthRateOutcome = { ok: true } | { ok: false; retryAfterSeconds: number };

/** The header the web app forwards the reader's address in (D-093). */
export const CLIENT_IP_HEADER = 'x-fmip-client-ip';

/**
 * The address a request came from, as the web app forwarded it, or `null`.
 *
 * Only a well-formed IP is accepted: anything else is not an address and must
 * not become a counter everyone shares. `null` means the per-address ceilings
 * do not apply to this request -- the per-account ones still do -- which is
 * the right failure: a missing header must not put every reader in one bucket.
 */
export function clientIpOf(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers[CLIENT_IP_HEADER];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (value === undefined || value === '' || value.length > 64) return null;
  if (isIP(value) === 0) return null;
  return value.toLowerCase();
}

/**
 * The address a sign-up is counted against (T-2069, D-506;
 * sec-2026-12-06-03): an IPv4 address whole, an IPv6 address by its /64.
 *
 * One home or one server is handed a whole IPv6 /64, so counting each
 * address on its own gave one machine 2^64 fresh counters. An IPv4 address
 * mapped into IPv6 (`::ffff:a.b.c.d`) is counted as the IPv4 address it is.
 * Takes what `clientIpOf` returned: a well-formed, lower-cased IP.
 */
export function signupAddressOf(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const groups = ipv6Groups(ip);
  if (isIpv4Mapped(groups)) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  }
  return prefixOf(groups, 4);
}

/**
 * The wider network a sign-up is also counted against (T-2069, D-506): an
 * IPv6 address's /48, the size a free tunnel or a small hosting customer is
 * given (65,536 /64s), under `register_ip48`'s higher ceiling. Null for IPv4
 * and IPv4-mapped addresses, which `register_ip` already counts whole.
 */
export function signupWideNetworkOf(ip: string): string | null {
  if (isIP(ip) !== 6) return null;
  const groups = ipv6Groups(ip);
  return isIpv4Mapped(groups) ? null : prefixOf(groups, 3);
}

function isIpv4Mapped(groups: readonly number[]): boolean {
  return groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
}

/** `a:b:c:d::/64` for four groups, `a:b:c::/48` for three. */
function prefixOf(groups: readonly number[], count: 3 | 4): string {
  return `${groups
    .slice(0, count)
    .map((g) => g.toString(16))
    .join(':')}::/${count * 16}`;
}

/** The eight 16-bit groups of a well-formed IPv6 address (zone dropped, `::` and a dotted tail expanded). */
function ipv6Groups(ip: string): number[] {
  let text = ip.split('%')[0] ?? ip;
  const tailAt = text.lastIndexOf(':');
  const tail = text.slice(tailAt + 1);
  if (tail.includes('.')) {
    const [a = 0, b = 0, c = 0, d = 0] = tail.split('.').map(Number);
    text = `${text.slice(0, tailAt + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', rest] = text.split('::');
  const before = head === '' ? [] : head.split(':');
  const after = rest === undefined || rest === '' ? [] : rest.split(':');
  const zeros = rest === undefined ? [] : Array<string>(8 - before.length - after.length).fill('0');
  return [...before, ...zeros, ...after].map((group) => parseInt(group, 16));
}

/**
 * The opaque subject for a kind of key and its value. The kind is part of the
 * hashed text so an address and an identifier that happen to be the same
 * string never share a counter, and the `rate:` prefix keeps these HMACs apart
 * from token hashes made with the same secret.
 */
export function subjectOf(kind: 'ip' | 'account', value: string, secret: string): string {
  return createHmac('sha256', secret).update(`rate:${kind}:${value}`).digest('base64url');
}

/** The sentence a refusal carries. It names a wait, never an account. */
export function refusalMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
}

@Injectable()
export class AuthRateLimiter {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Count one attempt against every check, and say whether any is over its
   * ceiling. All are counted even when one refuses, in one statement, so two
   * attempts racing cannot both slip under a ceiling.
   *
   * `retryAfterSeconds` is the time to the end of the current hour, or of
   * the UTC day when a daily ceiling (`perDay`, T-2086) refuses: fixed
   * windows, whose cost (twice the ceiling across a boundary) is stated in
   * migration `..._rate-limit`.
   */
  async take(checks: readonly AuthRateCheck[]): Promise<AuthRateOutcome> {
    if (checks.length === 0) return { ok: true };
    const { rows } = await this.pool.query<{ refused: boolean; retry_after: number }>(
      `WITH wanted AS (
         -- An hourly check takes its ceiling from rate_limit (no row there:
         -- not limited); a daily one brings its own and counts in the UTC day.
         SELECT w.subject, w.action,
                coalesce(w.per_day, l.per_hour) AS ceiling,
                CASE WHEN w.per_day IS NULL THEN date_trunc('hour', now())
                     ELSE date_trunc('day', now(), 'UTC') END AS window_start,
                CASE WHEN w.per_day IS NULL THEN interval '1 hour'
                     ELSE interval '1 day' END AS span
           FROM unnest($1::text[], $2::text[], $4::int[]) AS w (subject, action, per_day)
           LEFT JOIN rate_limit l ON l.action = w.action
          WHERE w.per_day IS NOT NULL OR l.per_hour IS NOT NULL
       ),
       counted AS (
         INSERT INTO auth_rate_window (subject, action, window_start, count)
         SELECT subject, action, window_start, 1 FROM wanted
         ON CONFLICT (subject, action, window_start)
           DO UPDATE SET count = auth_rate_window.count + 1
         RETURNING subject, action, count
       ),
       -- Each ceiling that refuses is counted for the day, for the System
       -- page (T-811): the action and the day only, never the subject.
       refused AS (
         INSERT INTO rate_refusal (action, day, count)
         SELECT c.action, $3::date, 1
           FROM counted c
           JOIN wanted w USING (subject, action)
          WHERE c.count > w.ceiling
         ON CONFLICT (action, day) DO UPDATE SET count = rate_refusal.count + 1
       )
       -- The wait is to the end of the longest window that refuses.
       SELECT coalesce(bool_or(c.count > w.ceiling), false) AS refused,
              coalesce(
                ceil(extract(epoch FROM
                  max(w.window_start + w.span) FILTER (WHERE c.count > w.ceiling) - now())),
                0
              )::int AS retry_after
         FROM counted c
         JOIN wanted w USING (subject, action)`,
      [
        checks.map((check) => check.subject),
        checks.map((check) => check.action),
        // The UTC day as the application has it, like the report that reads it.
        new Date().toISOString().slice(0, 10),
        checks.map((check) => check.perDay ?? null),
      ],
    );
    const row = rows[0];
    if (row === undefined || !row.refused) return { ok: true };
    return { ok: false, retryAfterSeconds: Math.max(1, row.retry_after) };
  }

  /**
   * Give back an attempt that turned out not to count -- a sign-in that
   * succeeded. Counting first and giving back afterwards, rather than counting
   * only failures after the fact, is what keeps a burst of parallel guesses
   * from all being checked before any is counted.
   */
  async giveBack(checks: readonly AuthRateCheck[]): Promise<void> {
    if (checks.length === 0) return;
    await this.pool.query(
      `UPDATE auth_rate_window a
          SET count = greatest(a.count - 1, 0)
         FROM unnest($1::text[], $2::text[]) AS w (subject, action)
        WHERE a.subject = w.subject AND a.action = w.action
          AND a.window_start = date_trunc('hour', now())`,
      [checks.map((check) => check.subject), checks.map((check) => check.action)],
    );
  }

  /** Forget this hour's count for these checks (after a password reset). */
  async clear(checks: readonly AuthRateCheck[]): Promise<void> {
    if (checks.length === 0) return;
    await this.pool.query(
      `DELETE FROM auth_rate_window a
        USING unnest($1::text[], $2::text[]) AS w (subject, action)
        WHERE a.subject = w.subject AND a.action = w.action`,
      [checks.map((check) => check.subject), checks.map((check) => check.action)],
    );
  }
}
