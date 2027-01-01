import type {
  PracticeDials,
  PracticeEdition,
  PracticeRun,
  PracticeRunRequest,
} from '@fmip/contracts';
import {
  PRACTICE_DIAL_MAX,
  PRACTICE_DIAL_STEP,
  PRACTICE_STRENGTH,
  PRACTICE_STRENGTH_MIN,
} from '@fmip/contracts/console';
import type { ConsoleResult } from '@/lib/console-api';
import type { ConsoleT } from '@/lib/console-lang';
import { readyDials, refusalOf, sameDials } from './practice-words';
import { apiErrorWords } from './words';

/**
 * One press of «اجرا» (T-2504, D-662): what it asks, why it may not, and what
 * stays on the page after it. A run is kept for good and makes «better» harder
 * for both people, so nothing unread is ever asked.
 */

/** What is chosen on the page. */
export interface PracticeChoice {
  dials: PracticeDials;
  leagues: ReadonlySet<string>;
  periods: ReadonlySet<string>;
  note: string;
}

export interface PracticeAsked {
  run: PracticeRun | null;
  /** The same question had been asked: nothing was counted. */
  known: boolean;
  error: string | null;
}

/**
 * The nearest step a typed dial may stand on, or the dial as it was when what
 * is typed is no number. Its digits may be Persian or Arabic, with a percent.
 */
export function dialOf(typed: string, family: string, now: number): number {
  const latin = typed
    .replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 15))
    // «1,000» is a thousand, and «12,5» twelve and a half.
    .replace(/[,،٬](?=\d{3}$)/g, '')
    .replace(/[٫,،]/g, '.')
    .replace(/[\s%٪]/g, '');
  if (!/^[-−]?\d+(\.\d*)?$/.test(latin)) return now;
  const least = family === PRACTICE_STRENGTH ? PRACTICE_STRENGTH_MIN : 0;
  const near =
    Math.round(Number(latin.replace('−', '-')) / PRACTICE_DIAL_STEP) * PRACTICE_DIAL_STEP;
  return Math.min(PRACTICE_DIAL_MAX, Math.max(least, near));
}

const isWhole = ({ leagues, periods }: PracticeChoice, edition: PracticeEdition): boolean =>
  leagues.size === edition.competitions.length && periods.size === edition.periods.length;

/** The matches a choice is over, from the edition's own counts. */
export const matchesOf = (
  { leagues, periods }: PracticeChoice,
  { competitions, periods: halves, counts }: PracticeEdition,
): number =>
  competitions.reduce(
    (sum, league, i) =>
      leagues.has(league.id)
        ? sum + halves.reduce((n, half, j) => n + (periods.has(half) ? counts[i]![j]! : 0), 0)
        : sum,
    0,
  );

/** What a press asks: all of them is said as none named, and an empty note as none. */
export function requestOf(choice: PracticeChoice, edition: PracticeEdition): PracticeRunRequest {
  const { dials, leagues, periods, note } = choice;
  return {
    dials,
    competitions: leagues.size === edition.competitions.length ? null : [...leagues],
    periods: periods.size === edition.periods.length ? null : [...periods],
    note: note.trim() === '' ? null : note,
  };
}

/** Why there is nothing to run, or null. Two settings are lines of comparison on the page already. */
export function whyNot(
  choice: PracticeChoice,
  edition: PracticeEdition,
  t: ConsoleT,
): string | null {
  if (matchesOf(choice, edition) === 0)
    return t(
      'دست‌کم یک لیگ و یک نیمه‌سال را انتخاب کنید.',
      'Choose at least one league and one half-year.',
    );
  if (!isWhole(choice, edition)) return null;
  const keys = Object.keys(choice.dials);
  if (sameDials(choice.dials, readyDials('machine', keys)))
    return t(
      'این تنظیم ماشین است و خودش خط مقایسه است. یک درجه را عوض کنید تا اجرا شود.',
      'This is the machine’s setting, a line of comparison itself. Change a dial to run.',
    );
  if (sameDials(choice.dials, readyDials('strength', keys)))
    return t(
      'این «فقط قدرت تیم» است و خودش خط مقایسه است. یک درجه را بالا ببرید تا اجرا شود.',
      'This is strength alone, a line of comparison itself. Raise a dial to run.',
    );
  return null;
}

/** Whether an answer on the page is of what is chosen now. */
export function isOf(run: PracticeRun, choice: PracticeChoice, edition: PracticeEdition): boolean {
  const same = (on: ReadonlySet<string>, of: readonly string[] | null, all: number): boolean =>
    of === null ? on.size === all : on.size === of.length && of.every((one) => on.has(one));
  return (
    sameDials(choice.dials, run.dials) &&
    same(choice.leagues, run.competitions, edition.competitions.length) &&
    same(choice.periods, run.periods, edition.periods.length)
  );
}

/** When nothing came back nobody knows whether it was counted, and asking again is free. */
export const noAnswer = (t: ConsoleT): PracticeAsked => ({
  run: null,
  known: false,
  error: t(
    'جوابی نرسید و معلوم نیست این اجرا شمرده شده باشد. درجه‌ها سر جایشان است؛ دوباره «اجرا» را بزنید: اگر شمرده شده باشد، همان جواب می‌آید و دوباره شمرده نمی‌شود.',
    'No answer came, so this run may have been counted. Your dials are as you left them; press Run again: if it was, the same answer comes and it is not counted twice.',
  ),
});

/** What the API said to a press, in words. */
export function askedOf(result: ConsoleResult<PracticeRun>, t: ConsoleT): PracticeAsked {
  if (result.ok) return { run: result.data, known: result.status === 200, error: null };
  if (result.status === 0 || result.status >= 500) return noAnswer(t);
  const message = Object.values(result.error?.fields ?? {})[0] ?? result.error?.message;
  const fallback = t(
    'اجرا نشد و شمرده هم نشد. درجه‌ها سر جایشان است؛ کمی بعد دوباره امتحان کنید.',
    'It did not run and was not counted. Your dials are as you left them; try again shortly.',
  );
  return {
    run: null,
    known: false,
    error: refusalOf(message, t) ?? apiErrorWords(message, fallback, t),
  };
}

/** A refusal leaves the last answer where it was. */
export const afterPress = (before: PracticeAsked | null, next: PracticeAsked): PracticeAsked =>
  next.run === null ? { ...next, run: before?.run ?? null, known: before?.known ?? false } : next;
