import { createHash } from 'node:crypto';

/**
 * An edition of the practice table as arrays (T-2501, D-662). Python writes it
 * (`fmip_model/practice/edition.py`), and both read the same example in
 * `apps/model/contract/practice-edition.example.json`. Each column is packed
 * little-endian, a value a match, in the edition's own order; a missing value
 * is NaN and stays so (rule 3).
 */

/** Log-odds of home and of away against the draw. */
export type Pair = readonly [home: Float32Array, away: Float32Array];

export interface PackedColumn {
  name: string;
  width: number;
  bytes: Uint8Array;
}

/**
 * What one half-year's training matches left behind: the weights of strength
 * fitted alone, and the first and second derivatives of the summed log loss
 * there. The home side's numbers and its constant first, then the away side's.
 */
export interface Sums {
  start: Float64Array;
  first: Float64Array;
  /** Row by row; the same on both sides of its diagonal. */
  second: Float64Array;
}

export interface FamilyShape {
  key: string;
  version: number;
  numbers: number;
}

/** What an edition says of itself, which its bytes are held to. */
export interface EditionShape {
  matches: number;
  families: readonly FamilyShape[];
  /** The lists the columns `competition` and `period` point into. */
  competitions: readonly string[];
  periods: readonly string[];
}

export interface EditionTable {
  matches: number;
  /** Days since 1970-01-01, UTC. */
  day: Int32Array;
  /** Places in the edition's lists of leagues and of half-years. */
  competition: Uint8Array;
  period: Uint8Array;
  /** 0 home, 1 draw, 2 away. */
  outcome: Uint8Array;
  /** The league's usual rates, where every forecast starts. */
  base: Pair;
  /** What bookmakers' prices said; a match without one is NaN. */
  prices: Pair | null;
  /** The site's own method over the same matches, once there is one. */
  site: Pair | null;
  /** Each kind of data's numbers, scaled; strength is the first. */
  families: ReadonlyMap<string, readonly Float32Array[]>;
  /** One a half-year, in the edition's order, and the last for matches to come. */
  sums: readonly Sums[];
}

export function readEdition(
  { matches, families, competitions, periods }: EditionShape,
  columns: readonly PackedColumn[],
  sums: Uint8Array,
): EditionTable {
  const byName = new Map(columns.map((column) => [column.name, column]));
  const buffer = (name: string, width: number): ArrayBuffer => {
    const column = byName.get(name);
    if (column === undefined) throw new Error(`the edition has no column ${name}`);
    if (column.width !== width || column.bytes.byteLength !== matches * width)
      throw new Error(`the edition's column ${name} is not ${matches} values of ${width} bytes`);
    // A driver's bytes may start anywhere in its own buffer: copied, so aligned.
    return new Uint8Array(column.bytes).buffer;
  };
  /** Small numbers under a limit: a place in a list, or an outcome. */
  const small = (name: string, under: number): Uint8Array => {
    const values = new Uint8Array(buffer(name, 1));
    if (values.some((value) => value >= under))
      throw new Error(`the edition's column ${name} points past its list`);
    return values;
  };
  const numbers = (name: string, known = false): Float32Array => {
    const values = new Float32Array(buffer(name, 4));
    // What is missing is NaN; no log-odds and no scaled number is ever infinite.
    if (values.some((value) => Math.abs(value) > 100 || (known && Number.isNaN(value))))
      throw new Error(`the edition's column ${name} holds a number that is none`);
    return values;
  };
  const maybe = (line: string): Pair | null =>
    byName.has(`${line}_home`) ? [numbers(`${line}_home`), numbers(`${line}_away`)] : null;
  return {
    matches,
    day: new Int32Array(buffer('day', 4)),
    competition: small('competition', competitions.length),
    period: small('period', periods.length),
    outcome: small('outcome', 3),
    base: [numbers('base_home', true), numbers('base_away', true)],
    prices: maybe('price'),
    site: maybe('site'),
    families: new Map(
      families.map(({ key, numbers: many }) => [
        key,
        Array.from({ length: many }, (_, n) => numbers(`number:${key}:${n + 1}`)),
      ]),
    ),
    sums: readSums(
      sums,
      families.reduce((all, family) => all + family.numbers, 0),
      periods.length + 1,
    ),
  };
}

function readSums(bytes: Uint8Array, numbers: number, fits: number): Sums[] {
  const weights = 2 * (numbers + 1);
  const size = weights * (weights + 2);
  if (bytes.byteLength !== fits * size * 8)
    throw new Error(`the edition's sums are not those of ${fits} fits of ${numbers} numbers`);
  const values = new Float64Array(new Uint8Array(bytes).buffer);
  if (values.some((value) => !Number.isFinite(value)))
    throw new Error("the edition's sums hold a number that is none");
  return Array.from({ length: fits }, (_, fit) => {
    const own = values.subarray(fit * size, (fit + 1) * size);
    return {
      start: own.subarray(0, weights),
      first: own.subarray(weights, 2 * weights),
      second: own.subarray(2 * weights),
    };
  });
}

/** One fit's scale, as the edition's column `fit` has it. */
export interface StoredScale {
  name: string;
  mean: number[];
  spread: number[];
  slope: number[];
  centre: number[];
  rest: number[];
  silent: boolean[];
}

/**
 * The hash of what a run reads, part by part, as `content_sha256` in
 * `edition.py` makes it: an edition whose bytes are not the ones it was stored
 * with answers nothing.
 */
export function contentSha256(
  shape: EditionShape & { recipe: string },
  columns: readonly PackedColumn[],
  scales: readonly StoredScale[],
  sums: Uint8Array,
): string {
  const hash = createHash('sha256');
  const text = (name: string, value: string): void => void hash.update(`${name} ${value}\n`);
  text('recipe', shape.recipe);
  text('families', shape.families.map((f) => `${f.key}@${f.version}:${f.numbers}`).join(','));
  text('competitions', shape.competitions.join(','));
  text('periods', shape.periods.join(','));
  // By code point, as Python sorts; the names are ASCII.
  for (const column of [...columns].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    text('column', `${column.name}:${column.width}:${column.bytes.byteLength}`);
    hash.update(column.bytes);
  }
  for (const scale of scales) {
    text('scale', scale.name);
    for (const part of [scale.mean, scale.spread, scale.slope, scale.centre, scale.rest])
      hash.update(new Uint8Array(Float64Array.from(part).buffer));
    hash.update(Uint8Array.from(scale.silent, Number));
  }
  text('sums', String(sums.byteLength));
  hash.update(sums);
  return hash.digest('hex');
}
