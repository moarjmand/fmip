import { readFile } from 'node:fs/promises';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import type {
  ConsoleServerPoint,
  ConsoleServerRange,
  ConsoleServerReport,
  ServerAmount,
  WatchdogCondition,
  WatchdogLevel,
} from '@fmip/contracts';
import {
  CONSOLE_SERVER_RANGES,
  CONSOLE_SERVER_WINDOWS,
  SERVER_STALE_SECONDS,
  SERVER_THRESHOLDS,
  serverLevel,
} from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleServer } from '@/lib/console-api';
import { ServerChart, type ServerChartProps } from '../../server-chart';
import { ServerRefresh } from '../../server-refresh';
import {
  EVENT_WORDS,
  GROUP_WORDS,
  LEVEL_TONE,
  LEVEL_WORDS,
  type ConditionGroup,
  bytes,
  conditionWords,
  duration,
  groupOf,
  observedWords,
  percentWords,
} from '../../server-words';
import { Badge, Card, PageTitle, fa, when } from '../../ui';

export const metadata: Metadata = { title: 'وضعیت سرور' };

const RANGE_WORDS: Record<ConsoleServerRange, string> = {
  hour: 'یک ساعت',
  day: 'یک روز',
  week: 'یک هفته',
  month: 'یک ماه',
  quarter: 'سه ماه',
};
const EVENTS_SHOWN = 12;
const HOUR_MS = 3_600_000;
const HOUR = new Intl.DateTimeFormat('fa-IR', {
  timeZone: 'Asia/Tehran',
  hour: '2-digit',
  minute: '2-digit',
});

const share = (amount: ServerAmount | null): number | null =>
  amount === null || amount.total === 0 ? null : (100 * amount.used) / amount.total;

/** The web server's own memory, read here: it is this process's container. */
async function webMemory(): Promise<ServerAmount | null> {
  try {
    const [used, total] = await Promise.all(
      ['memory.current', 'memory.max'].map(async (name) =>
        Number((await readFile(`/sys/fs/cgroup/${name}`, 'utf8')).trim()),
      ),
    );
    return used !== undefined && total !== undefined && Number.isFinite(used) && total > 0
      ? { used, total }
      : null;
  } catch {
    return null;
  }
}

/** A share of something that runs out: the figure, its bar with the two limits, and what it means. */
function Meter({
  title,
  percent,
  resource,
  children,
}: {
  title: string;
  percent: number | null;
  resource?: keyof typeof SERVER_THRESHOLDS;
  children: ReactNode;
}) {
  const level: WatchdogLevel =
    percent === null
      ? 'unknown'
      : resource === undefined
        ? 'ok'
        : (serverLevel(resource, percent) ?? 'unknown');
  const bar = level === 'failing' ? 'bg-danger' : level === 'degraded' ? 'bg-warning' : 'bg-model';
  return (
    <div className="flex flex-col gap-2 rounded-card border border-default bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-muted">{title}</h2>
        {resource !== undefined && <Badge tone={LEVEL_TONE[level]}>{LEVEL_WORDS[level]}</Badge>}
      </div>
      <p className="text-3xl font-bold tabular-nums text-fg">
        {percent === null ? '—' : percentWords(Math.round(percent))}
      </p>
      <div className="relative h-2 rounded-pill bg-surface-raised" aria-hidden="true">
        <div
          className={`h-full rounded-pill ${bar}`}
          style={{ inlineSize: `${String(Math.min(100, Math.max(0, percent ?? 0)))}%` }}
        />
        {resource !== undefined &&
          [SERVER_THRESHOLDS[resource].degraded, SERVER_THRESHOLDS[resource].failing].map((at) => (
            <span
              key={at}
              className="absolute -inset-y-0.5 w-0.5 bg-caption"
              style={{ insetInlineStart: `${String(at)}%` }}
            />
          ))}
      </div>
      <p className="text-xs text-muted">{children}</p>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-default py-2 last:border-b-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-end text-sm font-semibold tabular-nums text-fg">{children}</dd>
    </div>
  );
}

function Service({
  name,
  level,
  children,
}: {
  name: string;
  level: WatchdogLevel;
  children: ReactNode;
}) {
  return (
    <section className="rounded-tile bg-surface-raised p-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-fg">{name}</h3>
        <Badge tone={LEVEL_TONE[level]}>{LEVEL_WORDS[level]}</Badge>
      </div>
      <dl>{children}</dl>
    </section>
  );
}

const amountWords = (amount: ServerAmount | null): string =>
  amount === null ? 'خوانده نشد' : `${bytes(amount.used)} از ${bytes(amount.total)}`;

const PERCENT_TICKS = [0, 50, 100].map((at) => ({ at, label: `${fa(at)}٪` }));

/** A round top for a measure that is not a share: 1, 2 or 5 times a power of ten. */
export function roundTop(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 5, 10].find((m) => m * power >= value) ?? 10) * power;
}

function charts(report: ConsoleServerReport): ServerChartProps[] {
  const window = CONSOLE_SERVER_WINDOWS[report.range];
  const to = Date.parse(report.generated_at);
  const from = to - window.hours * HOUR_MS;
  const long = window.hours > 24;
  // Over a day the hour says it; over a week or more, the day does.
  const at = (ms: number) => {
    const iso = new Date(ms).toISOString();
    return long ? when(iso, false) : HOUR.format(new Date(ms));
  };
  const base = {
    empty: report.history_read
      ? 'در این بازه هنوز نمونه‌ای ثبت نشده است.'
      : 'نمونه‌های ثبت‌شده خوانده نشد.',
    from,
    to,
    bucketMs: window.bucketSeconds * 1000,
    times: [at(from), at((from + to) / 2), 'اکنون'] as [string, string, string],
  };
  // The first bucket may begin before the window does: it is drawn at the edge.
  const drawn = report.points.filter((p) => Date.parse(p.at) + base.bucketMs > from);
  const series = (
    pick: (p: ConsoleServerPoint) => number | null,
    words: (v: number) => string,
    peak?: (p: ConsoleServerPoint) => number | null,
  ) =>
    drawn.map((p) => {
      const value = pick(p);
      const high = peak?.(p) ?? null;
      return {
        at: Math.max(from, Date.parse(p.at)),
        when: when(p.at),
        value,
        words: value === null ? 'خوانده نشد' : words(value),
        ...(high === null ? {} : { peak: high, peakWords: words(high) }),
      };
    });
  const percent = {
    top: 100,
    ticks: PERCENT_TICKS,
  };
  const scaled = (values: (number | null)[], words: (v: number) => string) => {
    const top = roundTop(Math.max(0, ...values.map((v) => v ?? 0)));
    // Half of one answer or one connection is no figure.
    return {
      top,
      ticks: (top === 1 ? [0, 1] : [0, top / 2, top]).map((v) => ({ at: v, label: words(v) })),
    };
  };
  const { now } = report;
  const last = report.points.at(-1);
  const perMinute = (p: ConsoleServerPoint): number | null =>
    p.answers === null ? null : Math.round(p.answers / p.samples);
  const whole = (v: number) => fa(Math.round(v * 10) / 10);
  const limit = (resource: keyof typeof SERVER_THRESHOLDS) => ({
    at: SERVER_THRESHOLDS[resource].degraded,
    label: `هشدار از ${fa(SERVER_THRESHOLDS[resource].degraded)}٪`,
  });
  const mean = 'خط: میانگین؛ سایه: بیشترین مقدار در همان بازه';
  // The database's size moves a little over a lot: its axis starts near it, and says so.
  const sizes = report.points.flatMap((p) => (p.database_bytes === null ? [] : [p.database_bytes]));
  const GB = 1024 ** 3;
  const low = sizes.length === 0 ? 0 : Math.floor((Math.min(...sizes) / GB) * 2) / 2;
  const high =
    sizes.length === 0 ? 1 : Math.max(low + 0.5, Math.ceil((Math.max(...sizes) / GB) * 2) / 2);
  return [
    {
      ...base,
      ...percent,
      title: 'پردازنده',
      now: now.cpu_percent === null ? '—' : percentWords(now.cpu_percent),
      note: mean,
      points: series(
        (p) => p.cpu,
        percentWords,
        (p) => p.cpu_max,
      ),
      limit: limit('cpu'),
    },
    {
      ...base,
      ...percent,
      title: 'حافظه',
      now: share(now.memory) === null ? '—' : percentWords(share(now.memory) ?? 0),
      note: mean,
      points: series(
        (p) => p.memory,
        percentWords,
        (p) => p.memory_max,
      ),
      limit: limit('memory'),
    },
    {
      ...base,
      ...percent,
      title: 'دیسک',
      now: share(now.disk) === null ? '—' : percentWords(share(now.disk) ?? 0),
      note: 'سهم پرشده از کل دیسک',
      points: series((p) => p.disk, percentWords),
      limit: limit('disk'),
    },
    {
      ...base,
      ...percent,
      title: 'انتظار برای دیسک',
      now: now.io_wait_percent === null ? '—' : percentWords(now.io_wait_percent),
      note: 'سهمی از زمان که کاری منتظر خواندن یا نوشتن بود',
      points: series((p) => p.io_wait, percentWords),
    },
    {
      ...base,
      ...scaled(report.points.map(perMinute), whole),
      title: 'پاسخ‌های سایت در دقیقه',
      now: last === undefined || perMinute(last) === null ? '—' : whole(perMinute(last) ?? 0),
      note: 'پاسخ‌هایی که API داد، میانگین هر دقیقه',
      points: series(perMinute, whole),
    },
    {
      ...base,
      ...scaled(
        report.points.map((p) => p.errors),
        whole,
      ),
      title: 'خطاهای سرور',
      now: report.points.some((p) => p.errors !== null)
        ? fa(report.points.reduce((sum, p) => sum + (p.errors ?? 0), 0))
        : '—',
      note: 'جمع پاسخ‌های ناموفق در هر نقطه؛ عدد بالا جمع کل بازه است',
      points: series((p) => p.errors, whole),
      tone: 'danger' as const,
    },
    {
      ...base,
      ...scaled(
        report.points.map((p) => p.database_connections_max),
        whole,
      ),
      title: 'اتصال‌های پایگاه داده',
      now: report.database === null ? '—' : fa(report.database.connections),
      note: mean,
      points: series(
        (p) => p.database_connections,
        whole,
        (p) => p.database_connections_max,
      ),
    },
    {
      ...base,
      floor: low * GB,
      top: high * GB,
      ticks: [low, (low + high) / 2, high].map((v) => ({
        at: v * GB,
        label: `${fa(Math.round(v * 100) / 100)}`,
      })),
      title: 'حجم پایگاه داده (گیگابایت)',
      now: report.database === null ? '—' : bytes(report.database.size_bytes),
      note: `محور از ${fa(low)} گیگابایت شروع می‌شود، نه از صفر`,
      points: series((p) => p.database_bytes, bytes),
    },
  ];
}

function Conditions({ conditions }: { conditions: WatchdogCondition[] }) {
  const groups = Object.keys(GROUP_WORDS) as ConditionGroup[];
  return (
    <div className="flex flex-col">
      {groups.map((group) => {
        const mine = conditions.filter((c) => groupOf(c.key) === group);
        if (mine.length === 0) return null;
        const bad = mine.filter((c) => c.level === 'degraded' || c.level === 'failing').length;
        const unsure = mine.filter((c) => c.level === 'unknown').length;
        return (
          <details key={group} open={bad > 0} className="border-b border-default last:border-b-0">
            <summary className="flex min-h-touch cursor-pointer items-center justify-between gap-3 text-sm">
              <h3 className="font-semibold text-fg">{GROUP_WORDS[group]}</h3>
              <span className="text-xs text-muted">
                {bad > 0
                  ? `${fa(bad)} مورد نیازمند توجه از ${fa(mine.length)}`
                  : `هر ${fa(mine.length - unsure)} مورد سالم`}
                {unsure > 0 && ` · ${fa(unsure)} نامعلوم`}
              </span>
            </summary>
            <ul className="pb-3">
              {mine.map((c) => (
                <li
                  key={c.key}
                  className="flex items-center justify-between gap-3 py-1.5 text-sm text-fg"
                >
                  <span className="min-w-0">{conditionWords(c.key)}</span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted tabular-nums">
                    {observedWords(c)}
                    <Badge tone={LEVEL_TONE[c.level]}>{LEVEL_WORDS[c.level]}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

type Props = { searchParams: Promise<{ range?: string }> };

/**
 * The server under the site (T-2274, D-566), from `GET /console/server`: a
 * verdict in one sentence, the four things that run out, their trends, the
 * services, the backups, and what the watchdog says of everything else. A
 * part that did not answer says so; a figure not measured here is named at
 * the end instead of being left to be guessed (rule 3).
 */
export default async function ConsoleServerPage({ searchParams }: Props) {
  const asked = (await searchParams).range;
  const range = CONSOLE_SERVER_RANGES.find((r) => r === asked) ?? 'day';
  const [result, web] = await Promise.all([consoleServer(range), webMemory()]);
  if (!result.ok) {
    return (
      <>
        <PageTitle>وضعیت سرور</PageTitle>
        <Card title="وضعیت سرور خوانده نشد">
          <p className="text-sm text-muted">
            سرویس سایت پاسخ نداد. این یعنی همین حالا چیزی از کار افتاده یا در حال راه‌اندازی دوباره
            است؛ یک دقیقه‌ی دیگر صفحه را دوباره باز کنید.
          </p>
        </Card>
      </>
    );
  }
  const report = result.data;
  const { now, database, redis, api, watchdog } = report;
  const generated = Date.parse(report.generated_at);
  // A watchdog that stopped knows nothing of now: its last levels are not shown
  // as today's (rule 4), and a Redis that is down stops it too.
  const stopped = watchdog === null || watchdog.freshness !== 'current';
  const checkedAt = watchdog?.checked_at ?? null;
  const conditions = (watchdog?.conditions ?? []).map((c) =>
    stopped ? { ...c, level: 'unknown' as const } : c,
  );
  const of = (key: string) => conditions.find((c) => c.key === key);
  const bad = conditions.filter((c) => c.level === 'failing' || c.level === 'degraded');
  const unsure = conditions.filter((c) => c.level === 'unknown');
  // What did not answer this very page counts, whatever the watchdog said last.
  const silent = [
    ...(database === null ? ['پایگاه داده پاسخ نداد'] : []),
    ...(redis === null ? ['Redis پاسخ نداد'] : []),
  ];
  const worst: WatchdogLevel =
    silent.length > 0
      ? 'failing'
      : bad.some((c) => c.level === 'failing')
        ? 'failing'
        : bad.length > 0
          ? 'degraded'
          : stopped || unsure.length > 0
            ? 'unknown'
            : 'ok';
  const sampleAge =
    report.newest_sample_at === null
      ? null
      : (generated - Date.parse(report.newest_sample_at)) / 1000;
  const disk = share(now.disk);
  const load = now.load?.[0] ?? null;
  const backup = of('backup');
  const drill = of('restore_drill');
  const remote = of('backup_size');
  // An age was measured when the watchdog looked; it has grown since.
  const ago = (c: WatchdogCondition | undefined) =>
    c === undefined || c.observed === null
      ? 'نامعلوم'
      : `${duration(c.observed + Math.max(0, (generated - Date.parse(c.checked_at)) / 1000))} پیش`;
  const biggest = database?.tables[0]?.bytes ?? 1;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle note="مصرف منابع، سرویس‌ها، پشتیبان و هشدارهای سروری که سایت روی آن است.">
          وضعیت سرور
        </PageTitle>
        <ServerRefresh renderedAt={generated} />
      </div>

      <section
        data-testid="server-verdict"
        className={`rounded-card border-2 bg-surface p-4 ${LEVEL_TONE[worst].split(' ')[0] ?? ''}`}
      >
        <p className="text-lg font-bold text-fg">
          {worst === 'ok'
            ? 'همه‌چیز روبه‌راه است.'
            : worst === 'unknown'
              ? stopped
                ? 'وضعیت کامل معلوم نیست.'
                : `خطایی دیده نمی‌شود، ولی ${fa(unsure.length)} مورد نامعلوم است.`
              : `${fa(bad.length + silent.length)} مورد به توجه نیاز دارد.`}
        </p>
        {bad.length + silent.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1.5">
            {silent.map((words) => (
              <li key={words} className="flex flex-wrap items-center gap-2 text-sm text-fg">
                <Badge tone={LEVEL_TONE.failing}>{LEVEL_WORDS.failing}</Badge>
                {words}
              </li>
            ))}
            {bad.map((c) => (
              <li key={c.key} className="flex flex-wrap items-center gap-2 text-sm text-fg">
                <Badge tone={LEVEL_TONE[c.level]}>{LEVEL_WORDS[c.level]}</Badge>
                {conditionWords(c.key)}
                <span className="text-muted">
                  {observedWords(c)} · از {when(c.since)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {stopped && (
          <p className="mt-2 text-sm font-semibold text-fg" data-testid="watchdog-stopped">
            نگهبان سرور کار نمی‌کند.{' '}
            {checkedAt === null ? 'زمان آخرین سنجش معلوم نیست.' : `آخرین سنجش: ${when(checkedAt)}.`}
          </p>
        )}
        <p className="mt-1 text-sm text-muted">
          {!stopped &&
            checkedAt !== null &&
            `${fa(conditions.length)} مورد هر دقیقه سنجیده می‌شود؛ آخرین بار ${when(checkedAt)}. `}
          {now.uptime_seconds !== null && `سرور ${duration(now.uptime_seconds)} است که روشن است.`}
        </p>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 lg:gap-4 xl:grid-cols-4">
        <Meter title="پردازنده" percent={now.cpu_percent} resource="cpu">
          {now.cores !== null && `${fa(now.cores)} هسته`}
          {load !== null && ` · بار یک‌دقیقه‌ای ${fa(Math.round(load * 100) / 100)}`}
          {now.cpu_steal_percent !== null &&
            now.cpu_steal_percent >= 1 &&
            ` · ${percentWords(now.cpu_steal_percent)} را میزبان برداشته`}
        </Meter>
        <Meter title="حافظه" percent={share(now.memory)} resource="memory">
          {amountWords(now.memory)}
        </Meter>
        <Meter title="دیسک" percent={disk} resource="disk">
          {now.disk === null ? 'خوانده نشد' : `${bytes(now.disk.total - now.disk.used)} خالی`}
          {report.disk_trend === null
            ? ' · روند پرشدن پس از سه روز نمونه معلوم می‌شود'
            : report.disk_trend.days_left === null
              ? ' · رو به پرشدن نیست'
              : ` · روزی ${bytes(report.disk_trend.bytes_per_day)}؛ حدود ${fa(report.disk_trend.days_left)} روز تا مرز ${fa(SERVER_THRESHOLDS.disk.failing)}٪`}
        </Meter>
        <Meter title="حافظه‌ی کمکی" percent={share(now.swap)}>
          {amountWords(now.swap)} · به‌تنهایی نشانه‌ی خرابی نیست
        </Meter>
      </div>

      <Card
        title="روند"
        action={
          <nav aria-label="بازه‌ی نمودارها" className="flex flex-wrap gap-1">
            {CONSOLE_SERVER_RANGES.map((r) => (
              <Link
                key={r}
                href={r === 'day' ? '/server' : `/server?range=${r}`}
                aria-current={r === range ? 'page' : undefined}
                className={`inline-flex min-h-9 items-center rounded-control px-3 text-sm ${
                  r === range ? 'bg-selected font-semibold text-fg' : 'text-muted hover:text-fg'
                }`}
              >
                {RANGE_WORDS[r]}
              </Link>
            ))}
          </nav>
        }
      >
        {sampleAge !== null && sampleAge > SERVER_STALE_SECONDS && (
          <p className="mb-3 text-sm text-warning">
            آخرین نمونه {duration(sampleAge)} پیش ثبت شده است؛ نمونه‌برداری ایستاده.
          </p>
        )}
        {report.oldest_sample_at !== null &&
          generated - Date.parse(report.oldest_sample_at) <
            CONSOLE_SERVER_WINDOWS[range].hours * HOUR_MS && (
            <p className="mb-3 text-sm text-muted">
              ثبت از {when(report.oldest_sample_at)} شروع شده؛ پیش از آن داده‌ای نیست.
            </p>
          )}
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
          {charts(report).map((chart) => (
            <ServerChart key={chart.title} {...chart} />
          ))}
        </div>
        {report.points.length > 0 && (
          <details className="mt-4">
            <summary className="flex min-h-touch cursor-pointer items-center text-sm font-semibold text-accent">
              همین عددها در جدول
            </summary>
            <div
              className="max-h-96 overflow-auto"
              tabIndex={0}
              role="group"
              aria-label="جدول نمونه‌ها"
            >
              <table className="w-full whitespace-nowrap text-sm tabular-nums">
                <thead className="sticky top-0 bg-surface text-xs text-muted">
                  <tr>
                    {[
                      'زمان',
                      'پردازنده',
                      'حافظه',
                      'دیسک',
                      'پاسخ',
                      'خطا',
                      'اتصال',
                      'پایگاه داده',
                    ].map((h) => (
                      <th key={h} scope="col" className="p-2 text-start font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...report.points].reverse().map((p) => (
                    <tr key={p.at} className="border-t border-default">
                      <th scope="row" className="p-2 text-start font-normal text-muted">
                        {when(p.at)}
                      </th>
                      {[
                        p.cpu === null ? '—' : percentWords(p.cpu),
                        p.memory === null ? '—' : percentWords(p.memory),
                        p.disk === null ? '—' : percentWords(p.disk),
                        p.answers === null ? '—' : fa(p.answers),
                        p.errors === null ? '—' : fa(p.errors),
                        p.database_connections === null ? '—' : fa(p.database_connections),
                        p.database_bytes === null ? '—' : bytes(p.database_bytes),
                      ].map((cell, i) => (
                        <td key={i} className="p-2">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Card title="سرویس‌ها">
          <div className="grid gap-3 sm:grid-cols-2">
            <Service name="API سایت" level={of('http_5xx')?.level ?? 'unknown'}>
              <Fact label="حافظه">{amountWords(api.memory)}</Fact>
              <Fact label="روشن از">{when(api.started_at)}</Fact>
              <Fact label="پاسخ در یک ساعت">{fa(api.answers_last_hour)}</Fact>
              <Fact label="خطا در یک ساعت">{fa(api.errors_last_hour)}</Fact>
              <Fact label="تأخیر داخلی">
                {api.event_loop_p99_ms === null
                  ? 'هنوز نه'
                  : `${fa(Math.round(api.event_loop_p99_ms))} هزارم ثانیه`}
              </Fact>
            </Service>
            <Service name="پایگاه داده" level={database === null ? 'failing' : 'ok'}>
              {database === null ? (
                <p className="py-2 text-sm text-danger">پاسخ نداد.</p>
              ) : (
                <>
                  <Fact label="زمان پاسخ">{fa(database.answered_in_ms)} هزارم ثانیه</Fact>
                  <Fact label="حجم">{bytes(database.size_bytes)}</Fact>
                  <Fact label="اتصال">
                    {fa(database.connections)} از {fa(database.max_connections)}
                  </Fact>
                  <Fact label="خواندن از حافظه">
                    {database.cache_hit_percent === null
                      ? '—'
                      : percentWords(database.cache_hit_percent)}
                  </Fact>
                </>
              )}
            </Service>
            <Service name="Redis (صف‌ها)" level={redis === null ? 'failing' : 'ok'}>
              {redis === null ? (
                <p className="py-2 text-sm text-danger">پاسخ نداد.</p>
              ) : (
                <>
                  <Fact label="زمان پاسخ">{fa(redis.answered_in_ms)} هزارم ثانیه</Fact>
                  <Fact label="حافظه">
                    {redis.used_bytes === null
                      ? '—'
                      : redis.max_bytes === null
                        ? bytes(redis.used_bytes)
                        : amountWords({ used: redis.used_bytes, total: redis.max_bytes })}
                  </Fact>
                  <Fact label="اتصال">{redis.clients === null ? '—' : fa(redis.clients)}</Fact>
                </>
              )}
            </Service>
            <Service name="صفحه‌ها و مدل" level={of('model_service')?.level ?? 'unknown'}>
              <Fact label="حافظه‌ی وب">{amountWords(web)}</Fact>
              <Fact label="سرویس مدل">{LEVEL_WORDS[of('model_service')?.level ?? 'unknown']}</Fact>
            </Service>
          </div>
        </Card>

        <div className="flex flex-col gap-4 lg:gap-5">
          <Card title="پشتیبان">
            <dl>
              <Fact label="آخرین پشتیبان سالم">{ago(backup)}</Fact>
              <Fact label="فضای بیرون از سرور">
                {remote?.observed == null
                  ? 'نامعلوم'
                  : `${percentWords(remote.observed)} از ۱۰ گیگابایت`}
              </Fact>
              <Fact label="آخرین تمرین بازگرداندن">{ago(drill)}</Fact>
            </dl>
          </Card>
          <Card title="بزرگ‌ترین جدول‌ها">
            {database === null ? (
              <p className="text-sm text-muted">پایگاه داده پاسخ نداد.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {database.tables.map((t) => (
                  <li key={t.name} className="text-sm">
                    <div className="flex justify-between gap-3">
                      <span dir="ltr" className="truncate text-muted">
                        {t.name}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-fg">
                        {bytes(t.bytes)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-pill bg-surface-raised" aria-hidden="true">
                      <div
                        className="h-full rounded-pill bg-model"
                        style={{ inlineSize: `${String((100 * t.bytes) / biggest)}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Card title="همه‌ی سنجش‌ها">
          {watchdog === null ? (
            <p className="text-sm text-muted">سنجش‌ها خوانده نشد.</p>
          ) : (
            <Conditions conditions={conditions} />
          )}
        </Card>
        <Card title="رویدادهای اخیر">
          {watchdog === null || watchdog.events.length === 0 ? (
            <p className="text-sm text-muted">رویدادی ثبت نشده است.</p>
          ) : (
            <ul>
              {watchdog.events.slice(0, EVENTS_SHOWN).map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-default py-2 text-sm last:border-b-0"
                >
                  <span className="text-fg">
                    {conditionWords(e.condition)}: {EVENT_WORDS[e.kind]}
                  </span>
                  <span className="text-xs text-caption">{when(e.at)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">
            این صفحه مصرف جداگانه‌ی پایگاه داده، مدل و ویدیوساز از پردازنده و حافظه، و ترافیک شبکه‌ی
            سرور را اندازه نمی‌گیرد؛ مصرف آن‌ها در عددهای کل سرور هست.
          </p>
        </Card>
      </div>
    </>
  );
}
