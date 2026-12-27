import type { Metadata } from 'next';
import type { ConsoleProviders, ConsoleProviderStatus, ConsoleReport } from '@fmip/contracts';
import { CONSOLE_PROVIDER_STATUSES } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleSnapshot } from '@/lib/console-api';
import {
  ConfidenceBadge,
  ProviderCard,
  STATUS_WORDS,
  ScoreCell,
  SortHead,
  StatusBadge,
  TotalCell,
  UNVERIFIED,
  type View,
  type ViewParams,
  viewOf,
  priceText,
  sortProviders,
  dirOf,
  factOf,
  trialText,
  viewHref,
  weightedTotal,
} from '../../providers';
import { Card, PageTitle } from '../../ui';
import { useT } from '#console-t';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import { Own } from '../../own';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('مقایسه‌ی ارائه‌دهنده‌های داده', 'Data provider comparison') };
}

/** Past this, the research is old enough that prices and terms may have changed (rule 4). */
const STALE_DAYS = 60;

type Props = { searchParams: Promise<ViewParams> };

const SECTIONS = [
  { id: 'summary', title: { fa: 'خلاصه و پیشنهاد', en: 'Summary and recommendation' } },
  { id: 'matrix', title: { fa: 'جدول مقایسه', en: 'Comparison table' } },
  { id: 'plans', title: { fa: 'پلن‌ها و قیمت‌ها', en: 'Plans and prices' } },
  { id: 'providers', title: { fa: 'جزئیات هر ارائه‌دهنده', en: 'Each provider in detail' } },
  { id: 'next', title: { fa: 'گام‌های بعد', en: 'Next steps' } },
];

/**
 * The football data providers' comparison (T-1830, D-423): the research
 * agent's file on the maintainer's computer, carried in the snapshot. The
 * summary with the recommendation and what we use now; a matrix of scores,
 * sortable and filterable by the address (no script, so it works the same on
 * a phone); the plans; a card per provider with its facts and their sources;
 * the next steps. A missing file is said, never filled in (rule 3).
 */
export default async function ConsoleProvidersPage({ searchParams }: Props) {
  const t = await consoleT();
  const [snapshot, raw] = await Promise.all([consoleSnapshot(), searchParams]);
  const comparison = snapshot.ok ? (snapshot.data.snapshot?.providers ?? null) : null;
  // The research's full written report, when the snapshot carries it (the business adviser's).
  const report = snapshot.ok
    ? (snapshot.data.snapshot?.reports ?? [])
        .filter((r) => r.agent === 'business-adviser' && /provider/i.test(r.path))
        .sort((a, b) => b.date.localeCompare(a.date))[0]
    : undefined;

  if (!snapshot.ok) {
    return (
      <>
        <PageTitle>{t('مقایسه‌ی ارائه‌دهنده‌های داده', 'Data provider comparison')}</PageTitle>
        <Card>
          <p className="text-sm text-danger" role="alert">
            {t(
              'داده‌ی کنسول خوانده نشد. چند دقیقه‌ی دیگر دوباره سر بزنید.',
              'The console’s data could not be read. Try again in a few minutes.',
            )}
          </p>
        </Card>
      </>
    );
  }
  if (comparison === null) {
    return (
      <>
        <Heading report={report} />
        <Card>
          <p className="text-sm text-muted" data-coverage="not_supplied">
            {t(
              <>
                مقایسه هنوز از رایانه نرسیده است. وقتی پژوهش فایل{' '}
                <span dir="ltr">E:/FMIP/ops/providers/comparison.json</span> را نوشت، با هم‌گام‌سازی
                بعدی اینجا می‌آید.
              </>,
              <>
                The comparison has not come from the computer yet. Once the research has written the
                file <span dir="ltr">E:/FMIP/ops/providers/comparison.json</span>, it appears here
                with the next sync.
              </>,
            )}
          </p>
        </Card>
      </>
    );
  }
  return (
    <Comparison comparison={comparison} view={viewOf(raw, comparison.criteria)} report={report} />
  );
}

function Heading({
  comparison,
  report,
}: {
  comparison?: ConsoleProviders;
  report?: ConsoleReport;
}) {
  const t = useT();
  const ageDays =
    comparison === undefined
      ? 0
      : (new Date().getTime() - new Date(comparison.updated_at).getTime()) / 86_400_000;
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-xl font-bold">
        {t('مقایسه‌ی ارائه‌دهنده‌های داده', 'Data provider comparison')}
      </h1>
      <p className="max-w-measure text-sm text-muted">
        {t(
          'ارائه‌دهنده‌های API داده‌ی فوتبال، سنجیده با معیارهای خود پروژه. این صفحه فقط آنچه پژوهش نوشته نشان می‌دهد؛ چیزی نمی‌خرد و تصمیمی نمی‌گیرد.',
          'Football data API providers, scored against the project’s own criteria. This page only shows what the research wrote; it buys nothing and decides nothing.',
        )}
      </p>
      {comparison !== undefined && (
        <p className={`text-xs ${ageDays > STALE_DAYS ? 'text-warning' : 'text-caption'}`}>
          {t(
            <>
              آخرین به‌روزرسانی پژوهش: {t.when(comparison.updated_at)}
              {ageDays > STALE_DAYS &&
                ` — بیش از ${t.n(STALE_DAYS)} روز گذشته؛ قیمت‌ها و شرایط ممکن است عوض شده باشند.`}
            </>,
            <>
              Research last updated: {t.when(comparison.updated_at)}{' '}
              {ageDays > STALE_DAYS &&
                ` — more than ${plural(STALE_DAYS, 'day')} ago; prices and terms may have changed.`}
            </>,
          )}
        </p>
      )}
      {report !== undefined && (
        <Link
          href={`/reports?path=${encodeURIComponent(report.path)}`}
          className="self-start text-sm text-accent underline underline-offset-2"
          data-testid="full-report"
        >
          {t(
            <>گزارش کامل پژوهش ({t.when(report.date, false)})</>,
            <>The full research report ({t.when(report.date, false)})</>,
          )}
        </Link>
      )}
    </div>
  );
}

function Comparison({
  comparison,
  view,
  report,
}: {
  comparison: ConsoleProviders;
  view: View;
  report: ConsoleReport | undefined;
}) {
  const t = useT();
  const { criteria } = comparison;
  const shown = sortProviders(
    comparison.providers.filter((p) => view.status === 'all' || p.status === view.status),
    criteria,
    view.sort,
    view.dir,
    view.verifiedOnly,
  );
  const allWeight = criteria.reduce((a, c) => a + c.weight, 0);
  const facts = comparison.providers.flatMap((p) => Object.values(p.facts));
  const unverified = facts.filter((f) => !f.verified).length;
  const counts = Object.fromEntries(
    CONSOLE_PROVIDER_STATUSES.map((s) => [
      s,
      comparison.providers.filter((p) => p.status === s).length,
    ]),
  ) as Record<ConsoleProviderStatus, number>;

  return (
    <>
      <Heading comparison={comparison} report={report} />
      <nav
        aria-label={t('بخش‌های صفحه', 'Parts of the page')}
        className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]"
      >
        <ul className="flex gap-1.5">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="inline-flex min-h-touch items-center whitespace-nowrap rounded-pill border border-default bg-surface px-3 text-sm text-fg hover:border-strong"
              >
                {t(s.title)}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {comparison.skipped > 0 && (
        <p className="rounded-tile border border-warning p-3 text-sm text-warning" role="status">
          {t(
            <>
              {t.n(comparison.skipped)} مورد از فایل پژوهش بررسی را رد نکرد و نشان داده نمی‌شود؛ روی
              رایانه <span dir="ltr">providers-check</span> فهرستشان را می‌دهد.
            </>,
            <>
              {plural(comparison.skipped, 'entry', 'entries')} in the research file did not pass the
              check and {comparison.skipped === 1 ? 'is' : 'are'} not shown;{' '}
              <span dir="ltr">providers-check</span> on the computer lists them.
            </>,
          )}
        </p>
      )}

      <section id="summary" className="grid scroll-mt-20 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-2 rounded-card border-2 border-brand bg-surface p-4 md:p-5 lg:col-span-2">
          <h2 className="text-base font-bold text-fg">
            {t('پیشنهاد پژوهش', 'The research’s recommendation')}
          </h2>
          <p
            className="max-w-measure text-sm leading-7 text-fg"
            dir={t.own(comparison.recommendation_fa)}
          >
            {comparison.recommendation_fa ??
              t('پژوهش پیشنهادی ننوشته است.', 'The research wrote no recommendation.')}
          </p>
          <p className="text-xs text-caption">
            {t(
              'پیشنهاد عامل پژوهش است، نه تصمیم؛ خرید یا تغییر ارائه‌دهنده با نگهدارنده است.',
              'This is the research agent’s recommendation, not a decision; buying from or changing a provider is up to the maintainer.',
            )}
          </p>
        </div>
        <div className="flex flex-col gap-2 rounded-card border border-default bg-surface p-4 md:p-5">
          <h2 className="text-base font-bold text-fg">
            {t('آنچه الان به کار می‌بریم', 'What we use now')}
          </h2>
          <p className="text-sm leading-7 text-fg" dir={t.own(comparison.current_stack_fa)}>
            {comparison.current_stack_fa ?? t('نیامده است.', 'Not supplied.')}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-3 lg:col-span-3">
          <Figure label={t('ارائه‌دهنده', 'Providers')} value={t.n(comparison.providers.length)} />
          <Figure label={t('معیار', 'Criteria')} value={t.n(criteria.length)} />
          <Figure
            label={t(`واقعیت ${UNVERIFIED.fa}`, `${UNVERIFIED.en} facts`)}
            value={t(
              `${t.n(unverified)} از ${t.n(facts.length)}`,
              `${t.n(unverified)} of ${t.n(facts.length)}`,
            )}
            tone={unverified > 0 ? 'text-warning' : 'text-fg'}
          />
        </div>
        {(comparison.needs_fa.length > 0 || comparison.method_fa !== null) && (
          <div className="grid gap-4 lg:col-span-3 lg:grid-cols-2">
            {comparison.needs_fa.length > 0 && (
              <Card title={t('نیازهای پروژه', 'What the project needs')}>
                <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-fg">
                  {comparison.needs_fa.map((need) => (
                    <li key={need}>
                      <Own>{need}</Own>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {comparison.method_fa !== null && (
              <Card title={t('روش سنجش', 'How they were scored')}>
                <p className="text-sm leading-7 text-muted" dir={t.own(comparison.method_fa)}>
                  {comparison.method_fa}
                </p>
              </Card>
            )}
          </div>
        )}
      </section>

      <section
        id="matrix"
        className="flex scroll-mt-20 flex-col gap-3 rounded-card border border-default bg-surface p-4 md:p-5"
      >
        <h2 className="text-base font-bold text-fg">{t('جدول مقایسه', 'Comparison table')}</h2>
        <Filters view={view} counts={counts} total={comparison.providers.length} />
        <Legend />
        {shown.length === 0 ? (
          <p className="text-sm text-muted">
            {t('ارائه‌دهنده‌ای با این وضعیت نیست.', 'No provider has this status.')}
          </p>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0" data-testid="matrix">
            <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-sm">
              <caption className="sr-only">
                {t(
                  'نمره‌ی هر ارائه‌دهنده روی هر معیار از ۱ تا ۵ و جمع وزنی',
                  'Each provider’s score from 1 to 5 on every criterion, and the weighted total',
                )}
              </caption>
              <thead>
                <tr className="align-bottom text-xs">
                  <th
                    scope="col"
                    className="sticky start-0 z-10 border-b border-default bg-surface pe-3 text-start font-bold"
                    aria-sort={
                      view.sort === 'name'
                        ? view.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : undefined
                    }
                  >
                    <SortHead view={view} sort="name" firstDir="asc">
                      {t('ارائه‌دهنده', 'Provider')}
                    </SortHead>
                  </th>
                  {criteria.map((c) => (
                    <th
                      key={c.key}
                      scope="col"
                      className="border-b border-default px-1 text-center font-bold"
                      aria-sort={
                        view.sort === `c:${c.key}`
                          ? view.dir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : undefined
                      }
                    >
                      <SortHead view={view} sort={`c:${c.key}`}>
                        <span className="flex flex-col items-center">
                          <span>
                            <Own>{c.label_fa}</Own>
                          </span>
                          <span className="font-normal text-caption">
                            {t(<>وزن </>, <>Weight </>)}
                            {allWeight === 0
                              ? t.n(c.weight)
                              : t(
                                  `${t.n(Math.round((c.weight / allWeight) * 100))}٪`,
                                  `${t.n(Math.round((c.weight / allWeight) * 100))}%`,
                                )}
                          </span>
                        </span>
                      </SortHead>
                    </th>
                  ))}
                  <th
                    scope="col"
                    className="border-b border-default ps-3 text-start font-bold"
                    aria-sort={
                      view.sort === 'total'
                        ? view.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : undefined
                    }
                  >
                    <SortHead view={view} sort="total">
                      {t('جمع وزنی', 'Weighted total')}
                    </SortHead>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.key} data-testid="matrix-row" data-provider={p.key}>
                    <th
                      scope="row"
                      className="sticky start-0 z-10 border-b border-default bg-surface py-2 pe-3 text-start align-middle font-normal"
                    >
                      <a
                        href={`#p-${p.key}`}
                        className="font-bold text-fg hover:underline"
                        dir="ltr"
                      >
                        {p.name}
                      </a>
                      <div className="mt-1">
                        <StatusBadge status={p.status} />
                      </div>
                    </th>
                    {criteria.map((c) => {
                      const fact = factOf(p, c.key);
                      return (
                        <td
                          key={c.key}
                          className="border-b border-default px-1 py-2 text-center align-middle"
                        >
                          <ScoreCell
                            fact={fact}
                            muted={view.verifiedOnly && fact !== undefined && !fact.verified}
                          />
                        </td>
                      );
                    })}
                    <td className="border-b border-default py-2 ps-3 align-middle">
                      <TotalCell total={weightedTotal(p, criteria, view.verifiedOnly)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-caption">
          {t(
            <>
              جمع وزنی = مجموع (وزن × نمره) ÷ مجموع وزن معیارهای نمره‌دار. معیار بی‌نمره هیچ عددی
              فرض نمی‌شود؛ زیر جمع نوشته می‌شود چند معیار و چه سهمی از وزن شمرده شد.
              {view.verifiedOnly && ' اکنون فقط نمره‌های تأییدشده شمرده می‌شوند.'}
            </>,
            <>
              Weighted total = the sum of (weight × score) ÷ the sum of the weights of the scored
              criteria. A criterion with no score is never given a number; under each total it says
              how many criteria, and what share of the weight, were counted.{' '}
              {view.verifiedOnly && ' Only verified scores are counted now.'}
            </>,
          )}
        </p>
      </section>

      <section id="plans" className="scroll-mt-20">
        <Card title={t('پلن‌ها و قیمت‌ها', 'Plans and prices')}>
          <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
            <table className="w-full min-w-[36rem] text-sm" data-testid="plans">
              <caption className="sr-only">
                {t(
                  'پلن‌های هر ارائه‌دهنده با قیمت ماهانه',
                  'Each provider’s plans with their monthly price',
                )}
              </caption>
              <thead>
                <tr className="text-start text-xs text-muted">
                  <th scope="col" className="border-b border-default py-2 pe-3 text-start">
                    {t('ارائه‌دهنده', 'Provider')}
                  </th>
                  <th scope="col" className="border-b border-default py-2 pe-3 text-start">
                    {t('پلن', 'Plan')}
                  </th>
                  <th scope="col" className="border-b border-default py-2 pe-3 text-start">
                    {t('قیمت ماهانه', 'Monthly price')}
                  </th>
                  <th scope="col" className="border-b border-default py-2 pe-3 text-start">
                    {t('سقف درخواست', 'Request limit')}
                  </th>
                  <th scope="col" className="border-b border-default py-2 pe-3 text-start">
                    {t('رقابت‌ها', 'Competitions')}
                  </th>
                  <th scope="col" className="border-b border-default py-2 text-start">
                    {t('دوره‌ی آزمایشی', 'Trial')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.flatMap((p) =>
                  p.plans.length === 0
                    ? [
                        <tr key={p.key}>
                          <th
                            scope="row"
                            className="border-b border-default py-2 pe-3 text-start font-bold"
                            dir="ltr"
                          >
                            {p.name}
                          </th>
                          <td colSpan={5} className="border-b border-default py-2 text-caption">
                            {t('پلنی نیامده است.', 'No plans supplied.')}
                          </td>
                        </tr>,
                      ]
                    : p.plans.map((plan, i) => (
                        <tr
                          key={`${p.key}-${plan.name}-${i}`}
                          className={p.status === 'current' ? 'bg-brand/5' : undefined}
                        >
                          {i === 0 && (
                            <th
                              scope="rowgroup"
                              rowSpan={p.plans.length}
                              className="border-b border-default py-2 pe-3 text-start align-top font-bold"
                            >
                              <span dir="ltr">{p.name}</span>
                            </th>
                          )}
                          <td className="border-b border-default py-2 pe-3" dir="ltr">
                            <span className="block text-start">{plan.name}</span>
                          </td>
                          <td className="border-b border-default py-2 pe-3 tabular-nums">
                            {priceText(plan, t)}
                          </td>
                          <td className="border-b border-default py-2 pe-3">
                            <span dir={dirOf(plan.requests)}>{plan.requests ?? '—'}</span>
                          </td>
                          <td className="border-b border-default py-2 pe-3">
                            <span dir={dirOf(plan.leagues)}>{plan.leagues ?? '—'}</span>
                          </td>
                          <td className="border-b border-default py-2">
                            <Own>{trialText(plan, t)}</Own>
                          </td>
                        </tr>
                      )),
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-caption">
            {t(
              'قیمت‌ها به ارز خود هر ارائه‌دهنده است و با هم جمع یا تبدیل نمی‌شوند. «منتشر نشده» یعنی قیمت فقط با قرارداد معلوم می‌شود.',
              'Prices are in each provider’s own currency and are never added up or converted. “Not published” means the price is only known from a contract.',
            )}
          </p>
        </Card>
      </section>

      <section id="providers" className="flex scroll-mt-20 flex-col gap-4">
        <h2 className="text-base font-bold text-fg">
          {t('جزئیات هر ارائه‌دهنده', 'Each provider in detail')}
        </h2>
        {shown.map((p) => (
          <ProviderCard
            key={p.key}
            provider={p}
            criteria={criteria}
            verifiedOnly={view.verifiedOnly}
          />
        ))}
      </section>

      <section id="next" className="scroll-mt-20">
        <Card title={t('گام‌های بعد', 'Next steps')}>
          {comparison.next_steps_fa.length === 0 ? (
            <p className="text-sm text-muted">
              {t('پژوهش گام بعدی ننوشته است.', 'The research wrote no next step.')}
            </p>
          ) : (
            <ol className="flex flex-col gap-2 text-sm text-fg">
              {comparison.next_steps_fa.map((step, i) => (
                <li key={step} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-pill bg-brand text-xs font-bold text-on-brand">
                    {t.n(i + 1)}
                  </span>
                  <span className="pt-0.5">
                    <Own>{step}</Own>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </section>
    </>
  );
}

function Figure({
  label,
  value,
  tone = 'text-fg',
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="rounded-tile border border-default bg-surface p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-lg font-bold ${tone}`}>{value}</div>
    </div>
  );
}

function Filters({
  view,
  counts,
  total,
}: {
  view: View;
  counts: Record<ConsoleProviderStatus, number>;
  total: number;
}) {
  const t = useT();
  const chip = (active: boolean) =>
    `inline-flex min-h-touch items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
      active
        ? 'border-brand bg-brand font-bold text-on-brand'
        : 'border-default bg-surface text-muted hover:text-fg'
    }`;
  const tabs: (ConsoleProviderStatus | 'all')[] = ['all', ...CONSOLE_PROVIDER_STATUSES];
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
      <nav
        aria-label={t('وضعیت ارائه‌دهنده', 'Provider status')}
        className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]"
      >
        <ul className="flex gap-1.5">
          {tabs.map((tab) => (
            <li key={tab}>
              <Link
                href={viewHref(view, { status: tab })}
                aria-current={view.status === tab ? 'page' : undefined}
                className={chip(view.status === tab)}
              >
                {tab === 'all' ? t('همه', 'All') : t(STATUS_WORDS[tab])}
                <span className="text-xs">{t.n(tab === 'all' ? total : counts[tab])}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <Link
        href={viewHref(view, { verifiedOnly: !view.verifiedOnly })}
        aria-pressed={view.verifiedOnly}
        className={chip(view.verifiedOnly)}
        data-testid="verified-only"
      >
        {t(
          <>
            <span aria-hidden="true">{view.verifiedOnly ? '☑' : '☐'}</span>
            فقط نمره‌های تأییدشده
          </>,
          <>
            <span aria-hidden="true">{view.verifiedOnly ? '☑' : '☐'}</span> Verified scores only
          </>,
        )}
      </Link>
    </div>
  );
}

function Legend() {
  const t = useT();
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted"
      aria-label={t('راهنمای رنگ‌ها', 'Guide to the colours')}
    >
      <span className="flex items-center gap-1">
        <span>{t('ضعیف', 'Poor')}</span>
        {[1, 2, 3, 4, 5].map((n) => (
          <ScoreCell
            key={n}
            fact={{
              value_fa: '',
              score: n,
              source_url: null,
              source_note: null,
              checked: null,
              verified: true,
            }}
            muted={false}
          />
        ))}
        <span>{t('عالی', 'Excellent')}</span>
      </span>
      <span className="flex items-center gap-1">
        <ScoreCell
          fact={{
            value_fa: t(UNVERIFIED),
            score: 3,
            source_url: null,
            source_note: null,
            checked: null,
            verified: false,
          }}
          muted={false}
        />
        <span>
          {t(
            <>لبه‌ی خط‌چین و «؟» = {UNVERIFIED.fa}</>,
            <>Dashed edge and “?” = {UNVERIFIED.en.toLowerCase()}</>,
          )}
        </span>
      </span>
      <span>{t('«—» = داده نیامده', '“—” = no data supplied')}</span>
      <ConfidenceBadge confidence="high" />
      <span>{t('= اطمینان پژوهش به کل ردیف', '= the research’s confidence in the whole row')}</span>
    </div>
  );
}
