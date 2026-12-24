import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import type { ConsoleDesk } from '@fmip/contracts';
import { isDesk } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleCommands, consoleHeartbeat, consoleMe, consoleSnapshot } from '@/lib/console-api';
import { consoleUrl } from '@/lib/console-base';
import { siteUrl } from '@/lib/seo';
import { DecidedDecision, OpenDecision } from '../../../decision-view';
import { DeskMoves } from '../../../desk-move';
import { AnswersUnread, DeskFinding, DeskSwitch } from '../../../desk-parts';
import {
  DESK_PERSON,
  DESK_TITLE,
  type DeskQuery,
  TOPIC_WORDS,
  deskHistory,
  deskHref,
  deskQueryOf,
  deskView,
  deskWaiting,
  otherDesk,
  pendingAnswer,
  topicCounts,
  topicsOf,
} from '../../../desks';
import { Pager, pageOf } from '../../../pager';
import { Card, Chevron, PageTitle, fa, inputClass } from '../../../ui';

type Props = {
  params: Promise<{ desk: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, 'params'>): Promise<Metadata> {
  const { desk } = await params;
  return { title: isDesk(desk) ? DESK_TITLE[desk] : 'منتظر تصمیم' };
}

/** How many findings a list holds at a time, and how many decided questions a page. */
const FINDINGS = 15;
const HISTORY = 25;

/**
 * «منتظر تصمیم مصطفی» and «منتظر تصمیم محمد» (T-2230, D-542), in place of
 * «تصمیم‌ها» and «تصمیم‌های داده»: one person's open questions and the
 * findings nobody has decided on, sorted by topic, each answered where it is
 * and handed to the other desk where it is not theirs. Either person may
 * answer on either desk; what is recorded is who did. Decided questions are
 * behind `?show=decided`. When the snapshot cannot be read the page says so,
 * never an empty list that looks real (rule 3).
 */
export default async function ConsoleDeskPage({ params, searchParams }: Props) {
  const { desk } = await params;
  if (!isDesk(desk)) notFound();
  const [query, snapshotResult, commandsResult, heartbeat, me, action] = await Promise.all([
    searchParams.then(deskQueryOf),
    consoleSnapshot(),
    consoleCommands(),
    consoleHeartbeat(),
    consoleMe(),
    consoleUrl(`/desk/${desk}`),
  ]);
  if (!snapshotResult.ok) {
    return (
      <>
        <PageTitle>{DESK_TITLE[desk]}</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            تصمیم‌ها اکنون خوانده نمی‌شوند؛ این یعنی نمی‌دانیم، نه این‌که تصمیمی نیست. کمی بعد صفحه
            را دوباره باز کنید.
          </p>
        </Card>
      </>
    );
  }
  const { snapshot } = snapshotResult.data;
  if (snapshot === null) {
    return (
      <>
        <PageTitle>{DESK_TITLE[desk]}</PageTitle>
        <Card title="هنوز چیزی نرسیده">
          <p className="text-sm text-muted">
            پرسش‌ها و یافته‌ها با نخستین هم‌گام‌سازی رایانه اینجا دیده می‌شوند.
          </p>
        </Card>
      </>
    );
  }
  const commands = commandsResult.ok ? commandsResult.data.commands : [];
  const whole = deskView(snapshot, commands, desk);
  const other = deskView(snapshot, commands, otherDesk(desk));
  const counts = {
    [desk]: deskWaiting(whole),
    [otherDesk(desk)]: deskWaiting(other),
  } as Record<ConsoleDesk, number>;
  const history = deskHistory(snapshot.decisions, desk, query);
  const allHistory = deskHistory(snapshot.decisions, desk, { topic: 'all', q: '' });
  const decided = query.show === 'decided';
  const filtered = query.topic !== 'all' || query.q !== '';

  return (
    <DeskMoves floating>
      <DeskSwitch current={desk} counts={counts} />
      <PageTitle
        note={`${topicsOf(desk)
          .map((topic) => TOPIC_WORDS[topic])
          .join('، ')}.`}
      >
        {DESK_TITLE[desk]}
      </PageTitle>

      {!commandsResult.ok && <AnswersUnread />}

      <div className="flex flex-col gap-3">
        <ul className="flex gap-4 border-b border-default text-sm" aria-label="وضعیت">
          <Tab
            href={deskHref(desk, { topic: query.topic, q: query.q })}
            current={!decided}
            label="منتظر تصمیم"
            count={counts[desk]}
          />
          <Tab
            href={deskHref(desk, { topic: query.topic, q: query.q, show: 'decided' })}
            current={decided}
            label="تصمیم‌گرفته"
            count={allHistory.length}
          />
        </ul>
        <form action={action} method="get" role="search" className="flex items-end gap-2">
          {decided && <input type="hidden" name="show" value="decided" />}
          {query.topic !== 'all' && <input type="hidden" name="topic" value={query.topic} />}
          <label className="min-w-0 flex-1 md:max-w-md">
            <span className="sr-only">جست‌وجو در این صفحه</span>
            <input
              type="search"
              name="q"
              defaultValue={query.q}
              placeholder="جست‌وجو در عنوان، متن یا شناسه"
              dir="auto"
              className={inputClass}
            />
          </label>
          <button
            type="submit"
            className="min-h-touch rounded-control border border-strong px-4 text-sm font-bold text-fg hover:bg-surface-raised"
          >
            جست‌وجو
          </button>
          {filtered && (
            <Link
              href={deskHref(desk, { show: query.show })}
              className="inline-flex min-h-touch items-center px-2 text-sm text-muted underline underline-offset-4"
            >
              پاک کردن
            </Link>
          )}
        </form>
      </div>

      {decided ? (
        <History desk={desk} query={query} decisions={history} filtered={filtered} />
      ) : (
        <Waiting
          desk={desk}
          query={query}
          filtered={filtered}
          topics={topicCounts(whole)}
          view={deskView(snapshot, commands, desk, query)}
          commands={commands}
          context={{
            heartbeat: heartbeat.ok ? heartbeat.data : null,
            me: me.ok ? me.data : null,
            now: new Date(),
          }}
        />
      )}
    </DeskMoves>
  );
}

function Tab({
  href,
  current,
  label,
  count,
}: {
  href: string;
  current: boolean;
  label: string;
  count: number;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-current={current ? 'true' : undefined}
        className={`-mb-px inline-flex min-h-touch items-center gap-1.5 border-b-2 px-1 ${current ? 'border-brand font-bold text-fg' : 'border-transparent text-muted hover:text-fg'}`}
      >
        {label}
        <span className="text-xs">{fa(count)}</span>
      </Link>
    </li>
  );
}

function Section({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-base font-bold text-fg">
        {/* A count in parentheses: a middle dot beside Persian digits reads as «۰». */}
        {title} ({fa(count)})
      </h2>
      {children}
    </section>
  );
}

function Waiting({
  desk,
  query,
  filtered,
  topics,
  view,
  commands,
  context,
}: {
  desk: ConsoleDesk;
  query: DeskQuery;
  filtered: boolean;
  topics: ReturnType<typeof topicCounts>;
  view: ReturnType<typeof deskView>;
  commands: Parameters<typeof pendingAnswer>[1];
  context: Parameters<typeof DeskFinding>[0]['context'];
}) {
  // A critical finding is said before any question; the rest of the important ones after them.
  const critical = view.important.filter((f) => f.severity === 'critical');
  const major = view.important.filter((f) => f.severity !== 'critical');
  const important = pageOf(query.important, major.length, FINDINGS);
  const minor = pageOf(query.minor, view.minor.length, FINDINGS);
  const pageIn = <T,>(list: readonly T[], page: number) =>
    list.slice((page - 1) * FINDINGS, page * FINDINGS);
  const chip = (topic: DeskQuery['topic'], label: string, count: number | null) => (
    <li key={topic} className="flex-none">
      <Link
        href={deskHref(desk, { topic, q: query.q })}
        aria-current={query.topic === topic ? 'true' : undefined}
        data-topic={topic}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${query.topic === topic ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
      >
        {label}
        {count !== null && count > 0 && <span className="text-xs">{fa(count)}</span>}
      </Link>
    </li>
  );
  const { answered } = view;
  const waits = answered.questions.length + answered.findings.length;
  const nothing = view.questions.length + view.important.length + view.minor.length === 0;
  // A topic asked for by its address stays in the row though nothing of it waits.
  const shown =
    query.topic === 'all' || topics.some(({ topic }) => topic === query.topic)
      ? topics
      : [...topics, { topic: query.topic, count: 0 }];
  return (
    <>
      {shown.length > 1 && (
        <nav aria-label="موضوع">
          {/* One row to be drawn along on a phone, where eleven topics would fill the screen. */}
          <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
            {chip('all', 'همه‌ی موضوع‌ها', null)}
            {shown.map(({ topic, count }) => chip(topic, TOPIC_WORDS[topic], count))}
          </ul>
        </nav>
      )}

      {nothing && (
        <p className="rounded-card border border-default bg-surface p-4 text-sm text-muted">
          {filtered
            ? 'با این موضوع یا جست‌وجو چیزی منتظر تصمیم نیست.'
            : `چیزی منتظر تصمیم ${DESK_PERSON[desk]} نیست.`}
        </p>
      )}

      {critical.length > 0 && (
        <Section id="desk-critical" title="یافته‌های بحرانی" count={critical.length}>
          <ul className="flex flex-col gap-2">
            {critical.map((finding) => (
              <DeskFinding key={finding.id} finding={finding} context={context} />
            ))}
          </ul>
        </Section>
      )}

      {view.questions.length > 0 && (
        <Section id="desk-questions" title="پرسش‌ها" count={view.questions.length}>
          <ul className="flex flex-col gap-2">
            {view.questions.map((decision) => (
              <OpenDecision key={decision.id} decision={decision} pending={null} site={siteUrl()} />
            ))}
          </ul>
        </Section>
      )}

      {major.length > 0 && (
        <Section id="desk-important" title="یافته‌های مهم" count={major.length}>
          <ul className="flex flex-col gap-2">
            {pageIn(major, important.page).map((finding) => (
              <DeskFinding key={finding.id} finding={finding} context={context} />
            ))}
          </ul>
          <Pager
            {...important}
            hrefOf={(to) => `${deskHref(desk, { ...query, important: String(to) })}#desk-important`}
            label="صفحه‌های یافته‌های مهم"
          />
        </Section>
      )}

      {view.minor.length > 0 && (
        <details
          open={query.minor !== '' || filtered}
          className="group/minor rounded-card border border-default bg-surface"
        >
          <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-2 rounded-card px-4 py-3 text-base font-bold text-fg focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
            <h2 id="desk-minor">یافته‌های جزئی ({fa(view.minor.length)})</h2>
            <Chevron className="group-open/minor:rotate-180" />
          </summary>
          <div className="flex flex-col gap-3 border-t border-default p-3">
            <ul className="flex flex-col gap-2">
              {pageIn(view.minor, minor.page).map((finding) => (
                <DeskFinding key={finding.id} finding={finding} context={context} />
              ))}
            </ul>
            <Pager
              {...minor}
              // «1» is written out, so the way back to the first page keeps the list open.
              hrefOf={(to) => `${deskHref(desk, { ...query, minor: `${to}` })}#desk-minor`}
              label="صفحه‌های یافته‌های جزئی"
            />
          </div>
        </details>
      )}

      {waits > 0 && (
        <Section id="desk-answered" title="پاسخ‌داده، منتظر رایانه" count={waits}>
          <ul className="flex flex-col gap-2">
            {answered.questions.map((decision) => (
              <OpenDecision
                key={decision.id}
                decision={decision}
                pending={pendingAnswer(decision, commands)}
                site={siteUrl()}
              />
            ))}
            {answered.findings.map((finding) => (
              <DeskFinding key={finding.id} finding={finding} context={context} />
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

function History({
  desk,
  query,
  decisions,
  filtered,
}: {
  desk: ConsoleDesk;
  query: DeskQuery;
  decisions: ReturnType<typeof deskHistory>;
  filtered: boolean;
}) {
  const { page, pages } = pageOf(query.page, decisions.length, HISTORY);
  return (
    <Card title={`تصمیم‌های گرفته‌شده (${fa(decisions.length)})`}>
      {decisions.length === 0 ? (
        <p className="text-sm text-muted">
          {filtered ? 'با این جست‌وجو تصمیمی نیست.' : 'هنوز تصمیمی در این صفحه ثبت نشده.'}
        </p>
      ) : (
        <ul className="flex flex-col">
          {decisions.slice((page - 1) * HISTORY, page * HISTORY).map((decision) => (
            <DecidedDecision key={decision.id} decision={decision} site={siteUrl()} />
          ))}
        </ul>
      )}
      <Pager
        page={page}
        pages={pages}
        hrefOf={(to) => deskHref(desk, { ...query, page: String(to) })}
        label="صفحه‌های تصمیم‌های گرفته‌شده"
      />
    </Card>
  );
}
