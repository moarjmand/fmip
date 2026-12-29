import type { ScoreCard } from '@fmip/contracts';
import { directionOf } from '@/i18n/locales';
import { awaitingUpdate, isBehind } from './live';
import { formatDate, formatDateTime, formatDaysAgo, formatNumber, formatTime } from '@/i18n/format';
import type { Message } from '@/i18n/messages';
import { fill, filled, formatMinute } from '@/lib/words';
import { filterParams, readFilterSelection, type ScoresFilterSelection } from './scores-filters';
import { dateTimeFormat } from '@/lib/intl-cache';

/**
 * The scores page's pure helpers (T-031): which day the page shows, the
 * yesterday / today / next-five-days strip, how a card's status and kick-off
 * read in the viewer's zone. No fetching here, so all of it is unit-tested.
 */

/** Yesterday, today and the next five days: blueprint 4.1's browsing range. */
export const DAY_OFFSETS = [-1, 0, 1, 2, 3, 4, 5] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Two machine formats, and the only two `Intl` calls in the web app that do
// not go through `@/i18n/format`. `isTimeZone` asks `Intl` whether a zone name
// exists; `dateIn` builds the YYYY-MM-DD key the day tabs are addressed by, on
// `en-CA` because its date order *is* ISO. Neither is read by a person, and
// localising either would make the scores URLs depend on the reader's
// language. `i18n/format.spec.ts` fails if these two literals change.
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date of `now` in `timeZone`, as YYYY-MM-DD. */
export function dateIn(timeZone: string, now: Date): string {
  // T-1466: one formatter per zone, not one per call.
  const parts = dateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** `date` plus `days`, as a calendar date (no zone involved: dates are dates). */
export function shiftDate(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export interface ScoresPageQuery {
  /** The day shown, YYYY-MM-DD in `timezone`. */
  date: string;
  /** Today in `timezone`, so the strip can mark it. */
  today: string;
  timezone: string;
  /** The zone was chosen by the viewer (`?tz=`), so links must carry it. */
  explicitTimezone: boolean;
  live: boolean;
  favourites: boolean;
  /**
   * Only the matches the member can still pick and has not (T-1496): the
   * "Not picked yet" filter, applied to every snapshot in the browser.
   */
  unpicked?: boolean;
  /** The match whose preview and pick form are open (T-1496), or none. */
  pick?: string | null;
  /** Country, competition and stage (T-633); absent means none. */
  filters?: ScoresFilterSelection;
}

type Params = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

/**
 * Reads the page's search parameters. The zone is `?tz=` when given and
 * valid, else the signed-in member's, else UTC; a bad date falls back to
 * today rather than to an error page, because the strip is the way out.
 */
export function readScoresQuery(
  params: Params,
  memberTimezone: string | null,
  now = new Date(),
): ScoresPageQuery {
  const tzParam = first(params.tz);
  const explicitTimezone = tzParam !== undefined && isTimeZone(tzParam);
  const timezone = explicitTimezone
    ? (tzParam as string)
    : memberTimezone !== null && isTimeZone(memberTimezone)
      ? memberTimezone
      : 'UTC';
  const today = dateIn(timezone, now);
  const dateParam = first(params.date);
  const date =
    dateParam !== undefined &&
    DATE.test(dateParam) &&
    !Number.isNaN(Date.parse(`${dateParam}T00:00:00Z`))
      ? dateParam
      : today;
  const flag = (v: string | string[] | undefined): boolean => {
    const s = first(v);
    return s === '1' || s === 'true';
  };
  return {
    date,
    today,
    timezone,
    explicitTimezone,
    live: flag(params.live),
    favourites: flag(params.favourites),
    unpicked: flag(params.unpicked),
    pick: readPick(first(params.pick)),
    filters: readFilterSelection(params),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A match id from `?pick=`, or none: anything else is ignored, never sent on. */
function readPick(value: string | undefined): string | null {
  return value !== undefined && UUID.test(value) ? value.toLowerCase() : null;
}

/** The page's four views (T-1496): one at a time, each its own address. */
export type ScoresView = 'all' | 'live' | 'unpicked' | 'mine';

export function scoresView(
  q: Pick<ScoresPageQuery, 'live' | 'favourites' | 'unpicked'>,
): ScoresView {
  if (q.live) return 'live';
  if (q.favourites) return 'mine';
  if (q.unpicked === true) return 'unpicked';
  return 'all';
}

/** The query flags that select `view`, every other view's flag cleared. */
export function viewFlags(
  view: ScoresView,
): Pick<ScoresPageQuery, 'live' | 'favourites' | 'unpicked'> {
  return { live: view === 'live', favourites: view === 'mine', unpicked: view === 'unpicked' };
}

/**
 * The API query string for this page state. Today's Live view asks from the day
 * before (T-2291): a match that kicked off at 23:30 is in play after midnight,
 * and the page must not say that nothing is.
 */
export function apiQuery(q: ScoresPageQuery, to: string = q.date): string {
  const from = q.live && q.date === q.today ? shiftDate(q.date, -1) : q.date;
  const p = new URLSearchParams({ from, to, tz: q.timezone });
  if (q.live) p.set('live', '1');
  if (q.favourites) p.set('favourites', '1');
  return p.toString();
}

/** A page link that keeps the rest of the state. */
export function pageHref(
  locale: string,
  q: ScoresPageQuery,
  over: Partial<
    Pick<ScoresPageQuery, 'date' | 'live' | 'favourites' | 'unpicked' | 'pick' | 'filters'>
  > = {},
): string {
  const next = { ...q, ...over };
  const p = new URLSearchParams();
  if (next.date !== next.today) p.set('date', next.date);
  if (next.explicitTimezone) p.set('tz', next.timezone);
  if (next.live) p.set('live', '1');
  if (next.favourites) p.set('favourites', '1');
  if (next.unpicked === true) p.set('unpicked', '1');
  if (next.filters !== undefined) for (const [k, v] of filterParams(next.filters)) p.set(k, v);
  // An open preview is kept only when asked for: another day or view closes it.
  const pick = over.pick ?? null;
  if (pick !== null) p.set('pick', pick);
  const query = p.toString();
  return `/${locale}/scores${query === '' ? '' : `?${query}`}`;
}

/**
 * Where an old `/predictions` address now leads (T-1496): the matches page,
 * keeping the day, the zone and the competition it asked for.
 */
export function predictionsRedirect(locale: string, params: Params): string {
  const p = new URLSearchParams();
  for (const key of ['date', 'tz', 'competition']) {
    const value = first(params[key]);
    if (value !== undefined && value !== '') p.set(key, value);
  }
  const query = p.toString();
  return `/${locale}/scores${query === '' ? '' : `?${query}`}`;
}

export interface DayLink {
  date: string;
  /** "Yesterday", "Today", "Tomorrow" or the weekday. */
  label: string;
  /** The named day or the short weekday alone, for the strip's first line (T-1496). */
  weekday: string;
  /** The day of the month in the reader's digits, the strip's second line (T-1496). */
  day: string;
  isToday: boolean;
  isSelected: boolean;
}

/** The three named days, in the reader's words (T-1303); English when not given. */
export interface DayWords {
  yesterday: string;
  today: string;
  tomorrow: string;
}

const ENGLISH_DAYS: DayWords = { yesterday: 'Yesterday', today: 'Today', tomorrow: 'Tomorrow' };

export function dayStrip(
  q: ScoresPageQuery,
  locale: string,
  words: DayWords = ENGLISH_DAYS,
): DayLink[] {
  return DAY_OFFSETS.map((offset) => {
    const date = shiftDate(q.today, offset);
    const at = `${date}T00:00:00Z`;
    const label =
      offset === -1
        ? words.yesterday
        : offset === 0
          ? words.today
          : offset === 1
            ? words.tomorrow
            : formatDate(locale, at, 'UTC', { weekday: 'short', day: 'numeric' });
    const weekday =
      offset >= -1 && offset <= 1 ? label : formatDate(locale, at, 'UTC', { weekday: 'short' });
    const day = formatDate(locale, at, 'UTC', { day: 'numeric' });
    return { date, label, weekday, day, isToday: offset === 0, isSelected: date === q.date };
  });
}

/** Kick-off as the viewer sees it, e.g. "20:30". */
export function formatKickoff(locale: string, iso: string, timeZone: string): string {
  return formatTime(locale, iso, timeZone);
}

/** A stored time as a freshness label says it (T-1371). */
export interface FreshnessStamp {
  /** "16:15" today; "yesterday (7 Oct 2026, 16:15)"; "12 days ago (26 Sept 2026, 16:15)". */
  text: string;
  /** Calendar days before today in the viewer's zone; 0 today, negative ahead; null with no clock. */
  days: number | null;
  /** Older than the threshold the caller gave: its surface says the stale words. */
  stale: boolean;
}

/**
 * Every "last updated", "asked" and "checked" time on a live surface (rule 4,
 * T-1371): the clock reading alone only when it is today in the viewer's
 * zone, so "16:15" can never be a time twelve days ago read as this
 * afternoon. Any other day says how many days ago, with the date and time.
 * `staleAfterMs`, when given, is the surface's own threshold (D-045 for a
 * live match, D-127 for an absence answer); past it, `stale` is set and the
 * caller says its stale words beside the time. With no clock (`now`
 * undefined: a render that must stay pure) the full date and time is said,
 * which is never mistaken for today.
 */
export function freshnessStamp(
  locale: string,
  iso: string,
  timeZone: string,
  now: Date | number | undefined,
  staleAfterMs?: number,
): FreshnessStamp {
  if (now === undefined) {
    return { text: formatDateTime(locale, iso, timeZone), days: null, stale: false };
  }
  const nowMs = typeof now === 'number' ? now : now.getTime();
  const atMs = Date.parse(iso);
  const days = Math.round(
    (Date.parse(dateIn(timeZone, new Date(nowMs))) - Date.parse(dateIn(timeZone, new Date(atMs)))) /
      86_400_000,
  );
  const text =
    days === 0
      ? formatTime(locale, iso, timeZone)
      : days > 0
        ? `${formatDaysAgo(locale, days)} (${formatDateTime(locale, iso, timeZone)})`
        : formatDateTime(locale, iso, timeZone);
  const stale = staleAfterMs !== undefined && nowMs - atMs > staleAfterMs;
  return { text, days, stale };
}

/** `freshnessStamp`'s words alone, for a label with no threshold of its own. */
export function formatStamp(
  locale: string,
  iso: string,
  timeZone: string,
  now: Date | number | undefined,
): string {
  return freshnessStamp(locale, iso, timeZone, now).text;
}

/** A status cell's words, resolved for the reader's locale (T-1303). */
export type StatusKey =
  | 'status.live'
  | 'status.behind'
  | 'status.fullTime'
  | 'status.afterExtraTime'
  | 'status.penalties'
  | 'status.postponed'
  | 'status.suspended'
  | 'status.cancelled'
  | 'status.abandoned'
  | 'status.awarded'
  | 'status.interval'
  | 'status.awaitingUpdate';

const ENGLISH_STATUS: Record<StatusKey, string> = {
  'status.awaitingUpdate': 'Awaiting update',
  'status.interval': 'HT',
  'status.live': 'Live',
  'status.behind': 'Behind',
  'status.fullTime': 'FT',
  'status.afterExtraTime': 'AET',
  'status.penalties': 'Pens',
  'status.postponed': 'Postponed',
  'status.suspended': 'Suspended',
  'status.cancelled': 'Cancelled',
  'status.abandoned': 'Abandoned',
  'status.awarded': 'Awarded',
};

/**
 * The status cell: the clock while live, an abbreviation after, the time
 * before. A live match whose data is behind (T-083) shows "Behind" instead of
 * a minute that is no longer the current one, one at the half-time interval
 * "HT", where the feed's minute stands at 45 (T-1551, T-2435), and a scheduled
 * one long past its kick-off "Awaiting update" (T-1708). `words` are the reader's
 * (T-1303); a caller that has none yet gets the English.
 */
export function statusLabel(
  card: Pick<ScoreCard, 'status' | 'minute' | 'scores' | 'kickoff_at' | 'last_updated_at'> &
    Partial<Pick<ScoreCard, 'freshness' | 'live_answered_at' | 'at_half_time'>>,
  locale: string,
  timeZone: string,
  now?: number,
  words?: Record<StatusKey, Message>,
): string {
  const w = (key: StatusKey): string => words?.[key].text ?? ENGLISH_STATUS[key];
  switch (card.status) {
    case 'live':
      // Held live for hours with no answer about it (T-2022, D-491).
      if (awaitingUpdate(card)) return w('status.awaitingUpdate');
      if (now !== undefined && isBehind(card, now)) return w('status.behind');
      if (card.at_half_time === true) return w('status.interval');
      return card.minute === null ? w('status.live') : formatMinute(locale, card.minute, null);
    case 'finished':
      return card.scores.penalties !== null
        ? w('status.penalties')
        : card.scores.extra_time !== null
          ? w('status.afterExtraTime')
          : w('status.fullTime');
    case 'scheduled':
      // Kick-off long past and no word from the feed (T-1708, D-343): never
      // the kick-off time, which would read as a match still to come.
      return awaitingUpdate(card)
        ? w('status.awaitingUpdate')
        : formatKickoff(locale, card.kickoff_at, timeZone);
    case 'postponed':
      return w('status.postponed');
    case 'suspended':
      return awaitingUpdate(card) ? w('status.awaitingUpdate') : w('status.suspended');
    case 'cancelled':
      return w('status.cancelled');
    case 'abandoned':
      return w('status.abandoned');
    case 'awarded':
      return w('status.awarded');
  }
}

/**
 * A finished match's result (T-1665, D-317): the score after extra time where
 * it was played (`current`; the provider's full time is the ninety minutes),
 * else the full-time one. A shoot-out is never in it.
 */
export function resultLine<L>(scores: {
  current: L | null;
  full_time: L | null;
  extra_time: L | null;
}): L | null {
  return scores.extra_time !== null
    ? (scores.current ?? scores.full_time)
    : (scores.full_time ?? scores.current);
}

/** The goals the card shows: the result once finished, else the current one. */
export function scoreLine(
  card: Pick<ScoreCard, 'status' | 'scores'>,
): ScoreCard['scores']['current'] {
  return card.status === 'finished' ? resultLine(card.scores) : card.scores.current;
}

export function scoreLabel(card: ScoreCard, locale = 'en'): string {
  const line = scoreLine(card);
  return line === null
    ? '–'
    : `${formatNumber(locale, line.home)} – ${formatNumber(locale, line.away)}`;
}

/**
 * A block stamp's time, the shortest that is still true (T-1777, D-385): the
 * clock reading alone today in the viewer's zone, else the day and month
 * with the time ("6 Nov, 21:07"), and the year only when it is not this
 * year in the reader's own calendar. No "2 days ago" beside the date: the
 * group heading has no room for one moment said twice, and a date can never
 * be read as today (T-1371's point). With no clock the full date and time
 * is said, as `freshnessStamp` does.
 */
export function shortStamp(
  locale: string,
  iso: string,
  timeZone: string,
  now: Date | number | undefined,
): string {
  const stamp = freshnessStamp(locale, iso, timeZone, now);
  if (now === undefined || stamp.days === 0) return stamp.text;
  const year = (at: Date | number | string): string =>
    formatDate(locale, new Date(at).toISOString(), timeZone, { year: 'numeric' });
  return formatDate(locale, iso, timeZone, {
    day: 'numeric',
    month: 'short',
    ...(year(iso) === year(now) ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

/**
 * The freshness line of one block of cards (T-605). A phone has no room for
 * "Updated 20:31" on every row, so the list says it once per competition --
 * and it must stay true for every row it covers (rule 4): one time when the
 * cards agree, else the oldest and the newest, never the newest alone, which
 * would make an older row look current. A row that is behind still says so
 * on the row itself. A time on another day says so (`freshnessStamp`, T-1371).
 *
 * A block of matches still to come says "Unchanged since" its newest change
 * (T-1482, the maintainer's choice of 2026-10-23): "Updated 27 days ago"
 * over today's kick-offs read as data gone stale, when nothing about those
 * fixtures had changed. The newest change is true of every row: none changed
 * after it. Once a match in the block has started, it is "Updated" again.
 *
 * Each time is `shortStamp`'s (T-1777, D-385): "Unchanged since 6 Nov,
 * 21:07", "Updated 6 Nov, 09:07 – 7 Nov, 21:07", short enough to stand
 * beside the competition's name on a phone more often.
 */
export function blockUpdatedLabel(
  cards: readonly Pick<ScoreCard, 'last_updated_at' | 'status'>[],
  locale: string,
  timeZone: string,
  words: Record<'scores.updated' | 'scores.updatedBetween' | 'scores.unchangedSince', Message>,
  now?: Date | number,
): string | null {
  const times = cards.map((c) => Date.parse(c.last_updated_at)).filter((t) => !Number.isNaN(t));
  if (times.length === 0) return null;
  const stamp = (ms: number): string =>
    shortStamp(locale, new Date(ms).toISOString(), timeZone, now);
  if (cards.every((c) => c.status === 'scheduled')) {
    return fill(words['scores.unchangedSince'].text, { time: stamp(Math.max(...times)) });
  }
  const oldest = stamp(Math.min(...times));
  const newest = stamp(Math.max(...times));
  return oldest === newest
    ? fill(words['scores.updated'].text, { time: oldest })
    : fill(words['scores.updatedBetween'].text, { oldest, newest });
}

/**
 * The first day after an empty one that has a match, as the viewer's zone
 * names it (T-1331): the windows the page asks for next, each within the
 * API's 14-day cap, so an international break of up to four weeks still
 * points somewhere.
 */
export const NEXT_DAY_WINDOWS: readonly (readonly [number, number])[] = [
  [1, 14],
  [15, 28],
];

export function firstMatchDay(
  data: { pinned: ScoreCard[]; groups: { fixtures: ScoreCard[] }[] },
  timeZone: string,
): string | null {
  const kickoffs = [...data.pinned, ...data.groups.flatMap((g) => g.fixtures)].map(
    (card) => card.kickoff_at,
  );
  if (kickoffs.length === 0) return null;
  const first = kickoffs.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
  return dateIn(timeZone, new Date(first));
}

/** Whether a match of the list is in play (T-1778, D-385): live or suspended. */
export function anyInPlay(cards: readonly Pick<ScoreCard, 'status'>[]): boolean {
  return cards.some((card) => card.status === 'live' || card.status === 'suspended');
}

/** The words of a match stopped or held in play without an answer (T-2022, D-491). */
export type InPlayNoteKey =
  | 'scores.card.suspendedAt'
  | 'scores.card.suspendedScore'
  | 'scores.card.suspendedMinute'
  | 'scores.card.resumesAt'
  | 'scores.card.awaitingInPlay'
  | 'scores.card.awaitingInPlayNever';

/** The `{score}` of a note: home–away, isolated in the page's direction (T-1375). */
function noteScore(locale: string, score: { home: number; away: number }): string {
  const text = `${formatNumber(locale, score.home)}–${formatNumber(locale, score.away)}`;
  return `${directionOf(locale) === 'rtl' ? '⁧' : '⁦'}${text}⁩`;
}

/**
 * The line under a suspended match (T-2022, D-491): "Suspended at 25′
 * (0–0)." with what is known -- the minute where the provider gave one, the
 * score where there is one -- and, only when the stored kick-off has been
 * moved to a time still to come, "Resumes {time}." No resumption time is ever
 * guessed. `null` when held in play without an answer (the awaiting words
 * say so instead) or when there is nothing to add to "Suspended".
 */
export function suspendedNote(
  card: Pick<ScoreCard, 'status' | 'minute' | 'scores' | 'kickoff_at'> &
    Partial<Pick<ScoreCard, 'freshness'>>,
  locale: string,
  timeZone: string,
  now: number | undefined,
  words: Record<InPlayNoteKey, Message>,
): Message[] | null {
  if (card.status !== 'suspended' || awaitingUpdate(card)) return null;
  const minute = card.minute == null ? null : formatMinute(locale, card.minute, null);
  const score = card.scores.current === null ? null : noteScore(locale, card.scores.current);
  const notes: Message[] = [];
  if (minute !== null && score !== null) {
    notes.push(filled(words['scores.card.suspendedAt'], { minute, score }));
  } else if (score !== null) {
    notes.push(filled(words['scores.card.suspendedScore'], { score }));
  } else if (minute !== null) {
    notes.push(filled(words['scores.card.suspendedMinute'], { minute }));
  }
  const kickoff = Date.parse(card.kickoff_at);
  if (now !== undefined && Number.isFinite(kickoff) && kickoff > now) {
    notes.push(
      filled(words['scores.card.resumesAt'], {
        time: formatDateTime(locale, card.kickoff_at, timeZone),
      }),
    );
  }
  return notes.length === 0 ? null : notes;
}

/**
 * The line under a match held live or suspended with no answer about it for
 * hours (T-2022, D-491, the API's `awaiting_update`): when the provider last
 * answered about it, never the row's last change; `null` for any other match.
 */
export function awaitingInPlayNote(
  card: Pick<ScoreCard, 'status'> & Partial<Pick<ScoreCard, 'freshness' | 'live_answered_at'>>,
  locale: string,
  timeZone: string,
  now: number | undefined,
  words: Record<InPlayNoteKey, Message>,
): Message | null {
  if ((card.status !== 'live' && card.status !== 'suspended') || !awaitingUpdate(card)) return null;
  const at = card.live_answered_at;
  return at == null
    ? words['scores.card.awaitingInPlayNever']
    : filled(words['scores.card.awaitingInPlay'], {
        time: formatStamp(locale, at, timeZone, now),
      });
}
