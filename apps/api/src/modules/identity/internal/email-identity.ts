/**
 * Who an e-mail address is (T-2069, D-506; sec-2026-12-06-03,
 * sec-2026-12-10-01).
 *
 * One mailbox has many spellings: `name+anything@host` reaches `name@host` on
 * every large provider, and Gmail ignores the dots in its local part. Without
 * a canonical form one mailbox would open any number of verified accounts.
 *
 * The canonical form decides uniqueness, which account a sign-in or a reset
 * e-mail finds, and the per-identifier counters' key; the address is stored,
 * shown and mailed exactly as the member typed it (lower-cased, as before). The database computes the same form in `canonical_email()`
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
