import type {
  ConsoleLabEntry,
  ConsoleLabGroup,
  ConsoleLabGroupKey,
  ConsoleLabJudgement,
  ConsoleLabVerdict,
  ConsoleModelLab,
  ConsoleReport,
} from '@fmip/contracts';
import { CONSOLE_MODEL_PAIRED_MINIMUM } from '@fmip/contracts/console';
import type { ReactNode } from 'react';
import { ConsoleLink as Link } from './console-link';
import { DifferenceStrip, score, signed } from './model-charts';
import { Badge } from './ui';
import { useT } from '#console-t';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { Own } from './own';

/**
 * The model lab's ledger on the console (T-1752, D-371): everything ever
 * tested, as the snapshot carries it from the model scientist's file. The
 * page computes nothing from it and judges nothing: a forest plot of every
 * measured difference on one scale (left is better), one row per entry and
 * one per large family, then a card per entry with why it was tried, what
 * was measured and why it was set aside, with its decision. Verdicts have a
 * glyph and a word, never colour alone; a figure with no interval is drawn
 * hollow; an entry with no difference shows its count or its words.
 */

export const VERDICT_WORDS: Record<ConsoleLabVerdict, Words> = {
  adopted: { fa: 'پذیرفته شد', en: 'Accepted' },
  rejected: { fa: 'رد شد', en: 'Rejected' },
  insufficient: { fa: 'مسابقه‌ی کافی نبود', en: 'Too few matches' },
  parked: { fa: 'در انتظار تصمیم', en: 'Waiting for a decision' },
  running: { fa: 'در حال اجرا', en: 'Running' },
  scheduled: { fa: 'برنامه‌ریزی‌شده', en: 'Scheduled' },
  not_run: { fa: 'اجرا نشد', en: 'Not run' },
};

const VERDICT_GLYPHS: Record<ConsoleLabVerdict, string> = {
  adopted: '✓',
  rejected: '×',
  insufficient: '◔',
  parked: '‖',
  running: '▶',
  scheduled: '▶',
  not_run: '◌',
};

/** The groups of the forest, largest and most asked about first. */
const VERDICT_ORDER: ConsoleLabVerdict[] = [
  'rejected',
  'insufficient',
  'adopted',
  'running',
  'scheduled',
  'parked',
  'not_run',
];

export const GROUP_WORDS: Record<ConsoleLabGroupKey, Words> = {
  football_data: { fa: 'لیگ‌های football-data', en: 'football-data leagues' },
  our_records: { fa: 'سوابق خود ما', en: 'Our own records' },
  cross_league: { fa: 'مسابقه‌های میان‌لیگی', en: 'Cross-league matches' },
  all: { fa: 'همه', en: 'All' },
};

const GROUP_MARK: Record<ConsoleLabGroupKey, 'circle' | 'diamond' | 'square'> = {
  football_data: 'circle',
  our_records: 'diamond',
  cross_league: 'square',
  all: 'circle',
};

const RESULT_WORDS: Record<ConsoleLabGroup['result'], Words> = {
  passed: { fa: 'گذشت', en: 'Passed' },
  failed: { fa: 'رد شد', en: 'Rejected' },
  insufficient: { fa: 'کافی نبود', en: 'Not enough' },
  not_judged: { fa: 'داوری نشد', en: 'Not judged' },
};

/** The forest's scale: a log-loss difference per match, ±0.02 on every row. */
const FOREST_HALF = 0.02;
/** A family of this many entries is one row of the forest and one card. */
const BIG_FAMILY = 5;

export const VerdictBadge = ({ verdict }: { verdict: ConsoleLabVerdict }) => {
  const t = useT();
  return (
    <Badge
      tone={
        verdict === 'adopted'
          ? 'border-model text-model'
          : verdict === 'rejected'
            ? 'border-strong text-fg'
            : 'border-default text-muted'
      }
    >
      <span aria-hidden="true" className="me-1">
        {VERDICT_GLYPHS[verdict]}
      </span>
      {t(VERDICT_WORDS[verdict])}
    </Badge>
  );
};

const Ltr = ({ children }: { children: ReactNode }) => (
  <span dir="ltr" className="font-mono text-[0.8125rem]">
    {children}
  </span>
);

const anchor = (key: string) => `t-${key.replace(/[^a-z0-9_-]/g, '')}`;

/** One group's difference in words, `−۰٫۰۰۳۲ [−۰٫۰۰۵۲، −۰٫۰۰۱۰]`, or the words for none. */
function differenceWords(group: ConsoleLabGroup, t: ConsoleT): string {
  if (group.difference === null) return t('اختلافی ثبت نشده', 'No difference recorded');
  const interval =
    group.low !== null && group.high !== null
      ? t(
          ` [${signed(group.low, t)}، ${signed(group.high, t)}]`,
          ` [${signed(group.low, t)}, ${signed(group.high, t)}]`,
        )
      : t(' (بدون بازه)', ' (no interval)');
  return `${signed(group.difference, t)}${interval}`;
}

/** Some conditions are judged against the one-third guess, not a version: ln 3, as the file rounds it. */
const againstGuess = (group: ConsoleLabGroup): boolean =>
  group.reference_log_loss !== null && Math.abs(group.reference_log_loss - Math.log(3)) < 0.0001;

const worseWords = (group: ConsoleLabGroup, t: ConsoleT): string | null =>
  group.worse_divisions === null
    ? null
    : t(
        `بدتر در ${t.n(group.worse_divisions)}${group.divisions === null ? '' : ` از ${t.n(group.divisions)}`} رقابت`,
        `Worse in ${group.divisions === null ? plural(group.worse_divisions, 'competition') : `${t.n(group.worse_divisions)} of ${plural(group.divisions, 'competition')}`}`,
      );

// --- Families -------------------------------------------------------------------

export interface Family {
  title: string;
  entries: ConsoleLabEntry[];
  /** Its entries' verdicts, counted. */
  verdicts: Partial<Record<ConsoleLabVerdict, number>>;
  /** The verdict the forest files it under: that of most of its entries. */
  verdict: ConsoleLabVerdict;
  big: boolean;
}

/** Entries by family, in the ledger's order; a family's verdict is that of most of its entries. */
export function families(entries: readonly ConsoleLabEntry[]): Family[] {
  const byTitle = new Map<string, ConsoleLabEntry[]>();
  for (const entry of entries)
    byTitle.set(entry.family, [...(byTitle.get(entry.family) ?? []), entry]);
  return [...byTitle.entries()].map(([title, own]) => {
    const verdicts: Partial<Record<ConsoleLabVerdict, number>> = {};
    for (const entry of own) verdicts[entry.verdict] = (verdicts[entry.verdict] ?? 0) + 1;
    const verdict = (Object.entries(verdicts) as [ConsoleLabVerdict, number][]).sort(
      (a, b) => b[1] - a[1] || VERDICT_ORDER.indexOf(a[0]) - VERDICT_ORDER.indexOf(b[0]),
    )[0]?.[0] as ConsoleLabVerdict;
    return { title, entries: own, verdicts, verdict, big: own.length >= BIG_FAMILY };
  });
}

/** One row of the forest: an entry, or a whole large family. */
interface Row {
  key: string;
  title: string;
  verdict: ConsoleLabVerdict;
  words: string;
  /** The measured groups to draw; empty where there is nothing to draw. */
  groups: ConsoleLabGroup[];
  /** What is drawn in place of marks: a count toward 300, or a sentence. */
  instead: { count: number; needed: number } | string | null;
  href: string;
}

const verdictCounts = (family: Family, t: ConsoleT): string =>
  (Object.entries(family.verdicts) as [ConsoleLabVerdict, number][])
    .sort((a, b) => b[1] - a[1])
    .map(([v, n]) =>
      t(`${t.n(n)} ${VERDICT_WORDS[v].fa}`, `${n} ${VERDICT_WORDS[v].en.toLowerCase()}`),
    )
    .join(t('، ', ', '));

export function forestRows(entries: readonly ConsoleLabEntry[], t: ConsoleT): Row[] {
  const rows: Row[] = [];
  for (const family of families(entries)) {
    if (family.big) {
      rows.push({
        key: `family-${family.title}`,
        title: t(
          `${family.title} (${t.n(family.entries.length)} مورد)`,
          `${family.title} (${plural(family.entries.length, 'entry', 'entries')})`,
        ),
        verdict: family.verdict,
        words: verdictCounts(family, t),
        groups: [],
        instead: t(
          `${t.n(family.entries.length)} مورد، هر یک با عدد خودش در کارت خانواده`,
          `${plural(family.entries.length, 'entry', 'entries')}, each with its own figure in the family’s card`,
        ),
        href: `#${anchor(family.entries[0]?.key ?? '')}`,
      });
      continue;
    }
    for (const entry of family.entries) {
      const measured = entry.groups.filter((g) => g.difference !== null);
      const counted = entry.groups.find((g) => g.matches !== null && g.difference === null);
      rows.push({
        key: entry.key,
        title: entry.title,
        verdict: entry.verdict,
        words: t(VERDICT_WORDS[entry.verdict]),
        groups: measured,
        instead:
          measured.length > 0
            ? null
            : entry.verdict === 'insufficient' && counted !== undefined && counted.matches !== null
              ? // D-139's floor, not the window's own total: how far the test was from being judged.
                { count: counted.matches, needed: CONSOLE_MODEL_PAIRED_MINIMUM }
              : t('اختلافی ثبت نشده', 'No difference recorded'),
        href: `#${anchor(entry.key)}`,
      });
    }
  }
  return rows.sort((a, b) => VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict));
}

// --- The forest -----------------------------------------------------------------

function Lane({ row, width }: { row: Row; width: number }) {
  const t = useT();
  if (row.groups.length > 0) {
    return (
      <div className="flex flex-col gap-0.5">
        {row.groups.map((group, i) => (
          <DifferenceStrip
            key={i}
            estimate={{ mean: group.difference as number, low: group.low, high: group.high }}
            half={FOREST_HALF}
            width={width}
            mark={GROUP_MARK[group.group]}
            hollow={group.low === null || group.high === null}
            ticks={false}
            label={`${t(GROUP_WORDS[group.group])}: ${differenceWords(group, t)}`}
          />
        ))}
      </div>
    );
  }
  if (typeof row.instead === 'object' && row.instead !== null) {
    const share = row.instead.needed > 0 ? Math.min(1, row.instead.count / row.instead.needed) : 0;
    return (
      <div className="flex items-center gap-2 text-xs text-muted">
        <div
          role="meter"
          aria-valuemin={0}
          aria-valuemax={row.instead.needed}
          aria-valuenow={row.instead.count}
          aria-label={t(
            `${t.n(row.instead.count)} از ${t.n(row.instead.needed)} مسابقه‌ی لازم`,
            `${t.n(row.instead.count)} of the ${plural(row.instead.needed, 'match', 'matches')} needed`,
          )}
          className="h-1.5 flex-1 overflow-hidden rounded-pill bg-model/20"
        >
          <div className="h-full rounded-pill bg-model" style={{ inlineSize: `${share * 100}%` }} />
        </div>
        <span className="whitespace-nowrap">
          {t(
            <>
              {t.n(row.instead.count)} از {t.n(row.instead.needed)} مسابقه‌ی لازم
            </>,
            <>
              {t.n(row.instead.count)} of the {plural(row.instead.needed, 'match', 'matches')}{' '}
              needed
            </>,
          )}
        </span>
      </div>
    );
  }
  return (
    <p className="text-xs text-caption">
      <Own>{row.instead ?? ''}</Own>
    </p>
  );
}

/** A row's caption: what it was measured against when not a version, and where it was worse. */
const caption = (row: Row, t: ConsoleT): string =>
  row.groups
    .flatMap((g) => [
      againstGuess(g) ? t('در برابر حدس یک‌سوم', 'Against the one-third guess') : null,
      worseWords(g, t),
    ])
    .filter((w): w is string => w !== null)
    .join(t('؛ ', ' · '));

export function Forest({ entries }: { entries: readonly ConsoleLabEntry[] }) {
  const t = useT();
  const rows = forestRows(entries, t);
  const grouped = VERDICT_ORDER.map((verdict) => ({
    verdict,
    rows: rows.filter((r) => r.verdict === verdict),
  })).filter((g) => g.rows.length > 0);
  const axis = (width: number) => (
    <DifferenceStrip
      estimate={{ mean: 0, low: null, high: null }}
      mark="none"
      half={FOREST_HALF}
      width={width}
      betterWords={t('بهتر از طرف مقایسه', 'Better than reference')}
      worseWords={t('بدتر', 'Worse')}
      label={t(
        'محور: اختلاف log loss هر مسابقه، آنچه آزموده شد منهای طرف مقایسه',
        'Axis: difference in log loss per match, what was tested minus the reference',
      )}
    />
  );
  return (
    <div data-testid="forest">
      <p className="text-sm leading-7 text-muted">
        {t(
          'هر ردیف یک آزمایش: اختلاف log loss هر مسابقه با آن چیز منهای طرف مقایسه، با بازه‌ی ۹۵٪؛ چپ یعنی بهتر. طرف مقایسه مدل بدون آن چیز است، مگر جایی که کنارش «در برابر حدس یک‌سوم» آمده. ○ لیگ‌های football-data، ◇ سوابق خود ما، □ مسابقه‌های میان‌لیگی؛ نشانه‌ی توخالی یعنی بازه ثبت نشده. مقیاس همه‌ی ردیف‌ها یکی است (±۰٫۰۲)؛ بازه‌ای که از آن بیرون می‌زند با پیکان کوتاه می‌شود.',
          'Each row is one test: the difference in log loss per match with that thing minus the reference, with its 95% interval; left means better. The reference is the model without that thing, except where “Against the one-third guess” stands beside it. ○ football-data leagues, ◇ our own records, □ cross-league matches; a hollow mark means no interval was recorded. All the rows share one scale (±0.02); an interval that runs past it is cut short with an arrow.',
        )}
      </p>
      {/* Wide: a grid whose lane column shares one axis. */}
      <div className="mt-3 hidden lg:block">
        <div className="grid grid-cols-[1.25rem_15rem_8rem_26rem_minmax(0,1fr)] items-end gap-x-3 border-b border-default pb-1 text-xs text-caption">
          <span />
          <span>{t('آزمایش', 'Test')}</span>
          <span>{t('حکم', 'Verdict')}</span>
          <div className="w-[410px]">{axis(410)}</div>
          <span>{t('یادداشت', 'Note')}</span>
        </div>
        {grouped.map((group) => (
          <div key={group.verdict} data-verdict={group.verdict}>
            <div className="mt-2 rounded-tile bg-surface-raised px-2 py-1 text-xs font-bold text-muted">
              <span aria-hidden="true" className="me-1">
                {VERDICT_GLYPHS[group.verdict]}
              </span>
              {t(VERDICT_WORDS[group.verdict])} · {t.n(group.rows.length)}
            </div>
            {group.rows.map((row) => (
              <div
                key={row.key}
                className="grid grid-cols-[1.25rem_15rem_8rem_26rem_minmax(0,1fr)] items-center gap-x-3 border-b border-default py-1 text-sm"
                data-testid="forest-row"
              >
                <span aria-hidden="true" className="text-muted">
                  {VERDICT_GLYPHS[row.verdict]}
                </span>
                <a href={row.href} className="text-fg underline-offset-2 hover:underline">
                  <Own>{row.title}</Own>
                </a>
                <span className="text-xs text-muted">
                  <Own>{row.words}</Own>
                </span>
                <div className="w-[410px]">
                  <Lane row={row} width={410} />
                </div>
                <span className="text-xs text-caption">
                  <Own>{caption(row, t)}</Own>
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
      {/* Narrow: the rows stacked, each verdict's group a disclosure, the first open. */}
      <div className="mt-3 lg:hidden">
        <div className="mx-auto max-w-[30rem]">{axis(290)}</div>
        {grouped.map((group, i) => (
          <details key={group.verdict} open={i === 0} className="mt-2" data-verdict={group.verdict}>
            <summary className="min-h-touch cursor-pointer rounded-tile bg-surface-raised px-2 py-2 text-sm font-bold text-muted">
              <span aria-hidden="true" className="me-1">
                {VERDICT_GLYPHS[group.verdict]}
              </span>
              {t(VERDICT_WORDS[group.verdict])} · {t.n(group.rows.length)}
            </summary>
            {group.rows.map((row) => (
              <div
                key={row.key}
                className="border-b border-default py-2 text-sm"
                data-testid="forest-row"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <a href={row.href} className="text-fg underline-offset-2 hover:underline">
                    <span aria-hidden="true" className="me-1 text-muted">
                      {VERDICT_GLYPHS[row.verdict]}
                    </span>
                    <Own>{row.title}</Own>
                  </a>
                  <span className="whitespace-nowrap text-xs text-muted">
                    <Own>{row.words}</Own>
                  </span>
                </div>
                <div className="mx-auto mt-1 max-w-[30rem]">
                  <Lane row={row} width={290} />
                </div>
                {caption(row, t) !== '' && (
                  <p className="text-xs text-caption">
                    <Own>{caption(row, t)}</Own>
                  </p>
                )}
              </div>
            ))}
          </details>
        ))}
      </div>
    </div>
  );
}

// --- The cards ------------------------------------------------------------------

function GroupTable({ entries }: { entries: readonly ConsoleLabEntry[] }) {
  const t = useT();
  const many = entries.length > 1;
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full min-w-[44rem] whitespace-nowrap text-sm">
        <caption className="sr-only">
          {t('عددهای کامل هر اجرا', 'Full figures of each run')}
        </caption>
        <thead className="text-xs text-caption">
          <tr>
            {many && <th className="p-2 text-start font-normal">{t('مورد', 'Entry')}</th>}
            <th className="p-2 text-start font-normal">{t('گروه', 'Group')}</th>
            <th className="p-2 text-start font-normal">{t('مسابقه', 'Matches')}</th>
            <th className="p-2 text-start font-normal">
              {t('log loss پایه ← با آن', 'Log loss: base → with it')}
            </th>
            <th className="p-2 text-start font-normal">
              {t('اختلاف و بازه‌ی ۹۵٪', 'Difference and 95% interval')}
            </th>
            <th className="p-2 text-start font-normal">{t('بدتر در', 'Worse in')}</th>
            <th className="p-2 text-start font-normal">
              {t('calibration پایه ← با آن', 'Calibration: base → with it')}
            </th>
            <th className="p-2 text-start font-normal">{t('نتیجه', 'Result')}</th>
          </tr>
        </thead>
        <tbody>
          {entries.flatMap((entry) =>
            (entry.groups.length === 0 ? [null] : entry.groups).map((group, i) => (
              <tr key={`${entry.key}-${i}`} className="border-t border-default align-top">
                {many && (
                  <td className="p-2">
                    <span className="text-fg">
                      <Own>{entry.title}</Own>
                    </span>{' '}
                    <VerdictBadge verdict={entry.verdict} />
                  </td>
                )}
                {group === null ? (
                  <td className="p-2 text-caption" colSpan={7}>
                    {t('شماره‌ای ثبت نشده', 'No figure recorded')}
                  </td>
                ) : (
                  <>
                    <td className="p-2">
                      {t(GROUP_WORDS[group.group])}
                      {group.label !== null && (
                        <span className="text-xs text-caption">
                          {' '}
                          · <Own>{group.label}</Own>
                        </span>
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {group.matches === null ? '—' : t.n(group.matches)}
                      {group.matches_total !== null && (
                        <span className="text-xs text-caption">
                          {' '}
                          {t(
                            <>از {t.n(group.matches_total)}</>,
                            <>of {t.n(group.matches_total)}</>,
                          )}
                        </span>
                      )}
                    </td>
                    <td className="p-2 tabular-nums" dir="ltr">
                      {group.reference_log_loss === null
                        ? '—'
                        : score(group.reference_log_loss, t, 4)}
                      {' → '}
                      {group.tested_log_loss === null ? '—' : score(group.tested_log_loss, t, 4)}
                    </td>
                    <td className="p-2 tabular-nums">{differenceWords(group, t)}</td>
                    <td className="p-2">
                      {worseWords(group, t) ?? '—'}
                      {group.worse_in.length > 0 && (
                        <span className="ms-1 text-xs text-caption" dir="ltr">
                          {group.worse_in.join(', ')}
                        </span>
                      )}
                    </td>
                    <td className="p-2 tabular-nums" dir="ltr">
                      {group.calibration_before === null
                        ? '—'
                        : score(group.calibration_before, t, 4)}
                      {' → '}
                      {group.calibration_after === null
                        ? '—'
                        : score(group.calibration_after, t, 4)}
                    </td>
                    <td className="p-2">
                      {t(RESULT_WORDS[group.result])}
                      {group.note !== null && (
                        <span className="block text-xs text-caption whitespace-normal">
                          <Own>{group.note}</Own>
                        </span>
                      )}
                    </td>
                  </>
                )}
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

function Footer({ entry }: { entry: ConsoleLabEntry }) {
  const t = useT();
  return (
    <p className="mt-2 text-xs text-caption">
      {entry.decisions.length > 0 && (
        <>
          <span className="whitespace-nowrap">{entry.decisions.join(t('، ', ', '))}</span>
          {' · '}
        </>
      )}
      {entry.task !== null && (
        <>
          <span className="whitespace-nowrap">
            <Own>{entry.task}</Own>
          </span>
          {' · '}
        </>
      )}
      {entry.decided_on !== null && (
        <>
          {t(
            <>حکم: {t.when(entry.decided_on, false)} ·</>,
            <>Verdict: {t.when(entry.decided_on, false)} ·</>,
          )}{' '}
        </>
      )}
      {entry.due_on !== null && (
        <>
          {t(
            <>داوری: {t.when(entry.due_on, false)} ·</>,
            <>Judgement due: {t.when(entry.due_on, false)} ·</>,
          )}{' '}
        </>
      )}
      {entry.phase !== null && <>{t(<>فاز {t.n(entry.phase)}</>, <>Phase {t.n(entry.phase)}</>)}</>}
      {entry.against !== null && (
        <>
          {' '}
          {t('· در برابر', '· against')} <Ltr>{entry.against}</Ltr>
        </>
      )}
    </p>
  );
}

function EntryCard({ entry }: { entry: ConsoleLabEntry }) {
  const t = useT();
  return (
    <article
      id={anchor(entry.key)}
      className="min-w-0 scroll-mt-20 rounded-tile border border-default p-4"
      data-testid="ledger-entry"
      data-verdict={entry.verdict}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="min-w-0 text-sm font-bold text-fg">
          <Own>{entry.title}</Own>{' '}
          <span className="text-xs font-normal break-all text-caption">
            <Ltr>{entry.technical}</Ltr>
          </span>
        </h4>
        <VerdictBadge verdict={entry.verdict} />
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm leading-7 md:grid-cols-[7rem_minmax(0,1fr)]">
        <dt className="text-muted">{t('چرا آزموده شد', 'Why it was tested')}</dt>
        <dd className="text-fg" dir={t.own(entry.why)}>
          {entry.why}
        </dd>
        <dt className="text-muted">{t('روی چه داده‌ای', 'On what data')}</dt>
        <dd className="min-w-0 break-words text-fg" dir={t.own(entry.data)}>
          {entry.data === '' ? '—' : entry.data}
        </dd>
        <dt className="text-muted">{t('اندازه‌گیری', 'Measurement')}</dt>
        <dd className="text-fg">
          {entry.groups.length === 0 ? (
            t('شماره‌ای ثبت نشده', 'No figure recorded')
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {entry.groups.map((group, i) => (
                <li
                  key={i}
                  className="min-w-0 rounded-pill border border-default px-2 py-0.5 text-xs text-muted"
                >
                  {t(GROUP_WORDS[group.group])}: {differenceWords(group, t)}
                  {group.matches !== null &&
                    t(
                      ` · ${t.n(group.matches)} مسابقه`,
                      ` · ${plural(group.matches, 'match', 'matches')}`,
                    )}
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt className="text-muted">
          {entry.verdict === 'adopted'
            ? t('چرا پذیرفته شد', 'Why it was accepted')
            : t('حکم و دلیل', 'Verdict and reason')}
        </dt>
        <dd className="text-fg" dir={t.own(entry.reason)}>
          {entry.reason}
        </dd>
      </dl>
      {entry.groups.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm text-muted">
            {t('عددهای کامل هر اجرا', 'Full figures of each run')}
          </summary>
          <GroupTable entries={[entry]} />
        </details>
      )}
      {entry.missing.length > 0 && (
        <p className="mt-2 text-xs text-caption">
          {t(
            <>
              ثبت نشده: <Own>{entry.missing.join('؛ ')}</Own>
            </>,
            <>
              Not recorded: <Own>{entry.missing.join('; ')}</Own>
            </>,
          )}
        </p>
      )}
      <Footer entry={entry} />
    </article>
  );
}

function FamilyCard({ family }: { family: Family }) {
  const t = useT();
  const first = family.entries[0] as ConsoleLabEntry;
  return (
    <article
      id={anchor(first.key)}
      className="min-w-0 scroll-mt-20 rounded-tile border border-default p-4 lg:col-span-2"
      data-testid="ledger-family"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-bold text-fg">
          <Own>{family.title}</Own>{' '}
          <span className="text-xs font-normal text-caption">
            {t(
              <>{t.n(family.entries.length)} مورد</>,
              <>{plural(family.entries.length, 'entry', 'entries')}</>,
            )}
          </span>
        </h4>
        <span className="text-xs text-muted">{verdictCounts(family, t)}</span>
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm leading-7 md:grid-cols-[7rem_minmax(0,1fr)]">
        <dt className="text-muted">{t('چرا آزموده شد', 'Why it was tested')}</dt>
        <dd className="text-fg" dir={t.own(first.why)}>
          {first.why}
        </dd>
        <dt className="text-muted">{t('روی چه داده‌ای', 'On what data')}</dt>
        <dd className="text-fg" dir={t.own(first.data)}>
          {first.data === '' ? '—' : first.data}
        </dd>
      </dl>
      <details className="mt-2">
        <summary className="cursor-pointer text-sm text-muted">
          {t('هر مورد با عدد و حکمش', 'Each entry with its figure and verdict')}
        </summary>
        <GroupTable entries={family.entries} />
        <ul className="mt-2 flex flex-col gap-1 text-xs text-caption">
          {/* The first entry's address is the card's own, so no id is written twice. */}
          {family.entries.map((entry, i) => (
            <li key={entry.key} id={i === 0 ? undefined : anchor(entry.key)}>
              <span className="text-fg">
                <Own>{entry.title}</Own>
              </span>
              : <Own>{entry.reason}</Own>{' '}
              <span className="whitespace-nowrap">{entry.decisions.join(t('، ', ', '))}</span>
            </li>
          ))}
        </ul>
      </details>
      <Footer entry={first} />
    </article>
  );
}

export function LedgerCards({ entries }: { entries: readonly ConsoleLabEntry[] }) {
  const all = families(entries);
  const order = (f: Family) => VERDICT_ORDER.indexOf(f.verdict);
  return (
    <div className="mt-4 grid gap-3 lg:grid-cols-2" data-testid="ledger-cards">
      {[...all]
        .sort((a, b) => order(a) - order(b))
        .flatMap((family) =>
          family.big
            ? [<FamilyCard key={family.title} family={family} />]
            : family.entries.map((entry) => <EntryCard key={entry.key} entry={entry} />),
        )}
    </div>
  );
}

// --- The recorded judgements ------------------------------------------------------

/** The weekly watch's recorded looks at a version's promotion conditions, newest first. */
export function Judgements({
  judgements,
  modelVersion,
  reports = [],
}: {
  judgements: readonly ConsoleLabJudgement[];
  modelVersion: string;
  /** The snapshot's reports: a verdict links to its own, when it is among them. */
  reports?: readonly ConsoleReport[];
}) {
  const t = useT();
  const reportOf = (path: string | null) =>
    path === null ? undefined : reports.find((r) => r.path !== '' && path.endsWith(r.path));
  const own = judgements
    .filter((j) => j.model_version === modelVersion)
    .sort((a, b) => b.judged_on.localeCompare(a.judged_on));
  if (own.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1 text-sm" data-testid="judgements">
      {own.map((j, i) => (
        <li key={i} className="leading-7">
          <Badge tone={j.result === 'met' ? 'border-model text-model' : 'border-strong text-fg'}>
            {j.result === 'met' ? t('برقرار', 'Met') : t('برقرار نیست', 'Not met')}
          </Badge>{' '}
          {/* In another direction than the page's it is a paragraph of its own, not a piece of this line. */}
          <span className={t.own(j.text) ? 'block text-fg' : 'text-fg'} dir={t.own(j.text)}>
            {j.text}
          </span>{' '}
          <span className="text-xs text-caption">
            {t.when(j.judged_on, false)}
            {j.matches !== null &&
              t(` · ${t.n(j.matches)} مسابقه`, ` · ${plural(j.matches, 'match', 'matches')}`)}{' '}
            · <span className="whitespace-nowrap">{j.rule}</span>
            {reportOf(j.report) !== undefined && (
              <>
                {' · '}
                <Link
                  href={`/reports?path=${encodeURIComponent(reportOf(j.report)?.path ?? '')}`}
                  className="text-accent underline"
                >
                  {t('گزارش این حکم', 'This verdict’s report')}
                </Link>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The ledger's own state line: when it was last changed, and what was left out. */
export function LedgerState({ lab }: { lab: ConsoleModelLab }) {
  const t = useT();
  return (
    <p className="text-xs text-caption" data-testid="ledger-state">
      {t(
        <>
          دفتر از رایانه، آخرین تغییر {t.when(lab.updated_at)} · {t.n(lab.entries.length)} مورد
        </>,
        <>
          Ledger from the computer, last changed {t.when(lab.updated_at)} ·{' '}
          {plural(lab.entries.length, 'entry', 'entries')}
        </>,
      )}
      {lab.skipped > 0 && (
        <span className="text-warning">
          {' '}
          {t(
            <>· {t.n(lab.skipped)} مورد فایل خوانا نبود و نشان داده نمی‌شود</>,
            <>· {plural(lab.skipped, 'entry', 'entries')} in the file not readable and not shown</>,
          )}
        </span>
      )}
    </p>
  );
}
