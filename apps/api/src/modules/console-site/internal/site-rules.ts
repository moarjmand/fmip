import {
  HOMEPAGE_FEATURE_MAX_HOURS,
  HOMEPAGE_FEATURE_MIN_HOURS,
  type ConsoleSiteFeatureRequest,
  type ConsoleSiteOpenSignupsRequest,
  type ConsoleSiteOrderRequest,
  type ConsoleSiteTakeBackRequest,
} from '@fmip/contracts';
import {
  CONSOLE_SITE_NOTE_MAX,
  CONSOLE_SITE_NOTE_MIN,
  CONSOLE_SITE_QUERY_MAX,
  CONSOLE_SITE_REASON_MAX,
  CONSOLE_SITE_REASON_MIN,
} from '@fmip/contracts/console';

/** What a body or a search was, or what is wrong with it, field by field. */
export type Checked<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

/** Longer than any list of competitions the site will have; a longer one is not a list of ours. */
const ORDER_MAX = 500;

/**
 * Characters that are not seen, or change how the rest is drawn: every format
 * character (a direction override, a zero-width space), every filler that is
 * drawn as nothing, and every control character and separator. The half-space
 * Persian words need and the mark an emoji ends with are let through; a reason
 * may break its lines.
 */
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u;
const LET_THROUGH = ['\u200C', '\uFE0F'];
function hides(text: string, lineBreaks: boolean): boolean {
  return [...text].some(
    (ch) =>
      (UNSEEN.test(ch) && !LET_THROUGH.includes(ch)) ||
      (/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u.test(ch) && !(lineBreaks && ch === '\n')),
  );
}
/** Letters and digits that show: a line of fillers or of dots says nothing. */
const shown = (text: string): number =>
  [...text].filter((ch) => /[\p{L}\p{N}]/u.test(ch) && !UNSEEN.test(ch)).length;

/** An e-mail address, inside a longer text or alone. */
const HOLDS_MAIL = /[^\s@＠﹫]+[@＠﹫][^\s@＠﹫]+\.[^\s@＠﹫]/;
/**
 * Somewhere to go, somebody to write to or to call: readers see the note, and
 * nobody has reviewed an address in it. This catches a slip by one of us, not
 * somebody set on passing it; the note is drawn as plain text either way.
 */
const HOLDS_ADDRESS =
  /:\/\/|\bwww\.|@|[a-z0-9-]\.(?:com|net|org|info|io|ir|me|co|uk|tv|app|link|ly|live|bet|xyz|shop|site|online|club)(?![\p{L}\p{N}])/iu;
const HOLDS_NUMBER = /(?:\p{Nd}[\s().+-]*){7}/u;
/** «2025-2026», «27.12.2026», «2026/12/27»: eight digits, and nobody's number. */
const DATES =
  /(?<!\p{Nd})(?:[12۱۲]\p{Nd}{3}[-–][12۱۲]\p{Nd}{3}|\p{Nd}{1,2}([-./])\p{Nd}{1,2}\1[12۱۲]\p{Nd}{3}|[12۱۲]\p{Nd}{3}([-./])\p{Nd}{1,2}\2\p{Nd}{1,2})(?!\p{Nd})/gu;
function leadsAway(note: string): boolean {
  const plain = note.normalize('NFKC');
  return HOLDS_ADDRESS.test(plain) || HOLDS_NUMBER.test(plain.replace(DATES, ''));
}

/** The body as an object with these fields and no other. */
function fieldsOf(body: unknown, names: readonly string[]): Checked<Record<string, unknown>> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { ok: false, fields: { reason: 'Say why.' } };
  const unknown = Object.keys(body).filter((name) => !names.includes(name));
  return unknown.length === 0
    ? { ok: true, value: body as Record<string, unknown> }
    : { ok: false, fields: { body: 'The request has a field it should not have.' } };
}

/** What is wrong with a reason, or the reason as it is kept (rule 10): for good, in two audits, so nobody's address. */
function reasonOf(given: unknown): Checked<string> {
  const refused = (why: string): Checked<string> => ({ ok: false, fields: { reason: why } });
  // Checked before trimming, which would drop a separator at an edge unseen.
  const lines = typeof given === 'string' ? given.replace(/\r\n?/g, '\n') : '';
  const reason = lines.trim().normalize('NFC');
  if (shown(reason) < CONSOLE_SITE_REASON_MIN || reason.length > CONSOLE_SITE_REASON_MAX)
    return refused(`Why, in ${CONSOLE_SITE_REASON_MIN} to ${CONSOLE_SITE_REASON_MAX} characters.`);
  if (hides(lines, true)) return refused('A reason has no hidden or direction character.');
  if (HOLDS_MAIL.test(reason)) return refused('A reason holds no e-mail address.');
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

/** Sign-ups opened again: a change taken back, with the console password typed again. */
export function checkOpenSignups(body: unknown): Checked<ConsoleSiteOpenSignupsRequest> {
  const given = fieldsOf(body, ['reason', 'seen', 'password']);
  if (!given.ok) return given;
  const { password, ...rest } = given.value;
  const change = checkTakeBack(rest);
  const fields = change.ok ? {} : { ...change.fields };
  if (typeof password !== 'string' || password === '' || password.length > 200)
    fields.password = 'Your console password.';
  return change.ok && Object.keys(fields).length === 0
    ? { ok: true, value: { ...change.value, password: password as string } }
    : { ok: false, fields };
}

/** The note readers see: one line of plain words, refused rather than cut. */
function noteOf(given: unknown): Checked<string> {
  const refused = (why: string): Checked<string> => ({ ok: false, fields: { note: why } });
  const note = typeof given === 'string' ? given.trim().normalize('NFC') : '';
  if (shown(note) < CONSOLE_SITE_NOTE_MIN || note.length > CONSOLE_SITE_NOTE_MAX)
    return refused(`In ${CONSOLE_SITE_NOTE_MIN} to ${CONSOLE_SITE_NOTE_MAX} characters.`);
  if (hides(given as string, false))
    return refused('One line, with no hidden or direction character.');
  if (leadsAway(note)) return refused('Words only: no link, address or phone number.');
  return { ok: true, value: note };
}

export function checkFeature(body: unknown): Checked<ConsoleSiteFeatureRequest> {
  const given = fieldsOf(body, ['reason', 'note', 'hours']);
  if (!given.ok) return given;
  const reason = reasonOf(given.value.reason);
  const note = noteOf(given.value.note);
  const { hours } = given.value;
  const fields = { ...(reason.ok ? {} : reason.fields), ...(note.ok ? {} : note.fields) };
  if (
    typeof hours !== 'number' ||
    !Number.isInteger(hours) ||
    hours < HOMEPAGE_FEATURE_MIN_HOURS ||
    hours > HOMEPAGE_FEATURE_MAX_HOURS
  )
    fields.hours = `Whole hours, ${HOMEPAGE_FEATURE_MIN_HOURS} to ${HOMEPAGE_FEATURE_MAX_HOURS}.`;
  return reason.ok && note.ok && Object.keys(fields).length === 0
    ? { ok: true, value: { reason: reason.value, note: note.value, hours: hours as number } }
    : { ok: false, fields };
}

/** Competition ids, each once, in lower case; null for anything else. */
function idList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > ORDER_MAX || !value.every(isId)) return null;
  const ids = value.map((id: string) => id.toLowerCase());
  return new Set(ids).size === ids.length ? ids : null;
}

/** An order saved whole. Only a language's own may be empty: it then follows the default again. */
export function checkOrder(body: unknown, locale: string | null): Checked<ConsoleSiteOrderRequest> {
  const given = fieldsOf(body, ['reason', 'order', 'seen']);
  if (!given.ok) return given;
  const reason = reasonOf(given.value.reason);
  const order = idList(given.value.order);
  const seen = idList(given.value.seen);
  const fields = reason.ok ? {} : { ...reason.fields };
  if (order === null || (order.length === 0 && locale === null))
    fields.order = 'Competitions by id, each once, and at least one.';
  if (seen === null) fields.seen = 'The order as it was read.';
  return reason.ok && order !== null && seen !== null && Object.keys(fields).length === 0
    ? { ok: true, value: { reason: reason.value, order, seen } }
    : { ok: false, fields };
}

const queryOf = (raw: unknown): string => {
  const first: unknown = Array.isArray(raw) ? raw[0] : raw;
  return typeof first === 'string' ? first.trim().replace(/\s+/g, ' ') : '';
};

/**
 * Words to look a team or a headline up by. No address: a URL is written into
 * logs. No control character either, since the database keeps none.
 */
export function checkWords(raw: unknown): Checked<string> {
  const q = queryOf(raw);
  return shown(q) < 2 || q.length > 64 || /[\p{Cc}@＠﹫]|%40/iu.test(q)
    ? { ok: false, fields: { q: 'A name, in 2 to 64 characters.' } }
    : { ok: true, value: q };
}

/** The page of a story on the site: `/<language>/news/story/<id>`. */
const STORY_PATH = /^\/[a-z]{2,3}\/news\/story\/([0-9a-f-]{36})\/?$/i;

/**
 * What to look a story up by: the link of its page on **this** site, its id,
 * or words of its headline. A link is read, never opened, and only the id in
 * it is kept; a link that is not ours is refused rather than searched for.
 */
export function checkStoryQuery(
  raw: unknown,
  siteOrigin: string,
): Checked<{ id: string } | { words: string }> {
  const q = queryOf(raw);
  const given: boolean = isId(q);
  if (given) return { ok: true, value: { id: q.toLowerCase() } };
  if (/:\/\/|^\/|^www\./i.test(q)) {
    const id = q.length <= CONSOLE_SITE_QUERY_MAX ? storyIdOf(q, siteOrigin) : null;
    return id === null
      ? { ok: false, fields: { q: "The link of a story's own page on this site." } }
      : { ok: true, value: { id } };
  }
  const words = checkWords(q);
  return words.ok ? { ok: true, value: { words: words.value } } : words;
}

function storyIdOf(link: string, siteOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.origin !== new URL(siteOrigin).origin || url.username !== '' || url.password !== '')
    return null;
  const id = STORY_PATH.exec(url.pathname)?.[1];
  return isId(id) ? id.toLowerCase() : null;
}
