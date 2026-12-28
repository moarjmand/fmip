import { ConsoleLink as Link } from '@/app/console/console-link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import {
  CONSOLE_AGENT_MODELS,
  CONSOLE_AGENT_SCHEDULES,
  type ConsoleMemorySource,
} from '@fmip/contracts';
import { queueCommand } from '@/lib/console-actions';
import { consoleCommands, consoleHeartbeat, consoleSnapshot } from '@/lib/console-api';
import { AgentPortrait } from '../../../agent-portrait';
import { ConsoleForm } from '../../../console-form';
import { LiveHeartbeat, LiveSyncSentence } from '../../../heartbeat-clock';
import {
  Badge,
  Card,
  FindingRow,
  RunsBars,
  SCHEDULE_WORDS,
  STATUS_WORDS,
  agentDescription,
  agentTitle,
  inputClass,
  plain,
} from '../../../ui';
import { AgentSchematic } from '../../../schematic';
import { COMMAND_WORDS, outcomeWords } from '../../../words';
import { useT } from '#console-t';
import { plural, type Words } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import { written } from '../../../markdown';

type Params = { params: Promise<{ name: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const t = await consoleT();
  return { title: agentTitle((await params).name, t) };
}

const SOURCE_WORDS: Record<ConsoleMemorySource['kind'], Words> = {
  instructions: { fa: 'دستورالعمل', en: 'Instructions' },
  project: { fa: 'قواعد پروژه', en: 'Project rules' },
  charter: { fa: 'منشور تیم', en: 'Team charter' },
  skill: { fa: 'مهارت', en: 'Skill' },
  history: { fa: 'سابقه', en: 'History' },
  memory: { fa: 'حافظه‌ی خودش', en: 'Its own memory' },
};

function Reason() {
  const t = useT();
  return (
    <input
      name="reason"
      aria-label={t('دلیل', 'Reason')}
      required
      maxLength={500}
      placeholder={t('چرا؟ (در کارنامه ثبت می‌شود)', 'Why? (recorded in the log)')}
      className={inputClass}
    />
  );
}

/** One agent (T-1698, D-340): how it works, what it can touch, what feeds its memory and what it holds, its runs, and its controls. */
export default async function ConsoleAgentPage({ params }: Params) {
  const t = await consoleT();
  const { name } = await params;
  const [snapshotResult, commandsResult, heartbeatResult] = await Promise.all([
    consoleSnapshot(),
    consoleCommands(),
    consoleHeartbeat(),
  ]);
  const snapshot = snapshotResult.ok ? snapshotResult.data.snapshot : null;
  const agent = snapshot?.agents.find((a) => a.name === name);
  if (snapshot === null || agent === undefined) notFound();

  // T-1906: the computer's state beside the controls, and the sync's real times.
  const renderedAt = new Date().getTime();
  const heartbeat = heartbeatResult.ok ? heartbeatResult.data : null;

  const findings = snapshot.findings.filter((f) => f.agent === name);
  const open = findings.filter((f) => f.status === 'open');
  const reports = snapshot.reports.filter((r) => r.agent === name).slice(0, 10);
  const commands = (commandsResult.ok ? commandsResult.data.commands : [])
    .filter((c) => c.target === name)
    .slice(0, 10);

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/" className="text-sm text-accent">
          {t('→ همه‌ی عامل‌ها', '← All agents')}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <AgentPortrait name={agent.name} size={96} described />
          <h1 className="text-xl font-bold">{agentTitle(agent.name, t)}</h1>
          <span className="text-sm text-caption" dir="ltr">
            {agent.name}
          </span>
          {agent.paused ? (
            <Badge tone="border-warning text-warning">{t('متوقف', 'Paused')}</Badge>
          ) : (
            <Badge tone="border-success text-success">{t('فعال', 'Active')}</Badge>
          )}
          <Badge>{t(<>مدل: {agent.model}</>, <>Model: {agent.model}</>)}</Badge>
          <Badge>{t.or(SCHEDULE_WORDS[agent.schedule], agent.schedule)}</Badge>
        </div>
        <p className="max-w-measure text-sm text-muted">{agentDescription(agent.name, t)}</p>
        <Link
          href={`/agents/${encodeURIComponent(agent.name)}/chat`}
          className="inline-flex min-h-touch w-fit items-center rounded-control border border-brand px-4 text-sm font-bold text-accent"
        >
          {t('گفتگو با این عامل', 'Chat with this agent')}
        </Link>
      </div>

      <Card title={t('چطور کار می‌کند', 'How it works')}>
        <AgentSchematic agent={agent} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('به چه چیزهایی دسترسی دارد', 'What it can access')}>
          <ul className="flex flex-col gap-3">
            {agent.access.map((group) => (
              <li key={plain(group.area, t)} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Badge
                    tone={
                      group.level === 'write'
                        ? 'border-warning text-warning'
                        : 'border-default text-muted'
                    }
                  >
                    {group.level === 'write' ? t('نوشتن', 'Write') : t('خواندن', 'Read')}
                  </Badge>
                  <span className="text-sm text-fg" dir="auto">
                    {plain(group.area, t)}
                  </span>
                </div>
                <span className="text-xs text-caption" dir="ltr">
                  {group.tools.join(', ')}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-caption">
            {t(
              'منشور تیم همه‌ی عامل‌ها را روی سرور فقط‌خواندنی نگه می‌دارد؛ هیچ عاملی داده‌ی سایت را عوض نمی‌کند.',
              'The team charter keeps every agent read-only on the server; no agent changes the site’s data.',
            )}
          </p>
        </Card>

        <Card title={t('حافظه‌اش از کجا تغذیه می‌شود', 'What feeds its memory')}>
          <ul className="flex flex-col gap-2">
            {agent.memory.sources.map((source) => (
              <li
                key={`${source.kind}-${source.path}`}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <Badge>{t(SOURCE_WORDS[source.kind])}</Badge>
                <span dir="auto">{plain(source.label, t)}</span>
                <span className="text-xs text-caption" dir="ltr">
                  {source.path}
                </span>
              </li>
            ))}
          </ul>
          <h3 className="mt-4 mb-2 text-sm font-bold">
            {t('آنچه الان در حافظه‌ی خودش دارد', 'What its own memory holds now')}
          </h3>
          {agent.memory.entries.length === 0 ? (
            <p className="text-sm text-muted">
              {t(
                'هنوز چیزی ننوشته؛ از اجرای بعدی، آموخته‌هایش اینجا دیده می‌شود.',
                'It has written nothing yet; what it learns from its next run will show here.',
              )}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {agent.memory.entries.map((entry) => (
                <li key={entry.path}>
                  <details className="rounded-control border border-default p-2">
                    <summary className="cursor-pointer text-sm">
                      <span dir="ltr">{entry.path.split('/').at(-1)}</span>
                      <span className="ms-2 text-xs text-caption">{t.when(entry.updated_at)}</span>
                    </summary>
                    <pre
                      className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap text-xs text-muted"
                      dir="auto"
                    >
                      {entry.text}
                    </pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card
        title={t(
          `اجراها و یافته‌ها در هر اجرا · ${t.n(open.length)} یافته‌ی باز`,
          `Runs and findings per run · ${plural(open.length, 'open finding')}`,
        )}
      >
        <RunsBars runs={agent.runs} />
      </Card>

      <Card title={t('کنترل', 'Controls')}>
        <LiveHeartbeat heartbeat={heartbeat} renderedAt={renderedAt} compact />
        <p className="mb-4 text-sm text-muted">
          {t(
            <>
              <LiveSyncSentence heartbeat={heartbeat} renderedAt={renderedAt} /> نتیجه زیر «دستورها»
              دیده می‌شود.
            </>,
            <>
              <LiveSyncSentence heartbeat={heartbeat} renderedAt={renderedAt} /> The result shows
              under “Commands”.
            </>,
          )}
        </p>
        <div className="grid gap-5 md:grid-cols-2">
          <ConsoleForm
            action={queueCommand}
            submit={agent.paused ? t('ادامه بده', 'Resume') : t('متوقف کن', 'Pause')}
          >
            <input
              type="hidden"
              name="kind"
              value={agent.paused ? 'agent.resume' : 'agent.pause'}
            />
            <input type="hidden" name="target" value={agent.name} />
            <Reason />
          </ConsoleForm>
          <ConsoleForm action={queueCommand} submit={t('همین حالا اجرا کن', 'Run now')}>
            <input type="hidden" name="kind" value="agent.run" />
            <input type="hidden" name="target" value={agent.name} />
            <Reason />
          </ConsoleForm>
          <ConsoleForm action={queueCommand} submit={t('مدل را عوض کن', 'Change the model')}>
            <input type="hidden" name="kind" value="agent.model" />
            <input type="hidden" name="target" value={agent.name} />
            <select
              name="model"
              defaultValue={agent.model}
              className={inputClass}
              aria-label={t('مدل', 'Model')}
            >
              {CONSOLE_AGENT_MODELS.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
            <Reason />
          </ConsoleForm>
          <ConsoleForm action={queueCommand} submit={t('برنامه را عوض کن', 'Change the schedule')}>
            <input type="hidden" name="kind" value="agent.schedule" />
            <input type="hidden" name="target" value={agent.name} />
            <select
              name="schedule"
              defaultValue={agent.schedule}
              className={inputClass}
              aria-label={t('برنامه', 'Schedule')}
            >
              {CONSOLE_AGENT_SCHEDULES.map((schedule) => (
                <option key={schedule} value={schedule}>
                  {t.or(SCHEDULE_WORDS[schedule], schedule)}
                </option>
              ))}
            </select>
            <Reason />
          </ConsoleForm>
        </div>
        <h3 className="mt-5 mb-2 text-sm font-bold">{t('دستورها', 'Commands')}</h3>
        {commands.length === 0 ? (
          <p className="text-sm text-muted">
            {t('دستوری برای این عامل نیامده.', 'No command has come for this agent.')}
          </p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {commands.map((c) => (
              <li key={c.id} className="flex flex-wrap gap-2">
                <Badge>{t.or(STATUS_WORDS[c.status], c.status)}</Badge>
                <span>{t(COMMAND_WORDS[c.kind])}</span>
                <span className="text-muted">
                  <span dir="ltr">{c.requested_by}</span> · {t.when(c.requested_at)}
                  {c.outcome !== null ? ` · ${outcomeWords(c.outcome, t)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t('یافته‌های اخیر', 'Recent findings')}>
          {findings.length === 0 ? (
            <p className="text-sm text-muted">
              {t('یافته‌ای ثبت نکرده.', 'It has recorded no findings.')}
            </p>
          ) : (
            <ul>
              {findings.slice(0, 10).map((finding) => (
                <FindingRow key={finding.id} finding={finding} />
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('گزارش‌ها', 'Reports')}>
          {reports.length === 0 ? (
            <p className="text-sm text-muted">
              {t('گزارشی ننوشته.', 'It has written no reports.')}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {reports.map((report, index) => (
                <li key={`${report.path}:${report.date}:${index}`} className="text-sm">
                  <Link
                    href={`/reports?path=${encodeURIComponent(report.path)}&date=${encodeURIComponent(report.date)}`}
                    className="text-fg hover:underline"
                    {...written(report.title)}
                  >
                    {report.title}
                  </Link>
                  <span className="ms-2 text-xs text-caption">{t.when(report.date, false)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
