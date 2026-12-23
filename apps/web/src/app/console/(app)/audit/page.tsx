import type { Metadata } from 'next';
import type { ConsoleAuditBy, ConsoleAuditEntry } from '@fmip/contracts';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleAudit } from '@/lib/console-api';
import { Pager } from '../../pager';
import { Card, PageTitle, when } from '../../ui';
import { auditActionWords, auditReasonWords, tehranClock } from '../../words';

export const metadata: Metadata = { title: 'کارنامه‌ی کنسول' };

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const TABS: { by: ConsoleAuditBy; label: string }[] = [
  { by: 'people', label: 'آدم‌ها و عامل‌ها' },
  { by: 'automation', label: 'کارهای خودکار سرور' },
];

/**
 * Who did what in the console, newest first (rule 10, D-340). It opens on
 * what people and agents did (T-2211): the server's own jobs write about nine
 * entries in ten and buried them. A day is a heading, an entry a row.
 */
export default async function ConsoleAuditPage({ searchParams }: Search) {
  const query = await searchParams;
  const by: ConsoleAuditBy = query.by === 'automation' ? 'automation' : 'people';
  const asked =
    typeof query.page === 'string' && /^[1-9]\d{0,3}$/.test(query.page) ? Number(query.page) : 1;
  const result = await consoleAudit(by, asked);
  const href = (page: number) =>
    `/audit${by === 'people' ? '?' : '?by=automation&'}page=${page}`.replace(/[?&]page=1$/, '');
  const days = new Map<string, ConsoleAuditEntry[]>();
  for (const entry of result.ok ? result.data.entries : []) {
    const day = when(entry.at, false);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return (
    <>
      <PageTitle>کارنامه‌ی کنسول</PageTitle>
      <nav aria-label="چه کسی" className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <Link
            key={tab.by}
            href={tab.by === 'people' ? '/audit' : '/audit?by=automation'}
            aria-current={tab.by === by ? 'true' : undefined}
            className={`inline-flex min-h-touch items-center rounded-pill border px-4 text-sm ${tab.by === by ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <Card>
        {!result.ok ? (
          <p role="alert" className="text-sm text-danger">
            کارنامه اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.
          </p>
        ) : days.size === 0 ? (
          <p className="text-sm text-muted">
            {asked > 1 ? 'در این صفحه چیزی نیست.' : 'هنوز کاری ثبت نشده.'}
          </p>
        ) : (
          <div className="flex flex-col gap-5">
            {[...days].map(([day, entries]) => (
              <section key={day} aria-label={day}>
                <h2 className="pb-1 text-sm font-bold text-fg">{day}</h2>
                <ul className="flex flex-col">
                  {entries.map((entry, i) => {
                    const action = auditActionWords(entry.action);
                    return (
                      <li
                        key={`${entry.at}-${i}`}
                        className="grid grid-cols-[3rem_1fr] gap-x-3 border-t border-default py-2.5 text-sm"
                      >
                        <time dateTime={entry.at} className="text-muted tabular-nums">
                          {tehranClock(new Date(entry.at))}
                        </time>
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <p className="text-fg">
                            {action.known ? (
                              <span className="font-bold">{action.words}</span>
                            ) : (
                              <bdi dir="ltr" className="font-bold">
                                {entry.action}
                              </bdi>
                            )}
                            <span className="text-muted">
                              {' '}
                              · <bdi dir="ltr">{entry.actor}</bdi>
                            </span>
                          </p>
                          {entry.reason !== '' && (
                            <p className="break-words text-muted" dir="auto">
                              {auditReasonWords(entry.reason)}
                            </p>
                          )}
                          <p className="text-xs break-all text-caption" dir="ltr">
                            <span className="block text-end">{entry.target}</span>
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
        {result.ok && (
          <Pager
            page={asked}
            pages={result.data.more ? asked + 1 : asked}
            total={false}
            hrefOf={href}
            label="صفحه‌های کارنامه"
          />
        )}
      </Card>
    </>
  );
}
