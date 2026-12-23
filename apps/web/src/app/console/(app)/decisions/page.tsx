import type { Metadata } from 'next';
import { consoleCommands, consoleSnapshot } from '@/lib/console-api';
import { siteUrl } from '@/lib/seo';
import { ConsoleLink as Link } from '../../console-link';
import { OpenDecision, isDataDecision, pendingAnswer } from '../../data-decisions';
import { Pager, pageOf } from '../../pager';
import { Badge, Card, PageTitle, fa, when } from '../../ui';
import { deciderWords } from '../../words';

export const metadata: Metadata = { title: 'تصمیم‌ها' };

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** How many decided ones a page holds (T-2210). */
const PAGE_SIZE = 25;

/**
 * The decision desk inside the console (T-1698, D-340): the open questions,
 * a line each that opens to its context and its answer, the same as on
 * «تصمیم‌های داده» (T-2210); then what is already decided, on the desk and in
 * the record (D-xxx).
 */
export default async function ConsoleDecisionsPage({ searchParams }: Search) {
  const [query, snapshotResult, commandsResult] = await Promise.all([
    searchParams,
    consoleSnapshot(),
    consoleCommands(),
  ]);
  if (!snapshotResult.ok) {
    return (
      <>
        <PageTitle>تصمیم‌ها</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            تصمیم‌ها اکنون خوانده نمی‌شوند؛ این یعنی نمی‌دانیم، نه این‌که تصمیمی نیست. کمی بعد صفحه
            را دوباره باز کنید.
          </p>
        </Card>
      </>
    );
  }
  // T-2137: questions on the site's data have their own page, «تصمیم‌های داده».
  const all = snapshotResult.data.snapshot?.decisions ?? [];
  const decisions = all.filter((d) => !isDataDecision(d));
  const commands = commandsResult.ok ? commandsResult.data.commands : [];
  const openData = all.filter((d) => isDataDecision(d) && d.status === 'open').length;
  const open = decisions.filter((d) => d.status === 'open');
  const decided = decisions.filter((d) => d.status === 'decided');
  const { page, pages } = pageOf(
    typeof query.page === 'string' ? query.page : '',
    decided.length,
    PAGE_SIZE,
  );
  const shown = decided.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <>
      <PageTitle>تصمیم‌ها</PageTitle>
      {openData > 0 && (
        <p className="text-sm text-muted">
          {fa(openData)} پرسش درباره‌ی داده و محتوای سایت در{' '}
          <Link
            href="/data-decisions"
            className="font-semibold text-accent underline underline-offset-4"
          >
            تصمیم‌های داده
          </Link>{' '}
          است.
        </p>
      )}
      {/* The first page of the history shows the questions; a later one is the history alone. */}
      {page === 1 && (
        <section aria-labelledby="open-title" className="flex flex-col gap-3">
          <h2 id="open-title" className="text-base font-bold text-fg">
            منتظر تصمیم ({fa(open.length)})
          </h2>
          {open.length === 0 ? (
            <p className="rounded-card border border-default bg-surface p-4 text-sm text-muted">
              تصمیم بازی نمانده.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {open.map((decision) => (
                <OpenDecision
                  key={decision.id}
                  decision={decision}
                  pending={pendingAnswer(decision, commands)}
                  site={siteUrl()}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      <Card title={`تصمیم‌های گرفته‌شده (${fa(decided.length)})`}>
        <ul className="flex flex-col">
          {shown.map((decision) => (
            <li
              key={decision.id}
              className="flex flex-col gap-1 border-b border-default py-3 last:border-b-0"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{decision.id.startsWith('D-') ? decision.id : 'میز تصمیم'}</Badge>
                <span className="text-sm font-bold text-fg" dir="auto">
                  {decision.title}
                </span>
              </div>
              <span className="text-xs text-muted" dir="auto">
                {decision.answer !== null ? `پاسخ: ${decision.answer} · ` : ''}
                {deciderWords(decision.decided_by)}{' '}
                {decision.decided_at !== null ? `· ${when(decision.decided_at, false)}` : ''}
              </span>
            </li>
          ))}
        </ul>
        <Pager
          page={page}
          pages={pages}
          hrefOf={(to) => (to === 1 ? '/decisions' : `/decisions?page=${to}`)}
          label="صفحه‌های تصمیم‌ها"
        />
      </Card>
    </>
  );
}
