import type {
  PracticeComparison,
  PracticeEdition,
  PracticeLine,
  PracticeRun,
} from '@fmip/contracts';
import {
  PRACTICE_GAIN_MIN,
  PRACTICE_MATCHES_MIN,
  PRACTICE_STRENGTH,
  PRACTICE_WEEKS_MIN,
} from '@fmip/contracts/console';
import type { ReactNode } from 'react';
import { useT } from '#console-t';
import {
  ANSWER_WORDS,
  LINE_WORDS,
  barWords,
  chanceOf,
  confidenceWords,
  familyName,
  matchesWords,
  periodWords,
  pointsOf,
} from './practice-words';
import { Card } from './ui';

/**
 * What a run found (T-2504, D-662): the word first, then the points with
 * their range and how many matches they are from. A run is held to team
 * strength alone; the machine's setting is the second line. Parts of it are
 * figures without a word, since none is enough for one.
 */

const NUMBERS = 'tabular-nums';
const AGAINST = { strength: LINE_WORDS.strength.name, machine: LINE_WORDS.machine.name } as const;

/** Half a scale is ten points at least: a gain of half a point must look small. */
const HALF_MIN = 10;

/** The widest of both ranges, so one scale serves the two. */
export const scaleOf = (comparisons: readonly PracticeComparison[]): number =>
  Math.max(HALF_MIN, ...comparisons.flatMap((one) => [Math.abs(one.low), Math.abs(one.high)]));

/** Green and red are verdicts: a figure without one wears neither. */
const STRIP_TONE = {
  better: 'bg-model',
  worse: 'bg-danger',
  no_difference: 'bg-fg',
  too_few: 'bg-fg',
} as const;

/** A gain as a dot and its range as a line, with «no difference» in the middle. */
function RangeStrip({ one, half }: { one: PracticeComparison; half: number }) {
  const at = (value: number) => `${String(((value + half) / (2 * half)) * 100)}%`;
  const tone = STRIP_TONE[one.answer];
  return (
    <div aria-hidden="true" dir="ltr" className="relative my-1 h-6 px-2">
      <div className="relative h-full">
        <span className="absolute inset-x-0 top-1/2 border-t border-caption/25" />
        <span
          className="absolute inset-y-0 border-s border-fg"
          style={{ insetInlineStart: '50%' }}
        />
        <span
          className={`absolute top-1/2 h-0.5 -translate-y-1/2 rounded-pill ${tone}`}
          style={{
            insetInlineStart: at(one.low),
            inlineSize: `${String(((one.high - one.low) / (2 * half)) * 100)}%`,
          }}
        />
        <span
          className={`absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-surface ${tone}`}
          style={{ insetInlineStart: at(one.gain) }}
        />
      </div>
    </div>
  );
}

/** Each comparison's points with its range, on one scale; then what the scale's ends are. */
export function Comparisons({ of }: { of: readonly PracticeComparison[] }) {
  const t = useT();
  const half = scaleOf(of);
  return (
    <>
      <ul className="flex flex-col gap-3">
        {of.map((one) => (
          <li key={one.against} className="text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-muted">
                {t(
                  `در برابر ${t(AGAINST[one.against])}`,
                  `Against ${t(AGAINST[one.against]).toLowerCase()}`,
                )}
              </span>
              <span className={`font-bold ${NUMBERS}`}>
                {t(`${pointsOf(one.gain, t)} امتیاز پیش‌بینی`, `${pointsOf(one.gain, t)} points`)}
              </span>
            </div>
            <RangeStrip one={one} half={half} />
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted">
              <span>
                {t(
                  `بین ${pointsOf(one.low, t)} تا ${pointsOf(one.high, t)}`,
                  `between ${pointsOf(one.low, t)} and ${pointsOf(one.high, t)}`,
                )}
              </span>
              <span className={ANSWER_WORDS[one.answer].tone}>
                {t(ANSWER_WORDS[one.answer].words)}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <div dir="ltr" className="flex justify-between px-2 text-xs text-caption">
        <span>{t('بدتر', 'worse')}</span>
        <span>{t('صفر', 'zero')}</span>
        <span>{t('بهتر', 'better')}</span>
      </div>
    </>
  );
}

/** The word of an answer over strength alone, and under it the one over the machine's setting. */
export function AnswerWords({ of }: { of: readonly PracticeComparison[] }) {
  const t = useT();
  const first = of.find((one) => one.against === 'strength')!;
  const word = ANSWER_WORDS[first.answer];
  const machine = of.find((one) => one.against === 'machine');
  return (
    <>
      <p className={`text-2xl font-bold ${word.tone}`}>
        <span aria-hidden="true" className="me-2 text-lg">
          {word.sign}
        </span>
        {first.answer === 'better' || first.answer === 'worse'
          ? t(`${word.words.fa} از «فقط قدرت تیم»`, `${word.words.en} than strength alone`)
          : t(word.words)}
      </p>
      {/* A green «better» is over strength alone: it must not be read as over the machine. */}
      {machine !== undefined && first.answer !== 'too_few' && (
        <p className="text-base font-bold text-fg">
          {t(
            `در برابر تنظیم ماشین: ${ANSWER_WORDS[machine.answer].words.fa}`,
            `Against the machine’s setting: ${ANSWER_WORDS[machine.answer].words.en.toLowerCase()}`,
          )}
        </p>
      )}
    </>
  );
}

/** The answer to a press: what the person reads first. */
export function PracticeAnswerBlock({ run, known }: { run: PracticeRun; known: boolean }) {
  const t = useT();
  const first = run.comparisons.find((one) => one.against === 'strength')!;
  const [usual, strength] = (['usual_rates', 'strength'] as const).map(
    (name) => run.lines.find((line) => line.line === name)?.loss ?? null,
  );
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-xs text-muted">
          {t(`اجرای ${t.n(run.number)}`, `Run ${t.n(run.number)}`)}
          {known &&
            t(
              '، پیش‌تر انجام شده بود و دوباره شمرده نشد',
              ', made before, so it was not counted again',
            )}
        </p>
        <AnswerWords of={run.comparisons} />
      </div>
      <Comparisons of={run.comparisons} />
      <p className="text-sm text-muted">
        {t('بالای صفر یعنی پیش‌بینی بهتر.', 'Above zero is a better forecast.')}
        {usual != null &&
          strength != null &&
          ` ${t(
            `برای مقایسه: «فقط قدرت تیم» حدود ${t.n(Math.round((usual - strength) * 1000))} امتیاز از «هیچ نمی‌دانیم» جلوتر است.`,
            `To compare: strength alone is about ${t.n(Math.round((usual - strength) * 1000))} points ahead of knowing nothing.`,
          )}`}
      </p>
      <p className="text-sm text-muted">
        {t(
          `روی ${matchesWords(run.matches, t)} در ${t.n(run.weeks)} هفته.`,
          `Over ${matchesWords(run.matches, t)} in ${t.n(run.weeks)} weeks.`,
        )}
        {first.answer === 'too_few'
          ? ` ${t(
              `برای جواب دست‌کم ${t.n(PRACTICE_MATCHES_MIN)} بازی در ${t.n(PRACTICE_WEEKS_MIN)} هفته لازم است؛ اینجا فقط عدد را می‌بینید.`,
              `An answer needs at least ${t.n(PRACTICE_MATCHES_MIN)} matches in ${t.n(PRACTICE_WEEKS_MIN)} weeks; here is the figure alone.`,
            )}`
          : ` ${t(
              `شرط «بهتر» در این شماره: دست‌کم ${t.n(PRACTICE_GAIN_MIN)} امتیاز و ${barWords(run.bar, t)} برابر خطای سنجش.`,
              `For “better” at this number: at least ${t.n(PRACTICE_GAIN_MIN)} point and ${barWords(run.bar, t)} times the error.`,
            )}`}
      </p>
      {/* Of a few matches it is a figure with no meaning, which can pass a hundred. */}
      {run.confidence !== null && first.answer !== 'too_few' && (
        <p className="text-sm text-muted">{confidenceWords(run.confidence, t)}</p>
      )}
    </div>
  );
}

/** Rows that are both the chart and its table: a name, a bar beside the middle, the figure. */
function GainRows({
  caption,
  rows,
}: {
  caption: string;
  rows: { key: string; name: ReactNode; gain: number; matches: number }[];
}) {
  const t = useT();
  const most = Math.max(HALF_MIN, ...rows.map((row) => Math.abs(row.gain)));
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="text-xs text-caption">
        <tr>
          <th>
            <span className="sr-only">{t('بخش', 'Part')}</span>
          </th>
          <th>
            <span className="sr-only">{t('نمودار', 'Chart')}</span>
          </th>
          <th className="py-1 ps-3 text-end font-normal">{t('بهتری', 'Gain')}</th>
          <th className="py-1 ps-3 text-end font-normal">{t('بازی', 'Matches')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="border-t border-default first:border-t-0">
            <th scope="row" className="w-2/5 py-2 pe-3 text-start font-normal text-fg">
              {row.name}
            </th>
            <td className="w-2/5">
              <div aria-hidden="true" dir="ltr" className="relative h-4">
                <span
                  className="absolute inset-y-0 border-s border-caption"
                  style={{ insetInlineStart: '50%' }}
                />
                <span
                  className={`absolute inset-y-0.5 bg-caption ${row.gain < 0 ? 'rounded-s' : 'rounded-e'}`}
                  style={{
                    insetInlineStart: `${String(row.gain < 0 ? 50 - (Math.abs(row.gain) / most) * 50 : 50)}%`,
                    inlineSize: `${String((Math.abs(row.gain) / most) * 50)}%`,
                  }}
                />
              </div>
            </td>
            <td className={`whitespace-nowrap ps-3 text-end font-bold ${NUMBERS}`}>
              {pointsOf(row.gain, t)}
            </td>
            <td className={`whitespace-nowrap ps-3 text-end text-xs text-muted ${NUMBERS}`}>
              {t.n(row.matches)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Each kind of data's real part in the forecasts, beside the dial it was given. */
function Influence({ run }: { run: PracticeRun }) {
  const t = useT();
  const on = run.families
    .filter((one) => run.dials[one.key] !== 0)
    .sort((a, b) => b.influence - a.influence);
  const off = run.families.length - on.length;
  return (
    <Card title={t('سهم واقعی هر داده', 'What each kind of data really did')}>
      <p className="mb-2 max-w-measure text-sm text-muted">
        {t(
          'هر داده چقدر پیش‌بینی‌ها را جابه‌جا کرده است. سهم بیشتر یعنی اثر بیشتر، نه لزوماً بهتر.',
          'How much each moved the forecasts. A larger part is a larger effect, not for that a better one.',
        )}
      </p>
      <table className="w-full text-sm">
        <thead className="text-xs text-caption">
          <tr>
            <th className="py-1 text-start font-normal">{t('داده', 'Data')}</th>
            <th className="py-1 text-start font-normal">
              <span className="sr-only">{t('نمودار', 'Chart')}</span>
            </th>
            <th className="py-1 ps-3 text-end font-normal">{t('سهم', 'Part')}</th>
            <th className="py-1 ps-3 text-end font-normal">{t('درجه', 'Dial')}</th>
            <th className="py-1 ps-3 text-end font-normal">{t('بازی بدون آن', 'Without it')}</th>
          </tr>
        </thead>
        <tbody>
          {on.map((one) => (
            <tr key={one.key} className="border-t border-default">
              <th scope="row" className="w-1/3 py-2 pe-3 text-start font-normal text-fg">
                {familyName(one.key, t)}
              </th>
              <td className="w-1/3">
                <div aria-hidden="true" className="h-3 rounded-e bg-surface-raised">
                  <div
                    className="h-full min-w-0.5 rounded-e bg-model"
                    style={{ inlineSize: `${String(one.influence * 100)}%` }}
                  />
                </div>
              </td>
              <td className={`ps-3 text-end font-bold ${NUMBERS}`}>
                {t.percent(one.influence * 100, {
                  maximumFractionDigits: one.influence < 0.1 ? 1 : 0,
                })}
              </td>
              <td className={`ps-3 text-end ${NUMBERS}`}>{t.n(run.dials[one.key] ?? 0)}</td>
              <td className={`ps-3 text-end text-muted ${NUMBERS}`}>
                {t.percent((one.missing / run.matches) * 100, { maximumFractionDigits: 0 })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {off > 0 && (
        <p className="mt-2 text-xs text-muted">
          {t(
            `${t.n(off)} داده‌ی دیگر روی صفر بود و کنار گذاشته شد.`,
            `${t.n(off)} more were at zero and left out.`,
          )}
        </p>
      )}
    </Card>
  );
}

/** A way a row, and under `own` the figure of what is set beside them on just its matches. */
export function LineRows({ lines, own }: { lines: readonly PracticeLine[]; own: string }) {
  const t = useT();
  return (
    <table className="w-full text-sm">
      <thead className="text-xs text-caption">
        <tr>
          <th className="py-1 text-start font-normal">{t('روش', 'Way')}</th>
          <th className="py-1 ps-3 text-end font-normal">{t('بازی', 'Matches')}</th>
          <th className="py-1 ps-3 text-end font-normal">{t('آن روش', 'That way')}</th>
          <th className="py-1 ps-3 text-end font-normal">{own}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.line} className="border-t border-default align-top">
            <th scope="row" className="py-2 pe-3 text-start font-normal text-fg">
              {t(LINE_WORDS[line.line].name)}
              <span className="block text-xs text-muted">{t(LINE_WORDS[line.line].says)}</span>
            </th>
            <td className={`py-2 ps-3 text-end text-muted ${NUMBERS}`}>{t.n(line.matches)}</td>
            <td className={`py-2 ps-3 text-end ${NUMBERS}`}>{chanceOf(line.loss!, t)}</td>
            <td className={`py-2 ps-3 text-end font-bold ${NUMBERS}`}>
              {line.own_loss === null ? '—' : chanceOf(line.own_loss, t)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The fixed lines, and on just the matches a line has the run's figure, or with no run the machine's. */
export function PracticeLines({ lines, run }: { lines: readonly PracticeLine[]; run: boolean }) {
  const t = useT();
  const known = lines.filter((line) => line.loss !== null);
  const prices = lines.find((line) => line.line === 'prices');
  const without = lines.filter((line) => line.loss === null && line.line !== 'prices');
  return (
    <Card title={t('کنار روش‌های دیگر', 'Beside the other ways')}>
      <p className="mb-2 max-w-measure text-sm text-muted">
        {t(
          'هر روش به نتیجه‌ای که واقعاً رخ داد معمولاً چند درصد احتمال داده بود؛ بیشتر بهتر است. حدس کور حدود ۳۳٪ است و چند دهم درصد هم فرق کمی نیست.',
          'The chance each way typically gave to the result that happened; more is better. A blind guess is about 33%, and a few tenths are no small difference.',
        )}{' '}
        {t(
          'فقط عددهای یک سطر را با هم مقایسه کنید: هر سطر بازی‌های خودش را دارد.',
          'Compare only the figures of one row: each row has matches of its own.',
        )}
      </p>
      <LineRows
        lines={known}
        own={run ? t('اجرای شما', 'Your run') : t('تنظیم ماشین', 'The machine')}
      />
      {/* Nothing a run is made of knows what the market does: beating it is a fault to look for. */}
      {prices?.loss != null &&
        prices.own_loss !== null &&
        prices.own_loss < prices.loss &&
        // Of a few matches it may be luck.
        prices.matches >= PRACTICE_MATCHES_MIN && (
          <p className="mt-2 max-w-measure text-sm text-warning">
            {t(
              'این تنظیم از قیمت بازار هم بهتر شده است. این معمولاً یعنی چیزی از خود بازی به داده‌ها راه پیدا کرده، نه این‌که از بازار بهتر می‌دانیم؛ پیش از باور کردنش خبر بدهید.',
              'This setting did better than the bookmakers’ prices. That usually means something of the match itself got into the data, not that we know more than the market; say so before believing it.',
            )}
          </p>
        )}
      {prices !== undefined && prices.loss === null && (
        <p className="mt-2 text-xs text-muted">
          {t(
            'برای این بازی‌ها به‌اندازه‌ی کافی قیمت بازار نداریم.',
            'Too few of these matches have a bookmaker’s price.',
          )}
        </p>
      )}
      {without.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          {t(
            `هنوز نداریم: ${without.map((line) => LINE_WORDS[line.line].name.fa).join('، ')}.`,
            `Not there yet: ${without.map((line) => LINE_WORDS[line.line].name.en.toLowerCase()).join(', ')}.`,
          )}
        </p>
      )}
    </Card>
  );
}

/** Everything behind the word: for the person who asks why. */
export function PracticeDetails({ run, edition }: { run: PracticeRun; edition: PracticeEdition }) {
  const t = useT();
  const leagues = new Map(edition.competitions.map((one) => [one.id, one]));
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Influence run={run} />
      <div className="flex min-w-0 flex-col gap-4">
        <PracticeLines lines={run.lines} run />
        <Card title={t('در هر نیمه‌سال', 'In each half-year')}>
          <p className="mb-2 max-w-measure text-sm text-muted">
            {t(
              'بهتری در برابر «فقط قدرت تیم». تنظیم خوب در بیشتر نیمه‌سال‌ها بالای صفر است، نه فقط در یکی.',
              'The gain over strength alone. A good setting is above zero in most of them, not in one.',
            )}
          </p>
          <GainRows
            caption={t('بهتری در هر نیمه‌سال', 'The gain in each half-year')}
            rows={run.by_period.map((part) => ({
              ...part,
              key: part.period,
              name: periodWords(part.period, t),
            }))}
          />
        </Card>
        <Card title={t('در هر لیگ', 'In each league')}>
          <p className="mb-2 max-w-measure text-sm text-muted">
            {t(
              'فقط عدد: هیچ لیگی به‌تنهایی برای یک جواب کافی نیست، و بالا بودن یک لیگ در این فهرست بیشترش شانس است.',
              'Figures alone: no single league is enough for an answer, and one that stands high here is mostly luck.',
            )}
          </p>
          <details>
            <summary className="list-item cursor-pointer py-3 text-sm font-bold text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
              {t(
                `${t.n(run.by_competition.filter((part) => part.gain > 0).length)} لیگ از ${t.n(run.by_competition.length)} بالای صفر؛ همه را ببینید`,
                `${t.n(run.by_competition.filter((part) => part.gain > 0).length)} of ${t.n(run.by_competition.length)} above zero; see them all`,
              )}
            </summary>
            <GainRows
              caption={t('بهتری در هر لیگ', 'The gain in each league')}
              rows={[...run.by_competition]
                .sort((a, b) => b.gain - a.gain)
                .map((part) => ({
                  ...part,
                  key: part.competition,
                  name: <LeagueName league={leagues.get(part.competition)} />,
                }))}
            />
          </details>
        </Card>
      </div>
    </div>
  );
}

/** A league's own name with its country under it: three are called "Super League". */
export function LeagueName({
  league,
}: {
  league: PracticeEdition['competitions'][number] | undefined;
}) {
  const t = useT();
  return (
    <span className="flex min-w-0 flex-col items-start">
      {league === undefined ? (
        // Of an older version of the data, which this one does not have.
        <span>{t('لیگی که در داده‌ی تازه نیست', 'A league the newest data has not')}</span>
      ) : (
        <bdi dir="ltr">{league.name}</bdi>
      )}
      {league !== undefined && league.country !== null && (
        <bdi dir="ltr" className="text-xs text-muted">
          {league.country}
        </bdi>
      )}
    </span>
  );
}

/** Strength is what every other kind is learned beside, so its dial never reaches zero. */
export const isStrength = (key: string): boolean => key === PRACTICE_STRENGTH;
