import type { Metadata } from 'next';
import { type ConsoleRequestStatus } from '@fmip/contracts';
import { CONSOLE_REQUEST_STATUSES } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleCalendarPush, consoleRequests } from '@/lib/console-api';
import { consoleBase } from '@/lib/console-base';
import { RequestAlerts } from '../../request-alerts';
import { NewRequestForm } from '../../request-images';
import { REQUEST_STATUS_WORDS, RequestCard } from '../../requests';
import { Card } from '../../ui';
import type { ConsoleT } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('درخواست‌های هم‌تیمی', 'Teammate requests') };
}

type Props = { searchParams: Promise<{ status?: string | string[]; by?: string | string[] }> };

/** The tabs: all, then each status in its order. */
const TABS: readonly (ConsoleRequestStatus | 'all')[] = ['all', ...CONSOLE_REQUEST_STATUSES];
const tabWords = (tab: ConsoleRequestStatus | 'all', t: ConsoleT): string =>
  tab === 'all' ? t('همه', 'All') : t(REQUEST_STATUS_WORDS[tab]);

/**
 * Teammate requests (T-1728, D-354): what the teammate asks for, written down
 * by the maintainer; Claude's result in front of each one; a question for the
 * teammate with its answers. Server-rendered; the forms are server actions.
 * T-1731 (D-357): pictures on a request, added in the new-request form and on
 * any open card, shown as thumbnails with a lightbox (`request-images.tsx`).
 */
export default async function ConsoleRequestsPage({ searchParams }: Props) {
  const t = await consoleT();
  const params = await searchParams;
  const raw = params.status;
  const status = (CONSOLE_REQUEST_STATUSES as readonly unknown[]).includes(raw)
    ? (raw as ConsoleRequestStatus)
    : undefined;
  // T-1831 (D-424): one filer's requests, by the console username.
  const rawBy = Array.isArray(params.by) ? params.by[0] : params.by;
  const by = rawBy !== undefined && /^[a-z0-9][a-z0-9_.-]{2,31}$/.test(rawBy) ? rawBy : undefined;
  const [result, base, push] = await Promise.all([
    consoleRequests(status, by),
    consoleBase(),
    consoleCalendarPush(),
  ]);
  const list = result.ok ? result.data : null;
  const current = status ?? 'all';
  const href = (next: { status?: ConsoleRequestStatus; by?: string }) => {
    const query = new URLSearchParams();
    if (next.status !== undefined) query.set('status', next.status);
    if (next.by !== undefined) query.set('by', next.by);
    const q = query.toString();
    return `/requests${q === '' ? '' : `?${q}`}`;
  };
  const filers = list?.filers ?? [];
  const filerName = filers.find((f) => f.username === by)?.display_name ?? by;

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-bold">{t('درخواست‌های هم‌تیمی', 'Teammate requests')}</h1>
        <p className="max-w-measure text-sm text-muted">
          {t(
            'کارهایی که هم‌تیمی می‌خواهد اینجا ثبت می‌شود. Claude فقط وقتی نگهدارنده در گفتگو بگوید روی درخواستی کار می‌کند و نتیجه را در کادر روبه‌روی آن می‌نویسد. «اجرا شود» درخواست را در صف اجرا می‌گذارد تا با گفتهٔ نگهدارنده اجرا شود.',
            'What the teammate wants done is recorded here. Claude works on a request only when the maintainer says so in chat, and writes the result in the box facing it. “Run it” puts the request in the run queue, to be run on the maintainer’s word.',
          )}
        </p>
      </div>

      <Card>
        <RequestAlerts
          configured={push.ok && push.data.state === 'configured'}
          publicKey={push.ok ? push.data.public_key : null}
          wanted={push.ok && push.data.request_alerts === true}
          workerUrl={`${base}/reminders-worker`}
          scope={`${base}/`}
        />
      </Card>

      {/* Written now and then, read every day: the form waits behind its button (T-2212). */}
      <details className="group rounded-card border border-default bg-surface">
        <summary className="flex min-h-touch cursor-pointer items-center gap-2 rounded-card px-4 text-sm font-bold text-accent md:px-5">
          {t('درخواست تازه', 'New request')}
        </summary>
        <div className="border-t border-default p-4 md:p-5">
          <NewRequestForm base={base} />
        </div>
      </details>

      <nav
        aria-label={t('وضعیت درخواست‌ها', 'Request status')}
        className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]"
      >
        <ul className="flex gap-1.5">
          {TABS.map((tab) => {
            const count =
              list === null ? null : tab === 'all' ? list.counts.all : list.counts.by_status[tab];
            const active = tab === current;
            return (
              <li key={tab}>
                <Link
                  href={href({ status: tab === 'all' ? undefined : tab, by })}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex min-h-touch items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
                    active
                      ? 'border-brand bg-brand font-bold text-on-brand'
                      : 'border-default bg-surface text-muted hover:text-fg'
                  }`}
                >
                  {tabWords(tab, t)}
                  {count !== null && (
                    <span
                      className={`rounded-pill px-1.5 text-xs ${
                        active ? 'bg-surface text-fg' : 'bg-surface-raised text-muted'
                      }`}
                    >
                      {t.n(count)}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {filers.length > 0 && (
        <nav
          aria-label={t('ثبت‌کننده', 'Filed by')}
          className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]"
        >
          <ul className="flex items-center gap-1.5">
            <li className="whitespace-nowrap text-xs text-muted">{t('ثبت‌کننده:', 'Filed by:')}</li>
            {[{ username: undefined, display_name: t('همه', 'All'), count: null }, ...filers].map(
              (f) => {
                const active = f.username === by;
                return (
                  <li key={f.username ?? 'all'}>
                    <Link
                      href={href({ status, by: f.username })}
                      aria-current={active ? 'page' : undefined}
                      className={`inline-flex min-h-touch items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
                        active
                          ? 'border-accent bg-surface-raised font-bold text-fg'
                          : 'border-default bg-surface text-muted hover:text-fg'
                      }`}
                      data-testid="filer-filter"
                    >
                      <span dir="auto">{f.display_name}</span>
                      {f.count !== null && <span className="text-xs">{t.n(f.count)}</span>}
                    </Link>
                  </li>
                );
              },
            )}
          </ul>
        </nav>
      )}

      {list === null ? (
        <p className="text-sm text-danger" role="alert">
          {t(
            'درخواست‌ها خوانده نشد. کمی بعد دوباره امتحان کنید.',
            'The requests could not be read. Try again shortly.',
          )}
        </p>
      ) : list.requests.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">
            {by !== undefined
              ? t(
                  `درخواستی از «${filerName}»${current === 'all' ? '' : ` با وضعیت «${tabWords(current, t)}»`} نیست.`,
                  `No request from “${filerName}”${current === 'all' ? '' : ` with status “${tabWords(current, t)}”`}.`,
                )
              : current === 'all'
                ? t(
                    'هنوز درخواستی ثبت نشده. اولین را از فرم بالا اضافه کنید.',
                    'No request has been recorded yet. Add the first one with the form above.',
                  )
                : t(
                    `درخواستی با وضعیت «${tabWords(current, t)}» نیست.`,
                    `No request with status “${tabWords(current, t)}”.`,
                  )}
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {list.requests.map((request) => (
            <RequestCard key={request.id} request={request} base={base} />
          ))}
        </div>
      )}
    </>
  );
}
