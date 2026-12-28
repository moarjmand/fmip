import type { Metadata } from 'next';
import type { ConsoleAuditBy, ConsoleAuditEntry } from '@fmip/contracts';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleAudit } from '@/lib/console-api';
import { Pager } from '../../pager';
import { Card, PageTitle } from '../../ui';
import { auditActionWords, auditReasonWords } from '../../words';
import type { Words } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import { written } from '../../markdown';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('کارنامه‌ی کنسول', 'Console log') };
}

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const TABS: { by: ConsoleAuditBy; label: Words }[] = [
  { by: 'people', label: { fa: 'آدم‌ها و عامل‌ها', en: 'People and agents' } },
  { by: 'automation', label: { fa: 'کارهای خودکار سرور', en: 'The server’s automatic work' } },
];

/**
 * Who did what in the console, newest first (rule 10, D-340). It opens on
 * what people and agents did (T-2211): the server's own jobs write about nine
 * entries in ten and buried them. A day is a heading, an entry a row.
 */
export default async function ConsoleAuditPage({ searchParams }: Search) {
  const t = await consoleT();
  const query = await searchParams;
  const by: ConsoleAuditBy = query.by === 'automation' ? 'automation' : 'people';
  const asked =
    typeof query.page === 'string' && /^[1-9]\d{0,3}$/.test(query.page) ? Number(query.page) : 1;
  const result = await consoleAudit(by, asked);
  const href = (page: number) =>
    `/audit${by === 'people' ? '?' : '?by=automation&'}page=${page}`.replace(/[?&]page=1$/, '');
  const days = new Map<string, ConsoleAuditEntry[]>();
  for (const entry of result.ok ? result.data.entries : []) {
    const day = t.when(entry.at, false);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return (
    <>
      <PageTitle>{t('کارنامه‌ی کنسول', 'Console log')}</PageTitle>
      <nav aria-label={t('چه کسی', 'Whose')} className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <Link
            key={tab.by}
            href={tab.by === 'people' ? '/audit' : '/audit?by=automation'}
            aria-current={tab.by === by ? 'true' : undefined}
            className={`inline-flex min-h-touch items-center rounded-pill border px-4 text-sm ${tab.by === by ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
          >
            {t(tab.label)}
          </Link>
        ))}
      </nav>
      <Card>
        {!result.ok ? (
          <p role="alert" className="text-sm text-danger">
            {t(
              'کارنامه اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.',
              'The log cannot be read now; open the page again in a little while.',
            )}
          </p>
        ) : days.size === 0 ? (
          <p className="text-sm text-muted">
            {asked > 1
              ? t('در این صفحه چیزی نیست.', 'There is nothing on this page.')
              : t('هنوز کاری ثبت نشده.', 'Nothing recorded yet.')}
          </p>
        ) : (
          <div className="flex flex-col gap-5">
            {[...days].map(([day, entries]) => (
              <section key={day} aria-label={day}>
                <h2 className="pb-1 text-sm font-bold text-fg">{day}</h2>
                <ul className="flex flex-col">
                  {entries.map((entry, i) => {
                    const action = auditActionWords(entry.action, t);
                    return (
                      <li
                        key={`${entry.at}-${i}`}
                        className="grid grid-cols-[3rem_1fr] gap-x-3 border-t border-default py-2.5 text-sm"
                      >
                        <time dateTime={entry.at} className="text-muted tabular-nums">
                          {t.clock(new Date(entry.at))}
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
                            <p
                              className="break-words text-muted"
                              {...written(auditReasonWords(entry.reason, t))}
                            >
                              {auditReasonWords(entry.reason, t)}
                            </p>
                          )}
                          <p className="text-xs break-all text-caption" dir="ltr">
                            <span className={t.lang === 'fa' ? 'block text-end' : undefined}>
                              {entry.target}
                            </span>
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
            label={t('صفحه‌های کارنامه', 'Pages of the log')}
          />
        )}
      </Card>
    </>
  );
}
