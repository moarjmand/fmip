import { createHmac } from 'node:crypto';

/**
 * Who an e-mail address is, for sign-up only (T-2069, D-506;
 * sec-2026-12-06-03).
 *
 * One mailbox has many spellings: `name+anything@host` reaches `name@host` on
 * every large provider, and Gmail ignores the dots in its local part. Without
 * a canonical form one mailbox would open any number of verified accounts.
 *
 * The canonical form decides uniqueness and nothing else: the address is
 * stored, shown and mailed exactly as the member typed it (lower-cased, as
 * before). The database computes the same form in `canonical_email()`
 * (migration `..._signup-identity`) into `user_account.email_canonical`,
 * which is unique; `email-identity.http.spec.ts` holds the two to one answer.
 */

/** Gmail's two domains: one mailbox under either name. */
const GMAIL_DOMAINS: ReadonlySet<string> = new Set(['gmail.com', 'googlemail.com']);

/**
 * The canonical address: lower-cased; the local part cut at its first `+`
 * (on every domain) unless that leaves it empty; on Gmail the dots removed
 * (unless that leaves it empty) and `googlemail.com` read as `gmail.com`.
 * The domain is split at the last `@`.
 */
export function canonicalEmail(address: string): string {
  const lowered = address.toLowerCase();
  const at = lowered.lastIndexOf('@');
  if (at < 0) return lowered;
  let local = lowered.slice(0, at);
  let domain = lowered.slice(at + 1);
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (GMAIL_DOMAINS.has(domain)) {
    domain = 'gmail.com';
    const undotted = local.replaceAll('.', '');
    if (undotted !== '') local = undotted;
  }
  return `${local}@${domain}`;
}

/** How long a deleted account's address cannot open a new account (D-506). */
export const DELETED_EMAIL_HOLD_DAYS = 30;

/**
 * The opaque key a deleted account's address is held under in
 * `deleted_email_hold`: an HMAC of the canonical address with the secret the
 * sign-in counters use, so the table never holds the address in clear. The
 * `deleted-email:` prefix keeps these apart from the counters' `rate:` HMACs
 * and the token hashes made with the same secret.
 */
export function deletedEmailKeyOf(address: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`deleted-email:${canonicalEmail(address)}`)
    .digest('base64url');
}
