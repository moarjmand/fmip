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
import { Badge, Card, FindingRow, PageTitle, agentTitle, fa, when } from '../ui';

const RANK = { critical: 0, major: 1, minor: 2, info: 3 } as const;

/** Whether the agent's newest run is known to have ended badly; no run at all is not a failure. */
const agentFailed = (agent: ConsoleAgent): boolean => agent.runs[0]?.status === 'failed';

/** The console's first page (T-1698, D-340): what waits on a person, then the day's brief and how the team is (T-2209). */
export default async function ConsoleOverviewPage() {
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
        <PageTitle>نمای کلی</PageTitle>
        <Card title={snapshotResult.ok ? 'هنوز چیزی نرسیده' : 'داده‌ی کنسول خوانده نشد'}>
          <p className="text-sm text-muted">
            {snapshotResult.ok
              ? 'عامل‌ها، یافته‌ها و گزارش‌ها با نخستین هم‌گام‌سازی رایانه اینجا دیده می‌شوند.'
              : 'سرور پاسخ نداد؛ این یعنی نمی‌دانیم، نه این‌که چیزی نیست. صفحه را دوباره باز کنید.'}
          </p>
        </Card>
      </>
    );
  }

  const now = new Date();
  const open = snapshot.findings.filter((f) => f.status === 'open');
  const waiting = commands.filter((c) => c.status === 'queued' || c.status === 'taken').length;
  const rows = inboxRows({
    snapshot,
    commands,
    counts: countsResult.ok ? countsResult.data : null,
    social: socialResult.ok ? socialResult.data : null,
    desk: deskOfPerson(me.ok ? me.data : null),
  });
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
            <span className="text-sm font-bold text-fg">{agentTitle(agent.name)}</span>
            {agent.paused ? (
              <Badge tone="border-warning text-warning">متوقف</Badge>
            ) : (
              agentFailed(agent) && <Badge tone="border-danger text-danger">اجرای آخر ناموفق</Badge>
            )}
            <span className="text-xs text-muted">
              {last === undefined ? 'اجرایی ثبت نشده' : `آخرین اجرا ${when(last.at, false)}`}
            </span>
            {findings > 0 && <span className="text-xs text-muted">{fa(findings)} یافته‌ی باز</span>}
          </span>
        </Link>
      </li>
    );
  };

  return (
    <>
      <PageTitle>نمای کلی</PageTitle>
      {arrived !== null && (
        <p className="text-sm text-muted" data-testid="snapshot-arrived">
          آنچه در این صفحه می‌بینید در {when(arrived)} از رایانه رسیده است.
        </p>
      )}

      {!commandsResult.ok && <AnswersUnread />}
      <Inbox rows={rows} now={now} />
      <Card
        title="عامل‌ها"
        action={
          waiting > 0 && <span className="text-xs text-muted">{fa(waiting)} دستور در صف</span>
        }
      >
        <p className="mb-3 text-sm text-muted">
          {trouble.length === 0
            ? `از ${fa(snapshot.agents.length)} عامل هیچ‌یک متوقف نیست و اجرای آخر هیچ‌کدام ناموفق نبوده است.`
            : `${fa(trouble.length)} عامل از ${fa(snapshot.agents.length)} عامل به نگاه شما نیاز دارد: ${trouble
                .map((agent) => agentTitle(agent.name))
                .join('، ')}.`}
        </p>
        <ul id="agents" className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
          {snapshot.agents.map(agentCard)}
        </ul>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Card
          title="یافته‌های باز، مهم‌ترها اول"
          action={
            <Link
              href="/findings"
              className="inline-flex min-h-9 items-center text-sm text-accent underline underline-offset-4"
            >
              همه
            </Link>
          }
        >
          {open.length === 0 ? (
            <p className="text-sm text-muted">یافته‌ی بازی نیست.</p>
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
              ? 'خلاصه‌ی روز'
              : `خلاصه‌ی روز · ${when(snapshot.brief.date, false)}`
          }
        >
          {snapshot.brief === null ? (
            <p className="text-sm text-muted">مدیر دفتر هنوز خلاصه‌ای ننوشته.</p>
          ) : (
            <Markdown text={snapshot.brief.text} />
          )}
        </Card>
      </div>
    </>
  );
}
