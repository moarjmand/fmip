import type {
  SocialExperimentStart,
  SocialFollowersChange,
  SocialMarkAbout,
  SocialMarkVerdict,
  SocialNetwork,
  SocialReadingChange,
} from '@fmip/contracts';
import {
  SOCIAL_EXPERIMENT_AHEAD_DAYS,
  SOCIAL_EXPERIMENT_DAYS,
  SOCIAL_EXPERIMENT_TEXT_MAX,
  SOCIAL_EXPERIMENT_TITLE_MAX,
  SOCIAL_FOLLOWERS_BACK_DAYS,
  SOCIAL_MARK_ABOUT,
  SOCIAL_MARK_VERDICTS,
  SOCIAL_NETWORKS,
  SOCIAL_NOTE_MAX,
  SOCIAL_READING_REASON_MAX,
  SOCIAL_TIME_ZONE,
  wallClock,
} from '@fmip/contracts/console';

/**
 * What a console person may write down about the posts (T-2333, D-602): each
 * body is judged here, in the words of its own fields, before anything is
 * read or written. The database holds the same limits, but for the days it
 * is written on: those are judged here alone.
 */

export type Checked<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

/** Followers are typed by hand: more than this is a slip, and the column's own limit. */
export const FOLLOWERS_MAX = 2_000_000_000;
const LEAST_LETTERS = 3;

const DAY_MS = 86_400_000;
/** `YYYY-MM-DD` this many days on. */
export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
export const londonDay = (at: Date): string => wallClock(at, SOCIAL_TIME_ZONE).date;
/** Days from one to another, both included. */
export const daysIn = (from: string, until: string): number =>
  Math.round((Date.parse(until) - Date.parse(from)) / DAY_MS) + 1;

const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);

/** What no text of ours holds: control characters, the marks that turn a line around it over, half a character. */
// eslint-disable-next-line no-control-regex
const UNFIT = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|\p{Cs}/u;
/** Letters and digits that show: a filler or a mark between Persian letters is none. */
const letters = (text: string): number =>
  text.replace(/\p{DI}/gu, '').match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/** A person's text, trimmed; null when it is too short, too long or holds what it may not. */
function textOf(value: unknown, most: number, lines: 'one' | 'many'): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (letters(text) < LEAST_LETTERS || text.length > most || UNFIT.test(text)) return null;
  return lines === 'one' && text.includes('\n') ? null : text;
}
const lengthWords = (most: number): string =>
  `${LEAST_LETTERS} to ${most} characters of plain text.`;

/** A real day of the calendar as `YYYY-MM-DD`. */
const isDay = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const answer = <T>(fields: Record<string, string>, value: () => T): Checked<T> =>
  Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, value: value() };

export interface MarkGiven {
  verdict: SocialMarkVerdict;
  about: SocialMarkAbout;
  note: string | null;
}

export function checkMark(body: unknown): Checked<MarkGiven> {
  const [verdict, about, typed] = [
    field(body, 'verdict'),
    field(body, 'about'),
    field(body, 'note'),
  ];
  const fields: Record<string, string> = {};
  if (!isOneOf(SOCIAL_MARK_VERDICTS, verdict)) fields['verdict'] = 'good or weak.';
  if (!isOneOf(SOCIAL_MARK_ABOUT, about)) fields['about'] = 'What made it so.';
  const none = typed === undefined || typed === null || typed === '';
  const note = none ? null : textOf(typed, SOCIAL_NOTE_MAX, 'many');
  if (!none && note === null) fields['note'] = lengthWords(SOCIAL_NOTE_MAX);
  return answer(fields, () => ({
    verdict: verdict as SocialMarkVerdict,
    about: about as SocialMarkAbout,
    note,
  }));
}

export function checkExperiment(body: unknown, now: Date): Checked<SocialExperimentStart> {
  const fields: Record<string, string> = {};
  const network = field(body, 'network');
  if (!isOneOf(SOCIAL_NETWORKS, network)) fields['network'] = 'One of our networks.';
  const title = textOf(field(body, 'title'), SOCIAL_EXPERIMENT_TITLE_MAX, 'one');
  if (title === null) fields['title'] = lengthWords(SOCIAL_EXPERIMENT_TITLE_MAX);
  const change = textOf(field(body, 'change'), SOCIAL_EXPERIMENT_TEXT_MAX, 'many');
  if (change === null) fields['change'] = lengthWords(SOCIAL_EXPERIMENT_TEXT_MAX);
  const expected = textOf(field(body, 'expected'), SOCIAL_EXPERIMENT_TEXT_MAX, 'many');
  if (expected === null) fields['expected'] = lengthWords(SOCIAL_EXPERIMENT_TEXT_MAX);

  const [from, until] = [field(body, 'from'), field(body, 'until')];
  const today = londonDay(now);
  // Written before its first day: posts already sent today are not of a change begun tonight.
  if (!isDay(from) || from <= today || from > addDays(today, SOCIAL_EXPERIMENT_AHEAD_DAYS)) {
    fields['from'] = `A day from tomorrow, at most ${SOCIAL_EXPERIMENT_AHEAD_DAYS} days ahead.`;
  }
  const { least, most } = SOCIAL_EXPERIMENT_DAYS;
  if (
    !isDay(until) ||
    (isDay(from) && (daysIn(from, until) < least || daysIn(from, until) > most))
  ) {
    fields['until'] = `${least} to ${most} days, the first and the last included.`;
  }
  return answer(fields, () => ({
    network: network as SocialNetwork,
    title: title!,
    change: change!,
    expected: expected!,
    from: from as string,
    until: until as string,
  }));
}

export function checkConclusion(body: unknown): Checked<string> {
  const conclusion = textOf(field(body, 'conclusion'), SOCIAL_EXPERIMENT_TEXT_MAX, 'many');
  return conclusion === null
    ? { ok: false, fields: { conclusion: lengthWords(SOCIAL_EXPERIMENT_TEXT_MAX) } }
    : { ok: true, value: conclusion };
}

export function checkFollowers(body: unknown, now: Date): Checked<SocialFollowersChange> {
  const fields: Record<string, string> = {};
  const [network, day, followers] = [
    field(body, 'network'),
    field(body, 'day'),
    field(body, 'followers'),
  ];
  if (!isOneOf(SOCIAL_NETWORKS, network)) fields['network'] = 'One of our networks.';
  const today = londonDay(now);
  if (!isDay(day) || day > today || day < addDays(today, -SOCIAL_FOLLOWERS_BACK_DAYS)) {
    fields['day'] = `Today, or a day of the last ${SOCIAL_FOLLOWERS_BACK_DAYS}.`;
  }
  if (!Number.isInteger(followers) || Number(followers) < 0 || Number(followers) > FOLLOWERS_MAX) {
    fields['followers'] = 'A whole number.';
  }
  return answer(fields, () => ({
    network: network as SocialNetwork,
    day: day as string,
    followers: followers as number,
  }));
}

export function checkReadingReason(body: unknown): Checked<string> {
  const reason = textOf(field(body, 'reason'), SOCIAL_READING_REASON_MAX, 'many');
  return reason === null
    ? { ok: false, fields: { reason: lengthWords(SOCIAL_READING_REASON_MAX) } }
    : { ok: true, value: reason };
}

export function checkReadingChange(body: unknown): Checked<SocialReadingChange> {
  const reason = checkReadingReason(body);
  const on = field(body, 'on');
  const fields = reason.ok ? {} : { ...reason.fields };
  if (typeof on !== 'boolean') fields['on'] = 'true or false.';
  return answer(fields, () => ({ on: on as boolean, reason: (reason as { value: string }).value }));
}

/** Ids the database made; anything else is nobody's, like an unknown one. */
export const isId = (id: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
