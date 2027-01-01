import type { Pool } from 'pg';
import { lossOf } from '../modules/practice/internal/arithmetic';
import {
  type EditionShape,
  type PackedColumn,
  type StoredScale,
  contentSha256,
} from '../modules/practice/internal/edition-bytes';

/**
 * A made-up edition of the practice table (T-2501): four half-years of 3,200
 * matches, three leagues, and three kinds of data: strength, which tells most,
 * shots, which add a little and are unknown for a fifth of the matches, and
 * cards, which say nothing. Half the matches have a price. The same numbers
 * every time.
 */
export const MATCHES = 3200;
/** A day's matches; the first is a Thursday. */
const FIRST_DAY = 19_901;
const A_DAY = 4;
const WEIGHTS = 10;

export const SHAPE = {
  recipe: 'practice-table@1.0.0',
  matches: MATCHES,
  families: [
    { key: 'strength', version: 1, numbers: 1 },
    { key: 'shots', version: 1, numbers: 2 },
    { key: 'cards', version: 1, numbers: 1 },
  ],
  periods: ['2024-H2', '2025-H1', '2025-H2', '2026-H1'],
} satisfies Omit<EditionShape, 'competitions'> & { recipe: string };

/** The same numbers every time: a small congruential generator. */
export function numbers(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

const packed = (name: string, values: Float32Array | Int32Array | Uint8Array): PackedColumn => {
  // As a driver gives them: inside a larger buffer, and not aligned.
  const all = new Uint8Array(values.byteLength + 1);
  all.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), 1);
  return { name, width: values.BYTES_PER_ELEMENT, bytes: all.subarray(1) };
};

export interface Made {
  columns: PackedColumn[];
  sums: Uint8Array;
}

/** The columns, and the sums of each half-year's own matches. */
export function madeEdition(): Made {
  const next = numbers(20270101);
  /** Roughly normal, with a spread of one. */
  const wide = (): number => (next() + next() + next() + next() - 2) * Math.sqrt(3);
  const real = () => new Float32Array(MATCHES);
  const [strength, on, off, cards, priceHome, priceAway] = Array.from({ length: 6 }, real);
  const outcome = new Uint8Array(MATCHES);
  for (let i = 0; i < MATCHES; i += 1) {
    const unknown = i % 5 === 0;
    strength![i] = wide();
    const [better, wilder] = [wide(), wide()];
    on![i] = unknown ? NaN : better;
    off![i] = unknown ? NaN : wilder;
    cards![i] = wide();
    const pull = 0.45 * strength![i]! + (unknown ? 0 : 0.3 * better + 0.1 * wilder);
    const [home, away] = [0.4 + pull, 0.1 - pull];
    priceHome![i] = i % 2 === 0 ? NaN : home;
    priceAway![i] = i % 2 === 0 ? NaN : away;
    const drawn = next();
    const [h, d] = [Math.exp(-lossOf(home, away, 0)), Math.exp(-lossOf(home, away, 1))];
    outcome[i] = drawn < h ? 0 : drawn < h + d ? 1 : 2;
  }
  const period = Uint8Array.from({ length: MATCHES }, (_, i) => Math.floor((i * 4) / MATCHES));
  const flat = (value: number) => real().fill(value);
  const values: Record<string, Float32Array | Int32Array | Uint8Array> = {
    fixture: new Uint8Array(0),
    day: Int32Array.from({ length: MATCHES }, (_, i) => FIRST_DAY + Math.floor(i / A_DAY)),
    competition: Uint8Array.from({ length: MATCHES }, (_, i) => i % 3),
    period,
    outcome,
    base_home: flat(0.4),
    base_away: flat(0.1),
    price_home: priceHome!,
    price_away: priceAway!,
    'number:strength:1': strength!,
    'number:shots:1': on!,
    'number:shots:2': off!,
    'number:cards:1': cards!,
  };
  const ids = new Uint8Array(MATCHES * 16);
  for (let i = 0; i < MATCHES; i += 1) new DataView(ids.buffer).setUint32(i * 16 + 12, i);
  const design = [strength!, on!, off!, cards!].map((one) => one.map((v) => (v === v ? v : 0)));
  const fits = [0, 1, 2, 3, 4].map((half) =>
    sumsOf(design, outcome, (i) => half === 4 || period[i] === half),
  );
  return {
    columns: [
      { name: 'fixture', width: 16, bytes: ids },
      ...Object.entries(values)
        .filter(([name]) => name !== 'fixture')
        .map(([name, all]) => packed(name, all)),
    ],
    sums: new Uint8Array(Float64Array.from(fits.flat()).buffer),
  };
}

/** The derivatives of the loss where strength alone is best, by plain sums over the matches. */
function sumsOf(
  design: readonly Float32Array[],
  outcome: Uint8Array,
  learned: (match: number) => boolean,
): number[] {
  const start = new Array<number>(WEIGHTS).fill(0);
  const derivatives = (): { first: number[]; second: number[] } => {
    const first = new Array<number>(WEIGHTS).fill(0);
    const second = new Array<number>(WEIGHTS * WEIGHTS).fill(0);
    for (let i = 0; i < MATCHES; i += 1) {
      if (!learned(i)) continue;
      const x = [...design.map((one) => one[i]!), 1];
      const [home, away] = [0, 5].map((from) =>
        x.reduce((sum, one, j) => sum + one * start[from + j]!, from === 0 ? 0.4 : 0.1),
      ) as [number, number];
      const [h, a] = [Math.exp(-lossOf(home, away, 0)), Math.exp(-lossOf(home, away, 2))];
      const off = [h - Number(outcome[i] === 0), a - Number(outcome[i] === 2)];
      const curve = [h * (1 - h), -h * a, -h * a, a * (1 - a)];
      for (let p = 0; p < WEIGHTS; p += 1) {
        first[p]! += off[Math.floor(p / 5)]! * x[p % 5]!;
        for (let q = 0; q < WEIGHTS; q += 1)
          second[p * WEIGHTS + q]! +=
            curve[Math.floor(p / 5) * 2 + Math.floor(q / 5)]! * x[p % 5]! * x[q % 5]!;
      }
    }
    return { first, second };
  };
  // Strength and the constant, on both sides: small steps down are enough for a test.
  for (let step = 0; step < 25; step += 1) {
    const { first, second } = derivatives();
    for (const p of [0, 4, 5, 9]) start[p]! -= (0.8 * first[p]!) / second[p * WEIGHTS + p]!;
  }
  const { first, second } = derivatives();
  return [...start, ...first, ...second];
}

/**
 * The made-up edition of these leagues, stored as the model service would: the
 * newest from then on. `sums` and `columns` are stored as they are given, and
 * the hash is of the sums it was made with.
 */
export async function storeEdition(
  pool: Pool,
  competitions: readonly string[],
  made: Made,
  sums: Uint8Array = made.sums,
  columns: readonly PackedColumn[] = made.columns,
): Promise<string> {
  const scale = (name: string): StoredScale => ({
    name,
    ...{ mean: [0, 0, 0, 0], spread: [1, 1, 1, 1], slope: [0, 0, 0, 0] },
    ...{ centre: [0, 0, 0, 0], rest: [1, 1, 1, 1], silent: [false, false, false, false] },
  });
  const fits = [...SHAPE.periods, 'coming'].map(scale);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO practice_edition (number, recipe, families, competitions, periods, fit, sums,
                                     first_day, last_day, learned_to, matches, records_sha256,
                                     content_sha256, built_by, reason)
       VALUES ((SELECT coalesce(max(number), 0) + 1 FROM practice_edition), $1, $2, $3, $4, $5, $6,
               '2024-06-27', '2026-09-04', '2026-09-04', $7, $8, $9, 'the spec', 'the spec')
       RETURNING id`,
      [
        SHAPE.recipe,
        JSON.stringify(SHAPE.families.map((family) => ({ ...family, covered: 0.8 }))),
        competitions,
        SHAPE.periods,
        JSON.stringify({ fits }),
        Buffer.from(sums),
        MATCHES,
        'a'.repeat(64),
        contentSha256({ ...SHAPE, competitions: [...competitions] }, columns, fits, made.sums),
      ],
    );
    const id = rows[0]!.id;
    for (const { name, width, bytes } of columns)
      await client.query(
        `INSERT INTO practice_column (edition_id, name, width, bytes) VALUES ($1, $2, $3, $4)`,
        [id, name, width, Buffer.from(bytes)],
      );
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
