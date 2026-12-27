import { ConsoleLink as Link } from '@/app/console/console-link';
import type { ConsoleAgent, ConsoleSnapshot } from '@fmip/contracts';
import {
  consoleCommands,
  consoleHeartbeat,
  consoleMe,
  consoleRequestCounts,
  consoleSnapshot,
  consoleSocialWaiting,
} from '@/lib/console-api';
import { AgentPortrait } from '../agent-portrait';
import { AnswersUnread } from '../desk-parts';
import { deskOfPerson } from '../desks';
import { Inbox, inboxRows } from '../inbox';
import { Markdown } from '../markdown';
import { Badge, Card, FindingRow, PageTitle, agentTitle } from '../ui';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';

const RANK = { critical: 0, major: 1, minor: 2, info: 3 } as const;

/** Whether the agent's newest run is known to have ended badly; no run at all is not a failure. */
const agentFailed = (agent: ConsoleAgent): boolean => agent.runs[0]?.status === 'failed';

/** The console's first page (T-1698, D-340): what waits on a person, then the day's brief and how the team is (T-2209). */
export default async function ConsoleOverviewPage() {
  const t = await consoleT();
  const [snapshotResult, commandsResult, heartbeatResult, countsResult, socialResult, me] =
    await Promise.all([
      consoleSnapshot(),
      consoleCommands(),
      consoleHeartbeat(),
      consoleRequestCounts(),
      consoleSocialWaiting(),
      consoleMe(),
    ]);
  // The frame's bar says «نامعلوم» when the heartbeat was not read; the
  // snapshot this page did read still has its own arrival time (rule 4).
  const arrived = !heartbeatResult.ok && snapshotResult.ok ? snapshotResult.data.loaded_at : null;
  const snapshot: ConsoleSnapshot | null = snapshotResult.ok ? snapshotResult.data.snapshot : null;
  const commands = commandsResult.ok ? commandsResult.data.commands : [];

  if (snapshot === null) {
    return (
      <>
        <PageTitle>{t('نمای کلی', 'Overview')}</PageTitle>
        <Card
          title={
            snapshotResult.ok
              ? t('هنوز چیزی نرسیده', 'Nothing has arrived yet')
              : t('داده‌ی کنسول خوانده نشد', 'The console’s data could not be read')
          }
        >
          <p className="text-sm text-muted">
            {snapshotResult.ok
              ? t(
                  'عامل‌ها، یافته‌ها و گزارش‌ها با نخستین هم‌گام‌سازی رایانه اینجا دیده می‌شوند.',
                  'The agents, findings and reports show here after the computer’s first sync.',
                )
              : t(
                  'سرور پاسخ نداد؛ این یعنی نمی‌دانیم، نه این‌که چیزی نیست. صفحه را دوباره باز کنید.',
                  'The server did not answer; that means we do not know, not that there is nothing. Open the page again.',
                )}
          </p>
        </Card>
      </>
    );
  }

  const now = new Date();
  const open = snapshot.findings.filter((f) => f.status === 'open');
  const waiting = commands.filter((c) => c.status === 'queued' || c.status === 'taken').length;
  const rows = inboxRows(
    {
      snapshot,
      commands,
      counts: countsResult.ok ? countsResult.data : null,
      social: socialResult.ok ? socialResult.data : null,
      desk: deskOfPerson(me.ok ? me.data : null),
    },
    t,
  );
  // An agent asks for a look when it is paused or its last run did not end well.
  const trouble = snapshot.agents.filter((a) => a.paused || agentFailed(a));
  const agentCard = (agent: ConsoleAgent) => {
    const last = agent.runs[0];
    const findings = open.filter((f) => f.agent === agent.name).length;
    return (
      <li key={agent.name}>
        <Link
          href={`/agents/${agent.name}`}
          className="flex h-full items-start gap-3 rounded-tile border border-default bg-surface-raised p-3 hover:border-strong max-sm:flex-col max-sm:items-center max-sm:text-center"
        >
          <AgentPortrait name={agent.name} size={56} />
          <span className="flex min-w-0 flex-col gap-1 max-sm:items-center">
            <span className="text-sm font-bold text-fg">{agentTitle(agent.name, t)}</span>
            {agent.paused ? (
              <Badge tone="border-warning text-warning">{t('متوقف', 'Paused')}</Badge>
            ) : (
              agentFailed(agent) && (
                <Badge tone="border-danger text-danger">
                  {t('اجرای آخر ناموفق', 'Last run failed')}
                </Badge>
              )
            )}
            <span className="text-xs text-muted">
              {last === undefined
                ? t('اجرایی ثبت نشده', 'No run recorded')
                : t(`آخرین اجرا ${t.when(last.at, false)}`, `Last run ${t.when(last.at, false)}`)}
            </span>
            {findings > 0 && (
              <span className="text-xs text-muted">
                {t(<>{t.n(findings)} یافته‌ی باز</>, <>{plural(findings, 'open finding')}</>)}
              </span>
            )}
          </span>
        </Link>
      </li>
    );
  };

  return (
    <>
      <PageTitle>{t('نمای کلی', 'Overview')}</PageTitle>
      {arrived !== null && (
        <p className="text-sm text-muted" data-testid="snapshot-arrived">
          {t(
            <>آنچه در این صفحه می‌بینید در {t.when(arrived)} از رایانه رسیده است.</>,
            <>What you see on this page arrived from the computer on {t.when(arrived)}.</>,
          )}
        </p>
      )}

      {!commandsResult.ok && <AnswersUnread />}
      <Inbox rows={rows} now={now} />
      <Card
        title={t('عامل‌ها', 'Agents')}
        action={
          waiting > 0 && (
            <span className="text-xs text-muted">
              {t(<>{t.n(waiting)} دستور در صف</>, <>{plural(waiting, 'command')} queued</>)}
            </span>
          )
        }
      >
        <p className="mb-3 text-sm text-muted">
          {trouble.length === 0
            ? t(
                `از ${t.n(snapshot.agents.length)} عامل هیچ‌یک متوقف نیست.`,
                `None of the ${t.n(snapshot.agents.length)} agents is paused.`,
              )
            : t(
                `${t.n(trouble.length)} عامل از ${t.n(snapshot.agents.length)} عامل به نگاه شما نیاز دارد: ${trouble
                  .map((agent) => agentTitle(agent.name, t))
                  .join('، ')}.`,
                `${t.n(trouble.length)} of ${t.n(snapshot.agents.length)} agents need a look from you: ${trouble.map((agent) => agentTitle(agent.name, t)).join(', ')}.`,
              )}
        </p>
        <ul id="agents" className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
          {snapshot.agents.map(agentCard)}
        </ul>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Card
          title={t('یافته‌های باز، مهم‌ترها اول', 'Open findings, the most important first')}
          action={
            <Link
              href="/findings"
              className="inline-flex min-h-9 items-center text-sm text-accent underline underline-offset-4"
            >
              {t('همه', 'All')}
            </Link>
          }
        >
          {open.length === 0 ? (
            <p className="text-sm text-muted">{t('یافته‌ی بازی نیست.', 'No open findings.')}</p>
          ) : (
            <ul>
              {[...open]
                .sort(
                  (a, b) =>
                    RANK[a.severity] - RANK[b.severity] || b.opened_at.localeCompare(a.opened_at),
                )
                .slice(0, 5)
                .map((finding) => (
                  <FindingRow key={finding.id} finding={finding} />
                ))}
            </ul>
          )}
        </Card>
        <Card
          title={
            snapshot.brief === null
              ? t('خلاصه‌ی روز', 'Daily brief')
              : t(
                  `خلاصه‌ی روز · ${t.when(snapshot.brief.date, false)}`,
                  `Daily brief · ${t.when(snapshot.brief.date, false)}`,
                )
          }
        >
          {snapshot.brief === null ? (
            <p className="text-sm text-muted">
              {t(
                'مدیر دفتر هنوز خلاصه‌ای ننوشته.',
                'The chief of staff has not written a brief yet.',
              )}
            </p>
          ) : (
            <Markdown text={snapshot.brief.text} />
          )}
        </Card>
      </div>
    </>
  );
}
