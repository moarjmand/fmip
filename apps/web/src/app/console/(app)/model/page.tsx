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
  type ConsoleModelMissingReason,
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
import { Badge, Card, PageTitle } from '../../ui';
import { useT } from '#console-t';
import { plural, type ConsoleT } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import type { Words } from '@/lib/console-lang';
import { Own } from '../../own';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('مدل پیش‌بینی', 'Forecast model') };
}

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

const roleWords = (report: ConsoleModelReport, v: Side, t: ConsoleT) => {
  if (v.state === 'published_now') return t('منتشرشده‌ی الان', 'Published now');
  if (v.state === 'shadow_now') return shadowWords(report, v.model_version, t);
  return v.role === 'published'
    ? t('منتشرشده‌ی پیشین', 'Previously published')
    : t('shadow پیشین', 'Previously in shadow');
};

/** The role, and for a version in shadow now the verdict it already has. */
const roleAndVerdict = (
  report: ConsoleModelReport,
  v: ConsoleModelVersion,
  verdict: VersionVerdict | null,
  t: ConsoleT,
) =>
  v.state === 'shadow_now' && verdict !== null
    ? t(
        `${roleWords(report, v, t)}؛ ${t(VERDICT_BADGE[verdict.result])}`,
        `${roleWords(report, v, t)} · ${t(VERDICT_BADGE[verdict.result])}`,
      )
    : roleWords(report, v, t);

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
  const t = await consoleT();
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
        <PageTitle>{t('مدل پیش‌بینی', 'Forecast model')}</PageTitle>
        <Card>
          <p className="text-sm text-danger">
            {t(
              'اعداد مدل از API نرسید. چند دقیقه‌ی دیگر دوباره سر بزنید.',
              'The model’s figures did not arrive from the API. Check again in a few minutes.',
            )}
          </p>
        </Card>
      </>
    );
  }
  const report = result.data;
  const verdicts: Verdicts = (id) => versionVerdict(lab, id, report.generated_at);
  return (
    <>
      <PageTitle>{t('مدل پیش‌بینی', 'Forecast model')}</PageTitle>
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

const SECTIONS: { id: string; title: Words }[] = [
  { id: 'now', title: { fa: 'الان', en: 'Now' } },
  { id: 'model', title: { fa: 'مدل چطور ساخته شده', en: 'How the model is built' } },
  { id: 'records', title: { fa: 'کارنامه‌ی هر نسخه', en: 'Each version’s record' } },
  { id: 'compare', title: { fa: 'مقایسه‌ی نسخه‌ها', en: 'Comparing the versions' } },
  { id: 'calibration', title: { fa: 'calibration و روند', en: 'Calibration and trend' } },
  { id: 'ledger', title: { fa: 'دفتر آزمایش‌ها', en: 'Test ledger' } },
  { id: 'unknown', title: { fa: 'آنچه نمی‌دانیم', en: 'What we do not know' } },
  { id: 'words', title: { fa: 'واژه‌ها', en: 'Glossary' } },
];

/** The parts of the page; a query alone, so the link holds under any base path. */
function PageNav({ part }: { part: string }) {
  const t = useT();
  const parts = [...SECTIONS, { id: 'all', title: { fa: 'همه با هم', en: 'All sections' } }];
  return (
    <nav
      aria-label={t('بخش‌های صفحه', 'Parts of the page')}
      data-testid="page-nav"
      className="-mx-1 overflow-x-auto px-1"
    >
      <ul className="flex w-max gap-2 py-1 lg:w-auto lg:flex-wrap">
        {parts.map((s) => (
          <li key={s.id}>
            <a
              href={`?part=${s.id}`}
              aria-current={part === s.id ? 'page' : undefined}
              className={`inline-flex min-h-touch items-center rounded-pill border px-3 text-sm whitespace-nowrap ${part === s.id ? 'border-fg bg-fg text-canvas' : 'border-default bg-surface text-fg hover:border-strong'}`}
            >
              {t(s.title)}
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
  const t = useT();
  return (
    <div className="flex flex-col gap-1 rounded-tile bg-surface-raised p-4">
      <span className="text-xs text-muted">{label}</span>
      <span className="text-3xl font-bold text-fg">{format(estimate.mean)}</span>
      <span className="text-xs text-caption">
        {interval(estimate, t, format) === ''
          ? t('بازه ندارد', 'No interval')
          : t(
              `بازه‌ی ۹۵٪: ${interval(estimate, t, format)}`,
              `95% interval: ${interval(estimate, t, format)}`,
            )}
      </span>
      <TileStrip
        estimate={estimate}
        guess={guess}
        better={better}
        label={t(
          `${label} ${format(estimate.mean)}، بازه ${interval(estimate, t, format)}، حدس یک‌سوم ${format(guess)}`,
          `${label} ${format(estimate.mean)}, interval ${interval(estimate, t, format)}, one-third guess ${format(guess)}`,
        )}
      />
      <span className="text-xs text-muted">
        {guessWords ?? t('حدس یک‌سوم', 'One-third guess')}: {format(guess)} ·{' '}
        {better === 'lower'
          ? t('کمتر بهتر است', 'Lower is better')
          : t('بیشتر بهتر است', 'Higher is better')}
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
  const t = useT();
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
      title={t('الان', 'Now')}
      lead={t(
        'این صفحه فقط مدل آماری را نشان می‌دهد. تحلیل بنیان‌گذار و پیش‌بینی جامعه جدا هستند و اینجا شمرده نمی‌شوند.',
        'This page shows only the statistical model. The founder’s analysis and the community’s predictions are separate and are not counted here.',
      )}
    >
      <div className="mt-3 rounded-tile bg-surface-raised p-4" data-testid="summary">
        <h3 className="text-sm font-bold text-fg">{t('به زبان ساده', 'In plain words')}</h3>
        <ul className="mt-1 list-disc ps-5 text-sm leading-7 text-fg">
          {summarySentences(report, lab, t).map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      </div>
      {published === null ? (
        <p className="mt-3 text-sm text-fg" data-testid="no-published">
          {t(
            'هنوز هیچ پیش‌بینی منتشرشده‌ای ثبت نشده است.',
            'No published forecast has been recorded yet.',
          )}
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-sm text-muted">{t('نسخه‌ی منتشرشده', 'Published version')}</span>
            <span className="text-lg font-bold text-fg" dir="ltr" data-testid="published-version">
              {published.model_version}
            </span>
            <span className="text-sm text-muted">
              {published.since === null
                ? t('هنوز پیش‌بینی‌ای از آن ذخیره نشده', 'No forecast from it stored yet')
                : t(
                    `روی سایت از ${t.when(published.since, false)}`,
                    `On the site since ${t.when(published.since, false)}`,
                  )}
              {note !== undefined && <> · {note.decision}</>}
            </span>
          </div>
          {record === undefined || record.matches === 0 ? (
            <p className="text-sm text-muted" data-testid="no-accuracy">
              {t(
                'هنوز هیچ پیش‌بینی پیش از شروعی از نسخه‌ی منتشرشده ارزیابی نشده؛ عددی برای نشان دادن نیست.',
                'No forecast the published version made before kick-off has been evaluated yet; there is no figure to show.',
              )}
            </p>
          ) : (
            <>
              <p className="text-sm text-muted" data-testid="sample">
                {t(
                  <>
                    همه‌ی اعداد زیر روی{' '}
                    <span className="font-bold text-fg">{t.n(record.matches)}</span> مسابقه، از{' '}
                    {t.when(record.first_kickoff_at, false)} تا{' '}
                    {t.when(record.last_kickoff_at, false)}؛ هر مسابقه یک بار، با آخرین پیش‌بینی پیش
                    از سوت آغاز.
                    {record.coverage === 'limited' &&
                      ` کمتر از ${t.n(report.minimum_matches)} مسابقه است؛ رکورد اولیه.`}
                  </>,
                  <>
                    All the figures below are over{' '}
                    <span className="font-bold text-fg">
                      {plural(record.matches, 'match', 'matches')}
                    </span>
                    , from {t.when(record.first_kickoff_at, false)} to{' '}
                    {t.when(record.last_kickoff_at, false)}; each match once, with the last forecast
                    before kick-off.
                    {record.coverage === 'limited' &&
                      ` That is fewer than ${plural(report.minimum_matches, 'match', 'matches')}; an early record.`}
                  </>,
                )}
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="kpis">
                {record.accuracy !== null && (
                  <Tile
                    label={t('درصد درست', 'Percent correct')}
                    estimate={record.accuracy}
                    guess={ref.uniform_accuracy}
                    better="higher"
                    format={(v) => percent(v, t)}
                  />
                )}
                {record.log_loss !== null && (
                  <Tile
                    label={t('log loss', 'Log loss')}
                    estimate={record.log_loss}
                    guess={ref.uniform_log_loss}
                    better="lower"
                    format={(v) => score(v, t)}
                  />
                )}
                {record.brier !== null && (
                  <Tile
                    label="Brier"
                    estimate={record.brier}
                    guess={ref.uniform_brier}
                    better="lower"
                    format={(v) => score(v, t)}
                  />
                )}
                {record.rps !== null && record.uniform_rps !== null && (
                  <Tile
                    label="RPS"
                    estimate={record.rps}
                    guess={record.uniform_rps}
                    better="lower"
                    format={(v) => score(v, t)}
                    guessWords={t(
                      'حدس یک‌سوم روی همین مسابقه‌ها',
                      'One-third guess on these same matches',
                    )}
                  />
                )}
              </div>
              {published.always_home != null && record.accuracy !== null && (
                <p className="text-sm leading-7 text-muted" data-testid="always-home">
                  {t(
                    <>
                      حدس ساده‌ی دیگر: کسی که همیشه برد میزبان را بگوید، روی همین{' '}
                      {t.n(record.matches)} مسابقه{' '}
                      <span className="font-bold text-fg">
                        {percent(published.always_home.mean, t)}
                      </span>{' '}
                      درست می‌گفت (بازه‌ی ۹۵٪:{' '}
                      {interval(published.always_home, t, (v) => percent(v, t))}
                      )؛ مدل {percent(record.accuracy.mean, t)} درست گفته است.
                    </>,
                    <>
                      Another simple guess: someone who always says home win would have been right
                      in{' '}
                      <span className="font-bold text-fg">
                        {percent(published.always_home.mean, t)}
                      </span>{' '}
                      of these same {plural(record.matches, 'match', 'matches')} (95% interval:{' '}
                      {interval(published.always_home, t, (v) => percent(v, t))}); the model was
                      right in {percent(record.accuracy.mean, t)}.
                    </>,
                  )}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <div className="mt-4 flex flex-col gap-1 text-xs text-caption">
        {report.service === 'unreachable' && (
          <p className="text-warning">
            {t(
              'سرویس مدل پاسخ نداد؛ نسخه‌ها از آخرین پیش‌بینی‌های ذخیره‌شده خوانده شد.',
              'The model service did not answer; the versions were read from the latest stored forecasts.',
            )}
          </p>
        )}
        <p>
          {t(
            <>آخرین ارزیابی: {t.when(report.last_updated_at)}</>,
            <>Last evaluation: {t.when(report.last_updated_at)}</>,
          )}
          {hours !== null && hours > STALE_HOURS && (
            <span className="text-warning">
              {' '}
              {t(
                '— بیش از سه روز است که مسابقه‌ی تازه‌ای ارزیابی نشده.',
                '— no new match has been evaluated for more than three days.',
              )}
            </span>
          )}
        </p>
        {published?.unscored && (
          <p data-testid="unscored">
            {t(
              <>
                از وقتی این نسخه روی سایت رفت، {t.n(published.unscored.finished)} مسابقه در
                رقابت‌هایش تمام شده است؛ {t.n(published.unscored.without)} تای آن‌ها هیچ پیش‌بینی
                منتشرشده‌ای پیش از شروع ندارد و در کارنامه نیست
                {published.unscored.competitions == null ? '.' : '؛ علتش پایین‌تر آمده است.'}
              </>,
              <>
                Of {plural(published.unscored.finished, 'finished match', 'finished matches')} in
                this version’s competitions since it went on the site,{' '}
                {plural(published.unscored.without, 'match has', 'matches have')} no published
                forecast from before kick-off and no place in the record
                {published.unscored.competitions == null ? '.' : '; the reason is given below.'}
              </>,
            )}
          </p>
        )}
        {site !== undefined && site.record.limited !== null && site.record.matches > 0 && (
          <p data-testid="limited">
            {t(
              <>
                در {t.n(site.record.limited)} مسابقه از {t.n(site.record.matches)}، خود مدل داده‌اش
                را «محدود» گفته است؛ این‌ها هم شمرده شده‌اند.{limitedCups(report, t)}
              </>,
              <>
                In {t.n(site.record.limited)} of {plural(site.record.matches, 'match', 'matches')}{' '}
                the model itself called its data “limited”; these are counted too.
                {limitedCups(report, t)}
              </>,
            )}
          </p>
        )}
      </div>
      {published?.drift != null && <Drift drift={published.drift} since={published.since} />}
      {published?.unscored?.competitions != null && published.unscored.without > 0 && (
        <Missing unscored={published.unscored} />
      )}
      {report.candidates.length > 0 && (
        <div className="mt-5 border-t border-default pt-4" data-testid="shadow-now">
          <h3 className="text-sm font-bold text-fg">
            {t('در shadow (آزمایشی، روی سایت نمی‌آید)', 'In shadow (trial, not shown on the site)')}
          </h3>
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
                    {t(
                      <>· از {t.when(c.first_forecast_at, false)}</>,
                      <>· since {t.when(c.first_forecast_at, false)}</>,
                    )}
                    {cnote !== undefined && <> · {cnote.decision}</>}
                    {' · '}
                    {c.in_service === null
                      ? t('سرویس مدل پاسخ نداد', 'the model service did not answer')
                      : c.in_service
                        ? t('سرویس مدل الان آن را اجرا می‌کند', 'the model service runs it now')
                        : t(
                            'سرویس مدل دیگر آن را اجرا نمی‌کند',
                            'the model service no longer runs it',
                          )}
                  </span>
                  <p className="text-fg">
                    {(cnote === undefined ? undefined : t(cnote.delta)) ??
                      t(
                        'شرح این نسخه هنوز در کنسول نوشته نشده است.',
                        'This version has not been described in the console yet.',
                      )}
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
function limitedCups(report: ConsoleModelReport, t: ConsoleT): string {
  const cups = report.published?.cross_league;
  if (cups == null || cups.matches === 0) return '';
  return cups.limited === cups.matches
    ? t(
        ` همه‌ی ${t.n(cups.matches)} مسابقه‌ی جامی در این شمارند، چون برازش جام‌ها Elo ندارد.`,
        ` That includes all ${plural(cups.matches, 'cup match', 'cup matches')}, because the cup fit has no Elo.`,
      )
    : t(
        ` ${t.n(cups.limited)} مسابقه از ${t.n(cups.matches)} مسابقه‌ی جامی در این شمارند.`,
        ` That includes ${t.n(cups.limited)} of ${plural(cups.matches, 'cup match', 'cup matches')}.`,
      );
}

/** The last 28 days against the 28 before, the alarm rule, and what the interval shows (T-2275). */
function Drift({ drift, since }: { drift: ConsoleModelDrift; since: string | null }) {
  const t = useT();
  const { difference } = drift;
  const zero = difference === null ? null : spansZero(difference);
  const badge =
    drift.state === 'raised'
      ? { tone: 'border-warning text-warning', words: t('⚠ زنگ هشدار روشن', '⚠ Alarm on') }
      : drift.state === 'quiet'
        ? { tone: 'border-model text-model', words: t('✓ بدون هشدار', '✓ No alarm') }
        : {
            tone: 'border-default text-muted',
            words: t('هنوز سنجیدنی نیست', 'Not measurable yet'),
          };
  const words = {
    betterWords: t('این چهار هفته بهتر', 'This window better'),
    worseWords: t('این چهار هفته بدتر', 'This window worse'),
  };
  return (
    <div className="mt-5 border-t border-default pt-4" data-testid="drift">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-bold text-fg">
          {t(
            <>
              {t.n(CONSOLE_MODEL_DRIFT_DAYS)} روز اخیر در برابر {t.n(CONSOLE_MODEL_DRIFT_DAYS)} روز
              پیش از آن
            </>,
            <>
              Last {t.n(CONSOLE_MODEL_DRIFT_DAYS)} days against the {t.n(CONSOLE_MODEL_DRIFT_DAYS)}{' '}
              days before
            </>,
          )}
        </h3>
        <Badge tone={badge.tone}>{badge.words}</Badge>
      </div>
      <p className="mt-1 text-sm leading-7 text-fg">{driftSentence(drift, t)}</p>
      <div className="mt-2 grid gap-4 lg:grid-cols-[minmax(0,1fr)_32.5rem]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[26rem] text-sm">
            <caption className="sr-only">
              {t(
                'نسخه‌ی منتشرشده در دو پنجره‌ی پشت سر هم',
                'The published version in two consecutive windows',
              )}
            </caption>
            <thead className="text-xs text-caption">
              <tr>
                <th className="p-2 text-start font-normal">{t('پنجره', 'Window')}</th>
                <th className="p-2 text-start font-normal">{t('مسابقه', 'Matches')}</th>
                <th className="p-2 text-start font-normal">
                  {t('log loss و بازه', 'Log loss and interval')}
                </th>
                <th className="p-2 text-start font-normal">
                  {t('درصد درست و بازه', 'Percent correct and interval')}
                </th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  [
                    t(
                      `${t.n(CONSOLE_MODEL_DRIFT_DAYS)} روز اخیر`,
                      `Last ${t.n(CONSOLE_MODEL_DRIFT_DAYS)} days`,
                    ),
                    drift.last,
                  ],
                  [t('پیش از آن', 'Before that'), drift.previous],
                ] as const
              ).map(([name, w]) => (
                <tr key={name} className="border-t border-default align-top">
                  <td className="p-2">
                    <span className="text-fg">{name}</span>
                    <span className="block text-xs text-caption">
                      {t(
                        <>
                          {t.when(w.from, false)} تا {t.when(w.to, false)}
                        </>,
                        <>
                          {t.when(w.from, false)} to {t.when(w.to, false)}
                        </>,
                      )}
                    </span>
                  </td>
                  <td className="p-2 tabular-nums">{t.n(w.matches)}</td>
                  <td className="p-2 tabular-nums">
                    {w.log_loss === null ? '—' : score(w.log_loss.mean, t)}{' '}
                    {w.log_loss !== null && (
                      <span className="text-xs text-caption">{interval(w.log_loss, t)}</span>
                    )}
                  </td>
                  <td className="p-2 tabular-nums">
                    {w.accuracy === null ? '—' : percent(w.accuracy.mean, t)}{' '}
                    {w.accuracy !== null && (
                      <span className="text-xs text-caption">
                        {interval(w.accuracy, t, (v) => percent(v, t))}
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
                  label={t(
                    `اختلاف log loss چهار هفته‌ی اخیر منهای چهار هفته‌ی پیش از آن: ${signed(difference.mean, t, 3)} ${interval(difference, t, (v) => signed(v, t, 3))}`,
                    `Difference in log loss, the last four weeks minus the four weeks before: ${signed(difference.mean, t, 3)} ${interval(difference, t, (v) => signed(v, t, 3))}`,
                  )}
                />
              </div>
            ))}
            <p className="mt-1 text-sm text-muted" data-testid="drift-difference">
              {t(
                <>
                  اختلاف log loss (مثبت یعنی بدتر):{' '}
                  <span dir="ltr">
                    {signed(difference.mean, t, 3)}{' '}
                    {interval(difference, t, (v) => signed(v, t, 3))}
                  </span>
                  {zero === true && ' · بازه صفر را در بر می‌گیرد.'}
                  {zero === false && ' · بازه صفر را در بر نمی‌گیرد.'}
                  {zero === null && ' · با این شمار، بازه‌ای در کار نیست.'}
                </>,
                <>
                  Difference in log loss (positive means worse):{' '}
                  <span dir="ltr">
                    {signed(difference.mean, t, 3)}{' '}
                    {interval(difference, t, (v) => signed(v, t, 3))}
                  </span>
                  {zero === true && ' · the interval includes zero.'}
                  {zero === false && ' · the interval does not include zero.'}
                  {zero === null && ' · with this count there is no interval.'}
                </>,
              )}
            </p>
          </div>
        )}
      </div>
      <p className="mt-2 text-xs leading-6 text-caption">
        {t(
          <>
            قاعده‌ی هشدار: log loss این پنجره دست‌کم {score(CONSOLE_MODEL_DRIFT_THRESHOLD, t, 2)}{' '}
            بدتر از پنجره‌ی پیش باشد و هر دو دست‌کم {t.n(CONSOLE_MODEL_DRIFT_MINIMUM)} مسابقه داشته
            باشند. زنگ یعنی «نگاه کن»، نه حکم؛ داوری رسمی با پایش هفتگی است.
          </>,
          <>
            Alarm rule: this window’s log loss is at least{' '}
            {score(CONSOLE_MODEL_DRIFT_THRESHOLD, t, 2)} worse than the previous window’s, and both
            have at least {plural(CONSOLE_MODEL_DRIFT_MINIMUM, 'match', 'matches')}. The alarm means
            “look”, not a verdict; the formal judgement is the weekly watch’s.
          </>,
        )}
        {since !== null &&
          since > drift.previous.from &&
          t(
            ` این نسخه از ${t.when(since, false)} روی سایت است، پس پنجره‌ی پیشین کامل نیست.`,
            ` This version has been on the site since ${t.when(since, false)}, so the previous window is not complete.`,
          )}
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
  const t = useT();
  const rows = unscored.competitions ?? [];
  return (
    <div className="mt-5 border-t border-default pt-4" data-testid="missing">
      <h3 className="text-sm font-bold text-fg">
        {t(
          'کدام مسابقه‌ها در کارنامه نیستند و چرا',
          'Which matches are not in the record, and why',
        )}
      </h3>
      <p className="mt-1 text-sm leading-7 text-muted">{missingSentence(unscored, t)}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <caption className="sr-only">
            {t(
              'مسابقه‌های بدون پیش‌بینی در هر رقابت',
              'Matches with no forecast in each competition',
            )}
          </caption>
          <thead className="text-xs text-caption">
            <tr>
              <th className="p-2 text-start font-normal">{t('رقابت', 'Competition')}</th>
              <th className="p-2 text-start font-normal">{t('بدون پیش‌بینی', 'No forecast')}</th>
              <th className="p-2 text-start font-normal">{t('علت', 'Reason')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.competition.id} className="border-t border-default align-top">
                <td className="p-2 text-fg">
                  <span dir="ltr">{row.competition.name}</span>
                </td>
                <td className="p-2 whitespace-nowrap tabular-nums">
                  {t(
                    <>
                      {t.n(row.without)} از {t.n(row.finished)}
                    </>,
                    <>
                      {t.n(row.without)} of {t.n(row.finished)}
                    </>,
                  )}
                </td>
                <td className="p-2">
                  {row.reasons
                    .map((x) =>
                      row.reasons.length === 1
                        ? t(MISSING_WORDS[x.reason])
                        : `${t(MISSING_WORDS[x.reason])} (${t.n(x.matches)})`,
                    )
                    .join(t('؛ ', ' · '))}
                  {!row.in_training && (
                    <span className="block text-xs text-caption">
                      {t(
                        'نتیجه‌های این رقابت عمداً وارد انبار آموزش نمی‌شود (D-304).',
                        'This competition’s results are deliberately kept out of the training store (D-304).',
                      )}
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
  t: ConsoleT,
): string {
  const head = t(
    `${t.n(unscored.without)} مسابقه از ${t.n(unscored.finished)} مسابقه‌ی تمام‌شده در کارنامه نیست`,
    `${plural(unscored.without, 'match is', 'matches are')} not in the record, out of ${t.n(unscored.finished)} finished`,
  );
  const reasons = new Map<ConsoleModelMissingReason, number>();
  for (const row of unscored.competitions ?? [])
    for (const x of row.reasons) reasons.set(x.reason, (reasons.get(x.reason) ?? 0) + x.matches);
  const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top === undefined) return `${head}.`;
  return t(
    `${head}؛ علت ${top[1] === unscored.without ? 'همه' : `${t.n(top[1])} تا`} این است: ${t(MISSING_WORDS[top[0]])}.`,
    `${head}. Reason for ${top[1] === unscored.without ? 'all' : `${t.n(top[1])} of them`}: ${t(MISSING_WORDS[top[0]])}.`,
  );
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
  const t = useT();
  const due = (lab?.entries ?? [])
    .filter((e) => (e.verdict === 'scheduled' || e.verdict === 'running') && e.due_on !== null)
    .sort((a, b) => (a.due_on ?? '').localeCompare(b.due_on ?? ''));
  const today = report.generated_at.slice(0, 10);
  const waiting = report.candidates.filter(
    (c) => versionVerdict(lab, c.model_version, report.generated_at) === null,
  );
  return (
    <div className="mt-5 border-t border-default pt-4" data-testid="next">
      <h3 className="text-sm font-bold text-fg">{t('بعدی چیست', 'What comes next')}</h3>
      <ul className="mt-1 list-disc ps-5 text-sm leading-7 text-fg">
        {due.map((e) => (
          <li key={e.key}>
            {t.when(e.due_on, false)}: <bdi dir={t.own(e.title)}>{e.title}</bdi>
            {e.decisions.length > 0 && ` (${e.decisions.join(t('، ', ', '))})`}.
            {e.due_on !== null && e.due_on < today
              ? t(
                  ' موعدش گذشته و حکمی در دفتر نیست.',
                  ' Its due date has passed and there is no verdict in the ledger.',
                )
              : t(' تا آن روز عددی ندارد.', ' It has no figure until that day.')}
          </li>
        ))}
        {lab === null && (
          <li>
            {t(
              'آزمون رو به جلوی گل مورد انتظار (xG) برای ۱۵ دی (۵ ژانویه‌ی ۲۰۲۷) نوشته شده است (D-334)؛ دفتر آزمایش‌ها این بار نرسید، پس وضعیتش اینجا نیست.',
              'The forward test of expected goals (xG) is scheduled for 5 January 2027 (D-334); the test ledger did not arrive this time, so its status is not shown here.',
            )}
          </li>
        )}
        {waiting.map((c) => (
          <li key={c.model_version}>
            {t(
              <>
                داوری {versionNumber(c.model_version)} در نخستین پایش هفتگی پس از{' '}
                {t.n(lookNeeds(c.model_version))} مسابقه‌ی مشترک؛ الان {t.n(c.paired.matches)}.
              </>,
              <>
                {versionNumber(c.model_version)} is judged in the first weekly watch after{' '}
                {plural(lookNeeds(c.model_version), 'shared match', 'shared matches')}; now{' '}
                {t.n(c.paired.matches)}.
              </>,
            )}
          </li>
        ))}
        {questions.map((d) => (
          <li key={d.id}>
            {t(
              <>
                پرسش باز روی میز تصمیم:{' '}
                <Link href="/decisions" className="text-accent underline">
                  {d.title}
                </Link>
              </>,
              <>
                Open question on the decision desk:{' '}
                <Link href="/decisions" className="text-accent underline">
                  <Own>{d.title}</Own>
                </Link>
              </>,
            )}
          </li>
        ))}
        {findings > 0 && (
          <li>
            <Link href="/findings?agent=model-scientist" className="text-accent underline">
              {t(
                <>{t.n(findings)} یافته‌ی باز دانشمند مدل</>,
                <>{plural(findings, 'open finding')} from the model scientist</>,
              )}
            </Link>
          </li>
        )}
        {lab !== null && due.length + waiting.length + questions.length + findings === 0 && (
          <li>
            {t(
              'در دفتر آزمایش‌ها چیزی برنامه‌ریزی نشده و پرسش یا یافته‌ی بازی نیست.',
              'Nothing is scheduled in the test ledger, and there is no open question or finding.',
            )}
          </li>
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
  const t = useT();
  const note = MODEL_VERSIONS[versionNumber(candidate.model_version) as VersionNumber];
  const needed = lookNeeds(candidate.model_version);
  if (verdict !== null) {
    return (
      <p className="mt-2 text-muted" data-testid="look-taken">
        {t(
          <>
            نگاه یک‌باره
            {verdict.matches === null ? '' : ` روی ${t.n(verdict.matches)} مسابقه`} گرفته شد (هدف{' '}
            {t.n(needed)}
            {note === undefined ? '' : `، ${note.rule === 'D-336' ? note.rule : note.decision}`})؛
            تا امروز {t.n(candidate.paired.matches)} مسابقه‌ی مشترک.
          </>,
          <>
            The one-time look
            {verdict.matches === null
              ? ''
              : `, over ${plural(verdict.matches, 'match', 'matches')},`}{' '}
            has been taken (target {t.n(needed)}
            {note === undefined
              ? ''
              : `, ${note.rule === 'D-336' ? note.rule : note.decision}`});{' '}
            {plural(candidate.paired.matches, 'shared match', 'shared matches')} to date.
          </>,
        )}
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
            ? t('شرط «بدتر نیست»: مسابقه‌های مشترک', 'The “no worse” condition: shared matches')
            : t('مسابقه‌های مشترک با نسخه‌ی منتشرشده', 'Matches shared with the published version')
        }
      />
      {note?.rule === 'D-336' && (
        <CountMeter
          count={candidate.new_divisions.matches}
          needed={CONSOLE_MODEL_NEW_DIVISIONS_MINIMUM}
          label={t(
            'شرط «بهتر از حدس» در لیگ‌های تازه: مسابقه‌ها',
            'The “better than the guess” condition in the new leagues: matches',
          )}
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
  const t = useT();
  const rule = MODEL_VERSIONS[versionNumber(modelVersion) as VersionNumber]?.rule;
  const recorded = lab?.judgements.some((j) => j.model_version === modelVersion) ?? false;
  return (
    <div
      className="mt-2 rounded-tile border border-default p-3 text-sm"
      data-testid="judgement-slot"
    >
      <p className="text-fg">
        {t(
          <>
            <span aria-hidden="true" className="me-1">
              🔒
            </span>
            حکم ثبت‌شده:{' '}
          </>,
          <>
            <span aria-hidden="true" className="me-1">
              🔒
            </span>
            Recorded verdict:{' '}
          </>,
        )}
        {recorded ? (
          verdict === null ? (
            t(
              'بخشی از شرط‌ها داوری شده است، به ترتیب زیر',
              'some of the conditions have been judged, as follows',
            )
          ) : (
            verdictSentence(verdict, t)
          )
        ) : verdict !== null ? (
          verdictSentence(verdict, t)
        ) : (
          <span className="text-muted">
            {t(
              <>
                هنوز ثبت نشده؛ هر شرط فقط یک بار، در اولین پایش هفتگی که شمارش کامل است، داوری
                می‌شود
                {rule === undefined ? '' : ` (قاعده‌ی این نسخه: ${rule})`}. عددهای این مقایسه تا آن
                روز اینجا نمی‌آید.
              </>,
              <>
                not recorded yet; each condition is judged only once, in the first weekly watch with
                a complete count{rule === undefined ? '' : ` (this version’s rule: ${rule})`}. This
                comparison’s figures do not appear here until that day.
              </>,
            )}
          </span>
        )}
      </p>
      {lab !== null && (
        <Judgements judgements={lab.judgements} modelVersion={modelVersion} reports={reports} />
      )}
      {verdict !== null && (
        <p className="mt-1 text-muted">
          {t(
            'حکم همان یک نگاه است: عددهای پس از آن اینجا نمی‌آید، مگر نگهدارنده نگاه دومی بخواهد.',
            'The verdict is that one look: figures after it do not appear here unless the maintainer asks for a second look.',
          )}
        </p>
      )}
    </div>
  );
}

// --- 2. The model ------------------------------------------------------------------

function ModelSection({ report, verdicts }: { report: ConsoleModelReport; verdicts: Verdicts }) {
  const t = useT();
  const place = (number: VersionNumber) =>
    placeWords(number, report, verdicts(versionId(number)), t);
  const stored = report.versions.filter(
    (v, i, all) => all.findIndex((o) => o.model_version === v.model_version) === i,
  );
  return (
    <Section
      id="model"
      title={t('مدل چطور ساخته شده', 'How the model is built')}
      lead={t(
        'یک خط‌لوله برای همه‌ی نسخه‌ها؛ نسخه‌ها در این فرق دارند که کدام بخش را به‌کار می‌برند. روی هر جزء، یک گل‌میخ برای هر نسخه‌ای که پیش‌بینی ذخیره کرده: پر یعنی به‌کار می‌برد، «+» یعنی نخستین نسخه‌ی ذخیره‌شده‌ای که به‌کارش برد (نسخه‌های 0.2.0 تا 0.4.0 و 0.8.0 پیش‌بینی ذخیره نکردند؛ جدول زیر همه را دارد).',
        'One pipeline for every version; the versions differ in which parts they use. On each part there is a pill for every version that stored forecasts: filled means it uses the part, “+” means the first stored version to use it (versions 0.2.0 to 0.4.0 and 0.8.0 stored no forecasts; the table below has them all).',
      )}
    >
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm" data-testid="version-key">
        {stored.map((v) => (
          <div key={v.model_version} className="flex items-baseline gap-2">
            <dt className="font-bold text-fg" dir="ltr">
              {versionNumber(v.model_version)}
            </dt>
            <dd className="text-muted">
              {t(
                <>
                  {roleAndVerdict(report, v, verdicts(v.model_version), t)} ·{' '}
                  {t.when(v.first_forecast_at, false)} تا {t.when(v.last_forecast_at, false)}
                </>,
                <>
                  {roleAndVerdict(report, v, verdicts(v.model_version), t)} ·{' '}
                  {t.when(v.first_forecast_at, false)} to {t.when(v.last_forecast_at, false)}
                </>,
              )}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-4">
        <ModelSchematic inputs={report.inputs} versions={report.versions} />
      </div>
      {report.inputs.length === 0 && (
        <p className="text-xs text-warning" data-testid="inputs-uncounted">
          {t(
            'شمار داده‌ی ورودی این بار از پایگاه خوانده نشد.',
            'The counts of the input data could not be read from the database this time.',
          )}
        </p>
      )}
      <Sub
        title={t('هر نسخه چه چیزی را عوض کرد', 'What each version changed')}
        lead={t(
          'همه‌ی نسخه‌هایی که ساخته شده‌اند، حتی آن‌هایی که هرگز پیش‌بینی ذخیره نکردند. خانه‌ای که از نسخه‌ی پایه‌اش فرق دارد «تازه» است؛ پایه‌ی هر نسخه ستون پیش از آن است، جز 0.9.0 که پایه‌اش 0.7.0 است، نه 0.8.0.',
          'Every version that was built, even those that never stored a forecast. A cell that differs from its base version is “new”; each version’s base is the column before it, except 0.9.0, whose base is 0.7.0, not 0.8.0.',
        )}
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
  t: ConsoleT,
) =>
  estimate === null ? (
    <span className="text-caption">—</span>
  ) : (
    <span className="flex flex-col">
      <span className="font-bold text-fg">{format(estimate.mean)}</span>
      {guess !== null && (
        <span className="text-xs text-muted">
          {better === 'higher'
            ? t(
                `${signed((estimate.mean - guess) * 100, t, 1)} واحد درصد`,
                `${signed((estimate.mean - guess) * 100, t, 1)} percentage points`,
              )
            : signed(estimate.mean - guess, t, 4)}{' '}
          {t('نسبت به حدس', 'relative to the guess')}
        </span>
      )}
      <span className="text-xs text-caption" dir="ltr">
        {interval(estimate, t, format)}
      </span>
    </span>
  );

/** Every version ever made, where it is now and how it was judged, in one table (T-2275). */
function VerdictTable({ report, verdicts }: { report: ConsoleModelReport; verdicts: Verdicts }) {
  const t = useT();
  const site = report.published?.model_version;
  return (
    <Sub
      title={t('حکم هر نسخه در یک جا', 'Every version’s verdict in one place')}
      lead={t(
        'همه‌ی نسخه‌ها، تازه‌ترین اول. شمار مسابقه همان است که حکم روی آن گرفته شد، نه شمار امروز.',
        'All the versions, newest first. The match count is the one the verdict was taken on, not today’s.',
      )}
      testid="verdicts"
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <caption className="sr-only">
            {t('جایگاه و حکم هر نسخه', 'Each version’s place and verdict')}
          </caption>
          <thead className="text-xs text-caption">
            <tr>
              <th className="p-2 text-start font-normal">{t('نسخه', 'Version')}</th>
              <th className="p-2 text-start font-normal">{t('الان کجاست', 'Where it is now')}</th>
              <th className="p-2 text-start font-normal">{t('حکم', 'Verdict')}</th>
              <th className="p-2 text-start font-normal">
                {t('روز حکم و شمار مسابقه', 'Verdict date and matches')}
              </th>
              <th className="p-2 text-start font-normal">{t('تصمیم', 'Decision')}</th>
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
                  <td className="p-2 text-fg">{placeWords(number, report, judged, t)}</td>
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
                        ? t('✓ گذشت', '✓ Passed')
                        : result === 'refused'
                          ? t('× رد شد', '× Rejected')
                          : judging
                            ? t('در حال داوری', 'Being judged')
                            : t('بدون حکم', 'No verdict')}
                    </Badge>{' '}
                    <span className="text-muted">
                      {closed
                        ? t(note.verdict.words)
                        : judging
                          ? t(
                              `نگاه یک‌باره پس از ${t.n(lookNeeds(id))} مسابقه‌ی مشترک.`,
                              `One-time look after ${plural(lookNeeds(id), 'shared match', 'shared matches')}.`,
                            )
                          : t(
                              'شرح حکم در کارت مقایسه است.',
                              'The verdict is described in the comparison card.',
                            )}
                    </span>
                  </td>
                  <td className="p-2 tabular-nums">
                    {on === null ? '—' : t.when(on, false)}
                    {matches !== null && (
                      <span className="block text-xs text-caption">
                        {t(<>{t.n(matches)} مسابقه</>, <>{plural(matches, 'match', 'matches')}</>)}
                      </span>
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
          {t(
            <>
              نسخه‌ی روی سایت (<span dir="ltr">{site}</span>) هنوز در این جدول نوشته نشده است.
            </>,
            <>
              The version on the site (<span dir="ltr">{site}</span>) has not been written into this
              table yet.
            </>,
          )}
        </p>
      )}
    </Sub>
  );
}

function RecordsSection({ report, verdicts }: { report: ConsoleModelReport; verdicts: Verdicts }) {
  const t = useT();
  const ref = report.reference;
  return (
    <Section
      id="records"
      title={t('کارنامه‌ی هر نسخه', 'Each version’s record')}
      lead={t(
        'هر نسخه در هر نقشی که پیش‌بینی ذخیره کرده، روی مسابقه‌های خودش؛ هر مسابقه یک بار با آخرین پیش‌بینی پیش از سوت آغاز.',
        'Each version in each role in which it stored forecasts, on its own matches; each match once, with the last forecast before kick-off.',
      )}
    >
      <p
        className="mt-2 rounded-tile bg-surface-raised p-3 text-sm leading-7 text-fg"
        data-testid="records-warning"
      >
        {t(
          <>
            <span className="text-warning" aria-hidden="true">
              ⚠
            </span>{' '}
            ردیف‌ها روی مسابقه‌های متفاوت‌اند و فاصله‌ی آخرین پیش‌بینی تا سوت آغاز هم فرق دارد؛
            مستقیم با هم مقایسه نکنید. مقایسه‌ی درست، جفتی است:{' '}
            <a href="?part=compare" className="text-accent underline">
              بخش بعد
            </a>
            .
          </>,
          <>
            <span className="text-warning" aria-hidden="true">
              ⚠
            </span>{' '}
            The rows are over different matches, and the time from the last forecast to kick-off
            differs too; do not compare them directly. The right comparison is paired:{' '}
            <a href="?part=compare" className="text-accent underline">
              the next section
            </a>
            .
          </>,
        )}
      </p>
      {report.versions.length === 0 ? (
        <p className="mt-3 text-sm text-muted">
          {t('هنوز هیچ نسخه‌ای پیش‌بینی ذخیره نکرده است.', 'No version has stored a forecast yet.')}
        </p>
      ) : (
        <>
          <div className="mt-3 hidden overflow-x-auto md:block">
            <table className="w-full text-sm" data-testid="records-table">
              <caption className="sr-only">
                {t('کارنامه‌ی هر نسخه در هر نقش', 'Each version’s record in each role')}
              </caption>
              <thead className="text-xs text-caption">
                <tr>
                  <th className="p-2 text-start font-normal">{t('نسخه', 'Version')}</th>
                  <th className="p-2 text-start font-normal">
                    {t('دوره‌ی مسابقه‌ها', 'Period of the matches')}
                  </th>
                  <th className="p-2 text-start font-normal">{t('مسابقه', 'Matches')}</th>
                  <th className="p-2 text-start font-normal">
                    {t(
                      <>درصد درست — حدس {percent(ref.uniform_accuracy, t)}</>,
                      <>Percent correct — guess {percent(ref.uniform_accuracy, t)}</>,
                    )}
                  </th>
                  <th className="p-2 text-start font-normal">
                    {t(
                      <>log loss — حدس {score(ref.uniform_log_loss, t)}</>,
                      <>Log loss — guess {score(ref.uniform_log_loss, t)}</>,
                    )}
                  </th>
                  <th className="p-2 text-start font-normal">
                    {t(
                      <>Brier — حدس {score(ref.uniform_brier, t)}</>,
                      <>Brier — guess {score(ref.uniform_brier, t)}</>,
                    )}
                  </th>
                  <th className="p-2 text-start font-normal">
                    {t('RPS — حدس هر نمونه', 'RPS — each sample’s own guess')}
                  </th>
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
                        : t(
                            `${t.when(v.record.first_kickoff_at, false)} تا ${t.when(v.record.last_kickoff_at, false)}`,
                            `${t.when(v.record.first_kickoff_at, false)} to ${t.when(v.record.last_kickoff_at, false)}`,
                          )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {v.record.matches === 0 ? (
                        <span className="text-caption">
                          {t('هنوز مسابقه‌ای ارزیابی نشده', 'No match evaluated yet')}
                        </span>
                      ) : (
                        t.n(v.record.matches)
                      )}
                      {v.record.coverage === 'limited' && v.record.matches > 0 && (
                        <span className="block">
                          <Badge>{t('رکورد اولیه', 'Early record')}</Badge>
                        </span>
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(
                        v.record.accuracy,
                        ref.uniform_accuracy,
                        (x) => percent(x, t),
                        'higher',
                        t,
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(
                        v.record.log_loss,
                        ref.uniform_log_loss,
                        (x) => score(x, t),
                        'lower',
                        t,
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(
                        v.record.brier,
                        ref.uniform_brier,
                        (x) => score(x, t),
                        'lower',
                        t,
                      )}
                    </td>
                    <td className="p-2 tabular-nums">
                      {figureCell(
                        v.record.rps,
                        v.record.uniform_rps,
                        (x) => score(x, t),
                        'lower',
                        t,
                      )}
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
                    ? t('هنوز مسابقه‌ای ارزیابی نشده', 'No match evaluated yet')
                    : t(
                        `${t.n(v.record.matches)} مسابقه، ${t.when(v.record.first_kickoff_at, false)} تا ${t.when(v.record.last_kickoff_at, false)}`,
                        `${plural(v.record.matches, 'match', 'matches')}, ${t.when(v.record.first_kickoff_at, false)} to ${t.when(v.record.last_kickoff_at, false)}`,
                      )}
                </p>
                {v.record.matches > 0 && (
                  <div className="mt-2 grid grid-cols-2 gap-2 tabular-nums">
                    <div>
                      <span className="text-xs text-muted">
                        {t('درصد درست', 'Percent correct')}
                      </span>
                      {figureCell(
                        v.record.accuracy,
                        ref.uniform_accuracy,
                        (x) => percent(x, t),
                        'higher',
                        t,
                      )}
                    </div>
                    <div>
                      <span className="text-xs text-muted">{t('log loss', 'Log loss')}</span>
                      {figureCell(
                        v.record.log_loss,
                        ref.uniform_log_loss,
                        (x) => score(x, t),
                        'lower',
                        t,
                      )}
                    </div>
                    <div>
                      <span className="text-xs text-muted">Brier</span>
                      {figureCell(
                        v.record.brier,
                        ref.uniform_brier,
                        (x) => score(x, t),
                        'lower',
                        t,
                      )}
                    </div>
                    <div>
                      <span className="text-xs text-muted">RPS</span>
                      {figureCell(
                        v.record.rps,
                        v.record.uniform_rps,
                        (x) => score(x, t),
                        'lower',
                        t,
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <VerdictTable report={report} verdicts={verdicts} />
          <Sub
            title={t('به تفکیک رقابت', 'By competition')}
            lead={t(
              'برای هر نسخه؛ نسخه‌ای که در shadow است فقط با شمارش آمده است.',
              'For each version; a version in shadow is shown with counts only.',
            )}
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
                      {t(
                        <>
                          · {roleAndVerdict(report, v, verdicts(v.model_version), t)} ·{' '}
                          {t.n(v.competitions.length)} رقابت
                        </>,
                        <>
                          · {roleAndVerdict(report, v, verdicts(v.model_version), t)} ·{' '}
                          {plural(v.competitions.length, 'competition')}
                        </>,
                      )}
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
  const t = useT();
  const counts = v.counts;
  return (
    <div className="flex flex-col gap-0.5">
      {v.withheld && (
        <span className="text-xs text-warning" data-testid="withheld-note">
          {verdict === null ? (
            <>
              {t(
                <>
                  در حال داوری: عددهایش تا حکم پایش هفتگی پنهان است، فقط شمارش می‌آید (
                  <span className="whitespace-nowrap">D-380</span>).
                </>,
                <>
                  Being judged: its figures are hidden until the weekly watch’s verdict, only counts
                  are shown (<span className="whitespace-nowrap">D-380</span>).
                </>,
              )}
            </>
          ) : (
            <>
              {t(
                <>
                  {verdictSentence(verdict, t)} عددهای حکم در{' '}
                  <a href="?part=compare" className="underline">
                    کارت مقایسه
                  </a>{' '}
                  است؛ عددهای بعدی نشان داده نمی‌شود تا نگاه دومی نباشد.
                </>,
                <>
                  {verdictSentence(verdict, t)} The verdict’s figures are in the{' '}
                  <a href="?part=compare" className="underline">
                    comparison card
                  </a>
                  ; later figures are not shown, so that there is no second look.
                </>,
              )}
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
          {roleAndVerdict(report, v, verdict, t)}
        </Badge>
      </span>
      <span className="text-xs text-caption">
        {t(
          <>
            {t.n(counts.evaluated)} پیش‌بینی سنجیده‌شده روی {t.n(v.record.matches)} مسابقه
            {counts.awaiting > 0 && `؛ ${t.n(counts.awaiting)} در انتظار نتیجه`}
            {counts.after_kickoff > 0 &&
              `؛ ${t.n(counts.after_kickoff)} پس از شروع (شمرده نمی‌شود)`}
            {counts.unavailable > 0 && `؛ ${t.n(counts.unavailable)} ناتوان از پیش‌بینی`}
          </>,
          <>
            {plural(counts.evaluated, 'scored forecast')} on{' '}
            {plural(v.record.matches, 'match', 'matches')}
            {counts.awaiting > 0 && `; ${t.n(counts.awaiting)} awaiting a result`}
            {counts.after_kickoff > 0 &&
              `; ${t.n(counts.after_kickoff)} after kick-off (not counted)`}
            {counts.unavailable > 0 && `; ${t.n(counts.unavailable)} the model could not forecast`}
          </>,
        )}
      </span>
      {v.record.matches > 0 && (
        <span className="text-xs text-caption">
          {[
            v.record.limited === null
              ? null
              : t(
                  `داده‌ی محدود در ${t.n(v.record.limited)} مسابقه`,
                  `Limited data in ${plural(v.record.limited, 'match', 'matches')}`,
                ),
            v.record.median_lead_hours === null
              ? null
              : t(
                  `میانه‌ی فاصله تا سوت آغاز ${leadWords(v.record.median_lead_hours, t)}`,
                  `Median time to kick-off ${leadWords(v.record.median_lead_hours, t)}`,
                ),
          ]
            .filter((words) => words !== null)
            .join(t('؛ ', ' · '))}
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
  const t = useT();
  const ref = report.reference.uniform_log_loss;
  const ranked = version.competitions.filter(
    (c) => c.record.coverage === 'available' && c.record.log_loss !== null,
  );
  const thin = version.competitions.filter((c) => !ranked.includes(c));
  if (version.competitions.length === 0)
    return (
      <p className="text-sm text-muted">
        {t('هنوز هیچ رقابتی ارزیابی نشده.', 'No competition evaluated yet.')}
      </p>
    );
  if (ranked.length === 0) {
    return (
      <p className="text-sm text-muted" data-testid="thin">
        {version.state === 'shadow_now'
          ? verdict === null
            ? t('فقط شمارش، تا حکم ثبت شود: ', 'Counts only, until the verdict is recorded: ')
            : t(
                'فقط شمارش؛ حکم گرفته شده و عددهای بعد از آن نشان داده نمی‌شود: ',
                'Counts only; the verdict has been taken and the figures after it are not shown: ',
              )
          : t(
              `هیچ رقابتی ${t.n(report.minimum_matches)} مسابقه ندارد: `,
              `No competition has as many as ${plural(report.minimum_matches, 'match', 'matches')}: `,
            )}
        {thin.map((c, i) => (
          <span key={c.competition.id}>
            {i > 0 && t('، ', ', ')}
            <span dir="ltr">{c.competition.name}</span> ({t.n(c.record.matches)})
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
          <caption className="sr-only">
            {t('کارنامه در هر رقابت', 'The record in each competition')}
          </caption>
          <thead className="text-xs text-caption">
            <tr>
              <th className="p-2 text-start font-normal">{t('رقابت', 'Competition')}</th>
              <th className="p-2 text-start font-normal">{t('مسابقه', 'Matches')}</th>
              <th className="p-2 text-start font-normal">
                {t('log loss و بازه', 'Log loss and interval')}
              </th>
              <th className="w-[30%] min-w-[13rem] p-2 font-normal">
                <IntervalAxis scale={scale} reference={ref} />
              </th>
              <th className="p-2 text-start font-normal">{t('درصد درست', 'Percent correct')}</th>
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
                        <Badge tone="border-danger text-danger">
                          {t('بدتر از حدس یک‌سوم', 'Worse than the one-third guess')}
                        </Badge>
                      ) : c === lowest ? (
                        <Badge tone="border-model text-model">
                          {t('کمترین تا اینجا', 'Lowest so far')}
                        </Badge>
                      ) : c === highest ? (
                        <Badge tone="border-warning text-warning">
                          {t('بیشترین تا اینجا', 'Highest so far')}
                        </Badge>
                      ) : null}
                    </div>
                  </td>
                  <td className="p-2 tabular-nums">{t.n(c.record.matches)}</td>
                  <td className="p-2 tabular-nums">
                    {score(ll.mean, t)}{' '}
                    <span className="text-xs text-caption">{interval(ll, t)}</span>
                  </td>
                  <td className="p-2">
                    <IntervalStrip
                      estimate={ll}
                      scale={scale}
                      reference={ref}
                      label={`log loss ${score(ll.mean, t)} ${interval(ll, t)}`}
                    />
                  </td>
                  <td className="p-2 tabular-nums">
                    {c.record.accuracy === null ? '—' : percent(c.record.accuracy.mean, t)}
                  </td>
                  <td className="p-2 tabular-nums">
                    {c.record.rps === null ? '—' : score(c.record.rps.mean, t)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs leading-6 text-caption" data-testid="competitions-note">
        {t(
          <>رقابتِ زیر {t.n(COMPETITION_JUDGED)} مسابقه برچسبی نمی‌گیرد.</>,
          <>
            A competition with fewer than {plural(COMPETITION_JUDGED, 'match', 'matches')} gets no
            label.
          </>,
        )}
        {lowest !== undefined &&
          t(
            ` «کمترین» و «بیشترین» یعنی log loss تا اینجا${
              lowestHigh !== null && highestLow !== null && lowestHigh >= highestLow
                ? '؛ بازه‌هایشان روی هم می‌افتند، پس این ترتیب حکم نیست.'
                : '؛ این ترتیب حکم نیست.'
            }`,
            ` “Lowest” and “highest” mean log loss so far${lowestHigh !== null && highestLow !== null && lowestHigh >= highestLow ? '; their intervals overlap, so this order is not a verdict.' : '; this order is not a verdict.'}`,
          )}
      </p>
      {thin.length > 0 && (
        <p className="mt-2 text-xs leading-6 text-caption" data-testid="thin">
          {t(
            <>با کمتر از {t.n(report.minimum_matches)} مسابقه، فقط شمارش: </>,
            <>
              With fewer than {plural(report.minimum_matches, 'match', 'matches')}, counts
              only:{' '}
            </>,
          )}
          {thin.map((c, i) => (
            <span key={c.competition.id}>
              {i > 0 && t('، ', ', ')}
              <span dir="ltr">{c.competition.name}</span> ({t.n(c.record.matches)})
            </span>
          ))}
        </p>
      )}
    </>
  );
}

// --- 4. The comparison --------------------------------------------------------------

const rules = (t: ConsoleT): { id: string; title: Words; text: Words }[] => [
  {
    id: 'D-082',
    title: { fa: 'نامزد در shadow', en: 'A candidate in shadow' },
    text: {
      fa: 'نسخه‌ی نامزد کنار نسخه‌ی منتشرشده پیش‌بینی می‌کند و ذخیره می‌شود، ولی روی سایت نمی‌آید. فقط با کارنامه‌ی خودش و با تصمیم نگهدارنده ارتقا می‌یابد، پس از دست‌کم ۳۰۰ مسابقه‌ی سنجیده‌شده. تنها استثنا 0.6.0 بود (D-191). اگر تصمیمِ یک نسخه شمار دیگری گفته باشد، همان ملاک است؛ برای 0.9.0 هزار مسابقه‌ی مشترک (D-450).',
      en: 'The candidate version makes forecasts beside the published version and they are stored, but they are not shown on the site. It is promoted only on its own record and by the maintainer’s decision, after at least 300 scored matches. The only exception was 0.6.0 (D-191). If a version’s own decision names another count, that count applies; for 0.9.0, one thousand shared matches (D-450).',
    },
  },
  {
    id: 'D-139',
    title: { fa: 'یک عامل یا ثابت تازه', en: 'A new factor or constant' },
    text: {
      fa: 'روی همان مسابقه‌ها باید از نامزد فعلی بهتر باشد با بازه‌ی ۹۵٪ جفتی که تماماً زیر صفر است؛ calibration به‌طور آشکار بدتر نشود؛ در بیش از یک‌سوم رقابت‌های دست‌کم ۵۰ مسابقه‌ای بدتر نباشد؛ دست‌کم ۳۰۰ مسابقه در هر گروه.',
      en: 'On the same matches it must be better than the current candidate, with a paired 95% interval entirely below zero; calibration must not get clearly worse; it must not be worse in more than a third of the competitions with at least 50 matches; at least 300 matches in each group.',
    },
  },
  {
    id: 'D-336',
    title: { fa: 'نسخه‌ای که فقط لیگ اضافه می‌کند', en: 'A version that only adds leagues' },
    text: {
      fa: `«بدتر نیست»: بالای بازه‌ی اختلاف جفتی روی ۳۰۰ مسابقه‌ی مشترک از +${score(CONSOLE_MODEL_NO_WORSE_MARGIN, t)} بالاتر نرود. «بهتر از حدس در لیگ‌های تازه»: روی ۱۰۰ مسابقه‌ی آن لیگ‌ها log loss با همه‌ی بازه‌اش زیر ${score(Math.log(3), t)} باشد. هر شرط فقط یک بار داوری می‌شود، در اولین پایش هفتگی که شمارش کامل است.`,
      en: `“No worse”: the top of the paired difference’s interval over 300 shared matches must not go above +${score(CONSOLE_MODEL_NO_WORSE_MARGIN, t)}. “Better than the guess in the new leagues”: over 100 matches of those leagues, log loss with its whole interval must be below ${score(Math.log(3), t)}. Each condition is judged only once, in the first weekly watch with a complete count.`,
    },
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
  const t = useT();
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
        unshared.push(
          t(
            `${versionNumber(a.model_version)} و ${versionNumber(b.model_version)}`,
            `${versionNumber(a.model_version)} and ${versionNumber(b.model_version)}`,
          ),
        );
    }
  return (
    <Section
      id="compare"
      title={t('مقایسه‌ی نسخه‌ها', 'Comparing the versions')}
      lead={t(
        'دو نسخه فقط روی مسابقه‌هایی که هر دو پیش از شروع پیش‌بینی کرده‌اند با هم سنجیده می‌شوند.',
        'Two versions are scored against each other only on matches that both forecast before kick-off.',
      )}
    >
      <div className="mt-3">
        <MethodSchematic />
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-3" data-testid="rules">
        {rules(t).map((rule) => (
          <div key={rule.id} className="rounded-tile bg-surface-raised p-3 text-sm leading-7">
            <span className="font-bold text-fg">{t(rule.title)}</span>{' '}
            <span className="whitespace-nowrap text-xs text-caption">{rule.id}</span>
            <p className="text-muted">{t(rule.text)}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm leading-7 text-muted">
        {t(
          <>
            زیر {t.n(report.minimum_matches)} مسابقه‌ی مشترک، رکورد اولیه است و فقط شمارش می‌آید.
            برای نسخه‌ای که در shadow است، هر شماری هم که رسیده باشد، عدد اینجا نمی‌آید: آن یک نگاه،
            نگاه پایش هفتگی است و حکمش در دفتر ثبت می‌شود.
          </>,
          <>
            Below {plural(report.minimum_matches, 'shared match', 'shared matches')} it is an early
            record and only counts are shown. For a version in shadow, whatever count it has
            reached, no figure appears here: that one look is the weekly watch’s, and its verdict is
            recorded in the ledger.
          </>,
        )}
      </p>
      <div className="mt-4 flex flex-col gap-4" data-testid="comparisons">
        {report.comparisons.length === 0 && (
          <p className="text-sm text-muted">
            {t(
              'هنوز دو نسخه‌ای مسابقه‌ی مشترک ندارند.',
              'No two versions have a shared match yet.',
            )}
          </p>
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
            {t(
              <>بدون مسابقه‌ی مشترک: {unshared.join('؛ ')}.</>,
              <>With no shared match: {unshared.join('; ')}.</>,
            )}
          </p>
        )}
      </div>
      {newest !== undefined && (
        <p className="mt-3 text-sm text-muted">
          {t(<>شرح بیشتر در </>, <>More in the </>)}
          <Link
            href={`/reports?path=${encodeURIComponent(newest.path)}&date=${encodeURIComponent(newest.date)}`}
            className="text-accent underline"
          >
            {t(
              <>تازه‌ترین گزارش دانشمند مدل ({t.when(newest.date, false)})</>,
              <>model scientist’s latest report ({t.when(newest.date, false)})</>,
            )}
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
  const t = useT();
  const subject = versionNumber(pair.subject.model_version);
  const reference = versionNumber(pair.reference.model_version);
  const note = MODEL_VERSIONS[subject as VersionNumber];
  const judging = pair.kind === 'judging';
  // The side as it stands today: the version on the site is not «پیشین» because it is a reference.
  const sideWords = (side: ConsoleModelComparison['subject']) =>
    roleWords(
      report,
      {
        model_version: side.model_version,
        role: side.role,
        state: report.versions.find(
          (v) => v.model_version === side.model_version && v.role === side.role,
        )?.state,
      },
      t,
    );
  // An earlier pair keeps the verdict it was judged by, beside its live figures.
  const settled = !judging && verdict !== null && note?.against === reference;
  const figures = pair.figures;
  const identicalShare = pair.matches === 0 ? 0 : pair.identical / pair.matches;
  const stripWords = {
    betterWords: t(`${subject} بهتر`, `${subject} better`),
    worseWords: t(`${subject} بدتر`, `${subject} worse`),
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
        <span className="text-sm text-muted">{t('در برابر', 'against')}</span>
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
          {!judging
            ? t('سابقه', 'History')
            : verdict === null
              ? t('در حال داوری', 'Being judged')
              : t(VERDICT_BADGE[verdict.result])}
        </Badge>
        {judging && note?.rule !== undefined && (
          <Badge>{t(<>قاعده‌ی {note.rule}</>, <>Rule {note.rule}</>)}</Badge>
        )}
      </div>
      <p className="mt-2 text-sm text-fg" data-testid="pair-counts">
        {t(
          <>
            {t.n(pair.matches)} مسابقه‌ی مشترک · {t.n(pair.identical)} پیش‌بینی یکسان (
            {percent(identicalShare, t)})
          </>,
          <>
            {plural(pair.matches, 'shared match', 'shared matches')} ·{' '}
            {plural(pair.identical, 'identical forecast')} ({percent(identicalShare, t)})
          </>,
        )}
        {pair.matches > 0 && pair.matches < report.minimum_matches && (
          <>
            {' '}
            <Badge>{t('رکورد اولیه', 'Early record')}</Badge>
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
                    ? t(
                        'اختلاف این جفت عمداً نشان داده نمی‌شود',
                        'This pair’s difference is deliberately not shown',
                      )
                    : t(
                        'حکم گرفته شده؛ عددهای بعد از آن نشان داده نمی‌شود',
                        'Verdict taken; the figures after it are not shown',
                      )
                }
              />
            </div>
            <div className="sm:hidden">
              <WithheldStrip
                width={260}
                words={
                  verdict === null
                    ? t('عمداً نشان داده نمی‌شود', 'Deliberately not shown')
                    : t('حکم گرفته شده است', 'Verdict taken')
                }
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
          {t(
            <>کمتر از {t.n(pair.minimum)} مسابقه‌ی مشترک؛ فقط شمارش.</>,
            <>Fewer than {plural(pair.minimum, 'shared match', 'shared matches')}; counts only.</>,
          )}
        </p>
      ) : (
        <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_32.5rem]">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="pair-figures">
              <caption className="sr-only">
                {t('هر طرف روی مسابقه‌های مشترک', 'Each side on the shared matches')}
              </caption>
              <thead className="text-xs text-caption">
                <tr>
                  <th className="p-2 text-start font-normal" />
                  <th className="p-2 text-start font-normal">
                    {t('درصد درست', 'Percent correct')}
                  </th>
                  <th className="p-2 text-start font-normal">{t('log loss', 'Log loss')}</th>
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
                      {percent((side as typeof figures.subject).accuracy, t)}
                    </td>
                    <td className="p-2 tabular-nums">
                      {score((side as typeof figures.subject).log_loss, t, 4)}
                    </td>
                    <td className="p-2 tabular-nums">
                      {score((side as typeof figures.subject).brier, t, 4)}
                    </td>
                    <td className="p-2 tabular-nums">
                      {score((side as typeof figures.subject).rps, t, 4)}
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
                  label={t(
                    `اختلاف log loss ${subject} منهای ${reference}: ${signed(figures.difference.mean, t)} ${interval(figures.difference, t, (v) => signed(v, t))}`,
                    `Difference in log loss, ${subject} minus ${reference}: ${signed(figures.difference.mean, t)} ${interval(figures.difference, t, (v) => signed(v, t))}`,
                  )}
                />
              </div>
            ))}
            <p className="mt-1 text-sm text-muted" data-testid="pair-difference">
              {t(
                <>
                  اختلاف log loss ({subject} منهای {reference}؛ منفی یعنی {subject} بهتر):{' '}
                  <span dir="ltr">
                    {signed(figures.difference.mean, t)}{' '}
                    {interval(figures.difference, t, (v) => signed(v, t))}
                  </span>
                </>,
                <>
                  Difference in log loss ({subject} minus {reference}; negative means {subject} is
                  better):{' '}
                  <span dir="ltr">
                    {signed(figures.difference.mean, t)}{' '}
                    {interval(figures.difference, t, (v) => signed(v, t))}
                  </span>
                </>,
              )}
              {figures.difference.low !== null &&
                figures.difference.high !== null &&
                figures.difference.low < 0 &&
                figures.difference.high > 0 && (
                  <>
                    {' '}
                    {t(
                      '· بازه صفر را در بر می‌گیرد: این داده بهتر یا بدتر بودن را نشان نمی‌دهد.',
                      '· the interval includes zero: this data does not show it to be better or worse.',
                    )}
                  </>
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
            {verdictSentence(verdict, t)}{' '}
            <span className="text-muted">
              {t(
                'عددهای زنده‌ی بالا فقط برای توصیف است و حکم را عوض نمی‌کند.',
                'The live figures above are only descriptive and do not change the verdict.',
              )}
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
            {t(
              <>به تفکیک رقابت ({t.n(pair.competitions.length)})</>,
              <>By competition ({t.n(pair.competitions.length)})</>,
            )}
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[30rem] text-sm">
              <caption className="sr-only">
                {t('مسابقه‌های مشترک در هر رقابت', 'Shared matches in each competition')}
              </caption>
              <thead className="text-xs text-caption">
                <tr>
                  <th className="p-2 text-start font-normal">{t('رقابت', 'Competition')}</th>
                  <th className="p-2 text-start font-normal">{t('مشترک', 'Shared')}</th>
                  <th className="p-2 text-start font-normal">{t('یکسان', 'Identical')}</th>
                  {!judging && (
                    <th className="p-2 text-start font-normal">
                      {t('اختلاف log loss', 'Difference in log loss')}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {pair.competitions.map((c) => (
                  <tr key={c.competition.id} className="border-t border-default">
                    <td className="p-2" dir="ltr">
                      {c.competition.name}
                    </td>
                    <td className="p-2 tabular-nums">{t.n(c.matches)}</td>
                    <td className="p-2 tabular-nums">{t.n(c.identical)}</td>
                    {!judging && (
                      <td className="p-2 tabular-nums">
                        {c.figures === null ? (
                          <span className="text-caption">
                            {t(
                              <>کمتر از {t.n(report.minimum_matches)} مسابقه</>,
                              <>Fewer than {plural(report.minimum_matches, 'match', 'matches')}</>,
                            )}
                          </span>
                        ) : (
                          <>
                            <span dir="ltr">{signed(c.figures.difference.mean, t)}</span>{' '}
                            <span className="text-xs text-caption">
                              {interval(c.figures.difference, t, (v) => signed(v, t))}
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
  const t = useT();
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
              ? t(
                  `${v.model_version} در حال داوری است؛ calibration و روندش تا حکم پایش هفتگی اینجا نمی‌آید (D-380).`,
                  `${v.model_version} is being judged; its calibration and trend do not appear here until the weekly watch’s verdict (D-380).`,
                )
              : t(
                  `${v.model_version}: ${verdictSentence(verdict, t)} calibration و روندش پس از حکم هم اینجا نمی‌آید، تا نگاه دومی نباشد.`,
                  `${v.model_version}: ${verdictSentence(verdict, t)} Its calibration and trend do not appear here after the verdict either, so that there is no second look.`,
                );
          })
          .join(' ')}
      </p>
    );
  return (
    <Section
      id="calibration"
      title={t('calibration و روند هفتگی', 'Calibration and weekly trend')}
      lead={t(
        'برای هر نسخه جدا، همه روی یک مقیاس تا با هم خوانده شوند.',
        'Each version separately, all on one scale so that they can be read together.',
      )}
    >
      <Sub
        title={t('آنچه گفت در برابر آنچه شد', 'What it said against what happened')}
        lead={
          <>
            {t(
              <>
                اگر مدل به نتیجه‌ای ۴۰٪ بدهد، آن نتیجه باید در حدود ۴۰٪ این مسابقه‌ها رخ دهد. هر
                نقطه یک باند ده‌درصدی است با خط بازه‌ی ۹۵٪اش؛ روی خط مورب یعنی درست؛ نقطه‌ی توخالی
                یعنی کمتر از {t.n(report.minimum_matches)} مسابقه. باندی که کمتر از{' '}
                {t.n(CONSOLE_MODEL_CALIBRATION_MINIMUM)} پیش‌بینی دارد کشیده نمی‌شود.
              </>,
              <>
                If the model gives an outcome 40%, that outcome should happen in about 40% of those
                matches. Each point is a band ten percentage points wide, with the line of its 95%
                interval; on the diagonal means right; a hollow point means fewer than{' '}
                {plural(report.minimum_matches, 'match', 'matches')}. A band with fewer than{' '}
                {plural(CONSOLE_MODEL_CALIBRATION_MINIMUM, 'forecast')} is not drawn.
              </>,
            )}
          </>
        }
        testid="calibration"
      >
        {withheldNote}
        {withBands.length === 0 ? (
          <p className="text-sm text-muted">
            {t('هنوز هیچ باندی پیش‌بینی کافی ندارد.', 'No band has enough forecasts yet.')}
          </p>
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
                      {t(
                        <>
                          · {roleWords(report, v, t)} · {t.n(v.record.matches)} مسابقه ·{' '}
                        </>,
                        <>
                          · {roleWords(report, v, t)} ·{' '}
                          {plural(v.record.matches, 'match', 'matches')} ·{' '}
                        </>,
                      )}
                      {off.length === 0
                        ? t('هیچ باندی از قاعده رد نمی‌شود', 'no band is outside the rule')
                        : t(
                            `${t.n(off.length)} باند از قاعده رد می‌شود`,
                            `${plural(off.length, 'band is', 'bands are')} outside the rule`,
                          )}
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
                          {t(
                            'باندهایی که از قاعده‌ی پایش هفتگی رد می‌شوند (۱۰۰ مسابقه یا بیشتر، و فاصله‌ی بیش از ۸ واحد درصد یا بازه‌ای که عدد مدل را در بر نمی‌گیرد):',
                            'Bands outside the weekly watch’s rule (100 matches or more, and a gap of more than 8 percentage points or an interval that does not include the model’s figure):',
                          )}
                        </p>
                        <ul className="mt-1 flex flex-col gap-0.5 text-muted">
                          {off.map((b) => (
                            <li key={`${b.outcome}${b.band}`}>
                              {t(
                                <>
                                  {t(OUTCOME_WORDS[b.outcome])} در باند {percent(b.band / 10, t, 0)}{' '}
                                  تا {percent((b.band + 1) / 10, t, 0)}: مدل {percent(b.said, t)}{' '}
                                  گفت، {percent(b.seen.mean, t)} رخ داد{' '}
                                  {interval(b.seen, t, (x) => percent(x, t))} · {t.n(b.forecasts)}{' '}
                                  مسابقه
                                </>,
                                <>
                                  {t(OUTCOME_WORDS[b.outcome])} in the {percent(b.band / 10, t, 0)}{' '}
                                  to {percent((b.band + 1) / 10, t, 0)} band: the model said{' '}
                                  {percent(b.said, t)}, it happened in {percent(b.seen.mean, t)}{' '}
                                  {interval(b.seen, t, (x) => percent(x, t))} ·{' '}
                                  {plural(b.forecasts, 'match', 'matches')}
                                </>,
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm text-muted">
                        {t('جدول همه‌ی باندها', 'Table of all the bands')}
                      </summary>
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full min-w-[30rem] whitespace-nowrap text-sm">
                          <caption className="sr-only">
                            {t('calibration هر باند', 'Calibration of each band')}
                          </caption>
                          <thead className="text-xs text-caption">
                            <tr>
                              <th className="p-2 text-start font-normal">
                                {t('نتیجه', 'Outcome')}
                              </th>
                              <th className="p-2 text-start font-normal">{t('باند', 'Band')}</th>
                              <th className="p-2 text-start font-normal">
                                {t('مسابقه', 'Matches')}
                              </th>
                              <th className="p-2 text-start font-normal">
                                {t('مدل گفت', 'Model said')}
                              </th>
                              <th className="p-2 text-start font-normal">
                                {t('رخ داد', 'Happened')}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {v.calibration.map((b) => (
                              <tr key={`${b.outcome}${b.band}`} className="border-t border-default">
                                <td className="p-2">{t(OUTCOME_WORDS[b.outcome])}</td>
                                <td className="p-2">
                                  {t(
                                    <>
                                      {percent(b.band / 10, t, 0)} تا{' '}
                                      {percent((b.band + 1) / 10, t, 0)}
                                    </>,
                                    <>
                                      {percent(b.band / 10, t, 0)} to{' '}
                                      {percent((b.band + 1) / 10, t, 0)}
                                    </>,
                                  )}
                                </td>
                                <td className="p-2 tabular-nums">{t.n(b.forecasts)}</td>
                                <td className="p-2 tabular-nums">{percent(b.said, t)}</td>
                                <td className="p-2 tabular-nums">
                                  {percent(b.seen.mean, t)}{' '}
                                  <span className="text-xs text-caption">
                                    {interval(b.seen, t, (x) => percent(x, t))}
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
        title={t('هفته به هفته', 'Week by week')}
        lead={
          <>
            {t(
              <>
                log loss هر هفته (هفته از دوشنبه، به تاریخ مسابقه) در برابر حدس یک‌سوم؛ یک تابلو
                برای هر نسخه روی یک محور زمان و یک محور عدد، پس اختلاف ارتفاع دو تابلو اختلاف واقعی
                است. نقطه‌ی توخالی یعنی کمتر از {t.n(report.minimum_matches)} مسابقه.
              </>,
              <>
                Log loss of each week (weeks start on Monday, by match date) against the one-third
                guess; one panel per version on one time axis and one value axis, so a difference in
                height between two panels is a real difference. A hollow point means fewer than{' '}
                {plural(report.minimum_matches, 'match', 'matches')}.
              </>,
            )}
          </>
        }
        testid="trend-section"
      >
        {withheldNote}
        {domain === null || withTrend.length === 0 ? (
          <p className="text-sm text-muted">
            {t(
              'برای نمودار دست‌کم دو هفته‌ی ارزیابی‌شده لازم است.',
              'The chart needs at least two evaluated weeks.',
            )}
          </p>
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
                      {t(
                        <>
                          · {roleWords(report, v, t)} · {t.n(v.record.matches)} مسابقه
                        </>,
                        <>
                          · {roleWords(report, v, t)} ·{' '}
                          {plural(v.record.matches, 'match', 'matches')}
                        </>,
                      )}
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
                      label={t(
                        `log loss هفتگی ${v.model_version}`,
                        `Weekly log loss, ${v.model_version}`,
                      )}
                    />
                  ))}
                </figure>
              ))}
            </div>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-muted">
                {t('جدول هفته‌ها', 'Table of the weeks')}
              </summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[30rem] whitespace-nowrap text-sm">
                  <caption className="sr-only">
                    {t('log loss هر هفته، هر نسخه', 'Log loss of each week, each version')}
                  </caption>
                  <thead className="text-xs text-caption">
                    <tr>
                      <th className="p-2 text-start font-normal">{t('هفته‌ی', 'Week of')}</th>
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
                        <td className="p-2">{t.when(week, false)}</td>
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
                                : `${score(p.log_loss, t)} · ${t.n(p.matches)}`}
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
  const t = useT();
  return (
    <Section
      id="ledger"
      title={t('دفتر آزمایش‌ها', 'Test ledger')}
      lead={t(
        'هر چیزی که روی مدل آزموده شد: چرا، روی چه داده‌ای، چه اندازه گرفته شد و چرا پذیرفته یا کنار گذاشته شد، با تصمیمی که آن را ثبت کرده. این صفحه از دفتر چیزی حساب نمی‌کند و حکمی نمی‌دهد.',
        'Everything that was tested on the model: why, on what data, what was measured and why it was accepted or set aside, with the decision that recorded it. This page computes nothing from the ledger and gives no verdict.',
      )}
    >
      {lab === null || lab.entries.length === 0 ? (
        <p className="mt-3 text-sm text-muted" data-testid="ledger-missing">
          {t(
            'دفتر آزمایش‌ها هنوز از رایانه به کنسول نرسیده است؛ حکم‌ها در تصمیم‌ها (D-121، D-329، D-334، D-335، D-410، D-450) ثبت‌اند.',
            'The test ledger has not reached the console from the computer yet; the verdicts are recorded in the decisions (D-121, D-329, D-334, D-335, D-410, D-450).',
          )}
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
  const t = useT();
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
        `${versionNumber(v.model_version)} (${roleWords(report, v, t)}): ${leadWords(v.record.median_lead_hours as number, t)}`,
    );
  const off = (site?.calibration ?? []).filter(flagged);
  const judged = (site?.calibration ?? []).filter((b) => b.forecasts >= 100);
  const unscored = report.published?.unscored ?? null;
  const results = report.inputs.find((i) => i.key === 'results');
  const items: { head: string; text: string; names?: string[] }[] = [
    {
      head: t(
        'بازه‌ها مسابقه‌های هم‌هفته را مستقل فرض می‌کنند.',
        'The intervals assume that matches in the same week are independent.',
      ),
      text: t(
        'مسابقه‌های یک هفته به هم شبیه‌اند؛ بازه‌ی نرمال و Wilson این را نمی‌بیند و کمی باریک‌تر از واقع است. پایش هفتگی برای حکم ارتقا بوت‌استرپ جفتی را به‌کار می‌برد، نه این بازه‌ها را.',
        'Matches in one week resemble each other; the normal and Wilson intervals do not see this and are a little narrower than they really should be. For a promotion verdict the weekly watch uses a paired bootstrap, not these intervals.',
      ),
    },
    {
      head: t(
        'نسخه‌ها روی مسابقه‌های متفاوت و با فاصله‌ی متفاوت تا بازی سنجیده شده‌اند.',
        'The versions were scored on different matches and at different times before the match.',
      ),
      text: t(
        `میانه‌ی فاصله‌ی آخرین پیش‌بینی تا سوت آغاز: ${leads.join('؛ ')}. کارنامه‌ی دو نسخه با فاصله‌ی متفاوت هم‌جنس نیست؛ فقط مقایسه‌ی جفتی روی همان مسابقه‌ها معتبر است.`,
        `Median time from the last forecast to kick-off: ${leads.join('; ')}. The records of two versions with different times are not like for like; only the paired comparison on the same matches is valid.`,
      ),
    },
    {
      head: t('بخشی از کارنامه با داده‌ی «محدود» است.', 'Part of the record is on “limited” data.'),
      text:
        site === undefined || site.record.limited === null
          ? t(
              'شمار مسابقه‌های با داده‌ی محدود این بار خوانده نشد.',
              'The count of matches with limited data could not be read this time.',
            )
          : t(
              `در ${t.n(site.record.limited)} مسابقه از ${t.n(site.record.matches)} نسخه‌ی منتشرشده، مدل داده‌اش را محدود گفته (Elo به‌کار نرفته یا یکی از تیم‌ها کمتر از ۱۵ مسابقه داشته)؛ این‌ها با بقیه یک‌جا شمرده شده‌اند.${limitedCups(report, t)}`,
              `In ${t.n(site.record.limited)} of the published version’s ${plural(site.record.matches, 'match', 'matches')}, the model called its data limited (Elo was not used, or one of the teams had fewer than 15 matches); these are counted together with the rest.${limitedCups(report, t)}`,
            ),
    },
    {
      head: t('آنچه در کارنامه نیست.', 'What is not in the record.'),
      text:
        unscored === null
          ? t(
              'شمار مسابقه‌های بدون پیش‌بینی این بار خوانده نشد.',
              'The count of matches with no forecast could not be read this time.',
            )
          : t(
              `در رقابت‌های نسخه‌ی منتشرشده، ${missingSentence(unscored, t)} پیش‌بینی پس از شروع ذخیره می‌شود و هرگز شمرده نمی‌شود.`,
              `In the published version’s competitions, ${missingSentence(unscored, t)} A forecast made after kick-off is stored and never counted.`,
            ),
    },
    {
      head: t(
        'نسخه‌ی در shadow با نسخه‌ی روی سایت چه فرقی دارد.',
        'How the version in shadow differs from the version on the site.',
      ),
      text:
        judging === undefined || shadow === undefined
          ? candidateSentence(report, null, t)
          : t(
              `${versionNumber(shadow)}: ${shadowNote?.delta.fa ?? 'شرح این نسخه هنوز در کنسول نوشته نشده است.'} از ${t.n(judging.matches)} مسابقه‌ی مشترک با ${versionNumber(judging.reference.model_version)}، پیش‌بینی ${t.n(judging.matches - judging.identical)} مسابقه فرق دارد. ${
                shadowVerdict === null
                  ? `هنوز حکمی ندارد${shadowNote?.rule === undefined ? '' : ` (قاعده‌ی ${shadowNote.rule})`}.`
                  : verdictSentence(shadowVerdict, t)
              }`,
              `${versionNumber(shadow)}: ${shadowNote?.delta.en ?? 'This version has not been described in the console yet.'} Of ${plural(judging.matches, 'match', 'matches')} shared with ${versionNumber(judging.reference.model_version)}, the forecast differs in ${t.n(judging.matches - judging.identical)}. ${shadowVerdict === null ? `It has no verdict yet${shadowNote?.rule === undefined ? '' : ` (rule ${shadowNote.rule})`}.` : verdictSentence(shadowVerdict, t)}`,
            ),
    },
    {
      head: t(
        'نتیجه‌های برخی لیگ‌ها دیر به انبار می‌رسد.',
        'Some leagues’ results reach the store late.',
      ),
      text:
        results === undefined
          ? t('شمار این بار خوانده نشد.', 'The count could not be read this time.')
          : (results.late_groups ?? 0) > 0
            ? t(
                `در ${t.n(results.late_groups ?? 0)} لیگ${results.late_of == null ? '' : ` از ${t.n(results.late_of)} لیگی که این نسخه پیش‌بینی می‌کند`}، سایت مسابقه‌ی تمام‌شده‌ای دارد که بیش از سه روز پس از تازه‌ترین نتیجه‌ی انبار آموزش بازی شده؛ برازش آن لیگ‌ها آخرین بازی‌ها را هنوز نمی‌بیند. یازده لیگ اصلی هر روز بار می‌شوند؛ بقیه وقتی که برایشان پیش‌بینی تازه‌ای خواسته شود، پس در تعطیلات عقب می‌مانند.`,
                `In ${plural(results.late_groups ?? 0, 'league')}${results.late_of == null ? '' : ` of the ${t.n(results.late_of)} this version forecasts`}, the site has a finished match played more than three days after the training store’s newest result; the fit for those leagues does not see the latest matches yet. The eleven main leagues are loaded every day; the others when a new forecast is asked for them, so they fall behind during breaks.`,
              )
            : t(
                'الان در هیچ لیگی که این نسخه پیش‌بینی می‌کند، انبار آموزش از بازی‌های تمام‌شده‌ی سایت عقب نیست.',
                'At the moment, the training store is not behind the site’s finished matches in any league this version forecasts.',
              ),
      names: results?.late_names,
    },
    {
      head:
        judged.length === 0
          ? t(
              'calibration نسخه‌ی روی سایت هنوز سنجیدنی نیست.',
              'The calibration of the version on the site cannot be measured yet.',
            )
          : off.length === 0
            ? t(
                'calibration نسخه‌ی روی سایت الان نشانه‌ی بدی ندارد.',
                'The calibration of the version on the site shows no bad sign at the moment.',
              )
            : t(
                `مدل در ${t.n(off.length)} باند با آنچه رخ داد نمی‌خواند.`,
                `In ${plural(off.length, 'band')} the model does not match what happened.`,
              ),
      text: t(
        `${
          judged.length === 0
            ? 'هنوز هیچ باندی ۱۰۰ مسابقه ندارد که سنجیده شود.'
            : off.length === 0
              ? `از ${t.n(judged.length)} باندی که ۱۰۰ مسابقه یا بیشتر دارند، هیچ‌کدام از قاعده رد نمی‌شود.`
              : `از ${t.n(judged.length)} باندی که ۱۰۰ مسابقه یا بیشتر دارند: ${off
                  .map(
                    (b) =>
                      `${t(OUTCOME_WORDS[b.outcome])} ${percent(b.band / 10, t, 0)} تا ${percent((b.band + 1) / 10, t, 0)}، مدل ${percent(b.said, t)} گفته و ${percent(b.seen.mean, t)} رخ داده (${t.n(b.forecasts)} مسابقه)`,
                  )
                  .join('؛ ')}. با این همه باند، یکی دو مورد می‌تواند فقط شانس باشد.`
        } تنظیم احتمال‌ها یک بار آزموده شد: در پاییز ۲۰۲۶ مدل برای مساوی احتمالی بیشتر از آنچه رخ می‌داد می‌گفت و 0.9.0 برای اصلاح همین ساخته شد (D-450)؛ حکمش در جدول نسخه‌ها است.`,
        `${judged.length === 0 ? 'No band has the 100 matches it needs to be measured yet.' : off.length === 0 ? `Of ${plural(judged.length, 'band')} with 100 matches or more, none is outside the rule.` : `Of ${plural(judged.length, 'band')} with 100 matches or more: ${off.map((b) => `${t(OUTCOME_WORDS[b.outcome])} ${percent(b.band / 10, t, 0)} to ${percent((b.band + 1) / 10, t, 0)}, the model said ${percent(b.said, t)} and it happened in ${percent(b.seen.mean, t)} (${plural(b.forecasts, 'match', 'matches')})`).join('; ')}. With this many bands, one or two cases can be chance alone.`} Adjusting the probabilities was tried once: in autumn 2026 the model gave draws a higher probability than they came in, and 0.9.0 was built to correct that (D-450); its verdict is in the table of versions.`,
      ),
    },
    {
      head: t(
        'ورودی‌ها همان‌طور که انبار الان دارد شمرده شده‌اند، نه همان‌طور که هر نسخه دیده بود.',
        'The inputs are counted as the store has them now, not as each version saw them.',
      ),
      text: t(
        'شمار و تازگیِ ورودی‌ها در نقشه‌ی مدل وضعیت امروز است. برازش جام‌ها Elo ندارد، پس همه‌ی مسابقه‌های جامی «محدود» شمرده می‌شوند؛ در لیگ‌ها «محدود» یعنی یکی از دو تیم کمتر از ۱۵ مسابقه دارد، یا آن روز رتبه‌ی Elo در دست نبود.',
        'The counts and freshness of the inputs in the model diagram are today’s state. The cup fit has no Elo, so every cup match counts as “limited”; in the leagues, “limited” means that one of the two teams has fewer than 15 matches, or that the Elo rating was not available that day.',
      ),
    },
  ];
  return (
    <Section
      id="unknown"
      title={t('آنچه نمی‌دانیم یا نمی‌سنجیم', 'What we do not know or do not measure')}
      lead={t(
        'به زبان ساده، تا عددهای بالا بیش از آنچه هستند خوانده نشوند.',
        'In plain words, so that the figures above are not read as more than they are.',
      )}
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
  const t = useT();
  const rows: [string, string][] = [
    [
      t('درصد درست', 'Percent correct'),
      t(
        'سهم مسابقه‌هایی که محتمل‌ترین نتیجه‌ی مدل همان شد. حدس یک‌سوم به‌طور میانگین ۳۳٪ می‌گیرد.',
        'The share of matches where the model’s most likely outcome was the one that happened. The one-third guess gets 33% on average.',
      ),
    ],
    [
      t('log loss', 'Log loss'),
      t(
        'منفیِ لگاریتم احتمالی که مدل به نتیجه‌ی واقعی داده بود، میانگین روی مسابقه‌ها. هر چه کمتر بهتر؛ اطمینان زیاد به نتیجه‌ی غلط را سخت جریمه می‌کند.',
        'The negative logarithm of the probability the model gave to the actual outcome, averaged over the matches. Lower is better; it punishes great confidence in a wrong outcome hard.',
      ),
    ],
    [
      'Brier',
      t(
        'مجموع مربع فاصله‌ی سه احتمال از آنچه رخ داد (یک برای نتیجه‌ی واقعی، صفر برای دو تای دیگر)؛ از صفر تا دو، هر چه کمتر بهتر.',
        'The sum of the squared distances of the three probabilities from what happened (one for the actual outcome, zero for the other two); from zero to two, lower is better.',
      ),
    ],
    [
      'RPS',
      t(
        'مانند Brier، ولی ترتیب نتیجه‌ها را می‌بیند: برد میزبان به مساوی نزدیک‌تر است تا به برد میهمان. حدسش روی هر نمونه فرق دارد، چون به شمار مساوی‌ها بستگی دارد.',
        'Like Brier, but it sees the order of the outcomes: a home win is closer to a draw than to an away win. Its guess differs from sample to sample, because it depends on the number of draws.',
      ),
    ],
    [
      t('حدس یک‌سوم', 'One-third guess'),
      t(
        'پیش‌بینی‌ای که به هر سه نتیجه ۳۳٪ می‌دهد: کمترین چیزی که مدل باید از آن بهتر باشد.',
        'A forecast that gives each of the three outcomes 33%: the least the model must be better than.',
      ),
    ],
    [
      t('همیشه میزبان', 'Always home'),
      t(
        'حدسی که در هر مسابقه برد میزبان را می‌گوید؛ درصد درستش همان سهم بردهای میزبان در همین مسابقه‌هاست.',
        'A guess that says home win in every match; its percent correct is simply the share of home wins in these same matches.',
      ),
    ],
    [
      t('زنگ هشدار ۲۸روزه', '28-day alarm'),
      t(
        'وقتی log loss چهار هفته‌ی اخیر دست‌کم ۰٫۰۲ بدتر از چهار هفته‌ی پیش باشد و هر دو ۳۰۰ مسابقه داشته باشند. زنگ دلیل بررسی است، نه حکم خراب‌شدن مدل.',
        'When the log loss of the last four weeks is at least 0.02 worse than the four weeks before and both have 300 matches. The alarm is a reason to look into it, not a verdict that the model has broken.',
      ),
    ],
    [
      t('بازه‌ی ۹۵٪', '95% interval'),
      t(
        'با این تعداد مسابقه، عدد واقعی به احتمال زیاد در این فاصله است؛ هر چه مسابقه بیشتر، بازه باریک‌تر.',
        'With this number of matches, the true value is very likely in this range; the more matches, the narrower the interval.',
      ),
    ],
    [
      t('calibration', 'Calibration'),
      t(
        'اینکه احتمال‌ها راست می‌گویند یا نه: از مسابقه‌هایی که مدل به یک نتیجه ۴۰٪ داده، باید حدود ۴۰٪ همان نتیجه را داده باشند.',
        'Whether the probabilities tell the truth: of the matches where the model gave an outcome 40%, about 40% should have ended in that outcome.',
      ),
    ],
    [
      'ECE',
      t(
        'خطای calibration در یک عدد: میانگین فاصله‌ی آنچه مدل گفت از آنچه رخ داد، روی همه‌ی باندها؛ هر چه کمتر بهتر.',
        'The calibration error in one number: the average gap between what the model said and what happened, over all the bands; lower is better.',
      ),
    ],
    [
      t('shadow', 'Shadow'),
      t(
        'نسخه‌ای که پیش‌بینی می‌کند و ثبت و سنجیده می‌شود، ولی روی سایت نمی‌آید.',
        'A version that makes forecasts which are recorded and scored, but not shown on the site.',
      ),
    ],
    [
      t('مسابقه‌ی مشترک', 'Shared match'),
      t(
        'مسابقه‌ای که هر دو نسخه پیش از شروع پیش‌بینی کرده‌اند؛ تنها جایی که دو نسخه با هم سنجیده می‌شوند.',
        'A match that both versions forecast before kick-off; the only place where two versions are scored against each other.',
      ),
    ],
    [
      t('اختلاف جفتی', 'Paired difference'),
      t(
        'برای هر مسابقه‌ی مشترک، log loss یک نسخه منهای دیگری؛ میانگین و بازه‌ی آن.',
        'For each shared match, one version’s log loss minus the other’s; its average and interval.',
      ),
    ],
    [
      t('پنجره‌ی توسعه و فصل کنارگذاشته', 'Development window and held-out season'),
      t(
        'عامل‌ها روی فصل ۲۰۲۴/۲۵ ساخته و سنجیده می‌شوند؛ فصل بعد کنار گذاشته می‌شود و فقط یک بار برای نامزد نهایی خرج می‌شود (D-303).',
        'Factors are built and scored on the 2024/25 season; the next season is held out and spent only once, on the final candidate (D-303).',
      ),
    ],
    [
      t('وضعیت داده', 'Data status'),
      t(
        '«کامل» یا «محدود»: خود مدل می‌گوید پیشینه‌ی Elo و ۱۵ مسابقه برای هر تیم داشته یا نه.',
        '“Full” or “limited”: the model itself says whether it had an Elo history and 15 matches for each team.',
      ),
    ],
  ];
  return (
    <Section id="words" title={t('واژه‌ها', 'Glossary')}>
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
