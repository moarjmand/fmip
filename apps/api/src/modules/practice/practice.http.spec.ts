import type { PracticeResponse, PracticeRun, PracticeRunsResponse } from '@fmip/contracts';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { MATCHES, SHAPE, madeEdition } from '../../testing/practice-table';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { barAt } from './internal/bar';
import { type PackedColumn, type StoredScale, contentSha256 } from './internal/edition-bytes';
import { PracticeStore, REFUSED } from './internal/practice-store';
import { PracticeModule } from './practice.module';

/**
 * The runs of the practice page over HTTP (T-2502, D-662): only for the
 * console's people, one count for both of them, the same question once, and no
 * result that was not stored.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const RUN = `practice_${Date.now().toString(36)}`;
const PEOPLE = ['one', 'two'].map((who) => ({
  id: randomUUID(),
  username: `${RUN}_${who}`,
  display_name: `Person ${who}`,
}));
const PERIODS = SHAPE.periods;
/** The weeks of its matches: 800 days from a Thursday. */
const WEEKS = Math.ceil(MATCHES / 4 / 7);
const MADE = madeEdition();

/** Asked once by the first run, so that asking it again counts nothing. */
const DIALS = { strength: 100, shots: 50, cards: 0 };

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the practice runs', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let person: (typeof PEOPLE)[number] | null = PEOPLE[0]!;
  const editions: string[] = [];
  let leagues: string[];
  let before: number;

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown) {
    const answer = await app.inject({
      method,
      url: `/console/${path}`,
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: answer.statusCode, headers: answer.headers, body: answer.json<T>() };
  }
  const ask = (dials: Record<string, unknown>, more: object = {}) =>
    call<PracticeRun & { message: string }>('POST', 'practice/runs', { dials, ...more });
  /** As if this person had run so many in this hour. */
  const ran = (times: number) =>
    withTriggersOff(pool, async (client) => {
      await client.query(
        `INSERT INTO console_audit (actor_id, actor_name, action, target_type, target_id, reason)
         SELECT $1, $2, 'practice.run', 'practice_run', 'spec', 'spec' FROM generate_series(1, $3)`,
        [PEOPLE[0]!.id, PEOPLE[0]!.username, times],
      );
    });
  const count = async (): Promise<number> =>
    (await pool.query<{ n: number }>(`SELECT coalesce(max(number), 0) AS n FROM practice_run`))
      .rows[0]!.n;
  const audits = async (id: string) =>
    (
      await pool.query<{ action: string; actor_name: string; reason: string; next: unknown }>(
        `SELECT action, actor_name, reason, next FROM console_audit WHERE target_id = $1`,
        [id],
      )
    ).rows;

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    const module = await Test.createTestingModule({ imports: [DatabaseModule, PracticeModule] })
      .overrideProvider(CONSOLE_OPTIONS)
      .useValue({ secret: 'console-practice-'.repeat(3), cookieSecure: false })
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => person })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    for (const one of PEOPLE)
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, $3, 'x')`,
        [one.id, one.username, one.display_name],
      );
    before = await count();
  });
  beforeEach(async () => {
    person = PEOPLE[0]!;
    // Each test has its own hour's room.
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `UPDATE console_audit SET created_at = created_at - interval '1 day'
          WHERE actor_id = ANY ($1) AND created_at >= date_trunc('hour', now())`,
        [PEOPLE.map((one) => one.id)],
      );
    });
  });
  afterAll(async () => {
    const people = PEOPLE.map((one) => one.id);
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM practice_run WHERE run_by = ANY ($1)`, [people]);
      await client.query(`DELETE FROM practice_column WHERE edition_id = ANY ($1)`, [editions]);
      await client.query(`DELETE FROM practice_edition WHERE id = ANY ($1)`, [editions]);
      await client.query(`DELETE FROM console_audit WHERE actor_id = ANY ($1)`, [people]);
      await client.query(`DELETE FROM console_user WHERE id = ANY ($1)`, [people]);
    });
    await app?.close();
    await pool.end();
  });

  /** One more edition of the made-up table; `sums` stored as they are given. */
  async function makeEdition(
    sums: Uint8Array = MADE.sums,
    columns: readonly PackedColumn[] = MADE.columns,
  ): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: found } = await client.query<{ id: string }>(
        `SELECT id FROM competition ORDER BY id LIMIT 3`,
      );
      leagues = found.map((row) => row.id);
      const scale = (name: string): StoredScale => ({
        name,
        ...{ mean: [0, 0, 0, 0], spread: [1, 1, 1, 1], slope: [0, 0, 0, 0] },
        ...{ centre: [0, 0, 0, 0], rest: [1, 1, 1, 1], silent: [false, false, false, false] },
      });
      const fits = [...PERIODS, 'coming'].map(scale);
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
          leagues,
          PERIODS,
          JSON.stringify({ fits }),
          Buffer.from(sums),
          MATCHES,
          'a'.repeat(64),
          contentSha256({ ...SHAPE, competitions: leagues }, columns, fits, MADE.sums),
        ],
      );
      const id = rows[0]!.id;
      for (const { name, width, bytes } of columns)
        await client.query(
          `INSERT INTO practice_column (edition_id, name, width, bytes) VALUES ($1, $2, $3, $4)`,
          [id, name, width, Buffer.from(bytes)],
        );
      await client.query('COMMIT');
      editions.push(id);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  it('says that there is no table yet, and takes no run', async () => {
    const { rows } = await pool.query(`SELECT 1 FROM practice_edition LIMIT 1`);
    if (rows.length === 0) {
      const page = await call<PracticeResponse>('GET', 'practice');
      expect(page.body).toMatchObject({ coverage: 'not_supplied', edition: null, lines: [] });
      expect(page.body.next_bar).toBeNull();
      expect(page.body.places).toEqual([null, null, null, null, null]);
      expect(await ask({ strength: 100 })).toMatchObject({
        status: 409,
        body: { message: REFUSED.noEdition },
      });
    }
    await makeEdition();
  });

  it('is for the console’s people alone, on every route', async () => {
    person = null;
    for (const [method, path] of [
      ['GET', 'practice'],
      ['GET', 'practice/runs'],
      ['GET', `practice/runs/${randomUUID()}`],
      ['POST', 'practice/runs'],
    ] as const)
      expect((await call(method, path, method === 'POST' ? {} : undefined)).status, path).toBe(401);
  });

  it('shows the table, what is always beside a run, and the bar of the next one', async () => {
    const { body } = await call<PracticeResponse>('GET', 'practice');
    expect(body.coverage).toBe('available');
    expect(body.last_updated_at).toBe(body.edition!.built_at);
    expect(body.edition).toMatchObject({ matches: MATCHES, periods: PERIODS });
    expect(body.edition!.competitions.map((one) => one.id)).toEqual(leagues);
    expect(body.edition!.counts.map((league) => league.length)).toEqual([4, 4, 4]);
    expect(body.edition!.counts.flat().reduce((sum, n) => sum + n, 0)).toBe(MATCHES);
    expect(body.lines.map((line) => [line.line, line.coverage, line.own_loss])).toEqual([
      ['usual_rates', 'available', null],
      ['strength', 'available', null],
      ['machine', 'available', null],
      ['prices', 'limited', null],
      ['site_method', 'not_supplied', null],
    ]);
    expect(body.next_bar).toBeCloseTo(barAt(body.count + 1, WEEKS), 5);
  });

  it('counts a run, keeps it, and gives the stored one for the same question', async () => {
    const counted = await count();
    const made = await ask(
      { shots: 50, strength: 100, cards: 0 },
      { note: '  half of the shots ' },
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({
      number: counted + 1,
      dials: { cards: 0, shots: 50, strength: 100 },
      competitions: null,
      periods: null,
      note: 'half of the shots',
      run_by: 'Person one',
      matches: MATCHES,
      weeks: WEEKS,
      frozen: false,
    });
    expect(made.body.bar).toBeCloseTo(barAt(counted + 1, WEEKS), 5);
    expect(made.body.gain).toBeGreaterThan(1);
    expect(made.body.comparisons.map((one) => one.against)).toEqual(['strength', 'machine']);
    expect(made.body.comparisons[0]).toMatchObject({
      gain: made.body.gain,
      answer: made.body.answer,
    });
    expect(made.body.confidence).toBeGreaterThan(0.5);
    expect(made.body.families.find((one) => one.key === 'cards')!.influence).toBe(0);
    expect(made.body.by_competition.map((part) => part.competition)).toEqual(leagues);
    expect(made.body.by_period.map((part) => part.period)).toEqual(PERIODS);
    expect(await audits(made.body.id)).toEqual([
      expect.objectContaining({
        action: 'practice.run',
        actor_name: PEOPLE[0]!.username,
        reason: 'half of the shots',
        next: expect.objectContaining({ number: counted + 1 }),
      }),
    ]);

    // The other person, the dials in another order, and every league named.
    person = PEOPLE[1]!;
    const again = await ask(
      { cards: 0, strength: 100, shots: 50 },
      { competitions: [...leagues].reverse() },
    );
    expect(again.status).toBe(200);
    expect(again.body).toEqual(made.body);
    expect(await count()).toBe(counted + 1);
    expect(await audits(made.body.id)).toHaveLength(1);
    expect((await call<PracticeRun>('GET', `practice/runs/${made.body.id}`)).body).toEqual(
      made.body,
    );
  });

  it('gives two presses at once two numbers in a row, and one question one number', async () => {
    const counted = await count();
    const both = await Promise.all([
      ask({ strength: 90, shots: 100, cards: 0 }),
      ask({ strength: 95, shots: 100, cards: 0 }),
      ask({ strength: 90, shots: 100, cards: 0 }),
    ]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 201, 201]);
    expect(new Set(both.map((answer) => answer.body.number))).toEqual(
      new Set([counted + 1, counted + 2]),
    );
    expect(await count()).toBe(counted + 2);
  });

  it('sends no result when the run was not stored', async () => {
    const counted = await count();
    const write = vi.spyOn(app.get(ConsoleAudit), 'write').mockRejectedValue(new Error('broken'));
    try {
      const answer = await ask({ strength: 80, shots: 80, cards: 80 });
      expect(answer.status).toBe(500);
      expect(JSON.stringify(answer.body)).not.toMatch(/gain|loss/);
      expect(await count()).toBe(counted);
    } finally {
      write.mockRestore();
    }
  });

  it('runs on some leagues and half-years, and is another question then', async () => {
    const all = await ask({ strength: 60, shots: 100, cards: 5 });
    const some = await ask(
      { strength: 60, shots: 100, cards: 5 },
      { competitions: [leagues[1]], periods: ['2025-H1', '2026-H1'] },
    );
    expect([all.status, some.status]).toEqual([201, 201]);
    expect(some.body.matches).toBe(533);
    // Each of the page's counts stands at its own league and half-year.
    const { counts } = (await call<PracticeResponse>('GET', 'practice')).body.edition!;
    expect(counts[1]![1]! + counts[1]![3]!).toBe(533);
    expect(counts.map((league) => league[0])).toEqual([267, 267, 266]);
    // The bar is of its own weeks, not the table's.
    expect(some.body.weeks).toBeLessThan(WEEKS - 40);
    expect(some.body.bar).toBeCloseTo(barAt(some.body.number, some.body.weeks), 5);
    expect(some.body.by_period.map((part) => part.period)).toEqual(['2025-H1', '2026-H1']);
    // Too few of them for a word, whatever the figure is.
    expect(some.body.comparisons.map((one) => one.answer)).toEqual(['too_few', 'too_few']);
    const turned = { competitions: [leagues[2], leagues[0]], periods: ['2026-H1', '2024-H2'] };
    const two = await ask(DIALS, turned);
    const same = await ask(DIALS, {
      competitions: [...turned.competitions].reverse(),
      periods: [...turned.periods].reverse(),
    });
    expect([two.status, same.status]).toEqual([201, 200]);
    expect(same.body.number).toBe(two.body.number);
  });

  it('takes the machine’s own dials on some leagues, whose figure is nowhere on the page', async () => {
    const some = { competitions: [leagues[0]] };
    const machine = await ask({ strength: 100, shots: 100, cards: 100 }, some);
    expect(machine.status).toBe(201);
    expect(machine.body.gain).toBeGreaterThan(1);
    expect(machine.body.comparisons[1]).toMatchObject({ against: 'machine', gain: 0 });
    const strength = await ask({ strength: 100, shots: 0, cards: 0 }, some);
    expect(strength.body).toMatchObject({ gain: 0, number: machine.body.number + 1 });
  });

  it('tells each run’s two words as they were stored, and which one is frozen', async () => {
    const { body: run } = await ask({ strength: 100, shots: 0, cards: 150 });
    // Worse than the machine, which has the shots; cards alone say nothing.
    expect(run.comparisons.map((one) => one.answer)).toEqual(['no_difference', 'worse']);
    expect(run.frozen).toBe(false);
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM practice_setting WHERE ended_at IS NULL AND place = 5`,
    );
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `UPDATE practice_run SET result = jsonb_set(result, '{machine,answer}', '"too_few"') WHERE id = $1`,
        [run.id],
      );
      if (rows.length === 0)
        await client.query(
          `INSERT INTO practice_setting (run_id, place, name, reason, matches_needed, level, frozen_by)
           VALUES ($1, 5, 'the spec', 'the spec', 1000, 0.01, $2)`,
          [run.id, PEOPLE[0]!.id],
        );
    });
    const again = (await call<PracticeRun>('GET', `practice/runs/${run.id}`)).body;
    // Another spec may want all five places.
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM practice_setting WHERE run_id = $1`, [run.id]);
    });
    expect(again.comparisons[1]!.answer).toBe('too_few');
    expect(again.frozen).toBe(rows.length === 0);
  });

  it('refuses the two settings that are always there, and what is no question', async () => {
    const counted = await count();
    expect(await ask({ strength: 100, shots: 100, cards: 100 })).toMatchObject({
      status: 409,
      body: { message: REFUSED.machine },
    });
    expect(await ask({ strength: 100, shots: 0, cards: 0 })).toMatchObject({
      status: 409,
      body: { message: REFUSED.strength },
    });
    for (const [dials, more] of [
      [{ strength: 100, shots: 50 }],
      [{ ...DIALS, form: 50 }],
      [{ strength: 100, shots: 50, form: 50 }],
      [{ ...DIALS, shots: 52 }],
      [{ ...DIALS, shots: 155 }],
      [{ ...DIALS, shots: -5 }],
      [{ ...DIALS, shots: '50' }],
      // The others are learned as what they add to strength.
      [{ ...DIALS, strength: 45 }],
      [{ ...DIALS, strength: 0 }],
      [DIALS, { competitions: [] }],
      [DIALS, { competitions: [randomUUID()] }],
      [DIALS, { periods: ['2030-H1'] }],
      [DIALS, { note: 'x'.repeat(201) }],
      [DIALS, { note: 'two\nlines' }],
      [DIALS, { note: 'turned \u202Eround' }],
      [DIALS, { note: 'ask someone@example.test' }],
      [DIALS, { level: 1 }],
    ] as [Record<string, unknown>, object?][])
      expect((await ask(dials, more)).status, JSON.stringify([dials, more])).toBe(400);
    const nothing = await app.inject({
      method: 'POST',
      url: '/console/practice/runs',
      headers: { 'content-type': 'application/json' },
      payload: '[]',
    });
    expect([nothing.statusCode, nothing.body]).toEqual([
      400,
      expect.stringContaining('a dial for each kind of data'),
    ]);
    expect(await count()).toBe(counted);
  });

  it('takes sixty an hour from a person, then says when, and still shows what was asked', async () => {
    await ran(60);
    const refused = await ask({ strength: 50, shots: 10, cards: 10 });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect((await ask(DIALS)).status).toBe(200);
    person = PEOPLE[1]!;
    expect((await ask({ strength: 50, shots: 10, cards: 10 })).status).toBe(201);
  });

  it('lets nobody past the hour’s sixty by pressing three times at once', async () => {
    await ran(59);
    const counted = await count();
    const asked = await Promise.all(
      [15, 20, 25].map((cards) => ask({ strength: 50, shots: 10, cards })),
    );
    expect(asked.map((answer) => answer.status).sort()).toEqual([201, 429, 429]);
    expect(await count()).toBe(counted + 1);
  });

  it('takes none from an account closed while the request was on its way', async () => {
    await pool.query(`UPDATE console_user SET disabled_at = now() WHERE id = $1`, [PEOPLE[0]!.id]);
    expect((await ask({ strength: 55, shots: 10, cards: 10 })).status).toBe(401);
    await pool.query(`UPDATE console_user SET disabled_at = NULL WHERE id = $1`, [PEOPLE[0]!.id]);
  });

  it('lists the runs newest first, a page at a time, and each keeps the word it was given', async () => {
    const { body } = await call<PracticeRunsResponse>('GET', 'practice/runs');
    const numbers = body.runs.map((run) => run.number);
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
    expect(body.count).toBe(numbers[0]);
    const older = await call<PracticeRunsResponse>('GET', `practice/runs?before=${numbers[1]}`);
    expect(older.body.runs[0]?.number).toBe(numbers[2]);
    for (const wrong of ['0', '-1', 'x', '1.5'])
      expect((await call('GET', `practice/runs?before=${wrong}`)).status, wrong).toBe(400);
    expect((await call('GET', 'practice/runs/nobody')).status).toBe(404);
    expect((await call('GET', `practice/runs/${randomUUID()}`)).status).toBe(404);
    for (const run of body.runs.slice(0, 3)) {
      const whole = (await call<PracticeRun>('GET', `practice/runs/${run.id}`)).body;
      expect(whole).toMatchObject(run);
      expect(whole.comparisons[0]!.answer).toBe(run.answer);
    }
    expect(before).toBeLessThan(body.count);
  });

  it('tells no price of a match, and nothing a provider calls its own', async () => {
    const page = await call<PracticeResponse>('GET', 'practice');
    const run = await call<PracticeRun>('GET', `practice/runs/${page.body.runs[0]!.id}`);
    for (const answer of [page.body, run.body])
      expect(JSON.stringify(answer)).not.toMatch(/fixture|odds|bookmaker|b365|api_football/i);
  });

  it('refuses a choice of one week, before its sums and without counting it', async () => {
    const counted = await count();
    // The first half-year's matches all on its first day.
    const columns = MADE.columns.map((column) => {
      if (column.name !== 'day') return column;
      const bytes = new Uint8Array(column.bytes);
      const days = new DataView(bytes.buffer);
      for (let i = 1; i < MATCHES / 4; i += 1) days.setInt32(i * 4, days.getInt32(0, true), true);
      return { ...column, bytes };
    });
    await makeEdition(MADE.sums, columns);
    expect(await ask(DIALS, { periods: ['2024-H2'] })).toMatchObject({
      status: 409,
      body: { message: REFUSED.few },
    });
    expect(await count()).toBe(counted);
    // The same question of another table is another run.
    expect((await ask(DIALS)).status).toBe(201);
  });

  it('reads the table once, however many ask at the same moment', async () => {
    await makeEdition();
    const store = app.get(PracticeStore) as unknown as { load: (id: string) => Promise<unknown> };
    const load = vi.spyOn(store, 'load');
    const all = await Promise.all([1, 2, 3].map(() => call<PracticeResponse>('GET', 'practice')));
    expect(all.map((answer) => answer.status)).toEqual([200, 200, 200]);
    expect(load).toHaveBeenCalledTimes(1);
    load.mockRestore();
    const { rows } = await pool.query<{ name: string }>(
      `SELECT name FROM competition WHERE id = ANY ($1) ORDER BY id`,
      [leagues],
    );
    expect(all[0]!.body.edition!.competitions.map((one) => one.name)).toEqual(
      rows.map((row) => row.name),
    );
  });

  it('answers nothing from an edition whose bytes are not the ones that were stored', async () => {
    const sums = new Uint8Array(MADE.sums);
    sums[17]! ^= 1;
    await makeEdition(sums);
    expect((await call('GET', 'practice')).status).toBe(500);
    expect((await ask({ ...DIALS, shots: 55 })).status).toBe(500);
    // The newest is read again at every question: a good one after it is used.
    await makeEdition();
    expect((await call('GET', 'practice')).status).toBe(200);
    expect(await app.get(PracticeStore).edition()).toMatchObject({ id: editions.at(-1) });
  });
});
