import type {
  PracticeAnswer,
  PracticeComparison,
  PracticeDials,
  PracticeLine,
  PracticeRun,
} from '@fmip/contracts';
import {
  PRACTICE_DIAL_FULL,
  PRACTICE_GAIN_MIN,
  PRACTICE_MATCHES_MIN,
  PRACTICE_STRENGTH,
  PRACTICE_WEEKS_MIN,
} from '@fmip/contracts/console';
import type { EditionTable, Pair, Sums } from './edition-bytes';
import { barAt } from './bar';

/**
 * The arithmetic of a run (T-2501, D-662), from an edition alone. The kinds of
 * data that are on are fitted together for each half-year, from sums of the
 * matches before it; a dial then turns what was learned for its kind. The
 * Python of `fmip_model/practice/fit.py` and `judge.py` is the same arithmetic,
 * and the tests hold the two together.
 */

/**
 * Under this many matches with a price, the prices' loss is not told: on one
 * or two of them it would give a price away (D-303).
 */
export const PRICED_MATCHES_MIN = 300;
/** What a weight pays: this times its square. Strength and the constant are free. */
const PENALTY = 1000;
/** A gain of one point is 0.001 of log loss a match. */
export const POINTS = 1000;
/** The version of this file's sums and interval; it is part of a run's identity. */
export const RUN_METHOD = 'practice-run@1';

/** Log loss of what came: 0 home, 1 draw, 2 away. */
export function lossOf(home: number, away: number, outcome: number): number {
  const top = Math.max(home, 0, away);
  const all = top + Math.log(Math.exp(home - top) + Math.exp(-top) + Math.exp(away - top));
  return all - (outcome === 0 ? home : outcome === 2 ? away : 0);
}

/** One side's weights, a number each in the order of the columns asked for, and its constant. */
export interface Weights {
  home: Float64Array;
  away: Float64Array;
  constant: readonly [home: number, away: number];
}

/**
 * The weights of these numbers fitted together, in one step from strength
 * alone: the first is strength, and the others are what they add to it.
 * That step is the page's fit, and not an approach to another one.
 */
export function refit({ start, first, second }: Sums, numbers: readonly number[]): Weights {
  if (numbers[0] !== 0) throw new Error('strength is always in the fit');
  const wide = start.length;
  const side = wide / 2;
  const chosen = [0, side].flatMap((from) => [
    ...numbers.map((number) => from + number),
    from + side - 1,
  ]);
  const size = chosen.length;
  const half = size / 2;
  const matrix = new Float64Array(size * size);
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j < size; j += 1)
      matrix[i * size + j] = second[chosen[i]! * wide + chosen[j]!]!;
    const place = i % half;
    if (place !== 0 && place !== half - 1) matrix[i * size + i]! += 2 * PENALTY;
  }
  const step = solved(
    matrix,
    Float64Array.from(chosen, (one) => first[one]!),
  );
  const weights = step.map((one, i) => start[chosen[i]!]! - one);
  return {
    home: weights.slice(0, half - 1),
    away: weights.slice(half, size - 1),
    constant: [weights[half - 1]!, weights[size - 1]!],
  };
}

/** `matrix · x = right`, by Cholesky: a fit whose sums are not those of a loss is refused. */
function solved(matrix: Float64Array, right: Float64Array): Float64Array {
  const size = right.length;
  const lower = new Float64Array(size * size);
  for (let i = 0; i < size; i += 1)
    for (let j = 0; j <= i; j += 1) {
      let rest = matrix[i * size + j]!;
      for (let k = 0; k < j; k += 1) rest -= lower[i * size + k]! * lower[j * size + k]!;
      if (i === j) {
        if (!(rest > 0)) throw new Error("the edition's sums cannot be solved");
        lower[i * size + i] = Math.sqrt(rest);
      } else lower[i * size + j] = rest / lower[j * size + j]!;
    }
  const x = Float64Array.from(right);
  for (let i = 0; i < size; i += 1) {
    for (let k = 0; k < i; k += 1) x[i]! -= lower[i * size + k]! * x[k]!;
    x[i]! /= lower[i * size + i]!;
  }
  for (let i = size - 1; i >= 0; i -= 1) {
    for (let k = i + 1; k < size; k += 1) x[i]! -= lower[k * size + i]! * x[k]!;
    x[i]! /= lower[i * size + i]!;
  }
  return x;
}

/** What the dials make of every match: log-odds, and each kind of data's pull to home. */
export interface Said {
  home: Float64Array;
  away: Float64Array;
  /** By kind of data that is on: its effect on home less that on away, with its dial. */
  pulls: ReadonlyMap<string, Float64Array>;
}

/** The kinds of data that are on, and the places of their numbers in the edition's order. */
function turnedOn(
  table: Pick<EditionTable, 'families'>,
  dials: PracticeDials,
): {
  on: { key: string; dial: number; numbers: readonly Float32Array[]; from: number }[];
  chosen: number[];
} {
  const on: ReturnType<typeof turnedOn>['on'] = [];
  const chosen: number[] = [];
  let place = 0;
  for (const [key, numbers] of table.families) {
    const dial = dials[key] ?? 0;
    if (dial > 0) {
      on.push({ key, dial: dial / 100, numbers, from: chosen.length });
      chosen.push(...numbers.map((_, n) => place + n));
    }
    place += numbers.length;
  }
  for (const key of Object.keys(dials))
    if (!table.families.has(key)) throw new Error(`no kind of data ${key}`);
  return { on, chosen };
}

/** A match to come: the league's usual rates, and its numbers in the edition's order, scaled. */
export interface Coming {
  base: readonly [home: number, away: number];
  numbers: readonly (number | null)[];
}

/** The three chances of a match to come. */
export interface Chances {
  home: number;
  draw: number;
  away: number;
}

/**
 * What the dials say of matches to come, by the edition's last fit: the one
 * learned from all of its matches. It is worked out once and never again, so a
 * frozen setting says of a match what it would have said on its first day.
 */
export function forecaster(
  table: Pick<EditionTable, 'families' | 'sums'>,
  dials: PracticeDials,
): (match: Coming) => Chances {
  const { on, chosen } = turnedOn(table, dials);
  const fit = refit(table.sums.at(-1)!, chosen);
  const all = [...table.families.values()].reduce((sum, numbers) => sum + numbers.length, 0);
  const dialOf = on.flatMap(({ dial, numbers }) => numbers.map(() => dial));
  return ({ base, numbers }) => {
    if (numbers.length !== all)
      throw new Error(`a match to come has ${numbers.length} numbers, and its edition ${all}`);
    let [home, away] = [base[0] + fit.constant[0], base[1] + fit.constant[1]];
    chosen.forEach((place, n) => {
      // What is missing adds nothing.
      const value = (numbers[place] ?? 0) * dialOf[n]!;
      home += value * fit.home[n]!;
      away += value * fit.away[n]!;
    });
    return {
      home: Math.exp(-lossOf(home, away, 0)),
      draw: Math.exp(-lossOf(home, away, 1)),
      away: Math.exp(-lossOf(home, away, 2)),
    };
  };
}

/** Every match under the dials. A kind of data at 0 is not in the fit at all. */
export function dialled(table: EditionTable, dials: PracticeDials): Said {
  const { on, chosen } = turnedOn(table, dials);
  const fits = table.sums.slice(0, -1).map((sums) => refit(sums, chosen));
  const home = Float64Array.from(table.base[0]);
  const away = Float64Array.from(table.base[1]);
  for (let i = 0; i < table.matches; i += 1) {
    const { constant } = fits[table.period[i]!]!;
    home[i]! += constant[0];
    away[i]! += constant[1];
  }
  const pulls = new Map<string, Float64Array>();
  for (const { key, dial, numbers, from } of on) {
    const pull = new Float64Array(table.matches);
    numbers.forEach((values, n) => {
      for (let i = 0; i < table.matches; i += 1) {
        const value = values[i]! * dial;
        // What is missing adds nothing.
        if (Number.isNaN(value)) continue;
        const fit = fits[table.period[i]!]!;
        const [h, a] = [value * fit.home[from + n]!, value * fit.away[from + n]!];
        home[i]! += h;
        away[i]! += a;
        pull[i]! += h - a;
      }
    });
    pulls.set(key, pull);
  }
  return { home, away, pulls };
}

/** The loss of each match under a line of log-odds; NaN where the line has none. */
export function lossesOf(
  table: EditionTable,
  [home, away]: Pair | readonly [Float64Array, Float64Array],
): Float64Array {
  const losses = new Float64Array(table.matches);
  for (let i = 0; i < table.matches; i += 1)
    losses[i] = lossOf(home[i]!, away[i]!, table.outcome[i]!);
  return losses;
}

export interface Gain {
  matches: number;
  /** The blocks its error is between: weeks, but for a verdict's days. */
  weeks: number;
  /** Points a match by which one line is better than the other. */
  gain: number;
  /** Its standard error, with each week's matches as one block. */
  spread: number;
}

/** Thursday to Wednesday UTC: 1 January 1970 was a Thursday. */
const weekOf = (day: number): number => Math.floor(day / 7);

/**
 * How much better `own` is than `other` on the chosen matches that both have.
 * Matches of one week share their teams' news and one fit, so the error is
 * taken between weeks, Thursday to Wednesday UTC, and not between matches. A
 * verdict has too few weeks for that, and takes it between days.
 */
export function gainOf(
  own: Float64Array,
  other: Float64Array,
  day: Int32Array,
  chosen: (match: number) => boolean,
  blockOf: (day: number) => number = weekOf,
): Gain {
  const blocks = new Map<number, { sum: number; matches: number }>();
  let sum = 0;
  let matches = 0;
  for (let i = 0; i < own.length; i += 1) {
    if (!chosen(i)) continue;
    const points = (other[i]! - own[i]!) * POINTS;
    if (Number.isNaN(points)) continue;
    const week = blockOf(day[i]!);
    const block = blocks.get(week) ?? { sum: 0, matches: 0 };
    block.sum += points;
    block.matches += 1;
    blocks.set(week, block);
    sum += points;
    matches += 1;
  }
  const weeks = blocks.size;
  const gain = matches === 0 ? 0 : sum / matches;
  let squares = 0;
  for (const block of blocks.values()) squares += (block.sum - block.matches * gain) ** 2;
  // One week alone has no spread between weeks, and no answer either.
  const spread = weeks < 2 ? 0 : Math.sqrt((squares * weeks) / (weeks - 1)) / matches;
  return { matches, weeks, gain, spread };
}

/** The word its own numbers allow; the database's own check is the same rule. */
export function answerOf({ matches, weeks, gain, spread }: Gain, bar: number): PracticeAnswer {
  if (matches < PRACTICE_MATCHES_MIN || weeks < PRACTICE_WEEKS_MIN) return 'too_few';
  if (gain - bar * spread > 0 && gain >= PRACTICE_GAIN_MIN) return 'better';
  if (gain + bar * spread < 0 && gain <= -PRACTICE_GAIN_MIN) return 'worse';
  return 'no_difference';
}

export const comparisonOf = (
  against: PracticeComparison['against'],
  gain: Gain,
  bar: number,
): PracticeComparison => ({
  against,
  gain: gain.gain,
  low: gain.gain - bar * gain.spread,
  high: gain.gain + bar * gain.spread,
  answer: answerOf(gain, bar),
});

/** How many standard errors this run's gain must clear at its number. */
export const barOf = (number: number, { weeks }: Gain): number => barAt(number, weeks);

/** What a run asks: the dials, and which leagues and half-years by their places. */
export interface Question {
  dials: PracticeDials;
  /** Places in the edition's lists; null is all of them. */
  competitions: ReadonlySet<number> | null;
  periods: ReadonlySet<number> | null;
}

export interface Outcome {
  /** Against strength alone: what is counted, held to the bar and told first. */
  strength: Gain;
  machine: Gain;
  lines: PracticeLine[];
  families: PracticeRun['families'];
  confidence: number | null;
  by_period: { place: number; gain: number; matches: number }[];
  by_competition: { place: number; gain: number; matches: number }[];
}

/** The loss of each match under the lines every run is set beside; they never change. */
export interface Lines {
  usual_rates: Float64Array;
  strength: Float64Array;
  machine: Float64Array;
  prices: Float64Array | null;
  site_method: Float64Array | null;
}

export function linesOf(table: EditionTable): Lines {
  const under = (dials: PracticeDials): Float64Array => {
    const { home, away } = dialled(table, dials);
    return lossesOf(table, [home, away]);
  };
  return {
    usual_rates: lossesOf(table, table.base),
    strength: under({ [PRACTICE_STRENGTH]: PRACTICE_DIAL_FULL }),
    machine: under(
      Object.fromEntries([...table.families.keys()].map((key) => [key, PRACTICE_DIAL_FULL])),
    ),
    prices: table.prices === null ? null : lossesOf(table, table.prices),
    site_method: table.site === null ? null : lossesOf(table, table.site),
  };
}

const chosenBy =
  (table: EditionTable, { competitions, periods }: Omit<Question, 'dials'>) =>
  (i: number): boolean =>
    (competitions === null || competitions.has(table.competition[i]!)) &&
    (periods === null || periods.has(table.period[i]!));

/** The weeks a choice has matches in, known before any of its sums. */
export function weeksIn(table: EditionTable, question: Omit<Question, 'dials'>): number {
  const chosen = chosenBy(table, question);
  const weeks = new Set<number>();
  for (let i = 0; i < table.matches; i += 1) if (chosen(i)) weeks.add(weekOf(table.day[i]!));
  return weeks.size;
}

/** Everything a run shows, from the edition alone: the same twice. */
export function outcomeOf(table: EditionTable, lines: Lines, question: Question): Outcome {
  const { dials } = question;
  const chosen = chosenBy(table, question);
  const said = dialled(table, dials);
  const own = lossesOf(table, [said.home, said.away]);
  const strength = gainOf(own, lines.strength, table.day, chosen);

  const parts = (places: Uint8Array) =>
    [...new Set(places)]
      .sort((a, b) => a - b)
      .map((place) => {
        const part = gainOf(
          own,
          lines.strength,
          table.day,
          (i) => places[i] === place && chosen(i),
        );
        return { place, gain: part.gain, matches: part.matches };
      })
      .filter((part) => part.matches > 0);

  return {
    strength,
    machine: gainOf(own, lines.machine, table.day, chosen),
    lines: (Object.keys(lines) as (keyof Lines)[]).map((name) =>
      besides(name, lines[name], own, chosen, strength.matches),
    ),
    families: influencesOf(table, said, chosen),
    confidence: confidenceOf(table, said, chosen),
    by_period: parts(table.period),
    by_competition: parts(table.competition),
  };
}

/** A line on the matches it has, and the run's own figure on just those. */
function besides(
  line: keyof Lines,
  losses: Float64Array | null,
  own: Float64Array,
  chosen: (match: number) => boolean,
  all: number,
): PracticeLine {
  let [theirs, ours, matches] = [0, 0, 0];
  for (let i = 0; losses !== null && i < losses.length; i += 1) {
    if (!chosen(i) || Number.isNaN(losses[i]!)) continue;
    theirs += losses[i]!;
    ours += own[i]!;
    matches += 1;
  }
  if (matches < (line === 'prices' ? PRICED_MATCHES_MIN : 1))
    return { line, coverage: 'not_supplied', matches, loss: null, own_loss: null };
  return {
    line,
    coverage: matches === all ? 'available' : 'limited',
    matches,
    loss: theirs / matches,
    own_loss: ours / matches,
  };
}

/**
 * How much each kind of data moved the forecasts, as a share of all of them:
 * the mean of its pull to one side or the other. And the matches that had none
 * of its numbers, whatever its dial.
 */
function influencesOf(
  table: EditionTable,
  { pulls }: Said,
  chosen: (match: number) => boolean,
): PracticeRun['families'] {
  const moved = [...table.families].map(([key, numbers]) => {
    const pull = pulls.get(key);
    let sum = 0;
    let missing = 0;
    for (let i = 0; i < table.matches; i += 1) {
      if (!chosen(i)) continue;
      if (numbers.every((values) => Number.isNaN(values[i]!))) missing += 1;
      if (pull !== undefined) sum += Math.abs(pull[i]!);
    }
    return { key, sum, missing };
  });
  const all = moved.reduce((total, one) => total + one.sum, 0);
  return moved.map(({ key, sum, missing }) => ({
    key,
    influence: all === 0 ? 0 : sum / all,
    missing,
  }));
}

/**
 * The factor on everything said beyond the league's usual rates that would
 * have scored best on these matches: under 1, the forecasts were too sure of
 * themselves. It is shown and never used. Null when nothing was said.
 */
function confidenceOf(
  table: EditionTable,
  { home, away }: Said,
  chosen: (match: number) => boolean,
): number | null {
  let factor = 1;
  for (let step = 0; step < 50; step += 1) {
    let [first, second] = [0, 0];
    for (let i = 0; i < table.matches; i += 1) {
      if (!chosen(i)) continue;
      const [baseHome, baseAway] = [table.base[0][i]!, table.base[1][i]!];
      const [toHome, toAway] = [home[i]! - baseHome, away[i]! - baseAway];
      const [h, a] = [baseHome + factor * toHome, baseAway + factor * toAway];
      const top = Math.max(h, 0, a);
      const [eh, ed, ea] = [Math.exp(h - top), Math.exp(-top), Math.exp(a - top)];
      const all = eh + ed + ea;
      const mean = (eh * toHome + ea * toAway) / all;
      first += mean - (table.outcome[i] === 0 ? toHome : table.outcome[i] === 2 ? toAway : 0);
      second += (eh * toHome ** 2 + ea * toAway ** 2) / all - mean ** 2;
    }
    if (!(second > 1e-9)) return null;
    // A handful of matches can be fitted without end; no figure is better than that one.
    const next = factor - Math.max(-1, Math.min(1, first / second));
    if (Math.abs(next) > 10) return null;
    if (Math.abs(next - factor) < 1e-9) return next;
    factor = next;
  }
  return null;
}
