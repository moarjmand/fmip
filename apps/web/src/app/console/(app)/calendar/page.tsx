import type { Metadata } from 'next';
import type { ConsoleCalendarEvent } from '@fmip/contracts';
import { dayIn, dayToIso, isoToDay, weekday } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleCalendar, consoleCalendarPush } from '@/lib/console-api';
import { consoleBase } from '@/lib/console-base';
import {
  AGENDA_DAYS,
  Agenda,
  BellMark,
  type CalendarQuery,
  EventRow,
  MonthGrid,
  WeekColumns,
  dateWords,
  eventsOn,
  monthName,
  hrefWith,
  monthOf,
  other,
  readQuery,
  renewalDraft,
  shiftMonth,
  shortDate,
  weekStart,
  weekdayWords,
  wholeNumber,
} from '../../calendar';
import { EventEditor, type EventDraft, blankDraft } from '../../calendar-editor';
import { CalendarPush } from '../../calendar-push';
import { CalendarTabs } from '../../calendar-tabs';
import { Card, PageTitle } from '../../ui';
import { plural, type ConsoleT } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import { written } from '../../markdown';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('تقویم و یادآورها', 'Calendar and reminders') };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const UPCOMING_DAYS = 14;

const seg = (on: boolean) =>
  `inline-flex min-h-touch items-center rounded-pill px-3 text-sm font-bold ${
    on ? 'bg-fg text-canvas' : 'text-muted hover:text-fg'
  }`;

/** The heading over the month, the week or the list, with the other calendar under it. */
function heading(query: CalendarQuery, t: ConsoleT): { title: string; sub: string } {
  const { basis } = query;
  if (query.view === 'week') {
    const start = weekStart(query.at);
    return {
      title: t(
        `هفتهٔ ${shortDate(basis, start, t)} تا ${shortDate(basis, start + 6, t)}`,
        `Week of ${shortDate(basis, start, t)} to ${shortDate(basis, start + 6, t)}`,
      ),
      sub: t(
        `${shortDate(other(basis), start, t)} تا ${dateWords(other(basis), start + 6, t)}`,
        `${shortDate(other(basis), start, t)} to ${dateWords(other(basis), start + 6, t)}`,
      ),
    };
  }
  if (query.view === 'agenda')
    return {
      title: t(
        `${wholeNumber(AGENDA_DAYS, t)} روز از ${dateWords(basis, query.at, t)}`,
        `${plural(AGENDA_DAYS, 'day')} from ${dateWords(basis, query.at, t)}`,
      ),
      sub: dateWords(other(basis), query.at, t),
    };
  const { first, length } = monthOf(basis, query.at);
  const p = dayIn(basis, first);
  const a = dayIn(other(basis), first);
  const z = dayIn(other(basis), first + length - 1);
  const otherName = (m: number) => monthName(other(basis), m, t);
  return {
    title: `${monthName(basis, p.m, t)} ${wholeNumber(p.y, t)}`,
    sub:
      a.m === z.m
        ? `${otherName(a.m)} ${wholeNumber(a.y, t)}`
        : `${otherName(a.m)}${a.y !== z.y ? ` ${wholeNumber(a.y, t)}` : ''} – ${otherName(z.m)} ${wholeNumber(z.y, t)}`,
  };
}

/**
 * The console's calendar and reminders (T-1788, D-391), moved from the team
 * board's claude.ai page: the month, the week or a 30-day list in the Solar
 * Hijri or the Gregorian calendar; the selected day and its events; an
 * event's form in the side panel; the next two weeks; and the reminders —
 * switched on per browser, sent by the server, the last ones listed with
 * how many browsers took them. Server-rendered; the forms are server actions.
 */
export default async function ConsoleCalendarPage({ searchParams }: Props) {
  const t = await consoleT();
  const raw = await searchParams;
  const [result, push, base] = await Promise.all([
    consoleCalendar(),
    consoleCalendarPush(),
    consoleBase(),
  ]);
  if (!result.ok)
    return (
      <>
        <PageTitle>{t('تقویم و یادآورها', 'Calendar and reminders')}</PageTitle>
        <Card>
          <p className="text-sm text-danger">
            {t(
              'تقویم خوانده نشد. چند لحظهٔ دیگر صفحه را دوباره باز کنید.',
              'The calendar could not be read. Open the page again in a few moments.',
            )}
          </p>
        </Card>
      </>
    );
  const data = result.data;
  const today = isoToDay(data.today) ?? 0;
  const query = readQuery(raw, today, t);
  const events = data.events;
  const { title, sub } = heading(query, t);

  // The editor: an event to change, or a new one (from a day, or from a subscription's renewal).
  let draft: EventDraft | null = null;
  let missing = false;
  let subscriptionName: string | null = null;
  if (query.event !== null) {
    const found = events.find((e) => e.id === query.event);
    if (found === undefined) missing = true;
    else draft = { ...found };
  } else if (query.newOn !== null) {
    draft = blankDraft(dayToIso(query.newOn), query.basis);
    const subscription = data.subscriptions.find((s) => s.key === query.sub);
    if (subscription !== undefined) {
      draft = {
        ...draft,
        ...renewalDraft(subscription, t),
        time: '09:00',
        repeat: 'monthly',
        basis: 'g',
        remind_minutes: 1440,
        subscription_key: subscription.key,
      };
    }
  }
  if (draft?.subscription_key)
    subscriptionName =
      data.subscriptions.find((s) => s.key === draft?.subscription_key)?.name ?? null;
  const editing = draft !== null || missing;
  const closeHref = hrefWith(query, { event: null, new: null, sub: null });
  const back = closeHref.slice(closeHref.indexOf('?'));

  const step =
    query.view === 'month'
      ? { prev: shiftMonth(query.basis, query.at, -1), next: shiftMonth(query.basis, query.at, 1) }
      : query.view === 'week'
        ? { prev: query.at - 7, next: query.at + 7 }
        : { prev: query.at - AGENDA_DAYS, next: query.at + AGENDA_DAYS };
  const nav = (at: number) =>
    hrefWith(query, { at: dayToIso(at), event: null, new: null, sub: null });

  const selected = eventsOn(events, query.day);
  const upcoming: { day: number; event: ConsoleCalendarEvent }[] = [];
  for (let day = today; day < today + UPCOMING_DAYS; day += 1)
    for (const event of eventsOn(events, day)) upcoming.push({ day, event });

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-bold">{t('تقویم و یادآورها', 'Calendar and reminders')}</h1>
        <p className="max-w-measure text-sm text-muted">
          {t(
            'تقویم مشترک تیم: یادداشت‌ها، جلسه‌ها و تمدیدها، با تکرار و یادآوری. یادآور هر رویداد سر وقتش به مرورگرهایی که یادآور را روشن کرده‌اند فرستاده می‌شود. همهٔ ساعت‌ها به وقت تهران است.',
            'The team’s shared calendar: notes, meetings and renewals, with repeats and reminders. Each event’s reminder is sent on time to the browsers that have reminders turned on. All times are Tehran time.',
          )}
        </p>
      </div>
      <CalendarTabs current="calendar" />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="calendar-title" className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="me-auto flex min-w-0 flex-col">
              <h2 id="calendar-title" className="text-lg font-bold leading-snug">
                {title}
              </h2>
              <span className="text-xs text-muted">{sub}</span>
            </div>
            <nav
              aria-label={t('نمای تقویم', 'Calendar view')}
              className="inline-flex rounded-pill border border-default bg-surface p-0.5"
            >
              {(
                [
                  ['month', t('ماه', 'Month')],
                  ['week', t('هفته', 'Week')],
                  ['agenda', t('فهرست', 'List')],
                ] as const
              ).map(([view, words]) => (
                <Link
                  key={view}
                  href={hrefWith(query, { view })}
                  aria-current={query.view === view ? 'page' : undefined}
                  className={seg(query.view === view)}
                >
                  {words}
                </Link>
              ))}
            </nav>
            <nav
              aria-label={t('گاه‌شماری', 'Calendar system')}
              className="inline-flex rounded-pill border border-default bg-surface p-0.5"
            >
              <Link
                href={hrefWith(query, { cal: 'j' })}
                aria-current={query.basis === 'j' ? 'page' : undefined}
                className={seg(query.basis === 'j')}
              >
                {t('شمسی', 'Solar Hijri')}
              </Link>
              <Link
                href={hrefWith(query, { cal: 'g' })}
                aria-current={query.basis === 'g' ? 'page' : undefined}
                className={seg(query.basis === 'g')}
              >
                {t('میلادی', 'Gregorian')}
              </Link>
            </nav>
            <div className="flex items-center gap-1">
              <Link
                href={nav(step.prev)}
                className="inline-grid size-11 place-items-center rounded-control text-muted hover:bg-surface-raised hover:text-fg"
                aria-label={t('پیشین', 'Previous')}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="ltr:-scale-x-100"
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
              </Link>
              <Link
                href={hrefWith(query, {
                  at: dayToIso(today),
                  day: dayToIso(today),
                  event: null,
                  new: null,
                  sub: null,
                })}
                className="inline-flex min-h-touch items-center rounded-control border border-strong px-3 text-sm font-bold text-fg"
              >
                {t('امروز', 'Today')}
              </Link>
              <Link
                href={nav(step.next)}
                className="inline-grid size-11 place-items-center rounded-control text-muted hover:bg-surface-raised hover:text-fg"
                aria-label={t('بعدی', 'Next')}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="rtl:-scale-x-100"
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
              </Link>
            </div>
            <Link
              href={hrefWith(query, { new: dayToIso(query.day), event: null, sub: null })}
              className="inline-flex min-h-touch items-center gap-1 rounded-control bg-brand px-4 text-sm font-bold text-on-brand"
            >
              {t('+ رویداد تازه', '+ New event')}
            </Link>
          </div>

          {query.view === 'month' && <MonthGrid query={query} events={events} today={today} />}
          {query.view === 'week' && <WeekColumns query={query} events={events} today={today} />}
          {query.view === 'agenda' && <Agenda query={query} events={events} today={today} />}
        </section>

        <aside
          aria-label={t('روز و یادآورها', 'Day and reminders')}
          className={`flex min-w-0 flex-col gap-4 ${editing ? 'order-first lg:order-none' : ''}`}
        >
          {missing && (
            <Card title={t('این رویداد دیگر نیست', 'This event no longer exists')}>
              <p className="text-sm text-muted">
                {t('شاید هم‌تیمی آن را حذف کرده باشد.', 'Your teammate may have deleted it.')}
              </p>
              <Link
                href={closeHref}
                className="mt-2 inline-flex min-h-touch items-center text-sm text-accent"
              >
                {t('بازگشت به تقویم', 'Back to the calendar')}
              </Link>
            </Card>
          )}
          {draft !== null && (
            <EventEditor
              draft={draft}
              basis={query.basis}
              back={back}
              closeHref={closeHref}
              subscriptionName={subscriptionName}
            />
          )}

          <section
            aria-labelledby="day-title"
            className="rounded-card border border-default bg-surface p-4"
          >
            <div className="mb-2 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2
                  id="day-title"
                  className={`text-base font-bold ${weekday(query.day) === 5 ? 'text-danger' : ''}`}
                >
                  {weekdayWords(query.day, t)} {dateWords(query.basis, query.day, t)}
                  {query.day === today && (
                    <span className="ms-2 text-xs font-normal text-accent">
                      {t('امروز', 'Today')}
                    </span>
                  )}
                </h2>
                <p className="text-xs text-muted">{dateWords(other(query.basis), query.day, t)}</p>
              </div>
              <Link
                href={hrefWith(query, { new: dayToIso(query.day), event: null, sub: null })}
                className="inline-flex min-h-touch shrink-0 items-center rounded-control border border-strong px-3 text-sm font-bold text-fg"
              >
                {t('+ رویداد', '+ Event')}
              </Link>
            </div>
            {selected.length === 0 ? (
              <p className="py-2 text-sm text-muted">
                {t('برای این روز چیزی ثبت نشده است.', 'Nothing is recorded for this day.')}
              </p>
            ) : (
              <ul className="flex flex-col">
                {selected.map((event) => (
                  <EventRow
                    key={event.id}
                    event={event}
                    href={hrefWith(query, { event: event.id, new: null, sub: null })}
                  />
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="upcoming-title"
            className="rounded-card border border-default bg-surface p-4"
          >
            <h2 id="upcoming-title" className="mb-2 flex items-center gap-2 text-base font-bold">
              {t(
                <>
                  <BellMark size={16} />
                  {wholeNumber(UPCOMING_DAYS, t)} روز آینده
                  <span className="rounded-pill bg-surface-raised px-2 text-xs font-normal text-muted">
                    {wholeNumber(upcoming.length, t)}
                  </span>
                </>,
                <>
                  <BellMark size={16} /> Next {plural(UPCOMING_DAYS, 'day')}{' '}
                  <span className="rounded-pill bg-surface-raised px-2 text-xs font-normal text-muted">
                    {' '}
                    {wholeNumber(upcoming.length, t)}{' '}
                  </span>
                </>,
              )}
            </h2>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted">
                {t('در دو هفتهٔ آینده چیزی نیست.', 'Nothing in the next two weeks.')}
              </p>
            ) : (
              <ul className="flex flex-col">
                {upcoming.slice(0, 12).map(({ day, event }) => (
                  <EventRow
                    key={`${event.id}-${day}`}
                    event={event}
                    meta={day === today ? t('امروز', 'Today') : shortDate(query.basis, day, t)}
                    href={hrefWith(query, {
                      day: dayToIso(day),
                      at: dayToIso(day),
                      event: event.id,
                      new: null,
                      sub: null,
                    })}
                  />
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="reminders-title"
            className="rounded-card border border-default bg-surface p-4"
          >
            <h2 id="reminders-title" className="mb-2 text-base font-bold">
              {t('یادآور روی این مرورگر', 'Reminders on this browser')}
            </h2>
            <CalendarPush
              configured={push.ok && push.data.state === 'configured'}
              publicKey={push.ok ? push.data.public_key : null}
              devices={push.ok ? push.data.devices : 0}
              workerUrl={`${base}/reminders-worker`}
              scope={`${base}/`}
            />
            <h3 className="mt-4 mb-1 text-sm font-bold">
              {t('آخرین یادآورهای فرستاده', 'Latest reminders sent')}
            </h3>
            {data.recent_reminders.length === 0 ? (
              <p className="text-sm text-muted">
                {t('هنوز یادآوری فرستاده نشده است.', 'No reminder has been sent yet.')}
              </p>
            ) : (
              <ul className="flex flex-col text-sm [&>li+li]:border-t [&>li+li]:border-default">
                {data.recent_reminders.map((r) => (
                  <li key={`${r.event_id}-${r.occurs_on}`} className="flex flex-col py-1.5">
                    <span className="truncate font-bold" {...written(r.title)}>
                      {r.title}
                    </span>
                    <span className="text-xs text-muted">
                      {t(
                        <>
                          برای {shortDate(query.basis, isoToDay(r.occurs_on) ?? today, t)} ·{' '}
                          {t.when(r.sent_at)} ·{' '}
                        </>,
                        <>
                          For {shortDate(query.basis, isoToDay(r.occurs_on) ?? today, t)} ·{' '}
                          {t.when(r.sent_at)} ·{' '}
                        </>,
                      )}
                      {r.devices === 0
                        ? t('هیچ مرورگری روشن نبود', 'No browser had reminders on')
                        : t(
                            `به ${wholeNumber(r.delivered, t)} از ${wholeNumber(r.devices, t)} مرورگر رسید`,
                            `Reached ${wholeNumber(r.delivered, t)} of ${plural(r.devices, 'browser')}`,
                          )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
