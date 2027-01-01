'use client';

import { type ReactNode, useEffect, useId, useRef, useState, useTransition } from 'react';
import type {
  PracticeDials,
  PracticeEdition,
  PracticeFamily,
  PracticeResponse,
} from '@fmip/contracts';
import {
  PRACTICE_DIAL_MAX,
  PRACTICE_DIAL_STEP,
  PRACTICE_GAIN_MIN,
  PRACTICE_MATCHES_MIN,
  PRACTICE_NOTE_MAX,
  PRACTICE_STRENGTH_MIN,
  PRACTICE_WEEKS_MIN,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { type PracticeAsked, runPractice } from '@/lib/console-practice-actions';
import { FIELD, PRIMARY, SECONDARY } from './form-styles';
import {
  LeagueName,
  PracticeAnswerBlock,
  PracticeDetails,
  PracticeLines,
  isStrength,
} from './practice-result';
import {
  FAMILY_WORDS,
  GROUP_WORDS,
  PRACTICE_GROUPS,
  READY,
  barWords,
  familyName,
  matchesWords,
  periodWords,
  readyDials,
  sameDials,
} from './practice-words';
import { Card } from './ui';

/**
 * The practice page's table of dials and the one press that counts (T-2504,
 * D-662). Nothing is asked of the API while a dial moves; «اجرا» is a button
 * of its own and not a form's, so a key pressed in a number never runs, since
 * every run makes the word «better» harder for both people.
 */

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const SUMMARY = `inline-flex min-h-touch cursor-pointer items-center text-sm font-bold text-accent ${FOCUS}`;

/** The nearest step a dial may stand on; its digits may be Persian. */
export function dialOf(value: string, family: string): number {
  const least = isStrength(family) ? PRACTICE_STRENGTH_MIN : 0;
  const latin = value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
  const near = Math.round(Number(latin) / PRACTICE_DIAL_STEP) * PRACTICE_DIAL_STEP;
  return Number.isFinite(near) ? Math.min(PRACTICE_DIAL_MAX, Math.max(least, near)) : least;
}

function Dial({
  family,
  value,
  set,
}: {
  family: PracticeFamily;
  value: number;
  set: (value: number) => void;
}) {
  const t = useT();
  const id = useId();
  // What is being typed, until the field is left: "1" on the way to "150" is not a dial of its own.
  const [typed, setTyped] = useState<string | null>(null);
  const name = familyName(family.key, t);
  const words = FAMILY_WORDS[family.key];
  const settle = () => {
    if (typed !== null) set(dialOf(typed, family.key));
    setTyped(null);
  };
  return (
    <li className="border-t border-default py-2 first:border-t-0">
      <div className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-x-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_4.5rem]">
        <label htmlFor={`${id}-range`} className="min-w-0 text-sm font-bold text-fg">
          {name}
        </label>
        <input
          id={`${id}-range`}
          type="range"
          // One scale for every dial: strength's own stops at its least.
          min={0}
          max={PRACTICE_DIAL_MAX}
          step={PRACTICE_DIAL_STEP}
          value={value}
          aria-describedby={`${id}-says`}
          onChange={(event) => set(dialOf(event.target.value, family.key))}
          className={`order-last col-span-2 h-11 w-full cursor-pointer accent-brand sm:order-none sm:col-span-1 ${FOCUS}`}
        />
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={typed ?? t.n(value)}
          aria-label={t(`درجه‌ی ${name}`, `${name}, dial`)}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={settle}
          onKeyDown={(event) => {
            const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
            if (event.key === 'Enter') settle();
            if (step === undefined) return;
            event.preventDefault();
            set(dialOf(String(value + step * PRACTICE_DIAL_STEP), family.key));
            setTyped(null);
          }}
          className={`${FIELD} min-h-touch text-center tabular-nums`}
        />
      </div>
      <p id={`${id}-says`} className="max-w-measure text-xs text-muted">
        {words !== undefined && `${t(words.says)} `}
        <span className="whitespace-nowrap">
          {t(
            `در ${t.percent(Math.round(family.covered * 100))} بازی‌ها هست.`,
            `Known for ${t.percent(Math.round(family.covered * 100))} of matches.`,
          )}
        </span>
        {isStrength(family.key) &&
          ` ${t(
            `پایه‌ی همه‌ی تنظیم‌هاست، پس از ${t.n(PRACTICE_STRENGTH_MIN)} پایین‌تر نمی‌آید.`,
            `Every setting is built on it, so it does not go under ${t.n(PRACTICE_STRENGTH_MIN)}.`,
          )}`}
        {family.warning === 'late_value' && (
          <span className="text-warning">
            {' '}
            {t(
              'عددش تا چند هفته بعد از بازی هنوز عوض می‌شود.',
              'Its figures still change for weeks after a match.',
            )}
          </span>
        )}
      </p>
    </li>
  );
}

function Dials({
  families,
  dials,
  set,
}: {
  families: PracticeFamily[];
  dials: PracticeDials;
  set: (key: string, value: number) => void;
}) {
  const t = useT();
  return PRACTICE_GROUPS.map((group) => {
    const these = families.filter((one) => (FAMILY_WORDS[one.key]?.group ?? 'results') === group);
    if (these.length === 0) return null;
    return (
      <section key={group} className="mt-3 first:mt-0">
        <h3 className="text-xs font-bold text-muted">{t(GROUP_WORDS[group])}</h3>
        <ul>
          {these.map((family) => (
            <Dial
              key={family.key}
              family={family}
              value={dials[family.key] ?? 0}
              set={(value) => set(family.key, value)}
            />
          ))}
        </ul>
      </section>
    );
  });
}

/** A list of boxes where all are on until one is taken off. */
function Choice({
  legend,
  all,
  chosen,
  set,
  columns,
}: {
  legend: string;
  all: { key: string; words: ReactNode }[];
  chosen: ReadonlySet<string>;
  set: (chosen: Set<string>) => void;
  columns: string;
}) {
  const t = useT();
  const every = chosen.size === all.length;
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{legend}</legend>
      <button
        type="button"
        onClick={() => set(every ? new Set() : new Set(all.map((one) => one.key)))}
        className={`min-h-touch text-sm text-accent underline underline-offset-4 ${FOCUS}`}
      >
        {every ? t('هیچ‌کدام', 'None') : t('همه', 'All')}
      </button>
      <div className={`grid gap-x-3 ${columns}`}>
        {all.map(({ key, words }) => (
          <label key={key} className="flex min-h-touch items-center gap-2 text-sm text-fg">
            <input
              type="checkbox"
              checked={chosen.has(key)}
              onChange={(event) => {
                const next = new Set(chosen);
                if (event.target.checked) next.add(key);
                else next.delete(key);
                set(next);
              }}
              className={`size-5 shrink-0 accent-brand ${FOCUS}`}
            />
            <span className="min-w-0">{words}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function PracticeDesk({
  edition,
  page,
  opened,
}: {
  edition: PracticeEdition;
  page: PracticeResponse;
  /** The dials to open with: a run's of the list, or the machine's. */
  opened?: PracticeDials;
}) {
  const t = useT();
  const keys = edition.families.map((family) => family.key);
  const [dials, setDials] = useState<PracticeDials>(() => opened ?? readyDials('machine', keys));
  const [leagues, setLeagues] = useState(() => new Set(edition.competitions.map((one) => one.id)));
  const [periods, setPeriods] = useState(() => new Set(edition.periods));
  const [note, setNote] = useState('');
  const [asked, setAsked] = useState<PracticeAsked | null>(null);
  const [pending, start] = useTransition();
  const answer = useRef<HTMLDivElement>(null);

  // The answer is under the button on a phone: it comes into view, and a
  // screen reader is taken to it.
  useEffect(() => {
    if (asked?.run != null) answer.current?.focus();
  }, [asked]);

  const open = edition.families.filter((one) => FAMILY_WORDS[one.key]?.spoke === true);
  const folded = edition.families.filter((one) => FAMILY_WORDS[one.key]?.spoke !== true);
  const set = (key: string, value: number) => setDials((now) => ({ ...now, [key]: value }));

  const whole =
    leagues.size === edition.competitions.length && periods.size === edition.periods.length;
  const matches = edition.competitions.reduce(
    (sum, league, i) =>
      leagues.has(league.id)
        ? sum +
          edition.periods.reduce(
            (n, period, j) => n + (periods.has(period) ? edition.counts[i]![j]! : 0),
            0,
          )
        : sum,
    0,
  );
  const few = matches < PRACTICE_MATCHES_MIN || periods.size < 2;
  // The two lines of comparison are on the page already, and are never runs.
  const line = ['strength', 'machine'].find((key) => sameDials(dials, readyDials(key, keys)));
  const why =
    matches === 0
      ? t(
          'دست‌کم یک لیگ و یک نیمه‌سال را انتخاب کنید.',
          'Choose at least one league and one half-year.',
        )
      : whole && line !== undefined
        ? line === 'machine'
          ? t(
              'این تنظیم ماشین است و خودش خط مقایسه است. یک درجه را عوض کنید تا اجرا شود.',
              'This is the machine’s setting, a line of comparison itself. Change a dial to run.',
            )
          : t(
              'این «فقط قدرت تیم» است و خودش خط مقایسه است. یک درجه را بالا ببرید تا اجرا شود.',
              'This is strength alone, a line of comparison itself. Raise a dial to run.',
            )
        : null;

  const press = () => {
    start(async () => {
      const next = await runPractice({
        dials,
        competitions: leagues.size === edition.competitions.length ? null : [...leagues],
        periods: periods.size === edition.periods.length ? null : [...periods],
        note: note.trim() === '' ? null : note,
      });
      // A refusal leaves the last answer where it was.
      setAsked((before) =>
        next.run === null
          ? { ...next, run: before?.run ?? null, known: before?.known ?? false }
          : next,
      );
      if (next.run !== null) setNote('');
    });
  };

  const number = page.count + 1;
  const bar = page.next_bar;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <Card title={t('درجه‌ها', 'The dials')}>
          <p className="max-w-measure text-sm text-muted">
            {t(
              '۱۰۰ یعنی همان اندازه‌ای که ماشین یاد گرفته، کنار داده‌های دیگری که روشن‌اند و اضافه بر آنچه قدرت تیم می‌گوید. صفر یعنی این داده کنار برود. ۱۵۰ یعنی شما بیشتر از ماشین باورش دارید.',
              'A hundred is as much as the machine learned, beside the other data that is on and on top of what team strength says. Zero leaves it out. 150 is believing it more than the machine does.',
            )}
          </p>
          <div
            className="my-3 flex flex-wrap gap-2"
            role="group"
            aria-label={t('تنظیم‌های آماده', 'Ready settings')}
          >
            {READY.map((ready) => (
              <button
                key={ready.key}
                type="button"
                aria-pressed={sameDials(dials, readyDials(ready.key, keys))}
                onClick={() => setDials(readyDials(ready.key, keys))}
                className={`${SECONDARY} aria-pressed:border-brand aria-pressed:bg-selected`}
              >
                {t(ready.words)}
              </button>
            ))}
          </div>
          <Dials families={open} dials={dials} set={set} />
          {folded.length > 0 && (
            <details className="mt-3 border-t border-default pt-1">
              <summary className={SUMMARY}>
                {t(
                  `${t.n(folded.length)} داده‌ی دیگر، که کنار قدرت تیم چیز روشنی اضافه نکردند`,
                  `${t.n(folded.length)} more, which added nothing clear beside team strength`,
                )}
              </summary>
              <p className="max-w-measure text-sm text-muted">
                {t(
                  'درجه‌شان حالا همان است که در تنظیم آماده هست؛ اگر به یکی اعتماد ندارید صفر بگذارید.',
                  'They stand where the ready setting put them; put zero on any you do not trust.',
                )}
              </p>
              <Dials families={folded} dials={dials} set={set} />
            </details>
          )}
        </Card>

        <div className="flex flex-col gap-4 xl:sticky xl:top-4">
          <Card title={t('پیش از اجرا', 'Before the run')}>
            <div className="flex flex-col gap-2">
              <details>
                <summary className={SUMMARY}>
                  {leagues.size === edition.competitions.length
                    ? t(
                        `لیگ‌ها: همه‌ی ${t.n(leagues.size)} لیگ`,
                        `Leagues: all ${t.n(leagues.size)}`,
                      )
                    : t(
                        `لیگ‌ها: ${t.n(leagues.size)} از ${t.n(edition.competitions.length)}`,
                        `Leagues: ${t.n(leagues.size)} of ${t.n(edition.competitions.length)}`,
                      )}
                </summary>
                <Choice
                  legend={t('کدام لیگ‌ها', 'Which leagues')}
                  all={edition.competitions.map((league) => ({
                    key: league.id,
                    words: <LeagueName league={league} id={league.id} />,
                  }))}
                  chosen={leagues}
                  set={setLeagues}
                  columns="sm:grid-cols-2"
                />
              </details>
              <details>
                <summary className={SUMMARY}>
                  {periods.size === edition.periods.length
                    ? t(
                        `زمان: همه‌ی ${t.n(periods.size)} نیمه‌سال`,
                        `Time: all ${t.n(periods.size)} half-years`,
                      )
                    : t(
                        `زمان: ${t.n(periods.size)} نیمه‌سال از ${t.n(edition.periods.length)}`,
                        `Time: ${t.n(periods.size)} of ${t.n(edition.periods.length)} half-years`,
                      )}
                </summary>
                <Choice
                  legend={t('کدام نیمه‌سال‌ها', 'Which half-years')}
                  all={edition.periods.map((period) => ({
                    key: period,
                    words: periodWords(period, t),
                  }))}
                  chosen={periods}
                  set={setPeriods}
                  columns="grid-cols-1 sm:grid-cols-2"
                />
              </details>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-xs text-muted">
                  {t('یادداشت (اختیاری)', 'A note (optional)')}
                </span>
                <input
                  type="text"
                  value={note}
                  maxLength={PRACTICE_NOTE_MAX}
                  onChange={(event) => setNote(event.target.value)}
                  className={`${FIELD} min-h-touch`}
                />
              </label>
              <p className="text-sm text-fg">
                {t(
                  <>
                    این <b>اجرای {t.n(number)}</b> خواهد بود، روی {matchesWords(matches, t)}.
                  </>,
                  <>
                    This will be <b>run {t.n(number)}</b>, over {matchesWords(matches, t)}.
                  </>,
                )}
              </p>
              {bar !== null && (
                <p className="text-xs text-muted">
                  {few
                    ? t(
                        `این انتخاب فقط عدد می‌دهد: برای جواب دست‌کم ${t.n(PRACTICE_MATCHES_MIN)} بازی در ${t.n(PRACTICE_WEEKS_MIN)} هفته لازم است. با این حال شمرده می‌شود.`,
                        `This choice gives a figure alone: an answer needs at least ${t.n(PRACTICE_MATCHES_MIN)} matches in ${t.n(PRACTICE_WEEKS_MIN)} weeks. It is counted all the same.`,
                      )
                    : t(
                        `برای گرفتن «بهتر»، بهتری باید دست‌کم ${t.n(PRACTICE_GAIN_MIN)} امتیاز و ${barWords(bar, t)} برابر خطای سنجش باشد. هر اجرای تازه، از هر دو نفرتان، این شرط را سخت‌تر می‌کند تا شانس جای جواب را نگیرد.`,
                        `For «better», the gain must be at least ${t.n(PRACTICE_GAIN_MIN)} point and ${barWords(bar, t)} times its error. Each new run by either of you makes that harder, so that luck is not taken for an answer.`,
                      )}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={pending || why !== null}
                  aria-describedby="practice-why"
                  onClick={press}
                  className={`${PRIMARY} px-8`}
                >
                  {pending ? t('در حال حساب…', 'Working…') : t('اجرا', 'Run')}
                </button>
                <p id="practice-why" role="status" className="min-w-0 flex-1 text-xs text-muted">
                  {asked?.error != null ? (
                    <span className="text-sm text-danger">{asked.error}</span>
                  ) : (
                    why
                  )}
                </p>
              </div>
            </div>
          </Card>
          <div ref={answer} tabIndex={-1} className={`scroll-mt-20 rounded-card ${FOCUS}`}>
            <Card title={t('نتیجه', 'The result')}>
              {asked?.run == null ? (
                <p className="text-sm text-muted">
                  {page.count === 0
                    ? t(
                        'هنوز هیچ اجرایی نیست. درجه‌ها را بچینید و «اجرا» را بزنید؛ جواب اینجا می‌آید و اجراهای بد هم مثل خوب‌ها می‌مانند.',
                        'No run yet. Set the dials and press Run; the answer comes here, and poor runs are kept like good ones.',
                      )
                    : t(
                        'درجه‌ها را بچینید و «اجرا» را بزنید؛ جواب اینجا می‌آید. اجراهای پیشین پایین همین صفحه‌اند.',
                        'Set the dials and press Run; the answer comes here. Earlier runs are at the foot of this page.',
                      )}
                </p>
              ) : (
                <PracticeAnswerBlock run={asked.run} known={asked.known} />
              )}
            </Card>
          </div>
        </div>
      </div>
      {asked?.run == null ? (
        <PracticeLines lines={page.lines} run={false} />
      ) : (
        <PracticeDetails run={asked.run} edition={edition} />
      )}
    </div>
  );
}
