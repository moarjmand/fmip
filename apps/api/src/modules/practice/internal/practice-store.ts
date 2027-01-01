import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsoleMe,
  PracticeAnswer,
  PracticeEdition,
  PracticeFamily,
  PracticeLine,
  PracticeResponse,
  PracticeRun,
  PracticeRunRow,
  PracticeRunsResponse,
} from '@fmip/contracts';
import { PRACTICE_DIAL_FULL, PRACTICE_PLACES, PRACTICE_RUNS_PAGE } from '@fmip/contracts/console';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import { overCeiling } from '../../console-acting/console-acting.service';
import {
  type Gain,
  type Lines,
  RUN_METHOD,
  answerOf,
  barOf,
  comparisonOf,
  linesOf,
  outcomeOf,
  weeksIn,
} from './arithmetic';
import { barAt } from './bar';
import {
  type EditionTable,
  type FamilyShape,
  type PackedColumn,
  type StoredScale,
  contentSha256,
  readEdition,
} from './edition-bytes';
import {
  type AskedOf,
  type RunInput,
  type StoredQuestion,
  alwaysThere,
  questionHash,
} from './practice-rules';

export const RUN_CEILING = 'console_practice_run';
const RUN_ACTION = 'practice.run';
/** Held while a run takes its number: there is one count, for everybody. */
const RUN_LOCK = 'practice-run';
/** Where nobody says why; the question itself is in the audit row. */
const PLAIN = 'From the practice page.';

/** The refusals, as sentences the page words in both its languages. */
export const REFUSED = {
  noEdition: 'There is no table of past matches yet.',
  machine: 'This is the machine’s own setting: it is on the page and is not a run.',
  strength: 'This is team strength alone: it is on the page and is not a run.',
  few: 'This choice has the matches of less than two weeks: no error can be told from them.',
} as const;

export type RunOutcome =
  | { kind: 'made' | 'known'; run: PracticeRun }
  | { kind: 'refused'; reason: string }
  /** The account was closed while its request was on its way. */
  | { kind: 'closed' }
  | { kind: 'limited'; ceiling: string; retryAfterSeconds: number };

/** An edition with its columns: the same arrays serve every run on it. */
export interface Edition extends AskedOf {
  id: string;
  shown: PracticeEdition;
  table: EditionTable;
  /** The losses of the lines every run is set beside, and as the page shows them. */
  beside: Lines;
  lines: PracticeLine[];
  /** The weeks its matches are from, for the bar of a run on all of them. */
  weeks: number;
}

interface EditionRow {
  id: string;
  number: number;
  built_at: Date;
  first_day: string;
  last_day: string;
  matches: number;
  recipe: string;
  families: (FamilyShape & { covered: number })[];
  competitions: string[];
  periods: string[];
  fit: { fits: StoredScale[] };
  sums: Buffer;
  content_sha256: string;
}

/** What is stored beside a run's columns, rounded to six decimals. */
interface StoredResult {
  /** With the word it was given, as the run's own against strength is in its row. */
  machine: Gain & { answer: PracticeAnswer };
  lines: PracticeLine[];
  families: PracticeRun['families'];
  confidence: number | null;
  by_period: PracticeRun['by_period'];
  by_competition: PracticeRun['by_competition'];
}

interface RunRow {
  id: string;
  number: number;
  edition: number;
  question: StoredQuestion;
  note: string | null;
  run_by: string;
  run_at: Date;
  matches: number;
  weeks: number;
  gain: number;
  spread: number;
  bar: number;
  answer: PracticeAnswer;
  result: StoredResult;
  frozen: boolean;
}

const RUNS = `
  SELECT r.id, r.number, e.number AS edition, r.question, r.note, u.display_name AS run_by, r.run_at,
         r.matches, r.weeks, r.gain, r.spread, r.bar, r.answer, r.result,
         EXISTS (SELECT 1 FROM practice_setting s WHERE s.run_id = r.id AND s.ended_at IS NULL) AS frozen
    FROM practice_run r
    JOIN practice_edition e ON e.id = r.edition_id
    JOIN console_user u ON u.id = r.run_by`;

/** Six decimals: far under what a week's matches can tell, and the same on every machine. */
const rounded = <T>(value: T): T =>
  JSON.parse(
    JSON.stringify(value, (_, one: unknown) =>
      typeof one === 'number' ? Math.round(one * 1e6) / 1e6 : one,
    ),
  ) as T;

/**
 * The practice page's reads and its one write, a run (T-2502, D-662). It reads
 * `practice_*`, a league's name and a console person's, and writes nothing but
 * a run and its audit row; the site's own forecasts are never touched.
 */
@Injectable()
export class PracticeStore {
  /** The newest edition; it never changes, so it is read once, by whoever asks first. */
  private held: { id: string; edition: Promise<Edition> } | null = null;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
  ) {}

  async edition(): Promise<Edition | null> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM practice_edition ORDER BY number DESC LIMIT 1`,
    );
    const id = rows[0]?.id;
    if (id === undefined) return null;
    if (this.held?.id !== id) {
      const held = { id, edition: this.load(id) };
      this.held = held;
      // One that could not be read is asked for again.
      held.edition.catch(() => {
        if (this.held === held) this.held = null;
      });
    }
    return this.held.edition;
  }

  /** Names may be put right at any time, so they are not held with the edition. */
  private async named(shown: PracticeEdition): Promise<PracticeEdition> {
    const { rows } = await this.pool.query<PracticeEdition['competitions'][number]>(
      `SELECT c.id, c.name, k.name AS country
         FROM competition c LEFT JOIN country k ON k.id = c.country_id
        WHERE c.id = ANY ($1::uuid[])`,
      [shown.competitions.map((one) => one.id)],
    );
    const names = new Map(rows.map((one) => [one.id, one]));
    return { ...shown, competitions: shown.competitions.map((one) => names.get(one.id) ?? one) };
  }

  private async load(id: string): Promise<Edition> {
    const [{ rows: editions }, { rows: columns }] = await Promise.all([
      this.pool.query<EditionRow>(
        `SELECT id, number, built_at, first_day::text, last_day::text, matches, recipe, families,
                competitions, periods, fit, sums, content_sha256
           FROM practice_edition WHERE id = $1`,
        [id],
      ),
      this.pool.query<PackedColumn>(
        `SELECT name, width, bytes FROM practice_column WHERE edition_id = $1`,
        [id],
      ),
    ]);
    const row = editions[0]!;
    // A damaged edition answers nothing: what was stored is what is read.
    if (contentSha256(row, columns, row.fit.fits, row.sums) !== row.content_sha256)
      throw new Error(`practice edition ${row.number} is not the one that was stored`);
    const families = row.families.map((family) => family.key);
    const table = readEdition(row, columns, row.sums);
    const beside = linesOf(table);
    const counts = row.competitions.map(() => row.periods.map(() => 0));
    for (let i = 0; i < table.matches; i += 1)
      counts[table.competition[i]!]![table.period[i]!]! += 1;
    const whole = outcomeOf(table, beside, {
      dials: Object.fromEntries(families.map((key) => [key, PRACTICE_DIAL_FULL])),
      competitions: null,
      periods: null,
    });
    return {
      id,
      families,
      competitions: row.competitions,
      periods: row.periods,
      table,
      beside,
      weeks: whole.strength.weeks,
      // Beside no run there is no figure of its own.
      lines: rounded(whole.lines).map((line) => ({ ...line, own_loss: null })),
      shown: {
        number: row.number,
        built_at: row.built_at.toISOString(),
        first_day: row.first_day,
        last_day: row.last_day,
        matches: row.matches,
        families: row.families.map(({ key, version, covered }): PracticeFamily => ({
          key,
          version,
          covered,
          warning: null,
        })),
        competitions: row.competitions.map((id) => ({ id, name: id, country: null })),
        periods: row.periods,
        counts,
      },
    };
  }

  private async count(client: Pool | PoolClient = this.pool): Promise<number> {
    const { rows } = await client.query<{ n: number }>(
      `SELECT coalesce(max(number), 0) AS n FROM practice_run`,
    );
    return rows[0]!.n;
  }

  async page(now: Date): Promise<PracticeResponse> {
    const [edition, { count, runs }] = await Promise.all([this.edition(), this.runs(null)]);
    return {
      generated_at: now.toISOString(),
      last_updated_at: edition?.shown.built_at ?? null,
      coverage: edition === null ? 'not_supplied' : 'available',
      edition: edition === null ? null : await this.named(edition.shown),
      lines: edition?.lines ?? [],
      count,
      next_bar: edition === null ? null : rounded(barAt(count + 1, edition.weeks)),
      places: Array.from({ length: PRACTICE_PLACES }, () => null),
      runs,
    };
  }

  /** Thirty runs, newest first. */
  async runs(before: number | null): Promise<PracticeRunsResponse> {
    const [count, { rows }] = await Promise.all([
      this.count(),
      this.pool.query<RunRow>(
        `${RUNS} WHERE $1::int IS NULL OR r.number < $1 ORDER BY r.number DESC LIMIT $2`,
        [before, PRACTICE_RUNS_PAGE],
      ),
    ]);
    const last = rows.at(-1)?.number ?? 1;
    return {
      count,
      runs: rows.map(rowOf),
      before: last > 1 ? last : null,
    };
  }

  async run(id: string): Promise<PracticeRun | null> {
    const { rows } = await this.pool.query<RunRow>(`${RUNS} WHERE r.id = $1`, [id]);
    return rows[0] === undefined ? null : wholeOf(rows[0]);
  }

  /**
   * One press. The sums are made first; then, one at a time, the run takes its
   * number and the bar of that number. Nothing is answered before the commit,
   * so nobody sees a result that is not counted.
   */
  async ask(edition: Edition, input: RunInput, by: ConsoleMe): Promise<RunOutcome> {
    const { question, note } = input;
    const there = alwaysThere(question);
    if (there !== null) return { kind: 'refused', reason: REFUSED[there] };
    const places = (chosen: string[] | null, all: readonly string[]): Set<number> | null =>
      chosen === null ? null : new Set(chosen.map((one) => all.indexOf(one)));
    const choice = {
      competitions: places(question.competitions, edition.competitions),
      periods: places(question.periods, edition.periods),
    };
    if (weeksIn(edition.table, choice) < 2) return { kind: 'refused', reason: REFUSED.few };
    const hash = questionHash(question);
    const known = await this.asked(edition.id, hash);
    if (known !== null) return { kind: 'known', run: known };
    // Before the sums, so that nobody over the hour's ceiling spends them.
    const early = await this.write(async (client) => this.room(client, by));
    if (early !== null) return early;

    const found = outcomeOf(edition.table, edition.beside, { dials: question.dials, ...choice });
    const strength = rounded(found.strength);
    const machine = rounded(found.machine);
    const shown: Omit<StoredResult, 'machine'> = rounded({
      lines: found.lines,
      families: found.families,
      confidence: found.confidence,
      by_period: found.by_period.map(({ place, ...part }) => ({
        period: edition.periods[place]!,
        ...part,
      })),
      by_competition: found.by_competition.map(({ place, ...part }) => ({
        competition: edition.competitions[place]!,
        ...part,
      })),
    });

    const made = await this.write<RunOutcome | string>(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [RUN_LOCK]);
      // The same question, asked by the other person a moment ago.
      const first = await this.asked(edition.id, hash, client);
      if (first !== null) return { kind: 'known', run: first };
      const full = await this.room(client, by);
      if (full !== null) return full;
      const number = (await this.count(client)) + 1;
      const bar = rounded(barOf(number, strength));
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO practice_run (number, edition_id, question, question_sha256, method, matches,
                                   weeks, gain, spread, bar, answer, result, note, run_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
        [
          number,
          edition.id,
          JSON.stringify(question),
          hash,
          RUN_METHOD,
          strength.matches,
          strength.weeks,
          strength.gain,
          strength.spread,
          bar,
          answerOf(strength, bar),
          JSON.stringify({ machine: { ...machine, answer: answerOf(machine, bar) }, ...shown }),
          note,
          by.id,
        ],
      );
      const id = rows[0]!.id;
      await this.audit.write(client, {
        actorId: by.id,
        actorName: by.username,
        action: RUN_ACTION,
        targetType: 'practice_run',
        targetId: id,
        reason: note ?? PLAIN,
        previous: null,
        next: { number, edition: edition.shown.number, question },
      });
      return id;
    });
    if (typeof made !== 'string') return made;
    return { kind: 'made', run: (await this.run(made))! };
  }

  /** Why this person takes no run now: a closed account, or the hour's ceiling. */
  private async room(
    client: PoolClient,
    by: ConsoleMe,
  ): Promise<Extract<RunOutcome, { kind: 'closed' | 'limited' }> | null> {
    const { rows } = await client.query(
      `SELECT 1 FROM console_user WHERE id = $1 AND disabled_at IS NULL FOR UPDATE`,
      [by.id],
    );
    if (rows.length === 0) return { kind: 'closed' };
    const wait = await overCeiling(client, by, RUN_CEILING, [RUN_ACTION]);
    return wait === null
      ? null
      : { kind: 'limited', ceiling: RUN_CEILING, retryAfterSeconds: wait };
  }

  /** One transaction; a refusal inside it commits too, for the count of refusals. */
  private async write<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const done = await work(client);
      await client.query('COMMIT');
      return done;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async asked(
    edition: string,
    hash: string,
    client: Pool | PoolClient = this.pool,
  ): Promise<PracticeRun | null> {
    const { rows } = await client.query<RunRow>(
      `${RUNS} WHERE r.edition_id = $1 AND r.method = $2 AND r.question_sha256 = $3`,
      [edition, RUN_METHOD, hash],
    );
    return rows[0] === undefined ? null : wholeOf(rows[0]);
  }
}

const rowOf = (row: RunRow): PracticeRunRow => ({
  id: row.id,
  number: row.number,
  edition: row.edition,
  dials: row.question.dials,
  competitions: row.question.competitions,
  periods: row.question.periods,
  note: row.note,
  run_by: row.run_by,
  run_at: row.run_at.toISOString(),
  matches: row.matches,
  weeks: row.weeks,
  gain: row.gain,
  answer: row.answer,
  frozen: row.frozen,
});

/** A run as it was stored: its words too, and only the two ranges are worked out. */
function wholeOf(row: RunRow): PracticeRun {
  const { matches, weeks, gain, spread, bar, result } = row;
  return {
    ...rowOf(row),
    bar,
    comparisons: rounded([
      { ...comparisonOf('strength', { matches, weeks, gain, spread }, bar), answer: row.answer },
      { ...comparisonOf('machine', result.machine, bar), answer: result.machine.answer },
    ]),
    lines: result.lines,
    families: result.families,
    confidence: result.confidence,
    by_period: result.by_period,
    by_competition: result.by_competition,
  };
}
