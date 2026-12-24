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
import { AnswersUnread } from '../desk-parts';
import { deskOfPerson } from '../desks';
import { Inbox, inboxRows } from '../inbox';
import { Markdown } from '../markdown';
import { Badge, Card, FindingRow, PageTitle, SCHEDULE_WORDS, agentTitle, fa, when } from '../ui';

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
    return (
      <li key={agent.name}>
        <Link
          href={`/agents/${agent.name}`}
          className="flex h-full flex-col gap-1.5 rounded-tile border border-default bg-surface-raised p-3 hover:border-strong"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="font-bold text-fg">{agentTitle(agent.name)}</span>
            {agent.paused ? (
              <Badge tone="border-warning text-warning">متوقف</Badge>
            ) : agentFailed(agent) ? (
              <Badge tone="border-danger text-danger">اجرای آخر ناموفق</Badge>
            ) : (
              <Badge tone="border-success text-success">فعال</Badge>
            )}
          </span>
          <span className="text-xs text-muted">
            {SCHEDULE_WORDS[agent.schedule] ?? agent.schedule} · آخرین اجرا:{' '}
            {last === undefined ? '—' : when(last.at, false)} · یافته‌ی باز:{' '}
            {fa(open.filter((f) => f.agent === agent.name).length)}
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

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
          {!commandsResult.ok && <AnswersUnread />}
          <Inbox rows={rows} now={now} />
          <Card
            title="عامل‌ها"
            action={
              waiting > 0 && <span className="text-xs text-muted">{fa(waiting)} دستور در صف</span>
            }
          >
            {trouble.length === 0 ? (
              <p className="text-sm text-muted">
                هیچ‌یک از {fa(snapshot.agents.length)} عامل متوقف نیست.
              </p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">{trouble.map(agentCard)}</ul>
            )}
            {/* The whole team is one press away: it is looked up, not read every day. */}
            <details className="mt-2" id="agents">
              <summary className="flex min-h-touch cursor-pointer items-center text-sm font-semibold text-accent">
                همه‌ی {fa(snapshot.agents.length)} عامل
              </summary>
              <ul className="grid gap-3 pt-1 md:grid-cols-2">{snapshot.agents.map(agentCard)}</ul>
            </details>
          </Card>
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
        </div>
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
