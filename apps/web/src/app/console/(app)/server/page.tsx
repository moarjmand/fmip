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
import { Badge, Card, PageTitle } from '../../ui';
import { useT } from '#console-t';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('وضعیت سرور', 'Server status') };
}

const RANGE_WORDS: Record<ConsoleServerRange, Words> = {
  hour: { fa: 'یک ساعت', en: 'One hour' },
  day: { fa: 'یک روز', en: 'One day' },
  week: { fa: 'یک هفته', en: 'One week' },
  month: { fa: 'یک ماه', en: 'One month' },
  quarter: { fa: 'سه ماه', en: 'Three months' },
};
const EVENTS_SHOWN = 12;
const HOUR_MS = 3_600_000;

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
  const t = useT();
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
        {resource !== undefined && <Badge tone={LEVEL_TONE[level]}>{t(LEVEL_WORDS[level])}</Badge>}
      </div>
      <p className="text-3xl font-bold tabular-nums text-fg">
        {percent === null ? '—' : percentWords(Math.round(percent), t)}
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
  const t = useT();
  return (
    <section className="rounded-tile bg-surface-raised p-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-fg">{name}</h3>
        <Badge tone={LEVEL_TONE[level]}>{t(LEVEL_WORDS[level])}</Badge>
      </div>
      <dl>{children}</dl>
    </section>
  );
}

const amountWords = (amount: ServerAmount | null, t: ConsoleT): string =>
  amount === null
    ? t('خوانده نشد', 'Not read')
    : t(
        `${bytes(amount.used, t)} از ${bytes(amount.total, t)}`,
        `${bytes(amount.used, t)} of ${bytes(amount.total, t)}`,
      );

/** A round top for a measure that is not a share: 1, 2 or 5 times a power of ten. */
export function roundTop(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 5, 10].find((m) => m * power >= value) ?? 10) * power;
}

function charts(report: ConsoleServerReport, t: ConsoleT): ServerChartProps[] {
  const window = CONSOLE_SERVER_WINDOWS[report.range];
  const to = Date.parse(report.generated_at);
  const from = to - window.hours * HOUR_MS;
  const long = window.hours > 24;
  // Over a day the hour says it; over a week or more, the day does.
  const at = (ms: number) => {
    const iso = new Date(ms).toISOString();
    return long ? t.when(iso, false) : t.clock(new Date(ms));
  };
  const base = {
    empty: report.history_read
      ? t(
          'در این بازه هنوز نمونه‌ای ثبت نشده است.',
          'No sample has been recorded in this range yet.',
        )
      : t('نمونه‌های ثبت‌شده خوانده نشد.', 'The recorded samples could not be read.'),
    from,
    to,
    bucketMs: window.bucketSeconds * 1000,
    times: [at(from), at((from + to) / 2), t('اکنون', 'Now')] as [string, string, string],
  };
  // The first bucket may begin before the window does: it is drawn at the edge.
  const drawn = report.points.filter((p) => Date.parse(p.at) + base.bucketMs > from);
  const words = (v: number) => percentWords(v, t);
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
        when: t.when(p.at),
        value,
        words: value === null ? t('خوانده نشد', 'Not read') : words(value),
        ...(high === null ? {} : { peak: high, peakWords: words(high) }),
      };
    });
  const percent = {
    top: 100,
    ticks: [0, 50, 100].map((at) => ({ at, label: t.percent(at) })),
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
  const whole = (v: number) => t.n(Math.round(v * 10) / 10);
  const limit = (resource: keyof typeof SERVER_THRESHOLDS) => ({
    at: SERVER_THRESHOLDS[resource].degraded,
    label: t(
      `هشدار از ${t.n(SERVER_THRESHOLDS[resource].degraded)}٪`,
      `Warning from ${t.n(SERVER_THRESHOLDS[resource].degraded)}%`,
    ),
  });
  const mean = t(
    'خط: میانگین؛ سایه: بیشترین مقدار در همان بازه',
    'Line: average; shading: highest value in the same interval',
  );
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
      title: t('پردازنده', 'Processor'),
      now: now.cpu_percent === null ? '—' : percentWords(now.cpu_percent, t),
      note: mean,
      points: series(
        (p) => p.cpu,
        words,
        (p) => p.cpu_max,
      ),
      limit: limit('cpu'),
    },
    {
      ...base,
      ...percent,
      title: t('حافظه', 'Memory'),
      now: share(now.memory) === null ? '—' : percentWords(share(now.memory) ?? 0, t),
      note: mean,
      points: series(
        (p) => p.memory,
        words,
        (p) => p.memory_max,
      ),
      limit: limit('memory'),
    },
    {
      ...base,
      ...percent,
      title: t('دیسک', 'Disk'),
      now: share(now.disk) === null ? '—' : percentWords(share(now.disk) ?? 0, t),
      note: t('سهم پرشده از کل دیسک', 'Filled share of the whole disk'),
      points: series((p) => p.disk, words),
      limit: limit('disk'),
    },
    {
      ...base,
      ...percent,
      title: t('انتظار برای دیسک', 'Disk wait'),
      now: now.io_wait_percent === null ? '—' : percentWords(now.io_wait_percent, t),
      note: t(
        'سهمی از زمان که کاری منتظر خواندن یا نوشتن بود',
        'Share of time some work was waiting to read or write',
      ),
      points: series((p) => p.io_wait, words),
    },
    {
      ...base,
      ...scaled(report.points.map(perMinute), whole),
      title: t('پاسخ‌های سایت در دقیقه', 'Site answers per minute'),
      now: last === undefined || perMinute(last) === null ? '—' : whole(perMinute(last) ?? 0),
      note: t('پاسخ‌هایی که API داد، میانگین هر دقیقه', 'Answers the API gave, average per minute'),
      points: series(perMinute, whole),
    },
    {
      ...base,
      ...scaled(
        report.points.map((p) => p.errors),
        whole,
      ),
      title: t('خطاهای سرور', 'Server errors'),
      now: report.points.some((p) => p.errors !== null)
        ? t.n(report.points.reduce((sum, p) => sum + (p.errors ?? 0), 0))
        : '—',
      note: t(
        'جمع پاسخ‌های ناموفق در هر نقطه؛ عدد بالا جمع کل بازه است',
        'Total failed answers at each point; the figure above is the total for the whole range',
      ),
      points: series((p) => p.errors, whole),
      tone: 'danger' as const,
    },
    {
      ...base,
      ...scaled(
        report.points.map((p) => p.database_connections_max),
        whole,
      ),
      title: t('اتصال‌های پایگاه داده', 'Database connections'),
      now: report.database === null ? '—' : t.n(report.database.connections),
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
        label: `${t.n(Math.round(v * 100) / 100)}`,
      })),
      title: t('حجم پایگاه داده (گیگابایت)', 'Database size (GB)'),
      now: report.database === null ? '—' : bytes(report.database.size_bytes, t),
      note: t(
        `محور از ${t.n(low)} گیگابایت شروع می‌شود، نه از صفر`,
        `The axis starts at ${t.n(low)} GB, not at zero`,
      ),
      points: series(
        (p) => p.database_bytes,
        (v) => bytes(v, t),
      ),
    },
  ];
}

function Conditions({ conditions }: { conditions: WatchdogCondition[] }) {
  const t = useT();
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
              <h3 className="font-semibold text-fg">{t(GROUP_WORDS[group])}</h3>
              <span className="text-xs text-muted">
                {bad > 0
                  ? t(
                      `${t.n(bad)} مورد نیازمند توجه از ${t.n(mine.length)}`,
                      `Needs attention: ${t.n(bad)} of ${t.n(mine.length)}`,
                    )
                  : t(
                      `هر ${t.n(mine.length - unsure)} مورد سالم`,
                      `All healthy: ${t.n(mine.length - unsure)}`,
                    )}
                {unsure > 0 && t(` · ${t.n(unsure)} نامعلوم`, ` · ${t.n(unsure)} unknown`)}
              </span>
            </summary>
            <ul className="pb-3">
              {mine.map((c) => (
                <li
                  key={c.key}
                  className="flex items-center justify-between gap-3 py-1.5 text-sm text-fg"
                >
                  <span className="min-w-0">{conditionWords(c.key, t)}</span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted tabular-nums">
                    {observedWords(c, t)}
                    <Badge tone={LEVEL_TONE[c.level]}>{t(LEVEL_WORDS[c.level])}</Badge>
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
  const t = await consoleT();
  const asked = (await searchParams).range;
  const range = CONSOLE_SERVER_RANGES.find((r) => r === asked) ?? 'day';
  const [result, web] = await Promise.all([consoleServer(range), webMemory()]);
  if (!result.ok) {
    return (
      <>
        <PageTitle>{t('وضعیت سرور', 'Server status')}</PageTitle>
        <Card title={t('وضعیت سرور خوانده نشد', 'Server status could not be read')}>
          <p className="text-sm text-muted">
            {t(
              'سرویس سایت پاسخ نداد. این یعنی همین حالا چیزی از کار افتاده یا در حال راه‌اندازی دوباره است؛ یک دقیقه‌ی دیگر صفحه را دوباره باز کنید.',
              'The site service did not answer. This means something is down or restarting right now; open the page again in a minute.',
            )}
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
    ...(database === null ? [t('پایگاه داده پاسخ نداد', 'The database did not answer')] : []),
    ...(redis === null ? [t('Redis پاسخ نداد', 'Redis did not answer')] : []),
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
      ? t('نامعلوم', 'Unknown')
      : t(
          `${duration(c.observed + Math.max(0, (generated - Date.parse(c.checked_at)) / 1000), t)} پیش`,
          `${duration(c.observed + Math.max(0, (generated - Date.parse(c.checked_at)) / 1000), t)} ago`,
        );
  const biggest = database?.tables[0]?.bytes ?? 1;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle
          note={t(
            'مصرف منابع، سرویس‌ها، پشتیبان و هشدارهای سروری که سایت روی آن است.',
            'Resource use, services, backups and warnings of the server the site runs on.',
          )}
        >
          {t('وضعیت سرور', 'Server status')}
        </PageTitle>
        <ServerRefresh renderedAt={generated} />
      </div>

      <section
        data-testid="server-verdict"
        className={`rounded-card border-2 bg-surface p-4 ${LEVEL_TONE[worst].split(' ')[0] ?? ''}`}
      >
        <p className="text-lg font-bold text-fg">
          {worst === 'ok'
            ? t('همه‌چیز روبه‌راه است.', 'All is well.')
            : worst === 'unknown'
              ? stopped
                ? t('وضعیت کامل معلوم نیست.', 'The full state is not known.')
                : t(
                    `خطایی دیده نمی‌شود، ولی ${t.n(unsure.length)} مورد نامعلوم است.`,
                    `No errors are visible, but the state of ${plural(unsure.length, 'item')} is unknown.`,
                  )
              : t(
                  `${t.n(bad.length + silent.length)} مورد به توجه نیاز دارد.`,
                  `Needs attention: ${plural(bad.length + silent.length, 'item')}.`,
                )}
        </p>
        {bad.length + silent.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1.5">
            {silent.map((words) => (
              <li key={words} className="flex flex-wrap items-center gap-2 text-sm text-fg">
                <Badge tone={LEVEL_TONE.failing}>{t(LEVEL_WORDS.failing)}</Badge>
                {words}
              </li>
            ))}
            {bad.map((c) => (
              <li key={c.key} className="flex flex-wrap items-center gap-2 text-sm text-fg">
                <Badge tone={LEVEL_TONE[c.level]}>{t(LEVEL_WORDS[c.level])}</Badge>
                {conditionWords(c.key, t)}
                <span className="text-muted">
                  {t(
                    <>
                      {observedWords(c, t)} · از {t.when(c.since)}
                    </>,
                    <>
                      {observedWords(c, t)} · since {t.when(c.since)}
                    </>,
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {stopped && (
          <p className="mt-2 text-sm font-semibold text-fg" data-testid="watchdog-stopped">
            {t(
              <>
                نگهبان سرور کار نمی‌کند.{' '}
                {checkedAt === null
                  ? 'زمان آخرین سنجش معلوم نیست.'
                  : `آخرین سنجش: ${t.when(checkedAt)}.`}
              </>,
              <>
                The server watchdog is not running.{' '}
                {checkedAt === null
                  ? 'The time of the last check is unknown.'
                  : `Last check: ${t.when(checkedAt)}.`}
              </>,
            )}
          </p>
        )}
        <p className="mt-1 text-sm text-muted">
          {!stopped &&
            checkedAt !== null &&
            t(
              `${t.n(conditions.length)} مورد هر دقیقه سنجیده می‌شود؛ آخرین بار ${t.when(checkedAt)}. `,
              `${plural(conditions.length, 'item')} checked every minute; last time ${t.when(checkedAt)}. `,
            )}
          {now.uptime_seconds !== null &&
            t(
              `سرور ${duration(now.uptime_seconds, t)} است که روشن است.`,
              `The server has been up for ${duration(now.uptime_seconds, t)}.`,
            )}
        </p>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 lg:gap-4 xl:grid-cols-4">
        <Meter title={t('پردازنده', 'Processor')} percent={now.cpu_percent} resource="cpu">
          {now.cores !== null && t(`${t.n(now.cores)} هسته`, `${plural(now.cores, 'core')}`)}
          {load !== null &&
            t(
              ` · بار یک‌دقیقه‌ای ${t.n(Math.round(load * 100) / 100)}`,
              ` · one-minute load ${t.n(Math.round(load * 100) / 100)}`,
            )}
          {now.cpu_steal_percent !== null &&
            now.cpu_steal_percent >= 1 &&
            t(
              ` · ${percentWords(now.cpu_steal_percent, t)} را میزبان برداشته`,
              ` · ${percentWords(now.cpu_steal_percent, t)} taken by the host`,
            )}
        </Meter>
        <Meter title={t('حافظه', 'Memory')} percent={share(now.memory)} resource="memory">
          {amountWords(now.memory, t)}
        </Meter>
        <Meter title={t('دیسک', 'Disk')} percent={disk} resource="disk">
          {now.disk === null
            ? t('خوانده نشد', 'Not read')
            : t(
                `${bytes(now.disk.total - now.disk.used, t)} خالی`,
                `${bytes(now.disk.total - now.disk.used, t)} free`,
              )}
          {report.disk_trend === null
            ? t(
                ' · روند پرشدن پس از سه روز نمونه معلوم می‌شود',
                ' · the filling trend shows after three days of samples',
              )
            : report.disk_trend.days_left === null
              ? t(' · رو به پرشدن نیست', ' · not filling up')
              : t(
                  ` · روزی ${bytes(report.disk_trend.bytes_per_day, t)}؛ حدود ${t.n(report.disk_trend.days_left)} روز تا مرز ${t.n(SERVER_THRESHOLDS.disk.failing)}٪`,
                  ` · ${bytes(report.disk_trend.bytes_per_day, t)} a day; about ${plural(report.disk_trend.days_left, 'day')} until the ${t.n(SERVER_THRESHOLDS.disk.failing)}% limit`,
                )}
        </Meter>
        <Meter title={t('حافظه‌ی کمکی', 'Swap')} percent={share(now.swap)}>
          {t(
            <>{amountWords(now.swap, t)} · به‌تنهایی نشانه‌ی خرابی نیست</>,
            <>{amountWords(now.swap, t)} · not a sign of failure on its own</>,
          )}
        </Meter>
      </div>

      <Card
        title={t('روند', 'Trend')}
        action={
          <nav aria-label={t('بازه‌ی نمودارها', 'Chart range')} className="flex flex-wrap gap-1">
            {CONSOLE_SERVER_RANGES.map((r) => (
              <Link
                key={r}
                href={r === 'day' ? '/server' : `/server?range=${r}`}
                aria-current={r === range ? 'page' : undefined}
                className={`inline-flex min-h-9 items-center rounded-control px-3 text-sm ${
                  r === range ? 'bg-selected font-semibold text-fg' : 'text-muted hover:text-fg'
                }`}
              >
                {t(RANGE_WORDS[r])}
              </Link>
            ))}
          </nav>
        }
      >
        {sampleAge !== null && sampleAge > SERVER_STALE_SECONDS && (
          <p className="mb-3 text-sm text-warning">
            {t(
              <>آخرین نمونه {duration(sampleAge, t)} پیش ثبت شده است؛ نمونه‌برداری ایستاده.</>,
              <>The last sample was recorded {duration(sampleAge, t)} ago; sampling has stopped.</>,
            )}
          </p>
        )}
        {report.oldest_sample_at !== null &&
          generated - Date.parse(report.oldest_sample_at) <
            CONSOLE_SERVER_WINDOWS[range].hours * HOUR_MS && (
            <p className="mb-3 text-sm text-muted">
              {t(
                <>ثبت از {t.when(report.oldest_sample_at)} شروع شده؛ پیش از آن داده‌ای نیست.</>,
                <>
                  Recording started at {t.when(report.oldest_sample_at)}; there is no data before
                  that.
                </>,
              )}
            </p>
          )}
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
          {charts(report, t).map((chart) => (
            <ServerChart key={chart.title} {...chart} />
          ))}
        </div>
        {report.points.length > 0 && (
          <details className="mt-4">
            <summary className="flex min-h-touch cursor-pointer items-center text-sm font-semibold text-accent">
              {t('همین عددها در جدول', 'The same figures in a table')}
            </summary>
            <div
              className="max-h-96 overflow-auto"
              tabIndex={0}
              role="group"
              aria-label={t('جدول نمونه‌ها', 'Sample table')}
            >
              <table className="w-full whitespace-nowrap text-sm tabular-nums">
                <thead className="sticky top-0 bg-surface text-xs text-muted">
                  <tr>
                    {[
                      t('زمان', 'Time'),
                      t('پردازنده', 'Processor'),
                      t('حافظه', 'Memory'),
                      t('دیسک', 'Disk'),
                      t('پاسخ', 'Answers'),
                      t('خطا', 'Errors'),
                      t('اتصال', 'Connections'),
                      t('پایگاه داده', 'Database'),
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
                        {t.when(p.at)}
                      </th>
                      {[
                        p.cpu === null ? '—' : percentWords(p.cpu, t),
                        p.memory === null ? '—' : percentWords(p.memory, t),
                        p.disk === null ? '—' : percentWords(p.disk, t),
                        p.answers === null ? '—' : t.n(p.answers),
                        p.errors === null ? '—' : t.n(p.errors),
                        p.database_connections === null ? '—' : t.n(p.database_connections),
                        p.database_bytes === null ? '—' : bytes(p.database_bytes, t),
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
        <Card title={t('سرویس‌ها', 'Services')}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Service name={t('API سایت', 'Site API')} level={of('http_5xx')?.level ?? 'unknown'}>
              <Fact label={t('حافظه', 'Memory')}>{amountWords(api.memory, t)}</Fact>
              <Fact label={t('روشن از', 'Up since')}>{t.when(api.started_at)}</Fact>
              <Fact label={t('پاسخ در یک ساعت', 'Answers in one hour')}>
                {t.n(api.answers_last_hour)}
              </Fact>
              <Fact label={t('خطا در یک ساعت', 'Errors in one hour')}>
                {t.n(api.errors_last_hour)}
              </Fact>
              <Fact label={t('تأخیر داخلی', 'Internal delay')}>
                {api.event_loop_p99_ms === null
                  ? t('هنوز نه', 'Not yet')
                  : t(
                      `${t.n(Math.round(api.event_loop_p99_ms))} هزارم ثانیه`,
                      `${t.n(Math.round(api.event_loop_p99_ms))} ms`,
                    )}
              </Fact>
            </Service>
            <Service
              name={t('پایگاه داده', 'Database')}
              level={database === null ? 'failing' : 'ok'}
            >
              {database === null ? (
                <p className="py-2 text-sm text-danger">{t('پاسخ نداد.', 'Did not answer.')}</p>
              ) : (
                <>
                  <Fact label={t('زمان پاسخ', 'Response time')}>
                    {t(
                      <>{t.n(database.answered_in_ms)} هزارم ثانیه</>,
                      <>{t.n(database.answered_in_ms)} ms</>,
                    )}
                  </Fact>
                  <Fact label={t('حجم', 'Size')}>{bytes(database.size_bytes, t)}</Fact>
                  <Fact label={t('اتصال', 'Connections')}>
                    {t(
                      <>
                        {t.n(database.connections)} از {t.n(database.max_connections)}
                      </>,
                      <>
                        {t.n(database.connections)} of {t.n(database.max_connections)}
                      </>,
                    )}
                  </Fact>
                  <Fact label={t('خواندن از حافظه', 'Reads from memory')}>
                    {database.cache_hit_percent === null
                      ? '—'
                      : percentWords(database.cache_hit_percent, t)}
                  </Fact>
                </>
              )}
            </Service>
            <Service
              name={t('Redis (صف‌ها)', 'Redis (queues)')}
              level={redis === null ? 'failing' : 'ok'}
            >
              {redis === null ? (
                <p className="py-2 text-sm text-danger">{t('پاسخ نداد.', 'Did not answer.')}</p>
              ) : (
                <>
                  <Fact label={t('زمان پاسخ', 'Response time')}>
                    {t(
                      <>{t.n(redis.answered_in_ms)} هزارم ثانیه</>,
                      <>{t.n(redis.answered_in_ms)} ms</>,
                    )}
                  </Fact>
                  <Fact label={t('حافظه', 'Memory')}>
                    {redis.used_bytes === null
                      ? '—'
                      : redis.max_bytes === null
                        ? bytes(redis.used_bytes, t)
                        : amountWords({ used: redis.used_bytes, total: redis.max_bytes }, t)}
                  </Fact>
                  <Fact label={t('اتصال', 'Connections')}>
                    {redis.clients === null ? '—' : t.n(redis.clients)}
                  </Fact>
                </>
              )}
            </Service>
            <Service
              name={t('صفحه‌ها و مدل', 'Pages and model')}
              level={of('model_service')?.level ?? 'unknown'}
            >
              <Fact label={t('حافظه‌ی وب', 'Web memory')}>{amountWords(web, t)}</Fact>
              <Fact label={t('سرویس مدل', 'Model service')}>
                {t(LEVEL_WORDS[of('model_service')?.level ?? 'unknown'])}
              </Fact>
            </Service>
          </div>
        </Card>

        <div className="flex flex-col gap-4 lg:gap-5">
          <Card title={t('پشتیبان', 'Backup')}>
            <dl>
              <Fact label={t('آخرین پشتیبان سالم', 'Last good backup')}>{ago(backup)}</Fact>
              <Fact label={t('فضای بیرون از سرور', 'Off-server space')}>
                {remote?.observed == null
                  ? t('نامعلوم', 'Unknown')
                  : t(
                      `${percentWords(remote.observed, t)} از ۱۰ گیگابایت`,
                      `${percentWords(remote.observed, t)} of 10 GB`,
                    )}
              </Fact>
              <Fact label={t('آخرین تمرین بازگرداندن', 'Last restore drill')}>{ago(drill)}</Fact>
            </dl>
          </Card>
          <Card title={t('بزرگ‌ترین جدول‌ها', 'Largest tables')}>
            {database === null ? (
              <p className="text-sm text-muted">
                {t('پایگاه داده پاسخ نداد.', 'The database did not answer.')}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {database.tables.map((table) => (
                  <li key={table.name} className="text-sm">
                    <div className="flex justify-between gap-3">
                      <span dir="ltr" className="truncate text-muted">
                        {table.name}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-fg">
                        {bytes(table.bytes, t)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-pill bg-surface-raised" aria-hidden="true">
                      <div
                        className="h-full rounded-pill bg-model"
                        style={{ inlineSize: `${String((100 * table.bytes) / biggest)}%` }}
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
        <Card title={t('همه‌ی سنجش‌ها', 'All checks')}>
          {watchdog === null ? (
            <p className="text-sm text-muted">
              {t('سنجش‌ها خوانده نشد.', 'The checks could not be read.')}
            </p>
          ) : (
            <Conditions conditions={conditions} />
          )}
        </Card>
        <Card title={t('رویدادهای اخیر', 'Recent events')}>
          {watchdog === null || watchdog.events.length === 0 ? (
            <p className="text-sm text-muted">
              {t('رویدادی ثبت نشده است.', 'No event has been recorded.')}
            </p>
          ) : (
            <ul>
              {watchdog.events.slice(0, EVENTS_SHOWN).map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-default py-2 text-sm last:border-b-0"
                >
                  <span className="text-fg">
                    {conditionWords(e.condition, t)}: {t(EVENT_WORDS[e.kind])}
                  </span>
                  <span className="text-xs text-caption">{t.when(e.at)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">
            {t(
              'این صفحه مصرف جداگانه‌ی پایگاه داده، مدل و ویدیوساز از پردازنده و حافظه، و ترافیک شبکه‌ی سرور را اندازه نمی‌گیرد؛ مصرف آن‌ها در عددهای کل سرور هست.',
              'This page does not measure the separate processor and memory use of the database, the model and the video maker, or the server’s network traffic; their use is included in the server’s total figures.',
            )}
          </p>
        </Card>
      </div>
    </>
  );
}
