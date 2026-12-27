import { ConsoleLink as Link } from '@/app/console/console-link';
import type { Metadata } from 'next';
import { consoleHeartbeat, consoleMe, consoleSnapshot } from '@/lib/console-api';
import { consoleUrl } from '@/lib/console-base';
import { TriageCounts, TriageRow } from '../../findings';
import { Pager, pageOf } from '../../pager';
import {
  TRIAGE_GROUPS,
  type TriageGroup,
  matchesSearch,
  triageCounts,
  triageGroup,
} from '../../triage';
import { Card, PageTitle, SEVERITY_WORDS, agentTitle, inputClass } from '../../ui';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('یافته‌ها', 'Findings') };
}

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : '';

/** `?status=`: one of the five groups or `all`; the older `open` and `fixed` still land where they did. */
function groupOf(status: string): TriageGroup | 'all' {
  if (status === 'all') return 'all';
  if (status === 'fixed') return 'closed';
  return TRIAGE_GROUPS.find((group) => group === status) ?? 'needs';
}

/** How many findings a page of the list holds (T-2208): the whole list was over a megabyte. */
const PAGE_SIZE = 25;
const SEVERITIES = ['critical', 'major', 'minor', 'info'] as const;

/**
 * Every agent's findings (T-1698, D-340), and settled here (T-1908, D-456
 * point 2): the five counts, and on each finding its triage. Searched and
 * filtered by one form that works without a script, 25 to a page (T-2208).
 */
export default async function ConsoleFindingsPage({ searchParams }: Search) {
  const t = await consoleT();
  const query = await searchParams;
  const filter = {
    q: one(query.q).trim().slice(0, 100),
    agent: one(query.agent),
    severity: one(query.severity),
  };
  const group = groupOf(one(query.status));
  const [result, heartbeat, me, action] = await Promise.all([
    consoleSnapshot(),
    consoleHeartbeat(),
    consoleMe(),
    consoleUrl('/findings'),
  ]);
  const snapshot = result.ok ? result.data.snapshot : null;
  const all = snapshot?.findings ?? [];
  // The counts are of what the search and the filters leave, so they sum to that total.
  const inScope = all.filter(
    (f) =>
      (filter.agent === '' || f.agent === filter.agent) &&
      (filter.severity === '' || f.severity === filter.severity) &&
      matchesSearch(f, filter.q),
  );
  const found = group === 'all' ? inScope : inScope.filter((f) => triageGroup(f) === group);
  const { page, pages } = pageOf(one(query.page), found.length, PAGE_SIZE);
  const shown = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const href = (change: { status?: string; page?: number }) => {
    const next = {
      ...filter,
      status: change.status ?? group,
      page: change.page !== undefined && change.page > 1 ? String(change.page) : '',
    };
    const params = new URLSearchParams(Object.entries(next).filter(([, v]) => v !== ''));
    return `/findings?${params.toString()}`;
  };
  const agents = [...new Set(all.map((f) => f.agent))].sort();
  const filtered = Object.values(filter).some((value) => value !== '');
  const context = {
    heartbeat: heartbeat.ok ? heartbeat.data : null,
    me: me.ok ? me.data : null,
    now: new Date(),
  };

  return (
    <>
      <PageTitle>{t('یافته‌ها', 'Findings')}</PageTitle>
      <TriageCounts
        counts={triageCounts(inScope)}
        current={group}
        hrefOf={(status) => href({ status })}
      />
      <form
        action={action}
        method="get"
        role="search"
        className="grid grid-cols-2 items-end gap-2 md:grid-cols-[2fr_1fr_1fr_auto_auto]"
      >
        <input type="hidden" name="status" value={group} />
        <label className="col-span-2 flex flex-col gap-1 text-xs text-muted md:col-span-1">
          {t('جست‌وجو در شناسه، عنوان و شواهد', 'Search id, title and evidence')}
          <input type="search" name="q" defaultValue={filter.q} dir="auto" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t('عامل', 'Agent')}
          <select name="agent" defaultValue={filter.agent} className={inputClass}>
            <option value="">{t('همه‌ی عامل‌ها', 'All agents')}</option>
            {agents.map((agent) => (
              <option key={agent} value={agent}>
                {agentTitle(agent, t)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t('شدت', 'Severity')}
          <select name="severity" defaultValue={filter.severity} className={inputClass}>
            <option value="">{t('همه‌ی شدت‌ها', 'All severities')}</option>
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {t(SEVERITY_WORDS[severity])}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="min-h-touch rounded-control border border-strong px-4 text-sm font-bold text-fg hover:bg-surface-raised"
        >
          {t('نمایش', 'Show')}
        </button>
        {filtered && (
          <Link
            href={`/findings?status=${group}`}
            className="inline-flex min-h-touch items-center justify-center px-2 text-sm text-muted underline underline-offset-4"
          >
            {t('پاک کردن', 'Clear')}
          </Link>
        )}
      </form>
      <Card title={t(`${t.n(found.length)} یافته`, `${plural(found.length, 'finding')}`)}>
        {!result.ok ? (
          <p className="text-sm text-muted">
            {t(
              'یافته‌ها خوانده نشد؛ کمی بعد دوباره باز کنید.',
              'The findings could not be read; open the page again shortly.',
            )}
          </p>
        ) : found.length === 0 ? (
          <p className="text-sm text-muted">
            {filtered
              ? t(
                  'با این جست‌وجو و فیلترها یافته‌ای نیست.',
                  'No finding matches this search and these filters.',
                )
              : t('در این دسته یافته‌ای نیست.', 'No finding in this group.')}
          </p>
        ) : (
          <ul>
            {shown.map((finding) => (
              <TriageRow key={finding.id} finding={finding} context={context} />
            ))}
          </ul>
        )}
        <Pager
          page={page}
          pages={pages}
          hrefOf={(to) => href({ page: to })}
          label={t('صفحه‌های یافته‌ها', 'Findings pages')}
        />
      </Card>
    </>
  );
}
