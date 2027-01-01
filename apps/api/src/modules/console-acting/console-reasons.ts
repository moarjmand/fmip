import type { ConsoleSiteTakeBackRequest } from '@fmip/contracts';
import { CONSOLE_SITE_REASON_MAX, CONSOLE_SITE_REASON_MIN } from '@fmip/contracts/console';

/**
 * What a console person types when they change the site: why, and which state
 * they saw (T-2304, D-590). One set of checks for every page that does so,
 * since the reasons stand side by side in the same two audits.
 */

/** What a body or a search was, or what is wrong with it, field by field. */
export type Checked<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

/**
 * Characters that are not seen, or change how the rest is drawn: every format
 * character (a direction override, a zero-width space), every filler that is
 * drawn as nothing, and every control character and separator. The half-space
 * Persian words need and the mark an emoji ends with are let through; a reason
 * may break its lines.
 */
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u;
const LET_THROUGH = ['\u200C', '\uFE0F'];
export function hides(text: string, lineBreaks: boolean): boolean {
  return [...text].some(
    (ch) =>
      (UNSEEN.test(ch) && !LET_THROUGH.includes(ch)) ||
      (/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u.test(ch) && !(lineBreaks && ch === '\n')),
  );
}
/** Letters and digits that show: a line of fillers or of dots says nothing. */
export const shown = (text: string): number =>
  [...text].filter((ch) => /[\p{L}\p{N}]/u.test(ch) && !UNSEEN.test(ch)).length;

/** An e-mail address, inside a longer text or alone. */
const HOLDS_MAIL = /[^\s@＠﹫]+[@＠﹫][^\s@＠﹫]+\.[^\s@＠﹫]/;
export const holdsMail = (text: string): boolean => HOLDS_MAIL.test(text);

/** The body as an object with these fields and no other. */
export function fieldsOf(
  body: unknown,
  names: readonly string[],
): Checked<Record<string, unknown>> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { ok: false, fields: { reason: 'Say why.' } };
  const unknown = Object.keys(body).filter((name) => !names.includes(name));
  return unknown.length === 0
    ? { ok: true, value: body as Record<string, unknown> }
    : { ok: false, fields: { body: 'The request has a field it should not have.' } };
}

/** What is wrong with a reason, or the reason as it is kept (rule 10): for good, in two audits, so nobody's address. */
export function reasonOf(given: unknown): Checked<string> {
  const refused = (why: string): Checked<string> => ({ ok: false, fields: { reason: why } });
  // Checked before trimming, which would drop a separator at an edge unseen.
  const lines = typeof given === 'string' ? given.replace(/\r\n?/g, '\n') : '';
  const reason = lines.trim().normalize('NFC');
  if (shown(reason) < CONSOLE_SITE_REASON_MIN || reason.length > CONSOLE_SITE_REASON_MAX)
    return refused(`Why, in ${CONSOLE_SITE_REASON_MIN} to ${CONSOLE_SITE_REASON_MAX} characters.`);
  if (hides(lines, true)) return refused('A reason has no hidden or direction character.');
  if (holdsMail(reason)) return refused('A reason holds no e-mail address.');
  return { ok: true, value: reason };
}

export function checkReason(body: unknown): Checked<string> {
  const given = fieldsOf(body, ['reason']);
  return given.ok ? reasonOf(given.value.reason) : given;
}

/** An instant exactly as this API writes one: it is compared, never parsed. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** A change that takes back another: why, and which one it saw. */
export function checkTakeBack(body: unknown): Checked<ConsoleSiteTakeBackRequest> {
  const given = fieldsOf(body, ['reason', 'seen']);
  if (!given.ok) return given;
  const reason = reasonOf(given.value.reason);
  const { seen } = given.value;
  const fields = reason.ok ? {} : { ...reason.fields };
  if (typeof seen !== 'string' || !INSTANT.test(seen))
    fields.seen = 'Which change this takes back, as it was read.';
  return reason.ok && Object.keys(fields).length === 0
    ? { ok: true, value: { reason: reason.value, seen: seen as string } }
    : { ok: false, fields };
}
