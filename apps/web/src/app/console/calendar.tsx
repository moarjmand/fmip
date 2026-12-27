import type {
  ConsoleCalendarEvent,
  ConsoleEventBasis,
  ConsoleEventColor,
  ConsoleSubscription,
  ConsoleSubscriptionStatus,
} from '@fmip/contracts';
import {
  CONSOLE_EVENT_COLORS,
  dayIn,
  dayToIso,
  gregorianToDay,
  isoToDay,
  jalaliToDay,
  monthSpan,
  occursOn,
  weekday,
} from '@fmip/contracts/console';
import type { CSSProperties, ReactNode } from 'react';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { useT } from '#console-t';
import { CONSOLE_T, plural, type ConsoleT, type Words } from '@/lib/console-lang';

/**
 * The console's calendar (T-1788, D-391), drawn on the server: the month,
 * the week and the list, the selected day, and the words and colours they
 * share. Days are the contracts' day numbers, so the page and the reminder
 * run agree on which day an event falls on. The calendar
 * of the page's language comes first and the other beside it: Solar Hijri in
 * Persian, Gregorian in English (T-2320, D-584).
 */

export type CalendarView = 'month' | 'week' | 'agenda';

/** What the page was asked for, read from its query. */
export interface CalendarQuery {
  view: CalendarView;
  basis: ConsoleEventBasis;
  /** The day the month, week or list is drawn around. */
  at: number;
  /** The day whose events the side panel lists. */
  day: number;
}

export const MONTHS_J: readonly Words[] = [
  { fa: 'فروردین', en: 'Farvardin' },
  { fa: 'اردیبهشت', en: 'Ordibehesht' },
  { fa: 'خرداد', en: 'Khordad' },
  { fa: 'تیر', en: 'Tir' },
  { fa: 'مرداد', en: 'Mordad' },
  { fa: 'شهریور', en: 'Shahrivar' },
  { fa: 'مهر', en: 'Mehr' },
  { fa: 'آبان', en: 'Aban' },
  { fa: 'آذر', en: 'Azar' },
  { fa: 'دی', en: 'Dey' },
  { fa: 'بهمن', en: 'Bahman' },
  { fa: 'اسفند', en: 'Esfand' },
];
export const MONTHS_G: readonly Words[] = [
  { fa: 'ژانویه', en: 'January' },
  { fa: 'فوریه', en: 'February' },
  { fa: 'مارس', en: 'March' },
  { fa: 'آوریل', en: 'April' },
  { fa: 'مه', en: 'May' },
  { fa: 'ژوئن', en: 'June' },
  { fa: 'ژوئیه', en: 'July' },
  { fa: 'اوت', en: 'August' },
  { fa: 'سپتامبر', en: 'September' },
  { fa: 'اکتبر', en: 'October' },
  { fa: 'نوامبر', en: 'November' },
  { fa: 'دسامبر', en: 'December' },
];
/** Sunday first, as `weekday` counts. */
const WEEKDAYS = [
  { fa: 'یکشنبه', en: 'Sunday' },
  { fa: 'دوشنبه', en: 'Monday' },
  { fa: 'سه‌شنبه', en: 'Tuesday' },
  { fa: 'چهارشنبه', en: 'Wednesday' },
  { fa: 'پنجشنبه', en: 'Thursday' },
  { fa: 'جمعه', en: 'Friday' },
  { fa: 'شنبه', en: 'Saturday' },
];
const WEEKDAYS_SHORT = [
  { fa: 'ی', en: 'Su' },
  { fa: 'د', en: 'Mo' },
  { fa: 'س', en: 'Tu' },
  { fa: 'چ', en: 'We' },
  { fa: 'پ', en: 'Th' },
  { fa: 'ج', en: 'Fr' },
  { fa: 'ش', en: 'Sa' },
];
/** The Iranian week starts on Saturday. */
const WEEK_START = 6;
const FRIDAY = 5;

export const REPEAT_WORDS = {
  none: { fa: 'بدون تکرار', en: 'Does not repeat' },
  daily: { fa: 'هر روز', en: 'Daily' },
  weekly: { fa: 'هر هفته', en: 'Weekly' },
  monthly: { fa: 'هر ماه', en: 'Monthly' },
  yearly: { fa: 'هر سال', en: 'Yearly' },
} as const;
export const REMIND_WORDS: Record<string, Words> = {
  '': { fa: 'بدون یادآوری', en: 'No reminder' },
  '0': { fa: 'سر وقت', en: 'At the time' },
  '15': { fa: '۱۵ دقیقه پیش از آن', en: '15 minutes before' },
  '60': { fa: 'یک ساعت پیش از آن', en: '1 hour before' },
  '1440': { fa: 'یک روز پیش از آن', en: '1 day before' },
};
export const COLOR_WORDS: Record<ConsoleEventColor, Words> = {
  blue: { fa: 'آبی', en: 'Blue' },
  green: { fa: 'سبز', en: 'Green' },
  amber: { fa: 'زرد', en: 'Yellow' },
  orange: { fa: 'نارنجی', en: 'Orange' },
  pink: { fa: 'سرخابی', en: 'Pink' },
  purple: { fa: 'بنفش', en: 'Purple' },
  teal: { fa: 'سبزآبی', en: 'Teal' },
  violet: { fa: 'ارغوانی', en: 'Violet' },
};
/** The tokens' event colours (`--event-*` in `tokens.css`), mixed there into the surface and the text so they read in both themes. */
const COLOR_VALUES: Record<ConsoleEventColor, string> = {
  blue: 'var(--event-blue)',
  green: 'var(--event-green)',
  amber: 'var(--event-amber)',
  orange: 'var(--event-orange)',
  pink: 'var(--event-pink)',
  purple: 'var(--event-purple)',
  teal: 'var(--event-teal)',
  violet: 'var(--event-violet)',
};
export const SUBSCRIPTION_STATUS_WORDS: Record<ConsoleSubscriptionStatus, Words> = {
  failing: { fa: 'فوری، از کار افتاده', en: 'Urgent, not working' },
  active: { fa: 'فعال', en: 'Active' },
  limited: { fa: 'رایگان با محدودیت', en: 'Free with limits' },
  not_taken: { fa: 'گرفته نشده', en: 'Not taken' },
  unused: { fa: 'استفاده نمی‌شود', en: 'Not in use' },
  retired: { fa: 'کنار گذاشته', en: 'Retired' },
};
export const SUBSCRIPTION_STATUS_TONE: Record<ConsoleSubscriptionStatus, string> = {
  failing: 'border-danger text-danger',
  active: 'border-success text-success',
  limited: 'border-warning text-warning',
  not_taken: 'border-strong text-muted',
  unused: 'border-default text-caption',
  retired: 'border-default text-caption',
};

export const colorStyle = (color: ConsoleEventColor): CSSProperties =>
  ({ '--ev': COLOR_VALUES[color] ?? COLOR_VALUES.blue }) as CSSProperties;
const TINT = 'event-tint';
export const isColor = (value: unknown): value is ConsoleEventColor =>
  (CONSOLE_EVENT_COLORS as readonly unknown[]).includes(value);

/** The language's digits without grouping (a year is ۱۴۰۵, not ۱٬۴۰۵). */
export const wholeNumber = (n: number, t: ConsoleT = CONSOLE_T.fa): string =>
  t.n(n, { useGrouping: false });

export const monthName = (basis: ConsoleEventBasis, m: number, t: ConsoleT): string =>
  t.or((basis === 'j' ? MONTHS_J : MONTHS_G)[m - 1], '');
export const dateWords = (
  basis: ConsoleEventBasis,
  day: number,
  t: ConsoleT = CONSOLE_T.fa,
): string => {
  const p = dayIn(basis, day);
  return `${wholeNumber(p.d, t)} ${monthName(basis, p.m, t)} ${wholeNumber(p.y, t)}`;
};
export const shortDate = (
  basis: ConsoleEventBasis,
  day: number,
  t: ConsoleT = CONSOLE_T.fa,
): string => {
  const p = dayIn(basis, day);
  return `${wholeNumber(p.d, t)} ${monthName(basis, p.m, t)}`;
};
export const other = (basis: ConsoleEventBasis): ConsoleEventBasis => (basis === 'j' ? 'g' : 'j');
export const weekdayWords = (day: number, t: ConsoleT = CONSOLE_T.fa): string =>
  t.or(WEEKDAYS[weekday(day)], '');
/** Both calendars: the page's first, the other after a dot. */
export const bothDates = (
  basis: ConsoleEventBasis,
  day: number,
  t: ConsoleT = CONSOLE_T.fa,
): string => `${dateWords(basis, day, t)} · ${dateWords(other(basis), day, t)}`;

/** The first day of the month `at` is in, and that month's length. */
export function monthOf(basis: ConsoleEventBasis, at: number): { first: number; length: number } {
  const p = dayIn(basis, at);
  return monthSpan(basis, p.y, p.m);
}

/** The first day of the month before or after the one `at` is in. */
export function shiftMonth(basis: ConsoleEventBasis, at: number, by: -1 | 1): number {
  const p = dayIn(basis, at);
  let { y, m } = p;
  m += by;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return basis === 'j' ? jalaliToDay(y, m, 1) : gregorianToDay(y, m, 1);
}

export const weekStart = (day: number): number => day - ((weekday(day) - WEEK_START + 7) % 7);

/** The live events that fall on a day, the untimed first, then by time. */
export function eventsOn(
  events: readonly ConsoleCalendarEvent[],
  day: number,
): ConsoleCalendarEvent[] {
  return events
    .filter((event) => occursOn(event, day))
    .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title));
}

/** The page's query with some keys changed (`null` removes one), as a link. */
export function hrefWith(
  query: CalendarQuery,
  change: Partial<Record<'view' | 'cal' | 'at' | 'day' | 'event' | 'new' | 'sub', string | null>>,
): string {
  const params = new URLSearchParams();
  params.set('view', query.view);
  params.set('cal', query.basis);
  params.set('at', dayToIso(query.at));
  params.set('day', dayToIso(query.day));
  for (const [key, value] of Object.entries(change)) {
    if (value === null || value === undefined) params.delete(key);
    else params.set(key, value);
  }
  return `/calendar?${params.toString()}`;
}

/** Reads the page's query; anything unreadable falls back to today, the month, the language's own calendar. */
export function readQuery(
  raw: Record<string, string | string[] | undefined>,
  today: number,
  t: ConsoleT = CONSOLE_T.fa,
): CalendarQuery & { event: string | null; newOn: number | null; sub: string | null } {
  const one = (key: string): string | undefined => {
    const value = raw[key];
    return typeof value === 'string' ? value : undefined;
  };
  const view = one('view');
  const cal = one('cal');
  const day = isoToDay(one('day') ?? '') ?? today;
  const event = one('event');
  const sub = one('sub');
  return {
    view: view === 'week' || view === 'agenda' ? view : 'month',
    basis: cal === 'g' || cal === 'j' ? cal : t.lang === 'fa' ? 'j' : 'g',
    at: isoToDay(one('at') ?? '') ?? day,
    day,
    event: event !== undefined && /^[0-9a-f-]{36}$/.test(event) ? event : null,
    newOn: isoToDay(one('new') ?? ''),
    sub: sub !== undefined && /^[a-z0-9][a-z0-9-]{0,63}$/.test(sub) ? sub : null,
  };
}

// --- Small pieces ---------------------------------------------------------------

function RepeatMark() {
  return (
    <svg
      aria-hidden="true"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M17 2l4 4-4 4" />
      <path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4" />
      <path d="M21 13v2a3 3 0 0 1-3 3H3" />
    </svg>
  );
}

export function BellMark({ size = 12 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
    </svg>
  );
}

/** One event as a row: colour, time, title, and marks for repeat and reminder. */
export function EventRow({
  event,
  href,
  meta,
  compact = false,
}: {
  event: ConsoleCalendarEvent;
  href: string;
  meta?: string;
  /** Title over its time, for the week's narrow columns. */
  compact?: boolean;
}) {
  const t = useT();
  return (
    <li>
      <Link
        href={href}
        className={`flex min-h-touch rounded-control px-2 text-sm hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-focus ${
          compact
            ? 'flex-col items-start justify-center gap-0.5 border-s-4 border-[var(--ev)] py-1'
            : 'items-center gap-2.5'
        }`}
        style={colorStyle(event.color)}
      >
        {!compact && (
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px] bg-[var(--ev)]" />
        )}
        <span
          className={`min-w-0 font-bold text-fg ${compact ? 'line-clamp-2 break-words' : 'flex-1 truncate'}`}
          dir="auto"
        >
          {event.title}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted">
          {meta !== undefined && <span>{meta}</span>}
          {event.time !== null && <span>{t.digits(event.time)}</span>}
          {event.repeat !== 'none' && (
            <span title={t(REPEAT_WORDS[event.repeat])}>
              <RepeatMark />
              <span className="sr-only">{t(REPEAT_WORDS[event.repeat])}</span>
            </span>
          )}
          {event.remind_minutes !== null && (
            <span title={t('یادآوری دارد', 'Has a reminder')}>
              <BellMark />
              <span className="sr-only">{t('یادآوری دارد', 'Has a reminder')}</span>
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

// --- The month ---------------------------------------------------------------------

export function MonthGrid({
  query,
  events,
  today,
}: {
  query: CalendarQuery;
  events: readonly ConsoleCalendarEvent[];
  today: number;
}) {
  const t = useT();
  const { basis } = query;
  const { first, length } = monthOf(basis, query.at);
  const offset = (weekday(first) - WEEK_START + 7) % 7;
  const start = first - offset;
  const rows = Math.ceil((offset + length) / 7);
  const second = other(basis);
  const heads = Array.from({ length: 7 }, (_, i) => (WEEK_START + i) % 7);
  return (
    <div className="grid grid-cols-7 gap-1 sm:gap-1.5" data-testid="month">
      <div aria-hidden="true" className="contents">
        {heads.map((w) => (
          <div key={w} className="truncate pb-1 text-center text-xs font-bold text-muted">
            <span className="hidden sm:inline">{t.or(WEEKDAYS[w], '')}</span>
            <span className="sm:hidden">{t.or(WEEKDAYS_SHORT[w], '')}</span>
          </div>
        ))}
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="contents">
          {Array.from({ length: 7 }, (_, col) => {
            const day = start + row * 7 + col;
            const p = dayIn(basis, day);
            const q = dayIn(second, day);
            const outside = day < first || day >= first + length;
            const on = eventsOn(events, day);
            const selected = day === query.day;
            const isToday = day === today;
            return (
              <Link
                key={day}
                aria-current={isToday ? 'date' : undefined}
                aria-label={`${weekdayWords(day, t)} ${bothDates(basis, day, t)}${selected ? t('، روز انتخاب‌شده', ', selected day') : ''}${on.length > 0 ? t(`، ${wholeNumber(on.length, t)} رویداد`, `, ${plural(on.length, 'event')}`) : ''}`}
                href={hrefWith(query, { day: dayToIso(day), event: null, new: null })}
                className={`flex min-h-14 min-w-0 flex-col gap-1 rounded-tile border p-1 text-start sm:min-h-24 sm:p-1.5 focus-visible:outline-2 focus-visible:outline-focus ${
                  selected
                    ? 'border-brand bg-selected'
                    : outside
                      ? 'border-default bg-canvas hover:border-strong'
                      : 'border-default bg-surface hover:border-strong'
                }`}
              >
                <span className="flex min-w-0 flex-col items-start gap-0 sm:flex-row sm:items-center sm:justify-between sm:gap-1">
                  <b
                    className={`inline-grid size-6 place-items-center rounded-pill text-sm tabular-nums sm:size-7 sm:text-base ${
                      isToday
                        ? 'bg-brand text-on-brand'
                        : weekday(day) === FRIDAY
                          ? 'text-danger'
                          : 'text-fg'
                    }`}
                  >
                    {wholeNumber(p.d, t)}
                  </b>
                  <small className="truncate text-xs text-caption">
                    {wholeNumber(q.d, t)}
                    {(q.d === 1 || day === start) && (
                      <span className="hidden sm:inline"> {monthName(second, q.m, t)}</span>
                    )}
                  </small>
                </span>
                <span className="hidden flex-col gap-0.5 sm:flex">
                  {on.slice(0, 3).map((event) => (
                    <span
                      key={event.id}
                      dir="auto"
                      title={
                        event.time !== null ? `${t.digits(event.time)} ${event.title}` : event.title
                      }
                      className={`line-clamp-2 break-words rounded-[6px] px-1.5 py-0.5 text-xs font-bold leading-4 ${TINT}`}
                      style={colorStyle(event.color)}
                    >
                      {event.title}
                    </span>
                  ))}
                  {on.length > 3 && (
                    <span className="px-1 text-xs text-muted">
                      +{wholeNumber(on.length - 3, t)}
                    </span>
                  )}
                </span>
                {on.length > 0 && (
                  <span aria-hidden="true" className="flex flex-wrap gap-0.5 sm:hidden">
                    {on.slice(0, 4).map((event) => (
                      <i
                        key={event.id}
                        className="size-1.5 rounded-pill bg-[var(--ev)]"
                        style={colorStyle(event.color)}
                      />
                    ))}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// --- The week -----------------------------------------------------------------------

export function WeekColumns({
  query,
  events,
  today,
}: {
  query: CalendarQuery;
  events: readonly ConsoleCalendarEvent[];
  today: number;
}) {
  const t = useT();
  const start = weekStart(query.at);
  return (
    <ol className="grid gap-2 md:grid-cols-7" data-testid="week">
      {Array.from({ length: 7 }, (_, i) => {
        const day = start + i;
        const on = eventsOn(events, day);
        const isToday = day === today;
        return (
          <li
            key={day}
            className={`flex min-w-0 flex-col gap-1 rounded-tile border p-2 ${
              isToday ? 'border-brand' : 'border-default'
            } bg-surface`}
          >
            <Link
              href={hrefWith(query, { day: dayToIso(day), event: null, new: null })}
              className="flex items-baseline justify-between gap-2 rounded-control px-1 hover:bg-surface-raised"
            >
              <span
                className={`text-sm font-bold ${weekday(day) === FRIDAY ? 'text-danger' : 'text-fg'}`}
              >
                {weekdayWords(day, t)}
              </span>
              <span className="text-xs text-muted">{shortDate(query.basis, day, t)}</span>
            </Link>
            {on.length === 0 ? (
              <p className="px-1 text-xs text-caption">{t('چیزی نیست', 'Nothing')}</p>
            ) : (
              <ul className="flex flex-col">
                {on.map((event) => (
                  <EventRow
                    key={event.id}
                    compact
                    event={event}
                    href={hrefWith(query, { day: dayToIso(day), event: event.id, new: null })}
                  />
                ))}
              </ul>
            )}
            <Link
              href={hrefWith(query, { day: dayToIso(day), new: dayToIso(day), event: null })}
              className="mt-auto inline-flex min-h-touch items-center rounded-control px-1 text-xs text-muted hover:text-fg"
            >
              {t('+ رویداد', '+ Event')}
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

// --- The list -------------------------------------------------------------------------

export const AGENDA_DAYS = 30;

export function Agenda({
  query,
  events,
  today,
}: {
  query: CalendarQuery;
  events: readonly ConsoleCalendarEvent[];
  today: number;
}) {
  const t = useT();
  const days = Array.from({ length: AGENDA_DAYS }, (_, i) => query.at + i)
    .map((day) => ({ day, on: eventsOn(events, day) }))
    .filter((d) => d.on.length > 0);
  if (days.length === 0)
    return (
      <p
        className="rounded-tile border border-dashed border-strong p-6 text-center text-sm text-muted"
        data-testid="agenda"
      >
        {t(
          <>
            در {wholeNumber(AGENDA_DAYS, t)} روز از {dateWords(query.basis, query.at, t)} چیزی ثبت
            نشده است.
          </>,
          <>
            Nothing recorded in the {plural(AGENDA_DAYS, 'day')} from{' '}
            {dateWords(query.basis, query.at, t)}.
          </>,
        )}
      </p>
    );
  return (
    <ol className="flex flex-col gap-3" data-testid="agenda">
      {days.map(({ day, on }) => (
        <li key={day} className="rounded-tile border border-default bg-surface p-3">
          <h3 className="mb-1 flex flex-wrap items-baseline gap-x-2 text-sm font-bold">
            <span
              className={
                day === today ? 'text-accent' : weekday(day) === FRIDAY ? 'text-danger' : 'text-fg'
              }
            >
              {weekdayWords(day, t)} {dateWords(query.basis, day, t)}
              {day === today && t(' · امروز', ' · Today')}
            </span>
            <span className="text-xs font-normal text-caption">
              {dateWords(other(query.basis), day, t)}
            </span>
          </h3>
          <ul className="flex flex-col">
            {on.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                href={hrefWith(query, { day: dayToIso(day), event: event.id, new: null })}
              />
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

// --- The subscriptions -------------------------------------------------------------------

export function SubscriptionStatus({ subscription }: { subscription: ConsoleSubscription }) {
  const t = useT();
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span
        className={`inline-flex items-center whitespace-nowrap rounded-pill border px-2 py-0.5 text-xs font-bold ${
          SUBSCRIPTION_STATUS_TONE[subscription.status]
        }`}
      >
        {t(SUBSCRIPTION_STATUS_WORDS[subscription.status])}
      </span>
      {subscription.status_note !== '' && (
        <span className="text-xs text-muted" dir="auto">
          {subscription.status_note}
        </span>
      )}
    </span>
  );
}

export function ManageLink({ subscription }: { subscription: ConsoleSubscription }): ReactNode {
  if (subscription.manage_url === null)
    return <span dir="auto">{subscription.manage_label || '—'}</span>;
  return (
    <span className="flex flex-col gap-0.5">
      <a
        href={subscription.manage_url}
        target="_blank"
        rel="noopener noreferrer"
        dir="ltr"
        className="text-accent underline-offset-2 hover:underline"
      >
        {subscription.manage_label || subscription.manage_url.replace(/^https:\/\//, '')}
      </a>
      {subscription.manage_note !== '' && (
        <span className="text-xs text-muted" dir="auto">
          {subscription.manage_note}
        </span>
      )}
    </span>
  );
}

/** A renewal reminder's draft for a subscription: monthly by the Gregorian calendar, a day before at 09:00. */
export function renewalDraft(
  subscription: ConsoleSubscription,
  t: ConsoleT = CONSOLE_T.fa,
): {
  title: string;
  note: string;
  color: ConsoleEventColor;
} {
  const lines = [
    subscription.plan !== '' ? t(`طرح: ${subscription.plan}`, `Plan: ${subscription.plan}`) : '',
    subscription.price !== ''
      ? t(`قیمت: ${subscription.price}`, `Price: ${subscription.price}`)
      : '',
    subscription.renewal !== ''
      ? t(`تمدید: ${subscription.renewal}`, `Renewal: ${subscription.renewal}`)
      : '',
    subscription.manage_url !== null
      ? t(`مدیریت: ${subscription.manage_url}`, `Manage: ${subscription.manage_url}`)
      : '',
    subscription.renew_on === null
      ? t(
          'تاریخ را با داشبورد سرویس تطبیق دهید.',
          'Check the date against the service’s dashboard.',
        )
      : '',
  ].filter((line) => line !== '');
  return {
    title: t(`تمدید ${subscription.name}`, `Renew ${subscription.name}`),
    note: lines.join('\n'),
    color: subscription.status === 'failing' ? 'pink' : 'orange',
  };
}
