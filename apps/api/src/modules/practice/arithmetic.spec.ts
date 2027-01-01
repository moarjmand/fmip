import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MATCHES, SHAPE, madeEdition, numbers } from '../../testing/practice-table';
import {
  RUN_METHOD,
  answerOf,
  barOf,
  comparisonOf,
  dialled,
  forecaster,
  gainOf,
  linesOf,
  lossOf,
  lossesOf,
  outcomeOf,
  refit,
  weeksIn,
} from './internal/arithmetic';
import { barAt, studentAbove } from './internal/bar';
import {
  type EditionTable,
  type FamilyShape,
  type PackedColumn,
  type StoredScale,
  contentSha256,
  readEdition,
} from './internal/edition-bytes';

/**
 * The arithmetic of the practice page (T-2501, D-662): that it is Python's,
 * figure by figure, and what a dial, a gain, its error and the bar are.
 */
interface Example {
  recipe: string;
  families: FamilyShape[];
  competitions: string[];
  periods: string[];
  matches: number;
  fit: { fits: StoredScale[] };
  sums: string;
  content_sha256: string;
  columns: { name: string; width: number; bytes: string }[];
  runs: { dials: Record<string, number>; losses: number[] }[];
}
const example = JSON.parse(
  readFileSync(join(__dirname, '../../../../model/contract/practice-edition.example.json'), 'utf8'),
) as Example;
const exampleColumns: PackedColumn[] = example.columns.map((column) => ({
  ...column,
  bytes: Buffer.from(column.bytes, 'base64'),
}));
const exampleSums = Buffer.from(example.sums, 'base64');

const shape = { ...SHAPE, competitions: ['a', 'b', 'c'] };
const made = madeEdition();
const table: EditionTable = readEdition(shape, made.columns, made.sums);
const lines = linesOf(table);
const all: Pick<Parameters<typeof outcomeOf>[2], 'competitions' | 'periods'> = {
  competitions: null,
  periods: null,
};
const full = { strength: 100, shots: 100, cards: 100 };

describe('an edition Python wrote', () => {
  const read = readEdition(example, exampleColumns, exampleSums);

  it('gives every match the loss Python gives it, to nine decimals', () => {
    expect(example.runs.length).toBeGreaterThanOrEqual(3);
    for (const { dials, losses } of example.runs) {
      const { home, away } = dialled(read, dials);
      const ours = lossesOf(read, [home, away]);
      expect(ours).toHaveLength(losses.length);
      losses.forEach((loss, i) => expect(ours[i]).toBeCloseTo(loss, 9));
    }
  });

  it('has the hash it was stored with, and another one when a byte moves', () => {
    const hash = (columns: PackedColumn[], sums: Uint8Array) =>
      contentSha256(example, columns, example.fit.fits, sums);
    expect(hash(exampleColumns, exampleSums)).toBe(example.content_sha256);
    const moved = Buffer.from(exampleSums);
    moved[100]! ^= 1;
    expect(hash(exampleColumns, moved)).not.toBe(example.content_sha256);
    const [one, ...rest] = exampleColumns;
    const turned = Buffer.from(one!.bytes);
    turned[0]! ^= 1;
    expect(hash([{ ...one!, bytes: turned }, ...rest], exampleSums)).not.toBe(
      example.content_sha256,
    );
  });
});

describe('the bytes of an edition', () => {
  const without = (name: string) => made.columns.filter((column) => column.name !== name);

  it('are read wherever a driver put them, and a missing value stays missing', () => {
    expect(table.day[0]).toBe(19_901);
    expect(table.families.get('shots')![1]![0]).toBeNaN();
    expect(table.site).toBeNull();
    expect(table.sums).toHaveLength(5);
  });

  it('are refused when one is not there or not as long as it says', () => {
    expect(() => readEdition(shape, without('outcome'), made.sums)).toThrow('no column outcome');
    expect(() => readEdition(shape, without('number:shots:2'), made.sums)).toThrow(
      'no column number:shots:2',
    );
    expect(() => readEdition({ ...shape, matches: MATCHES - 1 }, made.columns, made.sums)).toThrow(
      `day is not ${MATCHES - 1} values`,
    );
    expect(() => readEdition(shape, made.columns, made.sums.subarray(8))).toThrow(
      'not those of 5 fits of 4 numbers',
    );
  });

  it('are refused when a value points past its list, or is no number where one must be', () => {
    expect(() =>
      readEdition({ ...shape, competitions: ['a', 'b'] }, made.columns, made.sums),
    ).toThrow('competition points past its list');
    const changed = (name: string, value: number) => () =>
      readEdition(
        shape,
        made.columns.map((column) =>
          column.name === name
            ? { ...column, bytes: new Uint8Array(new Float32Array(MATCHES).fill(value).buffer) }
            : column,
        ),
        made.sums,
      );
    expect(changed('number:cards:1', Infinity)).toThrow('number:cards:1 holds a number that');
    expect(changed('base_home', NaN)).toThrow('base_home holds a number that is none');
    for (const value of [NaN, Infinity]) {
      const sums = new Uint8Array(made.sums);
      new DataView(sums.buffer).setFloat64(80, value, true);
      expect(() => readEdition(shape, made.columns, sums)).toThrow('sums hold a number that');
    }
  });

  it('are refused when no fit can come from the sums', () => {
    const { start, first, second } = table.sums[0]!;
    const turned = { start, first, second: second.map((one) => -one) };
    expect(() => refit(turned, [0, 1])).toThrow('cannot be solved');
    expect(() => refit(table.sums[0]!, [1, 2])).toThrow('strength is always in the fit');
  });
});

describe('a dial', () => {
  it('turns what was learned for its kind and for no other', () => {
    const [half, whole] = [50, 100].map((shots) => dialled(table, { ...full, shots }));
    for (const i of [1, 7, 1801]) {
      expect(half!.pulls.get('shots')![i]).toBeCloseTo(whole!.pulls.get('shots')![i]! / 2, 12);
      expect(half!.pulls.get('strength')![i]).toBe(whole!.pulls.get('strength')![i]);
      expect(whole!.pulls.get('shots')![i]).not.toBe(0);
    }
  });

  it('adds nothing where the value is missing', () => {
    const { home, pulls } = dialled(table, full);
    expect(pulls.get('shots')![0]).toBe(0);
    expect(home[0]).not.toBeNaN();
    const other = dialled(table, { ...full, shots: 150 });
    expect(other.home[0]).toBe(home[0]);
    expect(other.home[1]).not.toBe(home[1]);
  });

  it('at zero takes its kind out of the fit, which the others then share', () => {
    const off = dialled(table, { strength: 100, shots: 100, cards: 0 });
    const unnamed = dialled(table, { strength: 100, shots: 100 });
    expect(off.pulls.has('cards')).toBe(false);
    expect(off.home).toEqual(unnamed.home);
    expect(off.pulls.get('shots')![1]).not.toBe(dialled(table, full).pulls.get('shots')![1]);
  });

  it('is never for a kind of data the edition has not', () => {
    expect(() => dialled(table, { ...full, form: 100 })).toThrow('no kind of data form');
    expect(() => dialled(table, { strength: 0, shots: 100 })).toThrow('strength is always');
  });
});

describe('a match to come', () => {
  const dials = { strength: 120, shots: 60, cards: 0 };
  const inHalf = Array.from({ length: MATCHES }, (_, i) => i).filter((i) => table.period[i] === 2);
  const numbersOf = (i: number) =>
    [...table.families.values()].flat().map((one) => (Number.isNaN(one[i]!) ? null : one[i]!));
  const baseOf = (i: number) => [table.base[0][i]!, table.base[1][i]!] as const;

  it('is told what the table’s own matches are told by the same fit', () => {
    // As if the third half-year were the matches to come.
    const says = forecaster({ families: table.families, sums: table.sums.slice(0, 3) }, dials);
    const { home, away } = dialled(table, dials);
    for (const i of inHalf.slice(0, 200)) {
      const { home: h, draw: d, away: a } = says({ base: baseOf(i), numbers: numbersOf(i) });
      expect(h + d + a).toBeCloseTo(1, 12);
      expect(Math.log(h / d)).toBeCloseTo(home[i]!, 9);
      expect(Math.log(a / d)).toBeCloseTo(away[i]!, 9);
    }
    expect(inHalf.slice(0, 200).some((i) => numbersOf(i).includes(null))).toBe(true);
  });

  it('is told by the last fit, and a kind of data that is off changes nothing', () => {
    const [i] = inHalf as [number];
    const given = { base: baseOf(i), numbers: numbersOf(i) };
    const says = forecaster(table, dials);
    const { start, first, second } = table.sums.at(-1)!;
    const other = { start, first: first.map((one) => one * 2), second };
    expect(says(given)).not.toEqual(
      forecaster({ ...table, sums: [...table.sums.slice(0, -1), other] }, dials)(given),
    );
    expect(says({ ...given, numbers: [...given.numbers.slice(0, 3), 4] })).toEqual(says(given));
  });

  it('is refused with another table’s numbers', () => {
    expect(() => forecaster(table, dials)({ base: [0.4, 0.1], numbers: [1, 2, 3] })).toThrow(
      'has 3 numbers, and its edition 4',
    );
    expect(() => forecaster(table, { ...dials, form: 50 })).toThrow('no kind of data form');
  });
});

describe('the loss of a match', () => {
  it('is what its chance was worth, and stays a number at the ends', () => {
    // An away win that was given a fifth.
    expect(lossOf(Math.log(0.5 / 0.3), Math.log(0.2 / 0.3), 2)).toBeCloseTo(1.6094, 4);
    expect(lossOf(800, -800, 2)).toBe(1600);
  });
});

describe('a gain', () => {
  it('has its error from the weeks, Thursday to Wednesday', () => {
    // 1 and 3 points in one week, -1 and 1 in the next (families.md, check 10).
    const own = new Float64Array(4);
    const other = Float64Array.of(0.001, 0.003, -0.001, 0.001);
    const day = Int32Array.of(7 * 100, 7 * 100 + 6, 7 * 101, 7 * 101 + 3);
    const found = gainOf(own, other, day, () => true);
    expect(found).toMatchObject({ matches: 4, weeks: 2 });
    expect(found.gain).toBeCloseTo(1, 12);
    expect(found.spread).toBeCloseTo(1, 12);
    expect(new Date(7 * 100 * 86_400_000).getUTCDay()).toBe(4);
  });

  it('is taken over the matches both lines have', () => {
    const own = new Float64Array(3);
    const other = Float64Array.of(NaN, 0.002, 0.004);
    const day = Int32Array.of(0, 7, 14);
    expect(gainOf(own, other, day, (i) => i < 2)).toEqual({
      matches: 1,
      weeks: 1,
      gain: 2,
      spread: 0,
    });
    expect(gainOf(own, other, day, () => false)).toEqual({
      matches: 0,
      weeks: 0,
      gain: 0,
      spread: 0,
    });
  });

  it('has an error that taking whole weeks again and again agrees with, within a tenth', () => {
    const own = outcomeOwn();
    const found = gainOf(own, lines.strength, table.day, () => true);
    const weeks = new Map<number, [number, number]>();
    own.forEach((loss, i) => {
      const week = Math.floor(table.day[i]! / 7);
      const [sum, many] = weeks.get(week) ?? [0, 0];
      weeks.set(week, [sum + (lines.strength[i]! - loss) * 1000, many + 1]);
    });
    const blocks = [...weeks.values()];
    const next = numbers(7);
    const means = Array.from({ length: 2000 }, () => {
      let [sum, many] = [0, 0];
      for (let k = 0; k < blocks.length; k += 1) {
        const [s, n] = blocks[Math.floor(next() * blocks.length)]!;
        sum += s;
        many += n;
      }
      return sum / many;
    });
    const mean = means.reduce((a, b) => a + b, 0) / means.length;
    const spread = Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / means.length);
    expect(Math.abs(spread / found.spread - 1)).toBeLessThan(0.1);
  });
});
const outcomeOwn = (): Float64Array => {
  const { home, away } = dialled(table, full);
  return lossesOf(table, [home, away]);
};

describe('the bar', () => {
  it('rises with the count of runs, by Student’s distribution over the weeks', () => {
    for (const [run, weeks, bar] of [
      [1, 205, 1.9717],
      [10, 205, 3.3667],
      [100, 205, 4.533],
      [1, 40, 2.0227],
    ] as const)
      expect(barAt(run, weeks)).toBeCloseTo(bar, 4);
    expect(barOf(1, { matches: 1, weeks: 205, gain: 0, spread: 1 })).toBe(barAt(1, 205));
  });

  it('is found far out in the tail, and at one degree where it has a formula', () => {
    expect(studentAbove(0.05, 1)).toBeCloseTo(Math.tan(Math.PI * 0.45), 9);
    // As scipy.stats.t.isf has it.
    expect(studentAbove(5e-10, 204)).toBeCloseTo(6.4082701825, 9);
    expect(studentAbove(0.5, 30)).toBeCloseTo(0, 9);
    expect(() => studentAbove(0, 10)).toThrow('no point of 0');
  });

  it('gives a word only to enough matches, and to a gain of a point or more', () => {
    const answer = (gain: number, run = 1, matches = 2500, weeks = 205) =>
      answerOf({ matches, weeks, gain, spread: 1 }, barAt(run, 205));
    expect(answer(2.1)).toBe('better');
    expect(answer(2.1, 2)).toBe('no_difference');
    expect(answer(-2.1)).toBe('worse');
    expect(answer(2.1, 1, 2499)).toBe('too_few');
    expect(answer(2.1, 1, 2500, 39)).toBe('too_few');
    const sure = { matches: 9000, weeks: 205, spread: 0.01 };
    expect(answerOf({ ...sure, gain: 0.9 }, 2)).toBe('no_difference');
    expect(answerOf({ ...sure, gain: 1 }, 2)).toBe('better');
    expect(answerOf({ ...sure, gain: -0.9 }, 2)).toBe('no_difference');
  });
});

describe('a run', () => {
  const run = (dials: Record<string, number>, part: Partial<typeof all> = {}) =>
    outcomeOf(table, lines, { dials, ...all, ...part });

  it('with every dial at 100 is the machine’s line exactly, and the same twice', () => {
    const out = run(full);
    expect(out.machine).toMatchObject({ matches: MATCHES, gain: 0, spread: 0 });
    const machine = out.lines.find((line) => line.line === 'machine')!;
    expect(machine.own_loss).toBe(machine.loss);
    expect(run(full)).toEqual(out);
    expect(RUN_METHOD).toBe('practice-run@1');
  });

  it('sees a kind of data that helps, and one turned past what it is worth', () => {
    const shots = run({ strength: 100, shots: 100 });
    expect(comparisonOf('strength', shots.strength, barAt(1, 115))).toMatchObject({
      against: 'strength',
      answer: 'better',
    });
    const { low, gain, high } = comparisonOf('strength', shots.strength, 2);
    expect(high - gain).toBeCloseTo(gain - low, 9);
    const wild = run({ strength: 150, shots: 0 });
    expect(comparisonOf('strength', wild.strength, barAt(1, 115)).answer).toBe('worse');
  });

  it('says how much each kind of data moved it, and how many matches lacked it', () => {
    const { families } = run({ strength: 100, shots: 100 });
    expect(families.map((one) => one.key)).toEqual(['strength', 'shots', 'cards']);
    expect(families.reduce((sum, one) => sum + one.influence, 0)).toBeCloseTo(1, 12);
    expect(families[0]!.influence).toBeGreaterThan(families[1]!.influence);
    expect(families[2]).toEqual({ key: 'cards', influence: 0, missing: 0 });
    expect(families[1]!.missing).toBe(MATCHES / 5);
  });

  it('says how much too sure or too shy it was, and uses it nowhere', () => {
    const own = run(full).confidence!;
    expect(own).toBeGreaterThan(0.8);
    expect(own).toBeLessThan(1.2);
    // Twice as sure is twice too sure, but for what the constant says.
    expect(run({ strength: 150, shots: 150, cards: 150 }).confidence!).toBeCloseTo(own / 1.5, 1);
    expect(run(full, { periods: new Set([9]) }).confidence).toBeNull();
  });

  it('is of the chosen leagues and half-years alone, and its parts add up', () => {
    const part = run(full, { competitions: new Set([1]), periods: new Set([0, 3]) });
    expect(part.by_period.map((one) => one.place)).toEqual([0, 3]);
    expect(part.by_competition.map((one) => one.place)).toEqual([1]);
    const sum = part.by_period.reduce((all_, one) => all_ + one.gain * one.matches, 0);
    expect(part.by_period.reduce((n, one) => n + one.matches, 0)).toBe(part.strength.matches);
    expect(sum / part.strength.matches).toBeCloseTo(part.strength.gain, 9);
  });

  it('counts the weeks of a choice as the gain itself does', () => {
    for (const choice of [
      { competitions: null, periods: null },
      { competitions: new Set([1]), periods: new Set([0, 3]) },
      { competitions: null, periods: new Set([9]) },
    ])
      expect(weeksIn(table, choice)).toBe(run(full, choice).strength.weeks);
  });

  it('is set beside the lines on the matches they have, and a few prices are not told', () => {
    const line = (found: ReturnType<typeof run>, name: string) =>
      found.lines.find((one) => one.line === name)!;
    const whole = run(full);
    expect(line(whole, 'usual_rates')).toMatchObject({ coverage: 'available', matches: MATCHES });
    const prices = line(whole, 'prices');
    expect(prices).toMatchObject({ coverage: 'limited', matches: MATCHES / 2 });
    expect(prices.own_loss).not.toBe(line(whole, 'strength').own_loss);
    expect(line(whole, 'site_method')).toEqual({
      line: 'site_method',
      coverage: 'not_supplied',
      matches: 0,
      loss: null,
      own_loss: null,
    });
    const few = run(full, { competitions: new Set([0]), periods: new Set([0]) });
    expect(line(few, 'prices')).toMatchObject({ coverage: 'not_supplied', loss: null });
    expect(line(few, 'prices').matches).toBeLessThan(300);
  });

  it('is every figure the long way round, on a part of the table', () => {
    const dials = { strength: 120, shots: 60, cards: 0 };
    const leagues = new Set([0, 2]);
    const halves = new Set([1, 2]);
    const found = run(dials, { competitions: leagues, periods: halves });
    const mine = Array.from({ length: MATCHES }, (_, i) => i).filter(
      (i) => leagues.has(table.competition[i]!) && halves.has(table.period[i]!),
    );
    const mean = (of: readonly number[]) => of.reduce((a, b) => a + b, 0) / of.length;
    // The chances of home, draw and away from log-odds, as they are written in books.
    const chances = (h: number, a: number) => {
      const all_ = Math.exp(h) + 1 + Math.exp(a);
      return [Math.exp(h) / all_, 1 / all_, Math.exp(a) / all_] as const;
    };
    const loss = (i: number, h: number, a: number) => -Math.log(chances(h, a)[table.outcome[i]!]!);

    // Strength is one number and shots two; cards are off, so the fit never sees them.
    const fits = table.sums.slice(0, -1).map((sums) => refit(sums, [0, 1, 2]));
    const [force, near, far] = [
      table.families.get('strength')![0]!,
      ...table.families.get('shots')!,
    ];
    const or0 = (value: number) => (Number.isNaN(value) ? 0 : value);
    const pulled = mine.map((i) => {
      const { home, away, constant } = fits[table.period[i]!]!;
      const [x, y, z] = [1.2 * or0(force[i]!), 0.6 * or0(near![i]!), 0.6 * or0(far![i]!)];
      return {
        i,
        h: table.base[0][i]! + constant[0] + x * home[0]! + y * home[1]! + z * home[2]!,
        a: table.base[1][i]! + constant[1] + x * away[0]! + y * away[1]! + z * away[2]!,
        strength: Math.abs(x * (home[0]! - away[0]!)),
        shots: Math.abs(y * (home[1]! - away[1]!) + z * (home[2]! - away[2]!)),
      };
    });
    const own = mean(pulled.map(({ i, h, a }) => loss(i, h, a)));
    const line = (name: string) => found.lines.find((one) => one.line === name)!;
    expect(line('usual_rates').own_loss).toBeCloseTo(own, 12);
    expect(line('usual_rates').loss).toBeCloseTo(
      mean(mine.map((i) => loss(i, table.base[0][i]!, table.base[1][i]!))),
      12,
    );
    const priced = pulled.filter(({ i }) => !Number.isNaN(table.prices![0][i]!));
    expect(line('prices')).toMatchObject({ coverage: 'limited', matches: priced.length });
    expect(line('prices').loss).toBeCloseTo(
      mean(priced.map(({ i }) => loss(i, table.prices![0][i]!, table.prices![1][i]!))),
      12,
    );
    expect(line('prices').own_loss).toBeCloseTo(
      mean(priced.map(({ i, h, a }) => loss(i, h, a))),
      12,
    );
    expect(found.machine.gain).toBeCloseTo((line('machine').loss! - own) * 1000, 8);
    expect(found.strength.gain).toBeCloseTo((line('strength').loss! - own) * 1000, 8);

    const [byStrength, byShots] = [
      mean(pulled.map((one) => one.strength)),
      mean(pulled.map((one) => one.shots)),
    ];
    const [first, second, third] = found.families;
    expect(first!.influence).toBeCloseTo(byStrength / (byStrength + byShots), 12);
    expect(second!.influence).toBeCloseTo(byShots / (byStrength + byShots), 12);
    expect(second!.missing).toBe(
      mine.filter((i) => Number.isNaN(near![i]!) && Number.isNaN(far![i]!)).length,
    );
    expect(third).toEqual({ key: 'cards', influence: 0, missing: 0 });

    // No factor near the one it gives scores better.
    const at = (factor: number) =>
      mean(
        pulled.map(({ i, h, a }) =>
          loss(
            i,
            table.base[0][i]! + factor * (h - table.base[0][i]!),
            table.base[1][i]! + factor * (a - table.base[1][i]!),
          ),
        ),
      );
    const factor = found.confidence!;
    for (const step of [-0.01, 0.01]) expect(at(factor)).toBeLessThan(at(factor + step));
  });

  it('takes its range from the bar, low below high, and its bar from its own weeks', () => {
    const gain = { matches: 4000, weeks: 60, gain: 3, spread: 0.5 };
    expect(comparisonOf('machine', gain, 4)).toEqual({
      against: 'machine',
      gain: 3,
      low: 1,
      high: 5,
      answer: 'better',
    });
    // Worse needs the bar too, and a week short of forty says nothing.
    expect(answerOf({ ...gain, gain: -3 }, 4)).toBe('worse');
    expect(answerOf({ ...gain, gain: -3 }, 7)).toBe('no_difference');
    expect(answerOf({ ...gain, weeks: 40 }, 4)).toBe('better');
    expect(answerOf({ ...gain, weeks: 39 }, 4)).toBe('too_few');
    expect(barOf(5, gain)).toBe(barAt(5, 60));
    expect(barOf(5, gain)).not.toBe(barOf(5, { ...gain, weeks: 205 }));
  });
});
