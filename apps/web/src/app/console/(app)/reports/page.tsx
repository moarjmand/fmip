import { ConsoleLink as Link } from '@/app/console/console-link';
import type { Metadata } from 'next';
import { consoleSnapshot } from '@/lib/console-api';
import { Markdown, written } from '../../markdown';
import { Card, PageTitle, agentTitle } from '../../ui';
import { consoleT } from '@/lib/console-t-server';
import { Own } from '../../own';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('گزارش‌ها', 'Reports') };
}

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Every agent's reports, newest first, and the one chosen (T-1698, D-340). */
export default async function ConsoleReportsPage({ searchParams }: Search) {
  const t = await consoleT();
  const query = await searchParams;
  const path = typeof query.path === 'string' ? query.path : '';
  // T-1948: the security agent's reports share one path (their folder), so the day tells them apart.
  const date = typeof query.date === 'string' ? query.date : '';
  const result = await consoleSnapshot();
  const reports = result.ok ? (result.data.snapshot?.reports ?? []) : [];
  const chosen =
    reports.find((r) => r.path === path && (date === '' || r.date === date)) ?? reports[0];

  const list = (
    <ul className="flex flex-col">
      {reports.map((report, index) => (
        <li key={`${report.path}:${report.date}:${index}`}>
          <Link
            href={`/reports?path=${encodeURIComponent(report.path)}&date=${encodeURIComponent(report.date)}`}
            aria-current={report === chosen ? 'page' : undefined}
            className={`flex min-h-touch flex-col justify-center rounded-control px-2 py-2 text-sm hover:bg-surface-raised ${report === chosen ? 'bg-surface-raised' : ''}`}
          >
            <span className="font-bold text-fg" {...written(report.title)}>
              {report.title}
            </span>
            <span className="text-xs text-caption">
              {agentTitle(report.agent, t)} · {t.when(report.date, false)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <PageTitle>{t('گزارش‌ها', 'Reports')}</PageTitle>
      {!result.ok ? (
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'گزارش‌ها اکنون خوانده نمی‌شوند؛ کمی بعد صفحه را دوباره باز کنید.',
              'Reports cannot be read right now; open the page again shortly.',
            )}
          </p>
        </Card>
      ) : (
        // One column no wider than the page: a long path in a report widened it on a phone (T-2322).
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-5">
          {/* On a phone the list folds above the report, not a screenful of it before the first line (T-2212). */}
          <details className="rounded-card border border-default bg-surface lg:hidden">
            <summary className="flex min-h-touch cursor-pointer items-center px-4 text-sm font-bold text-accent">
              {t(
                <>گزارش‌های دیگر ({t.n(reports.length)})</>,
                <>Other reports ({t.n(reports.length)})</>,
              )}
            </summary>
            <div className="max-h-[60dvh] overflow-y-auto border-t border-default p-2">{list}</div>
          </details>
          <div className="hidden lg:sticky lg:top-5 lg:block">
            <Card
              title={t(
                `همه‌ی گزارش‌ها (${t.n(reports.length)})`,
                `All reports (${t.n(reports.length)})`,
              )}
            >
              <div className="max-h-[calc(100dvh-9rem)] overflow-y-auto">{list}</div>
            </Card>
          </div>
          <Card
            title={chosen === undefined ? t('گزارشی نیست', 'No report') : <Own>{chosen.title}</Own>}
          >
            {chosen === undefined ? (
              <p className="text-sm text-muted">
                {t('هنوز گزارشی نرسیده.', 'No report has arrived yet.')}
              </p>
            ) : (
              <>
                <p className="mb-3 text-xs text-caption">
                  {agentTitle(chosen.agent, t)} · {t.when(chosen.date, false)}
                </p>
                {chosen.text === '' ? (
                  <p className="text-sm text-muted">
                    {t(
                      <>
                        گزارش عامل امنیت فقط روی رایانه‌ی شماست (D-340). مسیر:{' '}
                        <bdi dir="ltr">{chosen.path}</bdi>
                      </>,
                      <>
                        The security agent’s report is only on your computer (D-340). Path:{' '}
                        <bdi dir="ltr">{chosen.path}</bdi>
                      </>,
                    )}
                  </p>
                ) : (
                  <>
                    <Markdown text={chosen.text} />
                    <p
                      className="mt-5 border-t border-default pt-3 text-xs break-all text-caption"
                      dir="ltr"
                    >
                      {chosen.path}
                    </p>
                  </>
                )}
              </>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
