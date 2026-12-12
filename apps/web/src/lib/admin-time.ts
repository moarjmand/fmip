/**
 * A stored time as moderators read it on the English admin pages (T-2102):
 * `2026-12-11 21:07 UTC`, minutes only, always UTC so two moderators in
 * different places read the same clock. The raw ISO string stays in the
 * `<time dateTime>` attribute; a value that does not parse is shown as it is,
 * never replaced by a guess (rule 3).
 */
export function adminTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
