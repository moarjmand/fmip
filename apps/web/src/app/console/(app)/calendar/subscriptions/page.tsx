/**
 * «خریدها و اشتراک‌ها» (T-1788, D-391): the services the project depends on and their renewals, each one put on the calendar.
 */
import type { Metadata } from 'next';
import type { ConsoleCalendarEvent, ConsoleSubscription } from '@fmip/contracts';
import { isoToDay } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleCalendar } from '@/lib/console-api';
import { ManageLink, SubscriptionStatus, bothDates, faInt } from '../../../calendar';
import { CalendarTabs } from '../../../calendar-tabs';
import { Card, PageTitle, when } from '../../../ui';

export const metadata: Metadata = { title: 'خریدها و اشتراک‌ها' };

const COLUMNS = [
  ['purpose', 'کاربرد'],
  ['plan', 'طرح'],
  ['price', 'قیمت و دورهٔ پرداخت'],
  ['started', 'شروع یا خرید'],
  ['renewal', 'تمدید یا پایان بعدی'],
  ['limits', 'محدودیت‌های طرح'],
  ['payer', 'پرداخت‌کننده و روش'],
  ['source', 'منبع تاریخ'],
] as const;

/** The renewal's calendar link: the event when there is one, a prefilled new one otherwise. */
function CalendarLink({
  subscription,
  event,
  today,
}: {
  subscription: ConsoleSubscription;
  event: ConsoleCalendarEvent | undefined;
  today: string;
}) {
  const base =
    'inline-flex min-h-touch items-center whitespace-nowrap rounded-control border px-3 text-sm font-bold';
  if (event !== undefined)
    return (
      <Link
        href={`/calendar?day=${event.date}&at=${event.date}&event=${event.id}&cal=g`}
        className={`${base} border-success text-success`}
      >
        در تقویم است
      </Link>
    );
  const day =
    subscription.renew_on !== null && subscription.renew_on >= today
      ? subscription.renew_on
      : today;
  return (
    <Link
      href={`/calendar?day=${day}&at=${day}&new=${day}&sub=${subscription.key}&cal=g`}
      className={`${base} border-strong text-fg`}
    >
      افزودن به تقویم
    </Link>
  );
}

/**
 * Purchases and subscriptions (T-1788, D-391), moved from the team board's
 * claude.ai page: every service the project depends on, paid and free,
 * soonest renewal first. Written only from the computer (`import-calendar`),
 * read here; each row puts its renewal on the calendar as a monthly reminder.
 */
export default async function ConsoleSubscriptionsPage() {
  const result = await consoleCalendar();
  if (!result.ok)
    return (
      <>
        <PageTitle>خریدها و اشتراک‌ها</PageTitle>
        <Card>
          <p className="text-sm text-danger">
            فهرست خوانده نشد. چند لحظهٔ دیگر صفحه را دوباره باز کنید.
          </p>
        </Card>
      </>
    );
  const { subscriptions, events, today } = result.data;
  const eventOf = (key: string) => events.find((e) => e.subscription_key === key);
  const urgent = subscriptions.filter((s) => s.status === 'failing');
  const paid = subscriptions.filter((s) => s.paid);
  const next = subscriptions
    .filter((s) => s.renew_on !== null && s.renew_on >= today && s.status !== 'failing')
    .sort((a, b) => (a.renew_on ?? '').localeCompare(b.renew_on ?? ''))[0];
  const updated = subscriptions.reduce(
    (latest, s) => (s.updated_at > latest ? s.updated_at : latest),
    '',
  );

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-bold">خریدها و اشتراک‌ها</h1>
        <p className="max-w-measure text-sm text-muted">
          همهٔ سرویس‌هایی که پروژه به آن‌ها وابسته است، پولی و رایگان، به ترتیب نزدیک‌ترین تمدید.
          تاریخ‌ها میلادی‌اند. «نامعلوم» یعنی فقط از داخل حساب همان سرویس دیده می‌شود. این فهرست را
          Claude از رایانهٔ نگهدارنده به‌روز می‌کند؛ هر ردیف را می‌توان به‌صورت یادآور ماهانه در
          تقویم گذاشت.
        </p>
        {updated !== '' && (
          <p className="text-xs text-caption">آخرین به‌روزرسانی فهرست: {when(updated)}</p>
        )}
      </div>
      <CalendarTabs current="subscriptions" />

      {subscriptions.length === 0 ? (
        <p className="rounded-tile border border-dashed border-strong p-6 text-center text-sm text-muted">
          هنوز سرویسی ثبت نشده است.
        </p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-2 text-sm">
            {urgent.length > 0 && (
              <li className="rounded-pill border border-danger px-3 py-1 font-bold text-danger">
                {faInt(urgent.length)} مورد فوری
              </li>
            )}
            {next !== undefined && (
              <li className="rounded-pill border border-warning px-3 py-1 text-fg">
                تمدید بعدی: <bdi dir="auto">{next.name}</bdi>،{' '}
                {bothDates('g', isoToDay(next.renew_on ?? '') ?? 0)}
              </li>
            )}
            <li className="rounded-pill border border-default px-3 py-1 text-muted">
              {faInt(paid.length)} سرویس پولی
            </li>
            <li className="rounded-pill border border-default px-3 py-1 text-muted">
              {faInt(subscriptions.length)} سرویس
            </li>
          </ul>

          {/* A line a service, the rest behind it (T-2213): the table was 2,000 px wide and hid its last columns. */}
          <ul className="grid items-start gap-3 xl:grid-cols-2">
            {subscriptions.map((s) => (
              <li
                key={s.key}
                className={`rounded-tile border bg-surface ${s.status === 'failing' ? 'border-danger' : 'border-default'}`}
              >
                <details open={s.status === 'failing'}>
                  <summary className="cursor-pointer list-none rounded-tile p-4 [&::-webkit-details-marker]:hidden">
                    <span className="flex flex-wrap items-start gap-2">
                      <h2 className="me-auto text-base font-bold" dir="auto">
                        {s.name}
                      </h2>
                      <SubscriptionStatus subscription={s} />
                    </span>
                    <span className="mt-1 line-clamp-2 text-sm text-muted" dir="auto">
                      {s.purpose || '—'}
                    </span>
                    <span className="mt-2 inline-block text-xs font-semibold text-accent">
                      جزئیات
                    </span>
                  </summary>
                  <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-1.5 border-t border-default p-4 text-sm">
                    {COLUMNS.map(([key, words]) => (
                      <div key={key} className="contents">
                        <dt className="text-xs font-bold text-muted">{words}</dt>
                        <dd className="min-w-0 break-words" dir="auto">
                          {s[key] || '—'}
                        </dd>
                      </div>
                    ))}
                    <dt className="text-xs font-bold text-muted">محل مدیریت</dt>
                    <dd className="min-w-0 break-words">
                      <ManageLink subscription={s} />
                    </dd>
                  </dl>
                  <div className="px-4 pb-4">
                    <CalendarLink subscription={s} event={eventOf(s.key)} today={today} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
