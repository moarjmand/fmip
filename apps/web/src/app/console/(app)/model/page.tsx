import { ConsoleLink as Link } from '@/app/console/console-link';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  type AccuracyPoint,
  type ConsoleDecision,
  type ConsoleModelCalibrationBand,
  type ConsoleModelComparison,
  type ConsoleModelDrift,
  type ConsoleModelEstimate,
  type ConsoleModelLab,
  type ConsoleModelReport,
  type ConsoleModelVersion,
  type ConsoleReport,
} from '@fmip/contracts';
import {
  CONSOLE_MODEL_CALIBRATION_MINIMUM,
  CONSOLE_MODEL_DRIFT_DAYS,
  CONSOLE_MODEL_DRIFT_MINIMUM,
  CONSOLE_MODEL_DRIFT_THRESHOLD,
  CONSOLE_MODEL_NEW_DIVISIONS_MINIMUM,
  CONSOLE_MODEL_NO_WORSE_MARGIN,
} from '@fmip/contracts/console';
import { consoleModel, consoleSnapshot } from '@/lib/console-api';
import {
  CalibrationPanels,
  CountMeter,
  DifferenceStrip,
  IntervalAxis,
  IntervalStrip,
  OUTCOME_WORDS,
  TileStrip,
  TrendPanel,
  WithheldStrip,
  calibrationMax,
  interval,
  intervalScale,
  percent,
  score,
  signed,
  trendDomain,
} from '../../model-charts';
import { Forest, Judgements, LedgerCards, LedgerState } from '../../model-ledger';
import {
  MODEL_VERSIONS,
  VERSION_ORDER,
  type VersionNumber,
  versionId,
  versionNumber,
} from '../../model-notes';
import {
  MISSING_WORDS,
  VERDICT_BADGE,
  candidateSentence,
  type VersionVerdict,
  driftSentence,
  leadWords,
  lookNeeds,
  placeWords,
  shadowWords,
  spansZero,
  summarySentences,
  verdictSentence,
  versionVerdict,
} from '../../model-reading';
import {
  MakeupMatrix,
  MethodSchematic,
  ModelSchematic,
  VersionDeltas,
} from '../../model-schematic';
import { Badge, Card, PageTitle, fa, when } from '../../ui';

export const metadata: Metadata = { title: 'مدل پیش‌بینی' };

/** Past this, no match has been scored for a while, and the page says so (rule 4). */
const STALE_HOURS = 72;
/** The paired-difference strips' shared scale: ±0.05 of log loss per match. */
const PAIR_HALF = 0.05;
/** The 28-day difference's scale: two separate samples, so its interval is far wider than a pair's. */
const DRIFT_HALF = 0.15;
/** A competition is ranked or flagged from this many matches (the model watch's rule). */
const COMPETITION_JUDGED = 50;

/** A version's verdict by its full name; null while it is being judged. */
type Verdicts = (modelVersion: string) => VersionVerdict | null;

type Side = {
  model_version: string;
  role: 'published' | 'shadow';
  state?: ConsoleModelVersion['state'];
};

const roleWords = (report: ConsoleModelReport, v: Side) => {
  if (v.state === 'published_now') return 'منتشرشده‌ی الان';
  if (v.state === 'shadow_now') return shadowWords(report, v.model_version);
  return v.role === 'published' ? 'منتشرشده‌ی پیشین' : 'shadow پیشین';
};

/** The role, and for a version in shadow now the verdict it already has. */
const roleAndVerdict = (
  report: ConsoleModelReport,
  v: ConsoleModelVersion,
  verdict: VersionVerdict | null,
) =>
  v.state === 'shadow_now' && verdict !== null
    ? `${roleWords(report, v)}؛ ${VERDICT_BADGE[verdict.result]}`
    : roleWords(report, v);

const SECTIONS: { id: string; title: string }[] = [
  { id: 'now', title: 'الان' },
  { id: 'model', title: 'مدل چطور ساخته شده' },
  { id: 'records', title: 'کارنامه‌ی هر نسخه' },
  { id: 'compare', title: 'مقایسه‌ی نسخه‌ها' },
  { id: 'calibration', title: 'calibration و روند' },
  { id: 'ledger', title: 'دفتر آزمایش‌ها' },
  { id: 'unknown', title: 'آنچه نمی‌دانیم' },
  { id: 'words', title: 'واژه‌ها' },
];

/**
 * The forecast model, in full (T-1729, D-355; rebuilt T-1752, D-371): what
 * is on the site and how good it is now, what the model is made of and what
 * each version changed, every version's record, how versions are compared
 * and the comparison itself, calibration and the weekly trend per version,
 * the lab's ledger of everything tested, and what is not known. It opens
 * with a plain summary, the last 28 days against the 28 before, the matches
 * with no forecast and what comes next (T-2275). Every
 * figure is `GET /console/model`'s, from the stored forecasts and
 * evaluations; the make-up is `model-notes.ts`; the ledger is the
 * snapshot's. A version in shadow now is never given a figure of its
 * promotion conditions here: that look is the weekly watch's, once; when it
 * is taken the page says so, from the ledger, and still shows none after it
 * (D-450).
 */
export default async function ConsoleModelPage({
  searchParams,
}: {
  searchParams: Promise<{ part?: string | string[] }>;
}) {
  const [query, result, snapshot] = await Promise.all([
    searchParams,
    consoleModel(),
    consoleSnapshot(),
  ]);
  // One part at a time (T-2213): the eight together were 1.5 MB and, on a
  // phone, seventy screens. `?part=all` is still the whole page, to print or search.
  const part =
    query.part === 'all' ? 'all' : (SECTIONS.find((s) => s.id === query.part)?.id ?? 'now');
  const shows = (id: string) => part === 'all' || part === id;
  const reports = snapshot.ok ? (snapshot.data.snapshot?.reports ?? []) : [];
  const newest = reports
    .filter((r) => r.agent === 'model-scientist')
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const questions = snapshot.ok
    ? (snapshot.data.snapshot?.decisions ?? []).filter(
        (d) =>
          d.status === 'open' &&
          // The model scientist's, or one that names a version in shadow now, whoever asked it.
          (d.from === 'model-scientist' ||
            (result.ok &&
              (result.data.candidates ?? []).some((c) =>
                d.title.includes(versionNumber(c.model_version)),
              ))),
      )
    : [];
  const findings = snapshot.ok
    ? (snapshot.data.snapshot?.findings ?? []).filter(
        (f) => f.status === 'open' && f.agent === 'model-scientist',
      ).length
    : 0;
  const lab = snapshot.ok ? (snapshot.data.snapshot?.model_lab ?? null) : null;

  if (!result.ok || !Array.isArray(result.data.versions)) {
    return (
      <>
        <PageTitle>مدل پیش‌بینی</PageTitle>
        <Card>
          <p className="text-sm text-danger">
            اعداد مدل از API نرسید. چند دقیقه‌ی دیگر دوباره سر بزنید.
          </p>
        </Card>
      </>
    );
  }
  const report = result.data;
  const verdicts: Verdicts = (id) => versionVerdict(lab, id, report.generated_at);
  return (
    <>
      <PageTitle>مدل پیش‌بینی</PageTitle>
      <PageNav part={part} />
      {shows('now') && (
        <NowSection
          report={report}
          lab={lab}
          verdicts={verdicts}
          reports={reports}
          questions={questions}
          findings={findings}
        />
      )}
      {shows('model') && <ModelSection report={report} verdicts={verdicts} />}
      {shows('records') && <RecordsSection report={report} verdicts={verdicts} />}
      {shows('compare') && (
        <CompareSection
          report={report}
          lab={lab}
          verdicts={verdicts}
          reports={reports}
          newest={newest}
        />
      )}
      {shows('calibration') && <CalibrationSection report={report} verdicts={verdicts} />}
      {shows('ledger') && <LedgerSection lab={lab} />}
      {shows('unknown') && <UnknownSection report={report} verdicts={verdicts} />}
      {shows('words') && <Glossary />}
    </>
  );
}

// --- Navigation -------------------------------------------------------------------

/** The parts of the page; a query alone, so the link holds under any base path. */
function PageNav({ part }: { part: string }) {
  const parts = [...SECTIONS, { id: 'all', title: 'همه با هم' }];
  return (
    <nav aria-label="بخش‌های صفحه" data-testid="page-nav" className="-mx-1 overflow-x-auto px-1">
      <ul className="flex w-max gap-2 py-1 lg:w-auto lg:flex-wrap">
        {parts.map((s) => (
          <li key={s.id}>
            <a
              href={`?part=${s.id}`}
              aria-current={part === s.id ? 'page' : undefined}
              className={`inline-flex min-h-touch items-center rounded-pill border px-3 text-sm whitespace-nowrap ${part === s.id ? 'border-fg bg-fg text-canvas' : 'border-default bg-surface text-fg hover:border-strong'}`}
            >
              {s.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const Section = ({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
}) => (
  <div id={id} className="scroll-mt-20" data-testid={`section-${id}`}>
    <Card title={title}>
      {lead !== undefined && <p className="text-sm leading-7 text-muted">{lead}</p>}
      {children}
    </Card>
  </div>
);

const Sub = ({
  title,
  lead,
  children,
  testid,
}: {
  title: string;
  lead?: ReactNode;
  children: ReactNode;
  testid?: string;
}) => (
  <section className="mt-6 border-t border-default pt-5" data-testid={testid}>
    <h3 className="text-base font-bold text-fg">{title}</h3>
    {lead !== undefined && <p className="mt-1 text-sm leading-7 text-muted">{lead}</p>}
    <div className="mt-3">{children}</div>
  </section>
);

// --- 1. Now -------------------------------------------------------------------------

function Tile({
  label,
  estimate,
  guess,
  better,
  format,
  guessWords,
}: {
  label: string;
  estimate: ConsoleModelEstimate;
  guess: number;
  better: 'lower' | 'higher';
  format: (v: number) => string;
  guessWords?: string;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-tile bg-surface-raised p-4">
      <span className="text-xs text-muted">{label}</span>
      <span className="text-3xl font-bold text-fg">{format(estimate.mean)}</span>
      <span className="text-xs text-caption">
        {interval(estimate, format) === ''
          ? 'بازه ندارد'
          : `بازه‌ی ۹۵٪: ${interval(estimate, format)}`}
      </span>
      <TileStrip
        estimate={estimate}
        guess={guess}
        better={better}
        label={`${label} ${format(estimate.mean)}، بازه ${interval(estimate, format)}، حدس یک‌سوم ${format(guess)}`}
      />
      <span className="text-xs text-muted">
        {guessWords ?? 'حدس یک‌سوم'}: {format(guess)} ·{' '}
        {better === 'lower' ? 'کمتر بهتر است' : 'بیشتر بهتر است'}
      </span>
    </div>
  );
}

function NowSection({
  report,
  lab,
  verdicts,
  reports,
  questions,
  findings,
}: {
  report: ConsoleModelReport;
  lab: ConsoleModelLab | null;
  verdicts: Verdicts;
  reports: readonly ConsoleReport[];
  questions: readonly ConsoleDecision[];
  findings: number;
}) {
  const published = report.published;
  const site = report.versions.find((v) => v.state === 'published_now');
  const note =
    published === null
      ? undefined
      : MODEL_VERSIONS[versionNumber(published.model_version) as VersionNumber];
  const record = published?.record;
  const hours =
    report.last_updated_at === null
      ? null
      : (Date.parse(report.generated_at) - Date.parse(report.last_updated_at)) / 3_600_000;
  const ref = report.reference;
  return (
    <Section
      id="now"
      title="الان"
      lead="این صفحه فقط مدل آماری را نشان می‌دهد. تحلیل بنیان‌گذار و پیش‌بینی جامعه جدا هستند و اینجا شمرده نمی‌شوند."
    >
      <div className="mt-3 rounded-tile bg-surface-raised p-4" data-testid="summary">
        <h3 className="text-sm font-bold text-fg">به زبان ساده</h3>
        <ul className="mt-1 list-disc ps-5 text-sm leading-7 text-fg">
          {summarySentences(report, lab).map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      </div>
      {published === null ? (
        <p className="mt-3 text-sm text-fg" data-testid="no-published">
          هنوز هیچ پیش‌بینی منتشرشده‌ای ثبت نشده است.
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-sm text-muted">نسخه‌ی منتشرشده</span>
            <span className="text-lg font-bold text-fg" dir="ltr" data-testid="published-version">
              {published.model_version}
            </span>
            <span className="text-sm text-muted">
              {published.since === null
                ? 'هنوز پیش‌بینی‌ای از آن ذخیره نشده'
                : `روی سایت از ${when(published.since, false)}`}
              {note !== undefined && <> · {note.decision}</>}
            </span>
          </div>
          {record === undefined || record.matches === 0 ? (
            <p className="text-sm text-muted" data-testid="no-accuracy">
              هنوز هیچ پیش‌بینی پیش از شروعی از نسخه‌ی منتشرشده ارزیابی نشده؛ عددی برای نشان دادن
              نیست.
            </p>
          ) : (
            <>
              <p className="text-sm text-muted" data-testid="sample">
                همه‌ی اعداد زیر روی <span className="font-bold text-fg">{fa(record.matches)}</span>{' '}
                مسابقه، از {when(record.first_kickoff_at, false)} تا{' '}
                {when(record.last_kickoff_at, false)}؛ هر مسابقه یک بار، با آخرین پیش‌بینی پیش از
                سوت آغاز.
                {record.coverage === 'limited' &&
                  ` کمتر از ${fa(report.minimum_matches)} مسابقه است؛ رکورد اولیه.`}
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="kpis">
                {record.accuracy !== null && (
                  <Tile
                    label="درصد درست"
                    estimate={record.accuracy}
                    guess={ref.uniform_accuracy}
                    better="higher"
                    format={(v) => percent(v)}
                  />
                )}
                {record.log_loss !== null && (
                  <Tile
                    label="log loss"
                    estimate={record.log_loss}
                    guess={ref.uniform_log_loss}
                    better="lower"
                    format={(v) => score(v)}
                  />
                )}
                {record.brier !== null && (
                  <Tile
                    label="Brier"
                    estimate={record.brier}
                    guess={ref.uniform_brier}
                    better="lower"
                    format={(v) => score(v)}
                  />
                )}
                {record.rps !== null && record.uniform_rps !== null && (
                  <Tile
                    label="RPS"
                    estimate={record.rps}
                    guess={record.uniform_rps}
                    better="lower"
                    format={(v) => score(v)}
                    guessWords="حدس یک‌سوم روی همین مسابقه‌ها"
                  />
                )}
              </div>
              {published.always_home != null && record.accuracy !== null && (
                <p className="text-sm leading-7 text-muted" data-testid="always-home">
                  حدس ساده‌ی دیگر: کسی که همیشه برد میزبان را بگوید، روی همین {fa(record.matches)}{' '}
                  مسابقه{' '}
                  <span className="font-bold text-fg">{percent(published.always_home.mean)}</span>{' '}
                  درست می‌گفت (بازه‌ی ۹۵٪: {interval(published.always_home, (v) => percent(v))})؛
                  مدل {percent(record.accuracy.mean)} درست گفته است.
                </p>
              )}
            </>
          )}
        </div>
      )}
      <div className="mt-4 flex flex-col gap-1 text-xs text-caption">
        {report.service === 'unreachable' && (
          <p className="text-warning">
            سرویس مدل پاسخ نداد؛ نسخه‌ها از آخرین پیش‌بینی‌های ذخیره‌شده خوانده شد.
          </p>
        )}
        <p>
          آخرین ارزیابی: {when(report.last_updated_at)}
          {hours !== null && hours > STALE_HOURS && (
            <span className="text-warning">
              {' '}
              — بیش از سه روز است که مسابقه‌ی تازه‌ای ارزیابی نشده.
            </span>
          )}
        </p>
        {published?.unscored && (
          <p data-testid="unscored">
            از {fa(published.unscored.finished)} مسابقه‌ی تمام‌شده‌ی رقابت‌های این نسخه از آن زمان،{' '}
            {fa(published.unscored.without)} مسابقه هیچ پیش‌بینی منتشرشده‌ی پیش از شروعی ندارد و در
            کارنامه نیست
            {published.unscored.competitions == null ? '.' : '؛ علتش پایین‌تر آمده است.'}
          </p>
        )}
        {site !== undefined && site.record.limited !== null && site.record.matches > 0 && (
          <p data-testid="limited">
            در {fa(site.record.limited)} مسابقه از {fa(site.record.matches)}، خود مدل داده‌اش را
            «محدود» گفته است؛ این‌ها هم شمرده شده‌اند.{limitedCups(report)}
          </p>
        )}
      </div>
      {published?.drift != null && <Drift drift={published.drift} since={published.since} />}
      {published?.unscored?.competitions != null && published.unscored.without > 0 && (
        <Missing unscored={published.unscored} />
      )}
      {report.candidates.length > 0 && (
        <div className="mt-5 border-t border-default pt-4" data-testid="shadow-now">
          <h3 className="text-sm font-bold text-fg">در shadow (آزمایشی، روی سایت نمی‌آید)</h3>
          <ul className="mt-2 flex flex-col gap-4">
            {report.candidates.map((c) => {
              const cnote = MODEL_VERSIONS[versionNumber(c.model_version) as VersionNumber];
              return (
                <li key={c.model_version} className="text-sm leading-7" data-testid="candidate">
                  <span className="font-bold text-fg" dir="ltr">
                    {c.model_version}
                  </span>
                  <span className="text-muted">
                    {' '}
                    · از {when(c.first_forecast_at, false)}
                    {cnote !== undefined && <> · {cnote.decision}</>}
                    {' · '}
                    {c.in_service === null
                      ? 'سرویس مدل پاسخ نداد'
                      : c.in_service
                        ? 'سرویس مدل الان آن را اجرا می‌کند'
                        : 'سرویس مدل دیگر آن را اجرا نمی‌کند'}
                  </span>
                  <p className="text-fg">
                    {cnote?.delta ?? 'شرح این نسخه هنوز در کنسول نوشته نشده است.'}
                  </p>
                  <CandidateCount candidate={c} verdict={verdicts(c.model_version)} />
                  <JudgementSlot
                    lab={lab}
                    modelVersion={c.model_version}
                    verdict={verdicts(c.model_version)}
                    reports={reports}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Next report={report} lab={lab} questions={questions} findings={findings} />
    </Section>
  );
}

/** The cups' part of the `limited` count: their fit has no Elo, which is all the word needs. */
function limitedCups(report: ConsoleModelReport): string {
  const cups = report.published?.cross_league;
  if (cups == null || cups.matches === 0) return '';
  return cups.limited === cups.matches
    ? ` همه‌ی ${fa(cups.matches)} مسابقه‌ی جامی در این شمارند، چون برازش جام‌ها Elo ندارد.`
    : ` ${fa(cups.limited)} مسابقه از ${fa(cups.matches)} مسابقه‌ی جامی در این شمارند.`;
}

/** The last 28 days against the 28 before, the alarm rule, and what the interval shows (T-2275). */
function Drift({ drift, since }: { drift: ConsoleModelDrift; since: string | null }) {
  const { difference } = drift;
  const zero = difference === null ? null : spansZero(difference);
  const badge =
    drift.state === 'raised'
      ? { tone: 'border-warning text-warning', words: '⚠ زنگ هشدار روشن' }
      : drift.state === 'quiet'
        ? { tone: 'border-model text-model', words: '✓ بدون هشدار' }
        : { tone: 'border-default text-muted', words: 'هنوز سنجیدنی نیست' };
  const words = {
    betterWords: 'این چهار هفته بهتر',
    worseWords: 'این چهار هفته بدتر',
  };
  return (
    <div className="mt-5 border-t border-default pt-4" data-testid="drift">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-bold text-fg">
          {fa(CONSOLE_MODEL_DRIFT_DAYS)} روز اخیر در برابر {fa(CONSOLE_MODEL_DRIFT_DAYS)} روز پیش از
          آن
        </h3>
        <Badge tone={badge.tone}>{badge.words}</Badge>
      </div>
      <p className="mt-1 text-sm leading-7 text-fg">{driftSentence(drift)}</p>
      <div className="mt-2 grid gap-4 lg:grid-cols-[minmax(0,1fr)_32.5rem]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[26rem] text-sm">
            <caption className="sr-only">نسخه‌ی منتشرشده در دو پنجره‌ی پشت سر هم</caption>
            <thead className="text-xs text-caption">
              <tr>
                <th className="p-2 text-start font-normal">پنجره</th>
                <th className="p-2 text-start font-normal">مسابقه</th>
                <th className="p-2 text-start font-normal">log loss و بازه</th>
                <th className="p-2 text-start font-normal">درصد درست و بازه</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  [`${fa(CONSOLE_MODEL_DRIFT_DAYS)} روز اخیر`, drift.last],
                  ['پیش از آن', drift.previous],
                ] as const
              ).map(([name, w]) => (
                <tr key={name} className="border-t border-default align-top">
                  <td className="p-2">
                    <span className="text-fg">{name}</span>
                    <span className="block text-xs text-caption">
                      {when(w.from, false)} تا {when(w.to, false)}
                    </span>
                  </td>
                  <td className="p-2 tabular-nums">{fa(w.matches)}</td>
                  <td className="p-2 tabular-nums">
                    {w.log_loss === null ? '—' : score(w.log_loss.mean)}{' '}
                    {w.log_loss !== null && (
                      <span className="text-xs text-caption">{interval(w.log_loss)}</span>
                    )}
                  </td>
                  <td className="p-2 tabular-nums">
                    {w.accuracy === null ? '—' : percent(w.accuracy.mean)}{' '}
                    {w.accuracy !== null && (
                      <span className="text-xs text-caption">
                        {interval(w.accuracy, (v) => percent(v))}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {difference !== null && (
          <div>
            {[520, 260].map((w) => (
              <div key={w} className={w === 520 ? 'hidden sm:block' : 'sm:hidden'}>
                <DifferenceStrip
                  estimate={difference}
                  half={DRIFT_HALF}
                  width={w}
                  hollow={zero === null}
                  {...words}
                  label={`اختلاف log loss چهار هفته‌ی اخیر منهای چهار هفته‌ی پیش از آن: ${signed(difference.mean, 3)} ${interval(difference, (v) => signed(v, 3))}`}
                />
              </div>
            ))}
            <p className="mt-1 text-sm text-muted" data-testid="drift-difference">
              اختلاف log loss (مثبت یعنی بدتر):{' '}
              <span dir="ltr">
                {signed(difference.mean, 3)} {interval(difference, (v) => signed(v, 3))}
              </span>
              {zero === true && ' · بازه صفر را در بر می‌گیرد.'}
              {zero === false && ' · بازه صفر را در بر نمی‌گیرد.'}
              {zero === null && ' · با این شمار، بازه‌ای در کار نیست.'}
            </p>
          </div>
        )}
      </div>
      <p className="mt-2 text-xs leading-6 text-caption">
        قاعده‌ی هشدار: log loss این پنجره دست‌کم {score(CONSOLE_MODEL_DRIFT_THRESHOLD, 2)} بدتر از
        پنجره‌ی پیش باشد و هر دو دست‌کم {fa(CONSOLE_MODEL_DRIFT_MINIMUM)} مسابقه داشته باشند. زنگ
        یعنی «نگاه کن»، نه حکم؛ داوری رسمی با پایش هفتگی است.
        {since !== null &&
          since > drift.previous.from &&
          ` این نسخه از ${when(since, false)} روی سایت است، پس پنجره‌ی پیشین کامل نیست.`}
      </p>
    </div>
  );
}

/** The matches the record leaves out, by competition and reason (T-2275). */
function Missing({
  unscored,
}: {
  unscored: NonNullable<NonNullable<ConsoleModelReport['published']>['unscored']>;
}) {
  const rows = unscored.competitions ?? [];
  return (
    <div className="mt-5 border-t border-default pt-4" data-testid="missing">
      <h3 className="text-sm font-bold text-fg">کدام مسابقه‌ها در کارنامه نیستند و چرا</h3>
      <p className="mt-1 text-sm leading-7 text-muted">{missingSentence(unscored)}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <caption className="sr-only">مسابقه‌های بدون پیش‌بینی در هر رقابت</caption>
          <thead className="text-xs text-caption">
            <tr>
              <th className="p-2 text-start font-normal">رقابت</th>
              <th className="p-2 text-start font-normal">بدون پیش‌بینی</th>
              <th className="p-2 text-start font-normal">علت</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.competition.id} className="border-t border-default align-top">
                <td className="p-2 text-fg">
                  <span dir="ltr">{row.competition.name}</span>
                </td>
                <td className="p-2 whitespace-nowrap tabular-nums">
                  {fa(row.without)} از {fa(row.finished)}
                </td>
                <td className="p-2">
                  {row.reasons
                    .map((x) =>
                      row.reasons.length === 1
                        ? MISSING_WORDS[x.reason]
                        : `${MISSING_WORDS[x.reason]} (${fa(x.matches)})`,
                    )
                    .join('؛ ')}
                  {!row.in_training && (
                    <span className="block text-xs text-caption">
                      نتیجه‌های این رقابت عمداً وارد انبار آموزش نمی‌شود (D-304).
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** How many are missing and the commonest reason, counted over every competition. */
function missingSentence(
  unscored: NonNullable<NonNullable<ConsoleModelReport['published']>['unscored']>,
): string {
  const head = `${fa(unscored.without)} مسابقه از ${fa(unscored.finished)} مسابقه‌ی تمام‌شده در کارنامه نیست`;
  const reasons = new Map<keyof typeof MISSING_WORDS, number>();
  for (const row of unscored.competitions ?? [])
    for (const x of row.reasons) reasons.set(x.reason, (reasons.get(x.reason) ?? 0) + x.matches);
  const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top === undefined) return `${head}.`;
  return `${head}؛ علت ${top[1] === unscored.without ? 'همه' : `${fa(top[1])} تا`} این است: ${MISSING_WORDS[top[0]]}.`;
}

/** What is scheduled, asked and open about the model: the ledger's, the desk's and the findings'. */
function Next({
  report,
  lab,
  questions,
  findings,
}: {
  report: ConsoleModelReport;
  lab: ConsoleModelLab | null;
  questions: readonly ConsoleDecision[];
  findings: number;
}) {
  const due = (lab?.entries ?? [])
    .filter((e) => (e.verdict === 'scheduled' || e.verdict === 'running') && e.due_on !== null)
    .sort((a, b) => (a.due_on ?? '').localeCompare(b.due_on ?? ''));
  const today = report.generated_at.slice(0, 10);
  const waiting = report.candidates.filter(
    (c) => versionVerdict(lab, c.model_version, report.generated_at) === null,
  );
  return (
    <div className="mt-5 border-t border-default pt-4" data-testid="next">
      <h3 className="text-sm font-bold text-fg">بعدی چیست</h3>
      <ul className="mt-1 list-disc ps-5 text-sm leading-7 text-fg">
        {due.map((e) => (
          <li key={e.key}>
            {when(e.due_on, false)}: <bdi>{e.title}</bdi>
            {e.decisions.length > 0 && ` (${e.decisions.join('، ')})`}.
            {e.due_on !== null && e.due_on < today
              ? ' موعدش گذشته و حکمی در دفتر نیست.'
              : ' تا آن روز عددی ندارد.'}
          </li>
        ))}
        {lab === null && (
          <li>
            آزمون رو به جلوی گل مورد انتظار (xG) برای ۱۵ دی (۵ ژانویه‌ی ۲۰۲۷) نوشته شده است (D-334)؛
            دفتر آزمایش‌ها این بار نرسید، پس وضعیتش اینجا نیست.
          </li>
        )}
        {waiting.map((c) => (
          <li key={c.model_version}>
            داوری {versionNumber(c.model_version)} در نخستین پایش هفتگی پس از{' '}
            {fa(lookNeeds(c.model_version))} مسابقه‌ی مشترک؛ الان {fa(c.paired.matches)}.
          </li>
        ))}
        {questions.map((d) => (
          <li key={d.id}>
            پرسش باز روی میز تصمیم:{' '}
            <Link href="/decisions" className="text-accent underline">
              {d.title}
            </Link>
          </li>
        ))}
        {findings > 0 && (
          <li>
            <Link href="/findings?agent=model-scientist" className="text-accent underline">
              {fa(findings)} یافته‌ی باز دانشمند مدل
            </Link>
          </li>
        )}
        {lab !== null && due.length + waiting.length + questions.length + findings === 0 && (
          <li>در دفتر آزمایش‌ها چیزی برنامه‌ریزی نشده و پرسش یا یافته‌ی بازی نیست.</li>
        )}
      </ul>
    </div>
  );
}

/** A candidate's counts toward its one look, or, once it is taken, what it was taken on. */
function CandidateCount({
  candidate,
  verdict,
}: {
  candidate: ConsoleModelReport['candidates'][number];
  verdict: VersionVerdict | null;
}) {
  const note = MODEL_VERSIONS[versionNumber(candidate.model_version) as VersionNumber];
  const needed = lookNeeds(candidate.model_version);
  if (verdict !== null) {
    return (
      <p className="mt-2 text-muted" data-testid="look-taken">
        نگاه یک‌باره
        {verdict.matches === null ? '' : ` روی ${fa(verdict.matches)} مسابقه`} گرفته شد (هدف{' '}
        {fa(needed)}
        {note === undefined ? '' : `، ${note.rule === 'D-336' ? note.rule : note.decision}`})؛ تا
        امروز {fa(candidate.paired.matches)} مسابقه‌ی مشترک.
      </p>
    );
  }
  return (
    <div className="mt-2 grid gap-4 md:grid-cols-2">
      <CountMeter
        count={candidate.paired.matches}
        needed={needed}
        label={
          note?.rule === 'D-336'
            ? 'شرط «بدتر نیست»: مسابقه‌های مشترک'
            : 'مسابقه‌های مشترک با نسخه‌ی منتشرشده'
        }
      />
      {note?.rule === 'D-336' && (
        <CountMeter
          count={candidate.new_divisions.matches}
          needed={CONSOLE_MODEL_NEW_DIVISIONS_MINIMUM}
          label="شرط «بهتر از حدس» در لیگ‌های تازه: مسابقه‌ها"
        />
      )}
    </div>
  );
}

/** What the weekly watch has recorded about a candidate's conditions, or that it has not. */
function JudgementSlot({
  lab,
  modelVersion,
  verdict,
  reports,
}: {
  lab: ConsoleModelLab | null;
  modelVersion: string;
  verdict: VersionVerdict | null;
  reports: readonly ConsoleReport[];
}) {
  const rule = MODEL_VERSIONS[versionNumber(modelVersion) as VersionNumber]?.rule;
  const recorded = lab?.judgements.some((j) => j.model_version === modelVersion) ?? false;
  return (
    <div
      className="mt-2 rounded-tile border border-default p-3 text-sm"
      data-testid="judgement-slot"
    >
      <p className="text-fg">
        <span aria-hidden="true" className="me-1">
          🔒
        </span>
        حکم ثبت‌شده:{' '}
        {recorded ? (
          verdict === null ? (
            'بخشی از شرط‌ها داوری شده است، به ترتیب زیر'
          ) : (
            verdictSentence(verdict)
          )
        ) : verdict !== null ? (
          verdictSentence(verdict)
        ) : (
          <span className="text-muted">
            هنوز ثبت نشده؛ هر شرط فقط یک بار، در اولین پایش هفتگی که شمارش کامل است، داوری می‌شود
            {rule === undefined ? '' : ` (قاعده‌ی این نسخه: ${rule})`}. عددهای این مقایسه تا آن روز
            اینجا نمی‌آید.
          </span>
        )}
      </p>
      {lab !== null && (
        <Judgements judgements={lab.judgements} modelVersion={modelVersion} reports={reports} />
      )}
      {verdict !== null && (
        <p className="mt-1 text-muted">
          حکم همان یک نگاه است: عددهای پس از آن اینجا نمی‌آید، مگر نگهدارنده نگاه دومی بخواهد.
        </p>
      )}
    </div>
  );
}

// --- 2. The model ------------------------------------------------------------------

function ModelSection({ report, verdicts }: { report: ConsoleModelReport; verdicts: Verdicts }) {
  const place = (number: VersionNumber) => placeWords(number, report, verdicts(versionId(number)));
  const stored = report.versions.filter(
    (v, i, all) => all.findIndex((o) => o.model_version === v.model_version) === i,
  );
  return (
    <Section
      id="model"
      title="مدل چطور ساخته شده"
      lead="یک خط‌لوله برای همه‌ی نسخه‌ها؛ نسخه‌ها در این فرق دارند که کدام بخش را به‌کار می‌برند. روی هر جزء، یک گل‌میخ برای هر نسخه‌ای که پیش‌بینی ذخیره کرده: پر یعنی به‌کار می‌برد، «+» یعنی نخستین نسخه‌ی ذخیره‌شده‌ای که به‌کارش برد (نسخه‌های 0.2.0 تا 0.4.0 و 0.8.0 پیش‌بینی ذخیره نکردند؛ جدول زیر همه را دارد)."
    >
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm" data-testid="version-key">
        {stored.map((v) => (
          <div key={v.model_version} className="flex items-baseline gap-2">
            <dt className="font-bold text-fg" dir="ltr">
              {versionNumber(v.model_version)}
            </dt>
            <dd className="text-muted">
              {roleAndVerdict(report, v, verdicts(v.model_version))} ·{' '}
              {when(v.first_forecast_at, false)} تا {when(v.last_forecast_at, false)}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-4">
        <ModelSchematic inputs={report.inputs} versions={report.versions} />
      </div>
      {report.inputs.length === 0 && (
        <p className="text-xs text-warning" data-testid="inputs-uncounted">
          شمار داده‌ی ورودی این بار از پایگاه خوانده نشد.
        </p>
      )}
      <Sub
        title="هر نسخه چه چیزی را عوض کرد"
        lead="همه‌ی نسخه‌هایی که ساخته شده‌اند، حتی آن‌هایی که هرگز پیش‌بینی ذخیره نکردند. خانه‌ای که از نسخه‌ی پایه‌اش فرق دارد «تازه» است؛ پایه‌ی هر نسخه ستون پیش از آن است، جز 0.9.0 که پایه‌اش 0.7.0 است، نه 0.8.0."
        testid="versions-makeup"
      >
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <MakeupMatrix place={place} />
          <VersionDeltas place={place} />
        </div>
      </Sub>
    </Section>
  );
}

// --- 3. Every version's record -----------------------------------------------------

const figureCell = (
  estimate: ConsoleModelEstimate | null,
  guess: number | null,
  format: (v: number) => string,
  better: 'lower' | 'higher',
) =>
  estimate === null ? (
    <span className="text-caption">—</span>
  ) : (
    <span className="flex flex-col">
      <span className="font-bold text-fg">{format(estimate.mean)}</span>
      {guess !== null && (
        <span className="text-xs text-muted">
          {better === 'higher'
            ? `${signed((estimate.mean - guess) * 100, 1)} واحد درصد`
            : signed(estimate.mean - guess, 4)}{' '}
          نسبت به حدس
        </span>
      )}
      <span className="text-xs text-caption" dir="ltr">
        {interval(estimate, format)}
      </span>
    </span>
  );

/** Every version ever made, where it is now and how it was judged, in one table (T-2275). */
function VerdictTable({ report, verdicts }: { report: ConsoleModelReport; verdicts: Verdicts }) {
  const site = report.published?.model_version;
  return (
    <Sub
      title="حکم هر نسخه در یک جا"
      lead="همه‌ی نسخه‌ها، تازه‌ترین اول. شمار مسابقه همان است که حکم روی آن گرفته شد، نه شمار امروز."
      testid="verdicts"
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <caption className="sr-only">جایگاه و حکم هر نسخه</caption>
          <thead className="text-xs text-caption">
            <tr>
              <th className="p-2 text-start font-normal">نسخه</th>
              <th className="p-2 text-start font-normal">الان کجاست</th>
              <th className="p-2 text-start font-normal">حکم</th>
              <th className="p-2 text-start font-normal">روز حکم و شمار مسابقه</th>
              <th className="p-2 text-start font-normal">تصمیم</th>
            </tr>
          </thead>
          <tbody>
            {[...VERSION_ORDER].reverse().map((number) => {
              const id = versionId(number);
              const note = MODEL_VERSIONS[number];
              const judged = verdicts(id);
              const judging =
                judged === null &&
                report.versions.some((v) => v.model_version === id && v.state === 'shadow_now');
              // The notes' sentence belongs to their own verdict; a newer one speaks for itself.
              const closed = !judging && (judged === null || judged.on === note.verdict.on);
              const result = judging ? 'none' : (judged?.result ?? note.verdict.result);
              const on = judging ? null : (judged?.on ?? note.verdict.on);
              const matches = judging
                ? null
                : judged === null
                  ? note.verdict.matches
                  : judged.matches;
              return (
                <tr
                  key={number}
                  className="border-t border-default align-top"
                  data-testid="verdict-row"
                  data-version={number}
                >
                  <td className="p-2 font-bold text-fg">
                    <span dir="ltr">{number}</span>
                  </td>
                  <td className="p-2 text-fg">{placeWords(number, report, judged)}</td>
                  <td className="p-2 leading-6">
                    <Badge
                      tone={
                        result === 'passed'
                          ? 'border-model text-model'
                          : result === 'refused'
                            ? 'border-strong text-fg'
                            : 'border-default text-muted'
                      }
                    >
                      {result === 'passed'
                        ? '✓ گذشت'
                        : result === 'refused'
                          ? '× رد شد'
                          : judging
                            ? 'در حال داوری'
                            : 'بدون حکم'}
                    </Badge>{' '}
                    <span className="text-muted">
                      {closed
                        ? note.verdict.words
                        : judging
                          ? `نگاه یک‌باره پس از ${fa(lookNeeds(id))} مسابقه‌ی مشترک.`
                          : 'شرح حکم در کارت مقایسه است.'}
                    </span>
                  </td>
                  <td className="p-2 tabular-nums">
                    {on === null ? '—' : when(on, false)}
                    {matches !== null && (
                      <span className="block text-xs text-caption">{fa(matches)} مسابقه</span>
                    )}
                  </td>
                  <td className="p-2 whitespace-nowrap text-caption">{note.decision}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {site !== undefined && MODEL_VERSIONS[versionNumber(site) as VersionNumber] === undefined && (
        <p className="mt-2 text-xs text-warning">
          نسخه‌ی روی سایت (<span dir="ltr">{site}</span>) هنوز در این جدول نوشته نشده است.
        </p>
      )}
    </Sub>
  );
}

function RecordsSection({ report, verdicts }: { report: ConsoleModelReport; verdicts: Verdicts }) {
  const ref = report.reference;
  return (
    <Section
      id="records"
      title="کارنامه‌ی هر نسخه"
      lead="هر نسخه در هر نقشی که پیش‌بینی ذخیره کرده، روی مسابقه‌های خودش؛ هر مسابقه یک بار با آخرین پیش‌بینی پیش از سوت آغاز."
    >
      <p
        className="mt-2 rounded-tile bg-surface-raised p-3 text-sm leading-7 text-fg"
        data-testid="records-warning"
      >
        <span className="text-warning" aria-hidden="true">
          ⚠
        </span>{' '}
        ردیف‌ها روی مسابقه‌های متفاوت‌اند و فاصله‌ی آخرین پیش‌بینی تا سوت آغاز هم فرق دارد؛ مستقیم
        با هم مقایسه نکنید. مقایسه‌ی درست، جفتی است:{' '}
        <a href="?part=compare" className="text-accent underline">
          بخش بعد
        </a>
        .
      </p>
      {report.versions.length === 0 ? (
        <p className="mt-3 text-sm text-muted">هنوز هیچ نسخه‌ای پیش‌بینی ذخیره نکرده است.</p>
      ) : (
        <>
          <div className="mt-3 hidden overflow-x-auto md:block">
            <table className="w-full text-sm" data-testid="records-table">
              <caption className="sr-only">کارنامه‌ی هر نسخه در هر نقش</caption>
              <thead className="text-xs text-caption">
                <tr>
                  <th className="p-2 text-start font-normal">نسخه</th>
                  <th className="p-2 text-start font-normal">دوره‌ی مسابقه‌ها</th>
                  <th className="p-2 text-start font-normal">مسابقه</th>
                  <th className="p-2 text-start font-normal">
                    درصد درست — حدس {percent(ref.uniform_accuracy)}
                  </th>
                  <th className="p-2 text-start font-normal">
                    log loss — حدس {score(ref.uniform_log_loss)}
                  </th>
                  <th className="p-2 text-start font-normal">
                    Brier — حدس {score(ref.uniform_brier)}
                  </th>
                  <th className="p-2 text-start font-normal">RPS — حدس هر نمونه</th>
                </tr>
              </thead>
              <tbody>
                {report.versions.map((v) => (
                  <tr
                    key={`${v.role}-${v.model_version}`}
                    className="border-t border-default align-top"
                    data-testid="version-row"
                  >
                    <td className="p-2">
                      <VersionCell report={report} v={v} verdict={verdicts(v.model_version)} />
                    </td>
                    <td className="p-2 text-muted">
                      {v.record.matches === 0
                        ? '—'
                        : `${when(v.record.first_kickoff_at, false)} تا ${when(v.record.last_kickoff_at, false)}`}
                    </td>
                    <td className="p-2 tabular-nums">
                      {v.record.matches === 0 ? (
                        <span className="text-caption">هنوز مسابقه‌ای ارزیابی نشده</span>
                      ) : (
                        fa(v.record.matches)
                      )}
                      {v.record.coverage === 'limited' && v.record.matches > 0 && (
                        <span className="block">
                          <Badge>رکورد اولیه</Badge>
                        </span>
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(
                        v.record.accuracy,
                        ref.uniform_accuracy,
                        (x) => percent(x),
                        'higher',
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(
                        v.record.log_loss,
                        ref.uniform_log_loss,
                        (x) => score(x),
                        'lower',
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(v.record.brier, ref.uniform_brier, (x) => score(x), 'lower')}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(v.record.rps, v.record.uniform_rps, (x) => score(x), 'lower')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-3 flex flex-col gap-3 md:hidden" data-testid="records-cards">
            {report.versions.map((v) => (
              <li
                key={`${v.role}-${v.model_version}`}
                className="rounded-tile border border-default p-3 text-sm"
              >
                <VersionCell report={report} v={v} verdict={verdicts(v.model_version)} />
                <p className="mt-1 text-xs text-muted">
                  {v.record.matches === 0
                    ? 'هنوز مسابقه‌ای ارزیابی نشده'
                    : `${fa(v.record.matches)} مسابقه، ${when(v.record.first_kickoff_at, false)} تا ${when(v.record.last_kickoff_at, false)}`}
                </p>
                {v.record.matches > 0 && (
                  <div className="mt-2 grid grid-cols-2 gap-2 tabular-nums">
                    <div>
                      <span className="text-xs text-muted">درصد درست</span>
                      {figureCell(
                        v.record.accuracy,
                        ref.uniform_accuracy,
                        (x) => percent(x),
                        'higher',
                      )}
                    </div>
                    <div>
                      <span className="text-xs text-muted">log loss</span>
                      {figureCell(
                        v.record.log_loss,
                        ref.uniform_log_loss,
                        (x) => score(x),
                        'lower',
                      )}
                    </div>
                    <div>
                      <span className="text-xs text-muted">Brier</span>
                      {figureCell(v.record.brier, ref.uniform_brier, (x) => score(x), 'lower')}
                    </div>
                    <div>
                      <span className="text-xs text-muted">RPS</span>
                      {figureCell(v.record.rps, v.record.uniform_rps, (x) => score(x), 'lower')}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <VerdictTable report={report} verdicts={verdicts} />
          <Sub
            title="به تفکیک رقابت"
            lead="برای هر نسخه؛ نسخه‌ای که در shadow است فقط با شمارش آمده است."
            testid="competitions"
          >
            <div className="flex flex-col gap-2">
              {report.versions.map((v) => (
                <details
                  key={`${v.role}-${v.model_version}`}
                  open={v.state === 'published_now'}
                  data-testid="version-competitions"
                >
                  <summary className="min-h-touch cursor-pointer text-sm text-fg">
                    <span dir="ltr" className="font-bold">
                      {v.model_version}
                    </span>{' '}
                    <span className="text-muted">
                      · {roleAndVerdict(report, v, verdicts(v.model_version))} ·{' '}
                      {fa(v.competitions.length)} رقابت
                    </span>
                  </summary>
                  <div className="mt-2">
                    <Competitions version={v} report={report} verdict={verdicts(v.model_version)} />
                  </div>
                </details>
              ))}
            </div>
          </Sub>
        </>
      )}
    </Section>
  );
}

function VersionCell({
  report,
  v,
  verdict,
}: {
  report: ConsoleModelReport;
  v: ConsoleModelVersion;
  verdict: VersionVerdict | null;
}) {
  const counts = v.counts;
  return (
    <div className="flex flex-col gap-0.5">
      {v.withheld && (
        <span className="text-xs text-warning" data-testid="withheld-note">
          {verdict === null ? (
            <>
              در حال داوری: عددهایش تا حکم پایش هفتگی پنهان است، فقط شمارش می‌آید (
              <span className="whitespace-nowrap">D-380</span>).
            </>
          ) : (
            <>
              {verdictSentence(verdict)} عددهای حکم در{' '}
              <a href="?part=compare" className="underline">
                کارت مقایسه
              </a>{' '}
              است؛ عددهای بعدی نشان داده نمی‌شود تا نگاه دومی نباشد.
            </>
          )}
        </span>
      )}
      <span className="flex flex-wrap items-baseline gap-2">
        <span className="font-bold text-fg" dir="ltr">
          {v.model_version}
        </span>
        <Badge
          tone={
            v.state === 'published_now' ? 'border-model text-model' : 'border-default text-muted'
          }
        >
          {roleAndVerdict(report, v, verdict)}
        </Badge>
      </span>
      <span className="text-xs text-caption">
        {fa(counts.evaluated)} پیش‌بینی سنجیده‌شده روی {fa(v.record.matches)} مسابقه
        {counts.awaiting > 0 && `؛ ${fa(counts.awaiting)} در انتظار نتیجه`}
        {counts.after_kickoff > 0 && `؛ ${fa(counts.after_kickoff)} پس از شروع (شمرده نمی‌شود)`}
        {counts.unavailable > 0 && `؛ ${fa(counts.unavailable)} ناتوان از پیش‌بینی`}
      </span>
      {v.record.matches > 0 && (
        <span className="text-xs text-caption">
          {[
            v.record.limited === null ? null : `داده‌ی محدود در ${fa(v.record.limited)} مسابقه`,
            v.record.median_lead_hours === null
              ? null
              : `میانه‌ی فاصله تا سوت آغاز ${leadWords(v.record.median_lead_hours)}`,
          ]
            .filter((words) => words !== null)
            .join('؛ ')}
        </span>
      )}
    </div>
  );
}

function Competitions({
  version,
  report,
  verdict,
}: {
  version: ConsoleModelVersion;
  report: ConsoleModelReport;
  verdict: VersionVerdict | null;
}) {
  const ref = report.reference.uniform_log_loss;
  const ranked = version.competitions.filter(
    (c) => c.record.coverage === 'available' && c.record.log_loss !== null,
  );
  const thin = version.competitions.filter((c) => !ranked.includes(c));
  if (version.competitions.length === 0)
    return <p className="text-sm text-muted">هنوز هیچ رقابتی ارزیابی نشده.</p>;
  if (ranked.length === 0) {
    return (
      <p className="text-sm text-muted" data-testid="thin">
        {version.state === 'shadow_now'
          ? verdict === null
            ? 'فقط شمارش، تا حکم ثبت شود: '
            : 'فقط شمارش؛ حکم گرفته شده و عددهای بعد از آن نشان داده نمی‌شود: '
          : `هیچ رقابتی ${fa(report.minimum_matches)} مسابقه ندارد: `}
        {thin.map((c, i) => (
          <span key={c.competition.id}>
            {i > 0 && '، '}
            <span dir="ltr">{c.competition.name}</span> ({fa(c.record.matches)})
          </span>
        ))}
      </p>
    );
  }
  const scale = intervalScale(
    ranked.flatMap((c) => (c.record.log_loss === null ? [] : [c.record.log_loss])),
    ref,
  );
  // `ranked` is best first; with three or more to compare, its ends are named, never as a verdict.
  const compared = ranked.filter((c) => c.record.matches >= COMPETITION_JUDGED);
  const lowest = compared.length >= 3 ? compared[0] : undefined;
  const highest = compared.length >= 3 ? compared.at(-1) : undefined;
  const lowestHigh = lowest?.record.log_loss?.high ?? null;
  const highestLow = highest?.record.log_loss?.low ?? null;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <caption className="sr-only">کارنامه در هر رقابت</caption>
          <thead className="text-xs text-caption">
            <tr>
              <th className="p-2 text-start font-normal">رقابت</th>
              <th className="p-2 text-start font-normal">مسابقه</th>
              <th className="p-2 text-start font-normal">log loss و بازه</th>
              <th className="w-[30%] min-w-[13rem] p-2 font-normal">
                <IntervalAxis scale={scale} reference={ref} />
              </th>
              <th className="p-2 text-start font-normal">درصد درست</th>
              <th className="p-2 text-start font-normal">RPS</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((c) => {
              const ll = c.record.log_loss as ConsoleModelEstimate;
              return (
                <tr key={c.competition.id} className="border-t border-default">
                  <td className="p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-fg" dir="ltr">
                        {c.competition.name}
                      </span>
                      {c.record.matches >= COMPETITION_JUDGED && ll.low !== null && ll.low > ref ? (
                        <Badge tone="border-danger text-danger">بدتر از حدس یک‌سوم</Badge>
                      ) : c === lowest ? (
                        <Badge tone="border-model text-model">کمترین تا اینجا</Badge>
                      ) : c === highest ? (
                        <Badge tone="border-warning text-warning">بیشترین تا اینجا</Badge>
                      ) : null}
                    </div>
                  </td>
                  <td className="p-2 tabular-nums">{fa(c.record.matches)}</td>
                  <td className="p-2 tabular-nums">
                    {score(ll.mean)} <span className="text-xs text-caption">{interval(ll)}</span>
                  </td>
                  <td className="p-2">
                    <IntervalStrip
                      estimate={ll}
                      scale={scale}
                      reference={ref}
                      label={`log loss ${score(ll.mean)} ${interval(ll)}`}
                    />
                  </td>
                  <td className="p-2 tabular-nums">
                    {c.record.accuracy === null ? '—' : percent(c.record.accuracy.mean)}
                  </td>
                  <td className="p-2 tabular-nums">
                    {c.record.rps === null ? '—' : score(c.record.rps.mean)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs leading-6 text-caption" data-testid="competitions-note">
        رقابتِ زیر {fa(COMPETITION_JUDGED)} مسابقه برچسبی نمی‌گیرد.
        {lowest !== undefined &&
          ` «کمترین» و «بیشترین» یعنی log loss تا اینجا${
            lowestHigh !== null && highestLow !== null && lowestHigh >= highestLow
              ? '؛ بازه‌هایشان روی هم می‌افتند، پس این ترتیب حکم نیست.'
              : '؛ این ترتیب حکم نیست.'
          }`}
      </p>
      {thin.length > 0 && (
        <p className="mt-2 text-xs leading-6 text-caption" data-testid="thin">
          با کمتر از {fa(report.minimum_matches)} مسابقه، فقط شمارش:{' '}
          {thin.map((c, i) => (
            <span key={c.competition.id}>
              {i > 0 && '، '}
              <span dir="ltr">{c.competition.name}</span> ({fa(c.record.matches)})
            </span>
          ))}
        </p>
      )}
    </>
  );
}

// --- 4. The comparison --------------------------------------------------------------

const RULES: { id: string; title: string; text: string }[] = [
  {
    id: 'D-082',
    title: 'نامزد در shadow',
    text: 'نسخه‌ی نامزد کنار نسخه‌ی منتشرشده پیش‌بینی می‌کند و ذخیره می‌شود، ولی روی سایت نمی‌آید. فقط با کارنامه‌ی خودش و با تصمیم نگهدارنده ارتقا می‌یابد، پس از دست‌کم ۳۰۰ مسابقه‌ی سنجیده‌شده. تنها استثنا 0.6.0 بود (D-191). اگر تصمیمِ یک نسخه شمار دیگری گفته باشد، همان ملاک است؛ برای 0.9.0 هزار مسابقه‌ی مشترک (D-450).',
  },
  {
    id: 'D-139',
    title: 'یک عامل یا ثابت تازه',
    text: 'روی همان مسابقه‌ها باید از نامزد فعلی بهتر باشد با بازه‌ی ۹۵٪ جفتی که تماماً زیر صفر است؛ calibration به‌طور آشکار بدتر نشود؛ در بیش از یک‌سوم رقابت‌های دست‌کم ۵۰ مسابقه‌ای بدتر نباشد؛ دست‌کم ۳۰۰ مسابقه در هر گروه.',
  },
  {
    id: 'D-336',
    title: 'نسخه‌ای که فقط لیگ اضافه می‌کند',
    text: `«بدتر نیست»: بالای بازه‌ی اختلاف جفتی روی ۳۰۰ مسابقه‌ی مشترک از +${score(CONSOLE_MODEL_NO_WORSE_MARGIN)} بالاتر نرود. «بهتر از حدس در لیگ‌های تازه»: روی ۱۰۰ مسابقه‌ی آن لیگ‌ها log loss با همه‌ی بازه‌اش زیر ${score(Math.log(3))} باشد. هر شرط فقط یک بار داوری می‌شود، در اولین پایش هفتگی که شمارش کامل است.`,
  },
];

function CompareSection({
  report,
  lab,
  verdicts,
  reports,
  newest,
}: {
  report: ConsoleModelReport;
  lab: ConsoleModelLab | null;
  verdicts: Verdicts;
  reports: readonly ConsoleReport[];
  newest: ConsoleReport | undefined;
}) {
  const stored = report.versions;
  const compared = new Set(
    report.comparisons.map((c) => `${c.subject.model_version}|${c.reference.model_version}`),
  );
  const unshared: string[] = [];
  for (let i = 0; i < stored.length; i += 1)
    for (let j = i + 1; j < stored.length; j += 1) {
      const a = stored[i] as ConsoleModelVersion;
      const b = stored[j] as ConsoleModelVersion;
      if (a.model_version === b.model_version) continue;
      if (
        !compared.has(`${a.model_version}|${b.model_version}`) &&
        !compared.has(`${b.model_version}|${a.model_version}`)
      )
        unshared.push(`${versionNumber(a.model_version)} و ${versionNumber(b.model_version)}`);
    }
  return (
    <Section
      id="compare"
      title="مقایسه‌ی نسخه‌ها"
      lead="دو نسخه فقط روی مسابقه‌هایی که هر دو پیش از شروع پیش‌بینی کرده‌اند با هم سنجیده می‌شوند."
    >
      <div className="mt-3">
        <MethodSchematic />
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-3" data-testid="rules">
        {RULES.map((rule) => (
          <div key={rule.id} className="rounded-tile bg-surface-raised p-3 text-sm leading-7">
            <span className="font-bold text-fg">{rule.title}</span>{' '}
            <span className="whitespace-nowrap text-xs text-caption">{rule.id}</span>
            <p className="text-muted">{rule.text}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm leading-7 text-muted">
        زیر {fa(report.minimum_matches)} مسابقه‌ی مشترک، رکورد اولیه است و فقط شمارش می‌آید. برای
        نسخه‌ای که در shadow است، هر شماری هم که رسیده باشد، عدد اینجا نمی‌آید: آن یک نگاه، نگاه
        پایش هفتگی است و حکمش در دفتر ثبت می‌شود.
      </p>
      <div className="mt-4 flex flex-col gap-4" data-testid="comparisons">
        {report.comparisons.length === 0 && (
          <p className="text-sm text-muted">هنوز دو نسخه‌ای مسابقه‌ی مشترک ندارند.</p>
        )}
        {report.comparisons.map((c) => (
          <PairCard
            key={`${c.subject.model_version}-${c.subject.role}-${c.reference.model_version}-${c.reference.role}`}
            pair={c}
            report={report}
            lab={lab}
            verdict={verdicts(c.subject.model_version)}
            reports={reports}
          />
        ))}
        {unshared.length > 0 && (
          <p className="text-xs text-caption" data-testid="unshared">
            بدون مسابقه‌ی مشترک: {unshared.join('؛ ')}.
          </p>
        )}
      </div>
      {newest !== undefined && (
        <p className="mt-3 text-sm text-muted">
          شرح بیشتر در{' '}
          <Link
            href={`/reports?path=${encodeURIComponent(newest.path)}&date=${encodeURIComponent(newest.date)}`}
            className="text-accent underline"
          >
            تازه‌ترین گزارش دانشمند مدل ({when(newest.date, false)})
          </Link>
          .
        </p>
      )}
    </Section>
  );
}

function PairCard({
  pair,
  report,
  lab,
  verdict,
  reports,
}: {
  pair: ConsoleModelComparison;
  report: ConsoleModelReport;
  lab: ConsoleModelLab | null;
  /** The subject's, once taken. */
  verdict: VersionVerdict | null;
  reports: readonly ConsoleReport[];
}) {
  const subject = versionNumber(pair.subject.model_version);
  const reference = versionNumber(pair.reference.model_version);
  const note = MODEL_VERSIONS[subject as VersionNumber];
  const judging = pair.kind === 'judging';
  // The side as it stands today: the version on the site is not «پیشین» because it is a reference.
  const sideWords = (side: ConsoleModelComparison['subject']) =>
    roleWords(report, {
      model_version: side.model_version,
      role: side.role,
      state: report.versions.find(
        (v) => v.model_version === side.model_version && v.role === side.role,
      )?.state,
    });
  // An earlier pair keeps the verdict it was judged by, beside its live figures.
  const settled = !judging && verdict !== null && note?.against === reference;
  const figures = pair.figures;
  const identicalShare = pair.matches === 0 ? 0 : pair.identical / pair.matches;
  const stripWords = {
    betterWords: `${subject} بهتر`,
    worseWords: `${subject} بدتر`,
  };
  return (
    <div
      className="rounded-tile border border-default p-4"
      data-testid="pair"
      data-kind={pair.kind}
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-bold text-fg" dir="ltr">
          {pair.subject.model_version}
        </span>
        <span className="text-xs text-muted">{sideWords(pair.subject)}</span>
        <span className="text-sm text-muted">در برابر</span>
        <span className="text-sm font-bold text-fg" dir="ltr">
          {pair.reference.model_version}
        </span>
        <span className="text-xs text-muted">{sideWords(pair.reference)}</span>
        <Badge
          tone={
            judging && verdict === null
              ? 'border-warning text-warning'
              : judging
                ? 'border-strong text-fg'
                : 'border-default text-muted'
          }
        >
          {!judging ? 'سابقه' : verdict === null ? 'در حال داوری' : VERDICT_BADGE[verdict.result]}
        </Badge>
        {judging && note?.rule !== undefined && <Badge>قاعده‌ی {note.rule}</Badge>}
      </div>
      <p className="mt-2 text-sm text-fg" data-testid="pair-counts">
        {fa(pair.matches)} مسابقه‌ی مشترک · {fa(pair.identical)} پیش‌بینی یکسان (
        {percent(identicalShare)})
        {pair.matches > 0 && pair.matches < report.minimum_matches && (
          <>
            {' '}
            <Badge>رکورد اولیه</Badge>
          </>
        )}
      </p>
      {judging ? (
        <div className="mt-3 flex flex-col gap-3">
          <div className="mx-auto w-full max-w-[32.5rem]">
            {/* Two widths, so the words stay full size on a phone. */}
            <div className="hidden sm:block">
              <WithheldStrip
                width={520}
                words={
                  verdict === null
                    ? 'اختلاف این جفت عمداً نشان داده نمی‌شود'
                    : 'حکم گرفته شده؛ عددهای بعد از آن نشان داده نمی‌شود'
                }
              />
            </div>
            <div className="sm:hidden">
              <WithheldStrip
                width={260}
                words={verdict === null ? 'عمداً نشان داده نمی‌شود' : 'حکم گرفته شده است'}
              />
            </div>
          </div>
          <JudgementSlot
            lab={lab}
            modelVersion={pair.subject.model_version}
            verdict={verdict}
            reports={reports}
          />
        </div>
      ) : figures === null ? (
        <p className="mt-2 text-sm text-muted">
          کمتر از {fa(pair.minimum)} مسابقه‌ی مشترک؛ فقط شمارش.
        </p>
      ) : (
        <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_32.5rem]">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="pair-figures">
              <caption className="sr-only">هر طرف روی مسابقه‌های مشترک</caption>
              <thead className="text-xs text-caption">
                <tr>
                  <th className="p-2 text-start font-normal" />
                  <th className="p-2 text-start font-normal">درصد درست</th>
                  <th className="p-2 text-start font-normal">log loss</th>
                  <th className="p-2 text-start font-normal">Brier</th>
                  <th className="p-2 text-start font-normal">RPS</th>
                </tr>
              </thead>
              <tbody>
                {[
                  [subject, figures.subject],
                  [reference, figures.reference],
                ].map(([name, side]) => (
                  <tr key={name as string} className="border-t border-default">
                    <td className="p-2" dir="ltr">
                      {name as string}
                    </td>
                    <td className="p-2 tabular-nums">
                      {percent((side as typeof figures.subject).accuracy)}
                    </td>
                    <td className="p-2 tabular-nums">
                      {score((side as typeof figures.subject).log_loss, 4)}
                    </td>
                    <td className="p-2 tabular-nums">
                      {score((side as typeof figures.subject).brier, 4)}
                    </td>
                    <td className="p-2 tabular-nums">
                      {score((side as typeof figures.subject).rps, 4)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            {[520, 260].map((w) => (
              <div key={w} className={w === 520 ? 'hidden sm:block' : 'sm:hidden'}>
                <DifferenceStrip
                  estimate={figures.difference}
                  half={PAIR_HALF}
                  width={w}
                  {...stripWords}
                  label={`اختلاف log loss ${subject} منهای ${reference}: ${signed(figures.difference.mean)} ${interval(figures.difference, (v) => signed(v))}`}
                />
              </div>
            ))}
            <p className="mt-1 text-sm text-muted" data-testid="pair-difference">
              اختلاف log loss ({subject} منهای {reference}؛ منفی یعنی {subject} بهتر):{' '}
              <span dir="ltr">
                {signed(figures.difference.mean)} {interval(figures.difference, (v) => signed(v))}
              </span>
              {figures.difference.low !== null &&
                figures.difference.high !== null &&
                figures.difference.low < 0 &&
                figures.difference.high > 0 && (
                  <> · بازه صفر را در بر می‌گیرد: این داده بهتر یا بدتر بودن را نشان نمی‌دهد.</>
                )}
            </p>
          </div>
        </div>
      )}
      {settled && (
        <div
          className="mt-3 rounded-tile border border-default p-3 text-sm"
          data-testid="pair-verdict"
        >
          <p className="text-fg">
            {verdictSentence(verdict)}{' '}
            <span className="text-muted">
              عددهای زنده‌ی بالا فقط برای توصیف است و حکم را عوض نمی‌کند.
            </span>
          </p>
          {lab !== null && (
            <Judgements
              judgements={lab.judgements}
              modelVersion={pair.subject.model_version}
              reports={reports}
            />
          )}
        </div>
      )}
      {pair.competitions.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-muted">
            به تفکیک رقابت ({fa(pair.competitions.length)})
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[30rem] text-sm">
              <caption className="sr-only">مسابقه‌های مشترک در هر رقابت</caption>
              <thead className="text-xs text-caption">
                <tr>
                  <th className="p-2 text-start font-normal">رقابت</th>
                  <th className="p-2 text-start font-normal">مشترک</th>
                  <th className="p-2 text-start font-normal">یکسان</th>
                  {!judging && <th className="p-2 text-start font-normal">اختلاف log loss</th>}
                </tr>
              </thead>
              <tbody>
                {pair.competitions.map((c) => (
                  <tr key={c.competition.id} className="border-t border-default">
                    <td className="p-2" dir="ltr">
                      {c.competition.name}
                    </td>
                    <td className="p-2 tabular-nums">{fa(c.matches)}</td>
                    <td className="p-2 tabular-nums">{fa(c.identical)}</td>
                    {!judging && (
                      <td className="p-2 tabular-nums">
                        {c.figures === null ? (
                          <span className="text-caption">
                            کمتر از {fa(report.minimum_matches)} مسابقه
                          </span>
                        ) : (
                          <>
                            <span dir="ltr">{signed(c.figures.difference.mean)}</span>{' '}
                            <span className="text-xs text-caption">
                              {interval(c.figures.difference, (v) => signed(v))}
                            </span>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

// --- 5. Calibration and the weekly trend ------------------------------------------------

/** The model watch's rule: 100 forecasts or more, and seen more than 8 points from said or its interval excluding it. */
const flagged = (b: ConsoleModelCalibrationBand) =>
  b.forecasts >= 100 &&
  (Math.abs(b.seen.mean - b.said) > 0.08 ||
    (b.seen.low !== null && b.seen.high !== null && (b.said < b.seen.low || b.said > b.seen.high)));

function CalibrationSection({
  report,
  verdicts,
}: {
  report: ConsoleModelReport;
  verdicts: Verdicts;
}) {
  const withBands = report.versions.filter((v) =>
    v.calibration.some((b) => b.forecasts >= CONSOLE_MODEL_CALIBRATION_MINIMUM),
  );
  const max = Math.max(0.6, ...withBands.map((v) => calibrationMax(v.calibration)));
  const withTrend = report.versions.filter(
    (v) => v.trend.filter((p) => p.log_loss !== null).length >= 2,
  );
  const domain = trendDomain(
    withTrend.map((v) => v.trend),
    report.reference.uniform_log_loss,
  );
  const weeks = [...new Set(withTrend.flatMap((v) => v.trend.map((p) => p.period_start)))].sort();
  const withheld = report.versions.filter((v) => v.withheld);
  const withheldNote =
    withheld.length === 0 ? null : (
      <p className="mt-2 text-xs leading-6 text-caption" data-testid="withheld-versions">
        {withheld
          .map((v) => {
            const verdict = verdicts(v.model_version);
            return verdict === null
              ? `${v.model_version} در حال داوری است؛ calibration و روندش تا حکم پایش هفتگی اینجا نمی‌آید (D-380).`
              : `${v.model_version}: ${verdictSentence(verdict)} calibration و روندش پس از حکم هم اینجا نمی‌آید، تا نگاه دومی نباشد.`;
          })
          .join(' ')}
      </p>
    );
  return (
    <Section
      id="calibration"
      title="calibration و روند هفتگی"
      lead="برای هر نسخه جدا، همه روی یک مقیاس تا با هم خوانده شوند."
    >
      <Sub
        title="آنچه گفت در برابر آنچه شد"
        lead={
          <>
            اگر مدل به نتیجه‌ای ۴۰٪ بدهد، آن نتیجه باید در حدود ۴۰٪ این مسابقه‌ها رخ دهد. هر نقطه یک
            باند ده‌درصدی است با خط بازه‌ی ۹۵٪اش؛ روی خط مورب یعنی درست؛ نقطه‌ی توخالی یعنی کمتر از{' '}
            {fa(report.minimum_matches)} مسابقه. باندی که کمتر از{' '}
            {fa(CONSOLE_MODEL_CALIBRATION_MINIMUM)} پیش‌بینی دارد کشیده نمی‌شود.
          </>
        }
        testid="calibration"
      >
        {withheldNote}
        {withBands.length === 0 ? (
          <p className="text-sm text-muted">هنوز هیچ باندی پیش‌بینی کافی ندارد.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {withBands.map((v) => {
              const off = v.calibration
                .filter((b) => b.forecasts >= CONSOLE_MODEL_CALIBRATION_MINIMUM)
                .filter(flagged);
              return (
                <details
                  key={`${v.role}-${v.model_version}`}
                  open={v.state === 'published_now'}
                  data-testid="version-calibration"
                >
                  <summary className="min-h-touch cursor-pointer text-sm text-fg">
                    <span dir="ltr" className="font-bold">
                      {v.model_version}
                    </span>{' '}
                    <span className="text-muted">
                      · {roleWords(report, v)} · {fa(v.record.matches)} مسابقه ·{' '}
                      {off.length === 0
                        ? 'هیچ باندی از قاعده رد نمی‌شود'
                        : `${fa(off.length)} باند از قاعده رد می‌شود`}
                    </span>
                  </summary>
                  <div className="mt-3">
                    <CalibrationPanels
                      bands={v.calibration}
                      id={`${v.role}-${versionNumber(v.model_version).replace(/\./g, '-')}`}
                      max={max}
                      minimum={report.minimum_matches}
                    />
                    {off.length > 0 && (
                      <div
                        className="mt-3 rounded-tile bg-surface-raised p-3 text-sm"
                        data-testid="calibration-off"
                      >
                        <p className="font-bold text-fg">
                          باندهایی که از قاعده‌ی پایش هفتگی رد می‌شوند (۱۰۰ مسابقه یا بیشتر، و
                          فاصله‌ی بیش از ۸ واحد درصد یا بازه‌ای که عدد مدل را در بر نمی‌گیرد):
                        </p>
                        <ul className="mt-1 flex flex-col gap-0.5 text-muted">
                          {off.map((b) => (
                            <li key={`${b.outcome}${b.band}`}>
                              {OUTCOME_WORDS[b.outcome]} در باند {percent(b.band / 10, 0)} تا{' '}
                              {percent((b.band + 1) / 10, 0)}: مدل {percent(b.said)} گفت،{' '}
                              {percent(b.seen.mean)} رخ داد {interval(b.seen, (x) => percent(x))} ·{' '}
                              {fa(b.forecasts)} مسابقه
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm text-muted">
                        جدول همه‌ی باندها
                      </summary>
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full min-w-[30rem] whitespace-nowrap text-sm">
                          <caption className="sr-only">calibration هر باند</caption>
                          <thead className="text-xs text-caption">
                            <tr>
                              <th className="p-2 text-start font-normal">نتیجه</th>
                              <th className="p-2 text-start font-normal">باند</th>
                              <th className="p-2 text-start font-normal">مسابقه</th>
                              <th className="p-2 text-start font-normal">مدل گفت</th>
                              <th className="p-2 text-start font-normal">رخ داد</th>
                            </tr>
                          </thead>
                          <tbody>
                            {v.calibration.map((b) => (
                              <tr key={`${b.outcome}${b.band}`} className="border-t border-default">
                                <td className="p-2">{OUTCOME_WORDS[b.outcome]}</td>
                                <td className="p-2">
                                  {percent(b.band / 10, 0)} تا {percent((b.band + 1) / 10, 0)}
                                </td>
                                <td className="p-2 tabular-nums">{fa(b.forecasts)}</td>
                                <td className="p-2 tabular-nums">{percent(b.said)}</td>
                                <td className="p-2 tabular-nums">
                                  {percent(b.seen.mean)}{' '}
                                  <span className="text-xs text-caption">
                                    {interval(b.seen, (x) => percent(x))}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </Sub>
      <Sub
        title="هفته به هفته"
        lead={
          <>
            log loss هر هفته (هفته از دوشنبه، به تاریخ مسابقه) در برابر حدس یک‌سوم؛ یک تابلو برای هر
            نسخه روی یک محور زمان و یک محور عدد، پس اختلاف ارتفاع دو تابلو اختلاف واقعی است. نقطه‌ی
            توخالی یعنی کمتر از {fa(report.minimum_matches)} مسابقه.
          </>
        }
        testid="trend-section"
      >
        {withheldNote}
        {domain === null || withTrend.length === 0 ? (
          <p className="text-sm text-muted">برای نمودار دست‌کم دو هفته‌ی ارزیابی‌شده لازم است.</p>
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              {withTrend.map((v) => (
                <figure key={`${v.role}-${v.model_version}`} data-testid="version-trend">
                  <figcaption className="text-sm text-fg">
                    <span dir="ltr" className="font-bold">
                      {v.model_version}
                    </span>{' '}
                    <span className="text-muted">
                      · {roleWords(report, v)} · {fa(v.record.matches)} مسابقه
                    </span>
                  </figcaption>
                  {/* Two widths, so the axis text stays full size on a phone. */}
                  {[480, 290].map((w) => (
                    <TrendPanel
                      key={w}
                      points={v.trend}
                      domain={domain}
                      reference={report.reference.uniform_log_loss}
                      minimum={report.minimum_matches}
                      width={w}
                      className={w === 480 ? 'hidden w-full sm:block' : 'w-full sm:hidden'}
                      label={`log loss هفتگی ${v.model_version}`}
                    />
                  ))}
                </figure>
              ))}
            </div>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-muted">جدول هفته‌ها</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[30rem] whitespace-nowrap text-sm">
                  <caption className="sr-only">log loss هر هفته، هر نسخه</caption>
                  <thead className="text-xs text-caption">
                    <tr>
                      <th className="p-2 text-start font-normal">هفته‌ی</th>
                      {withTrend.map((v) => (
                        <th
                          key={`${v.role}-${v.model_version}`}
                          className="p-2 text-start font-normal"
                          dir="ltr"
                        >
                          {v.model_version}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {weeks.map((week) => (
                      <tr key={week} className="border-t border-default">
                        <td className="p-2">{when(week, false)}</td>
                        {withTrend.map((v) => {
                          const p: AccuracyPoint | undefined = v.trend.find(
                            (x) => x.period_start === week,
                          );
                          return (
                            <td
                              key={`${v.role}-${v.model_version}`}
                              className="p-2 tabular-nums"
                              dir="ltr"
                            >
                              {p === undefined || p.log_loss === null
                                ? '—'
                                : `${score(p.log_loss)} · ${fa(p.matches)}`}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </Sub>
    </Section>
  );
}

// --- 6. The ledger --------------------------------------------------------------------

function LedgerSection({ lab }: { lab: ConsoleModelLab | null }) {
  return (
    <Section
      id="ledger"
      title="دفتر آزمایش‌ها"
      lead="هر چیزی که روی مدل آزموده شد: چرا، روی چه داده‌ای، چه اندازه گرفته شد و چرا پذیرفته یا کنار گذاشته شد، با تصمیمی که آن را ثبت کرده. این صفحه از دفتر چیزی حساب نمی‌کند و حکمی نمی‌دهد."
    >
      {lab === null || lab.entries.length === 0 ? (
        <p className="mt-3 text-sm text-muted" data-testid="ledger-missing">
          دفتر آزمایش‌ها هنوز از رایانه به کنسول نرسیده است؛ حکم‌ها در تصمیم‌ها (D-121، D-329،
          D-334، D-335، D-410، D-450) ثبت‌اند.
        </p>
      ) : (
        <>
          <div className="mt-2">
            <LedgerState lab={lab} />
          </div>
          <div className="mt-4">
            <Forest entries={lab.entries} />
          </div>
          <LedgerCards entries={lab.entries} />
        </>
      )}
    </Section>
  );
}

// --- 7. What is not known ----------------------------------------------------------------

function UnknownSection({ report, verdicts }: { report: ConsoleModelReport; verdicts: Verdicts }) {
  const site = report.versions.find((v) => v.state === 'published_now');
  const judging = report.comparisons.find((c) => c.kind === 'judging');
  const shadow = judging?.subject.model_version;
  const shadowNote =
    shadow === undefined ? undefined : MODEL_VERSIONS[versionNumber(shadow) as VersionNumber];
  const shadowVerdict = shadow === undefined ? null : verdicts(shadow);
  const leads = report.versions
    .filter((v) => v.record.median_lead_hours !== null)
    .map(
      (v) =>
        `${versionNumber(v.model_version)} (${roleWords(report, v)}): ${leadWords(v.record.median_lead_hours as number)}`,
    );
  const off = (site?.calibration ?? []).filter(flagged);
  const judged = (site?.calibration ?? []).filter((b) => b.forecasts >= 100);
  const unscored = report.published?.unscored ?? null;
  const results = report.inputs.find((i) => i.key === 'results');
  const items: { head: string; text: string; names?: string[] }[] = [
    {
      head: 'بازه‌ها مسابقه‌های هم‌هفته را مستقل فرض می‌کنند.',
      text: 'مسابقه‌های یک هفته به هم شبیه‌اند؛ بازه‌ی نرمال و Wilson این را نمی‌بیند و کمی باریک‌تر از واقع است. پایش هفتگی برای حکم ارتقا بوت‌استرپ جفتی را به‌کار می‌برد، نه این بازه‌ها را.',
    },
    {
      head: 'نسخه‌ها روی مسابقه‌های متفاوت و با فاصله‌ی متفاوت تا بازی سنجیده شده‌اند.',
      text: `میانه‌ی فاصله‌ی آخرین پیش‌بینی تا سوت آغاز: ${leads.join('؛ ')}. کارنامه‌ی دو نسخه با فاصله‌ی متفاوت هم‌جنس نیست؛ فقط مقایسه‌ی جفتی روی همان مسابقه‌ها معتبر است.`,
    },
    {
      head: 'بخشی از کارنامه با داده‌ی «محدود» است.',
      text:
        site === undefined || site.record.limited === null
          ? 'شمار مسابقه‌های با داده‌ی محدود این بار خوانده نشد.'
          : `در ${fa(site.record.limited)} مسابقه از ${fa(site.record.matches)} نسخه‌ی منتشرشده، مدل داده‌اش را محدود گفته (Elo به‌کار نرفته یا یکی از تیم‌ها کمتر از ۱۵ مسابقه داشته)؛ این‌ها با بقیه یک‌جا شمرده شده‌اند.${limitedCups(report)}`,
    },
    {
      head: 'آنچه در کارنامه نیست.',
      text:
        unscored === null
          ? 'شمار مسابقه‌های بدون پیش‌بینی این بار خوانده نشد.'
          : `در رقابت‌های نسخه‌ی منتشرشده، ${missingSentence(unscored)} پیش‌بینی پس از شروع ذخیره می‌شود و هرگز شمرده نمی‌شود.`,
    },
    {
      head: 'نسخه‌ی در shadow با نسخه‌ی روی سایت چه فرقی دارد.',
      text:
        judging === undefined || shadow === undefined
          ? candidateSentence(report, null)
          : `${versionNumber(shadow)}: ${shadowNote?.delta ?? 'شرح این نسخه هنوز در کنسول نوشته نشده است.'} از ${fa(judging.matches)} مسابقه‌ی مشترک با ${versionNumber(judging.reference.model_version)}، پیش‌بینی ${fa(judging.matches - judging.identical)} مسابقه فرق دارد. ${
              shadowVerdict === null
                ? `هنوز حکمی ندارد${shadowNote?.rule === undefined ? '' : ` (قاعده‌ی ${shadowNote.rule})`}.`
                : verdictSentence(shadowVerdict)
            }`,
    },
    {
      head: 'نتیجه‌های برخی لیگ‌ها دیر به انبار می‌رسد.',
      text:
        results === undefined
          ? 'شمار این بار خوانده نشد.'
          : (results.late_groups ?? 0) > 0
            ? `در ${fa(results.late_groups ?? 0)} لیگ${results.late_of == null ? '' : ` از ${fa(results.late_of)} لیگی که این نسخه پیش‌بینی می‌کند`}، سایت مسابقه‌ی تمام‌شده‌ای دارد که بیش از سه روز پس از تازه‌ترین نتیجه‌ی انبار آموزش بازی شده؛ برازش آن لیگ‌ها آخرین بازی‌ها را هنوز نمی‌بیند. یازده لیگ اصلی هر روز بار می‌شوند؛ بقیه وقتی که برایشان پیش‌بینی تازه‌ای خواسته شود، پس در تعطیلات عقب می‌مانند.`
            : 'الان در هیچ لیگی که این نسخه پیش‌بینی می‌کند، انبار آموزش از بازی‌های تمام‌شده‌ی سایت عقب نیست.',
      names: results?.late_names,
    },
    {
      head:
        judged.length === 0
          ? 'calibration نسخه‌ی روی سایت هنوز سنجیدنی نیست.'
          : off.length === 0
            ? 'calibration نسخه‌ی روی سایت الان نشانه‌ی بدی ندارد.'
            : `مدل در ${fa(off.length)} باند با آنچه رخ داد نمی‌خواند.`,
      text: `${
        judged.length === 0
          ? 'هنوز هیچ باندی ۱۰۰ مسابقه ندارد که سنجیده شود.'
          : off.length === 0
            ? `از ${fa(judged.length)} باندی که ۱۰۰ مسابقه یا بیشتر دارند، هیچ‌کدام از قاعده رد نمی‌شود.`
            : `از ${fa(judged.length)} باندی که ۱۰۰ مسابقه یا بیشتر دارند: ${off
                .map(
                  (b) =>
                    `${OUTCOME_WORDS[b.outcome]} ${percent(b.band / 10, 0)} تا ${percent((b.band + 1) / 10, 0)}، مدل ${percent(b.said)} گفته و ${percent(b.seen.mean)} رخ داده (${fa(b.forecasts)} مسابقه)`,
                )
                .join('؛ ')}. با این همه باند، یکی دو مورد می‌تواند فقط شانس باشد.`
      } تنظیم احتمال‌ها یک بار آزموده شد: 0.9.0 برای مساوی بیش از اندازه‌ی پاییز ۲۰۲۶ ساخته شد (D-450) و حکمش در جدول نسخه‌ها است.`,
    },
    {
      head: 'ورودی‌ها همان‌طور که انبار الان دارد شمرده شده‌اند، نه همان‌طور که هر نسخه دیده بود.',
      text: 'شمار و تازگیِ ورودی‌ها در نقشه‌ی مدل وضعیت امروز است. برازش جام‌ها Elo ندارد، پس همه‌ی مسابقه‌های جامی «محدود» شمرده می‌شوند؛ در لیگ‌ها «محدود» یعنی یکی از دو تیم کمتر از ۱۵ مسابقه دارد، یا آن روز رتبه‌ی Elo در دست نبود.',
    },
  ];
  return (
    <Section
      id="unknown"
      title="آنچه نمی‌دانیم یا نمی‌سنجیم"
      lead="به زبان ساده، تا عددهای بالا بیش از آنچه هستند خوانده نشوند."
    >
      <ol className="mt-3 flex flex-col gap-2 text-sm leading-7" data-testid="unknown-list">
        {items.map((item) => (
          <li key={item.head}>
            <span className="font-bold text-fg">{item.head}</span>{' '}
            <span className="text-muted">{item.text}</span>
            {(item.names ?? []).length > 0 && (
              <span className="text-caption">
                {' '}
                (<bdi dir="ltr">{item.names?.join(', ')}</bdi>)
              </span>
            )}
          </li>
        ))}
      </ol>
    </Section>
  );
}

// --- 8. Glossary ---------------------------------------------------------------------

function Glossary() {
  const rows: [string, string][] = [
    [
      'درصد درست',
      'سهم مسابقه‌هایی که محتمل‌ترین نتیجه‌ی مدل همان شد. حدس یک‌سوم به‌طور میانگین ۳۳٪ می‌گیرد.',
    ],
    [
      'log loss',
      'منفیِ لگاریتم احتمالی که مدل به نتیجه‌ی واقعی داده بود، میانگین روی مسابقه‌ها. هر چه کمتر بهتر؛ اطمینان زیاد به نتیجه‌ی غلط را سخت جریمه می‌کند.',
    ],
    [
      'Brier',
      'مجموع مربع فاصله‌ی سه احتمال از آنچه رخ داد (یک برای نتیجه‌ی واقعی، صفر برای دو تای دیگر)؛ از صفر تا دو، هر چه کمتر بهتر.',
    ],
    [
      'RPS',
      'مانند Brier، ولی ترتیب نتیجه‌ها را می‌بیند: برد میزبان به مساوی نزدیک‌تر است تا به برد میهمان. حدسش روی هر نمونه فرق دارد، چون به شمار مساوی‌ها بستگی دارد.',
    ],
    [
      'حدس یک‌سوم',
      'پیش‌بینی‌ای که به هر سه نتیجه ۳۳٪ می‌دهد: کمترین چیزی که مدل باید از آن بهتر باشد.',
    ],
    [
      'همیشه میزبان',
      'حدسی که در هر مسابقه برد میزبان را می‌گوید؛ درصد درستش همان سهم بردهای میزبان در همین مسابقه‌هاست.',
    ],
    [
      'زنگ هشدار ۲۸روزه',
      'وقتی log loss چهار هفته‌ی اخیر دست‌کم ۰٫۰۲ بدتر از چهار هفته‌ی پیش باشد و هر دو ۳۰۰ مسابقه داشته باشند. زنگ دلیل بررسی است، نه حکم خراب‌شدن مدل.',
    ],
    [
      'بازه‌ی ۹۵٪',
      'با این تعداد مسابقه، عدد واقعی به احتمال زیاد در این فاصله است؛ هر چه مسابقه بیشتر، بازه باریک‌تر.',
    ],
    [
      'calibration',
      'اینکه احتمال‌ها راست می‌گویند یا نه: از مسابقه‌هایی که مدل به یک نتیجه ۴۰٪ داده، باید حدود ۴۰٪ همان نتیجه را داده باشند.',
    ],
    [
      'ECE',
      'خطای calibration در یک عدد: میانگین فاصله‌ی آنچه مدل گفت از آنچه رخ داد، روی همه‌ی باندها؛ هر چه کمتر بهتر.',
    ],
    ['shadow', 'نسخه‌ای که پیش‌بینی می‌کند و ثبت و سنجیده می‌شود، ولی روی سایت نمی‌آید.'],
    [
      'مسابقه‌ی مشترک',
      'مسابقه‌ای که هر دو نسخه پیش از شروع پیش‌بینی کرده‌اند؛ تنها جایی که دو نسخه با هم سنجیده می‌شوند.',
    ],
    ['اختلاف جفتی', 'برای هر مسابقه‌ی مشترک، log loss یک نسخه منهای دیگری؛ میانگین و بازه‌ی آن.'],
    [
      'پنجره‌ی توسعه و فصل کنارگذاشته',
      'عامل‌ها روی فصل ۲۰۲۴/۲۵ ساخته و سنجیده می‌شوند؛ فصل بعد کنار گذاشته می‌شود و فقط یک بار برای نامزد نهایی خرج می‌شود (D-303).',
    ],
    [
      'وضعیت داده',
      '«کامل» یا «محدود»: خود مدل می‌گوید پیشینه‌ی Elo و ۱۵ مسابقه برای هر تیم داشته یا نه.',
    ],
  ];
  return (
    <Section id="words" title="واژه‌ها">
      <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm md:grid-cols-[10rem_minmax(0,1fr)]">
        {rows.map(([term, meaning]) => (
          <div key={term} className="contents">
            <dt className="font-bold text-fg">{term}</dt>
            <dd className="leading-7 text-muted">{meaning}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
