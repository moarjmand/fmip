import { describe, expect, it } from 'vitest';
import { forecaster, gainOf } from './internal/arithmetic';
import { studentAbove } from './internal/bar';
import type { EditionTable, Sums } from './internal/edition-bytes';
import { type Counted, type Ending, judgementOf, wordOf } from './internal/verdict';

/**
 * The verdict's arithmetic (T-2510, D-662; families.md, section 6): a point is
 * 0.001 of log loss, a day's matches are one block, and z is Student's point
 * with a degree less than there are days.
 */

/** Strength and one more kind of data, a number each, with sums whose fit is known by hand. */
function tableOf(): Pick<EditionTable, 'families' | 'sums'> {
  // A side's numbers, then its constant. The fit is start less first over second's diagonal.
  const wide = 6;
  const second = new Float64Array(wide * wide);
  for (let i = 0; i < wide; i += 1) second[i * wide + i] = i % 3 === 1 ? 2000 : 4000;
  const sums: Sums = {
    start: Float64Array.from([0.5, 0, 0, -0.5, 0, 0]),
    first: Float64Array.from([0, -800, 0, 0, 800, 0]),
    second,
  };
  return {
    families: new Map([
      ['strength', [new Float32Array(0)]],
      ['shots', [new Float32Array(0)]],
    ]),
    sums: [sums],
  };
}
const table = tableOf();
const strengthAlone = forecaster(table, { strength: 100 });
const everything = forecaster(table, { strength: 100, shots: 100 });

const match = (
  day: number,
  ending: Ending,
  more: Partial<Counted> = {},
  numbers: (number | null)[] = [1, 0.5],
): Counted => {
  const coming = { base: [0.3, 0.1] as const, numbers };
  return { ...coming, day, ending, said: everything(coming), published: null, ...more };
};
/** Three days of four matches, and every ending among them. */
const played = (more: (i: number) => Partial<Counted> = () => ({})): Counted[] =>
  Array.from({ length: 12 }, (_, i) =>
    match(20_000 + Math.floor(i / 4), (i % 3) as Ending, more(i), [i / 6 - 1, i % 5 ? 0.4 : null]),
  );

describe('a verdict', () => {
  it('is the mean gain over strength alone, with a range between days at the setting’s own level', () => {
    const counted = played();
    const said = judgementOf(table, counted, 0.01);
    const points = counted.map((one) => {
      const [own, other] = [one.said, strengthAlone(one)].map((chances) =>
        Math.log([chances.home, chances.draw, chances.away][one.ending]!),
      );
      return 1000 * (own! - other!);
    });
    const gain = points.reduce((sum, one) => sum + one, 0) / 12;
    const blocks = [0, 4, 8].map((from) =>
      points.slice(from, from + 4).reduce((sum, one) => sum + one - gain, 0),
    );
    const spread = Math.sqrt((3 / 2) * blocks.reduce((sum, one) => sum + one ** 2, 0)) / 12;
    expect(said).toMatchObject({ matches: 12, days: 3 });
    // Student's two-sided 1% point with two degrees.
    expect(said.bar).toBeCloseTo(9.9248, 4);
    expect(said.strength.gain).toBeCloseTo(gain, 9);
    expect(said.strength.spread).toBeCloseTo(spread, 9);
    expect(said.strength.low).toBeCloseTo(gain - said.bar * spread, 9);
    expect(said.strength.high).toBeCloseTo(gain + said.bar * spread, 9);
    expect(said.strength.answer).toBe(wordOf(said.strength.low, said.strength.high));
  });

  it('takes its error between days, by the case worked by hand', () => {
    // Points of 1 and 3 on one day, −1 and 1 on the next: a gain of 1, and days of +2 and −2.
    const other = Float64Array.from([0.001, 0.003, -0.001, 0.001]);
    const { gain, spread, weeks, matches } = gainOf(
      new Float64Array(4),
      other,
      Int32Array.from([5, 5, 6, 6]),
      () => true,
      (day) => day,
    );
    expect([weeks, matches]).toEqual([2, 4]);
    expect(gain).toBeCloseTo(1, 12);
    expect(spread).toBeCloseTo(1, 12);
  });

  it('is held to its own level, and not to another one', () => {
    for (const level of [0.01, 0.05 / 6, 0.05 / 20])
      expect(judgementOf(table, played(), level).bar).toBeCloseTo(studentAbove(level / 2, 2), 12);
  });

  it('says nothing of a setting that is strength alone, or the machine’s own', () => {
    const counted = played();
    expect(judgementOf(table, counted, 0.01).machine).toEqual({
      gain: 0,
      spread: 0,
      low: 0,
      high: 0,
      answer: 'no_difference',
    });
    const plain = counted.map((one) => ({ ...one, said: strengthAlone(one) }));
    expect(judgementOf(table, plain, 0.01).strength).toMatchObject({
      gain: 0,
      answer: 'no_difference',
    });
  });

  it('calls a setting better or worse only where its whole range is on one side', () => {
    expect([wordOf(0.1, 9), wordOf(0, 9), wordOf(-3, 3), wordOf(-9, 0), wordOf(-9, -0.1)]).toEqual([
      'better',
      'no_difference',
      'no_difference',
      'no_difference',
      'worse',
    ]);
    const knows = (sure: number) => (i: number) => {
      const rest = (1 - sure) / 2;
      const [home, draw, away] = [0, 1, 2].map((one) => (one === i % 3 ? sure : rest));
      return { said: { home: home!, draw: draw!, away: away! } };
    };
    expect(judgementOf(table, played(knows(0.9)), 0.01).strength.answer).toBe('better');
    expect(judgementOf(table, played(knows(0.05)), 0.01).strength.answer).toBe('worse');
  });

  it('sets the site’s forecast beside it on the matches that had one, with no word', () => {
    const chances = { home: 0.5, draw: 0.3, away: 0.2 };
    const some = judgementOf(
      table,
      played((i) => ({ published: i < 3 ? chances : null })),
      0.01,
    ).lines.find((line) => line.line === 'published')!;
    expect(some).toMatchObject({ coverage: 'limited', matches: 3 });
    expect(some.loss).toBeCloseTo(-(Math.log(0.5) + Math.log(0.3) + Math.log(0.2)) / 3, 12);
    const none = judgementOf(table, played(), 0.01).lines;
    expect(none.map((line) => [line.line, line.coverage, line.matches])).toEqual([
      ['usual_rates', 'available', 12],
      ['strength', 'available', 12],
      ['machine', 'available', 12],
      ['published', 'not_supplied', 0],
    ]);
    expect(none.at(-1)).toMatchObject({ loss: null, own_loss: null });
    expect(none[0]!.own_loss).toBe(none[1]!.own_loss);
  });

  it('is not made of one day alone', () => {
    expect(() => judgementOf(table, [match(1, 0), match(1, 2)], 0.01)).toThrow(/one day/);
  });
});
