import { ConsoleLink as Link } from '@/app/console/console-link';
import type { Metadata } from 'next';
import { consoleSnapshot } from '@/lib/console-api';
import { Markdown } from '../../markdown';
import { Card, PageTitle, agentTitle, fa, when } from '../../ui';

export const metadata: Metadata = { title: 'گزارش‌ها' };

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Every agent's reports, newest first, and the one chosen (T-1698, D-340). */
export default async function ConsoleReportsPage({ searchParams }: Search) {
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
            <span className="font-bold text-fg" dir="auto">
              {report.title}
            </span>
            <span className="text-xs text-caption">
              {agentTitle(report.agent)} · {when(report.date, false)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <PageTitle>گزارش‌ها</PageTitle>
      {!result.ok ? (
        <Card>
          <p role="alert" className="text-sm text-danger">
            گزارش‌ها اکنون خوانده نمی‌شوند؛ کمی بعد صفحه را دوباره باز کنید.
          </p>
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-5">
          {/* On a phone the list folds above the report, not a screenful of it before the first line (T-2212). */}
          <details className="rounded-card border border-default bg-surface lg:hidden">
            <summary className="flex min-h-touch cursor-pointer items-center px-4 text-sm font-bold text-accent">
              گزارش‌های دیگر ({fa(reports.length)})
            </summary>
            <div className="max-h-[60dvh] overflow-y-auto border-t border-default p-2">{list}</div>
          </details>
          <div className="hidden lg:sticky lg:top-5 lg:block">
            <Card title={`همه‌ی گزارش‌ها (${fa(reports.length)})`}>
              <div className="max-h-[calc(100dvh-9rem)] overflow-y-auto">{list}</div>
            </Card>
          </div>
          <Card title={chosen === undefined ? 'گزارشی نیست' : chosen.title}>
            {chosen === undefined ? (
              <p className="text-sm text-muted">هنوز گزارشی نرسیده.</p>
            ) : (
              <>
                <p className="mb-3 text-xs text-caption">
                  {agentTitle(chosen.agent)} · {when(chosen.date, false)}
                </p>
                {chosen.text === '' ? (
                  <p className="text-sm text-muted">
                    گزارش عامل امنیت فقط روی رایانه‌ی شماست (D-340). مسیر:{' '}
                    <bdi dir="ltr">{chosen.path}</bdi>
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
