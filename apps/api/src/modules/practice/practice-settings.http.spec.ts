import type { PracticeResponse, PracticeRun, PracticeSetting } from '@fmip/contracts';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule, PG_POOL } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { TURN_MS, holdTurn } from '../../testing/one-at-a-time';
import { madeEdition, storeEdition } from '../../testing/practice-table';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { forecaster } from './internal/arithmetic';
import { PracticeStore } from './internal/practice-store';
import { PracticeSettings, SETTING_REFUSED, levelOf } from './internal/settings';
import { PracticeForecasts } from './practice-forecasts.service';
import { PracticeScheduler } from './practice-scheduler.service';
import { PracticeVerdicts } from './practice-verdicts.service';
import { type Ending, judgementOf } from './internal/verdict';
import { ForecastService } from '../forecast/forecast.service';
import { POINTS } from './internal/arithmetic';
import { PracticeModule } from './practice.module';

/**
 * Frozen settings of the practice page (T-2508, D-662): five places, the level
 * and the count set by the server, forecasts written before a match begins or
 * never, and nothing of how a setting does before its verdict. The verdict
 * itself (T-2510): once, two days after the day that fills the count.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const RUN = `freeze_${Date.now().toString(36)}`;
const PEOPLE = ['one', 'two'].map((who) => ({
  id: randomUUID(),
  username: `${RUN}_${who}`,
  display_name: `Person ${who}`,
}));
const MADE = madeEdition();
const HOUR = 60 * 60 * 1000;
const SCORES = `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', $2, 0)`;

type Places = Pick<PracticeResponse, 'places' | 'ended' | 'next_level'> & { message: string };

const NO_DATABASE = DATABASE_URL === undefined || DATABASE_URL === '';
/** A thousand matches are written for a full count, beside all else that a machine is doing. */
const SLOW = { timeout: 60_000 };
describe.skipIf(NO_DATABASE)('the frozen settings', SLOW, () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let done: () => Promise<void>;
  let person: (typeof PEOPLE)[number] | null;
  let forecasts: PracticeForecasts;
  let edition: string;
  const editions: string[] = [];
  const league = { competitions: [] as string[], seasons: [] as string[], teams: [] as string[] };
  let fixtures: string[] = [];

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown) {
    const answer = await app.inject({
      method,
      url: `/console/${path}`,
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: answer.statusCode, headers: answer.headers, body: answer.json<T>() };
  }
  let dial = 0;
  /** A run nobody has asked for yet. */
  async function aRun(more: object = {}): Promise<string> {
    dial += 5;
    const dials = { strength: 50 + (dial % 100), shots: 5 + Math.floor(dial / 100) * 5, cards: 10 };
    const made = await call<PracticeRun>('POST', 'practice/runs', { dials, ...more });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.id;
  }
  const freeze = (run_id: string, more: object = {}) =>
    call<Places>('POST', 'practice/settings', {
      run_id,
      name: 'Half the shots',
      reason: 'To see',
      ...more,
    });
  const stop = (id: string, body: unknown = { reason: 'Enough' }) =>
    call<Places>('POST', `practice/settings/${id}/stop`, body);
  const places = async (): Promise<(PracticeSetting | null)[]> =>
    (await call<PracticeResponse>('GET', 'practice')).body.places;
  async function frozen(): Promise<PracticeSetting> {
    const run = await aRun();
    const made = await freeze(run);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.places.find((one) => one?.run.id === run)!;
  }
  const ever = async (): Promise<number> =>
    (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM practice_setting`)).rows[0]!.n;

  async function aMatch(at: Date, status = 'scheduled'): Promise<string> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status) VALUES ($1, $2, $3, $4)`,
      [id, league.seasons[0], at, status],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, league.teams[0], league.teams[1]],
    );
    return id;
  }
  /** The row the model service makes on the eve of a match. */
  const aRow = async (fixture: string, numbers: (number | null)[] = [1, null, 0.5, 2]) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO practice_coming (edition_id, fixture_id, match_day, kickoff_at, home_team_id,
                                      away_team_id, base_home, base_away, numbers)
         VALUES ($1, $2, now(), now(), $2, $2, 0.4, 0.1, $3) RETURNING id`,
        [edition, fixture, JSON.stringify(numbers)],
      )
    ).rows[0]!.id;
  const said = async (setting: string) =>
    (
      await pool.query<{ coming_id: string; home: number; draw: number; away: number }>(
        `SELECT coming_id, p_home AS home, p_draw AS draw, p_away AS away
           FROM practice_forecast WHERE setting_id = $1`,
        [setting],
      )
    ).rows;
  const soon = (): Date => new Date(Date.now() + 2 * HOUR);

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    done = await holdTurn(pool, 'practice');
    person = PEOPLE[0]!;
    const module = await Test.createTestingModule({ imports: [DatabaseModule, PracticeModule] })
      .overrideProvider(CONSOLE_OPTIONS)
      .useValue({ secret: 'console-practice-'.repeat(3), cookieSecure: false })
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => person })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    forecasts = app.get(PracticeForecasts);
    for (const one of PEOPLE)
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, $3, 'x')`,
        [one.id, one.username, one.display_name],
      );
    for (const at of [0, 1, 2]) {
      const [competition, season, team] = [randomUUID(), randomUUID(), randomUUID()];
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, $2, 'league', 'international', 'men')`,
        [competition, `League ${at} ${RUN}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date)
         VALUES ($1, $2, '2026/27', '2026-07-01', '2027-06-30')`,
        [season, competition],
      );
      await pool.query(`INSERT INTO team (id, name, kind, gender) VALUES ($1, $2, 'club', 'men')`, [
        team,
        `Team ${at} ${RUN}`,
      ]);
      league.competitions.push(competition);
      league.seasons.push(season);
      league.teams.push(team);
    }
    edition = await storeEdition(pool, league.competitions, MADE);
    editions.push(edition);
    // Whoever's places were taken before this file had its turn.
    expect((await places()).every((one) => one === null)).toBe(true);
  }, TURN_MS);

  beforeEach(async () => {
    person = PEOPLE[0]!;
  });
  afterEach(async () => {
    await withTriggersOff(pool, async (client) => {
      const own = `SELECT s.id FROM practice_setting s WHERE s.frozen_by = ANY ($1)`;
      const people = PEOPLE.map((one) => one.id);
      await client.query(`DELETE FROM practice_verdict WHERE setting_id IN (${own})`, [people]);
      await client.query(`DELETE FROM practice_forecast WHERE setting_id IN (${own})`, [people]);
      await client.query(`DELETE FROM practice_coming WHERE edition_id = ANY ($1)`, [editions]);
      await client.query(`DELETE FROM practice_setting WHERE frozen_by = ANY ($1)`, [people]);
      await client.query(
        `UPDATE console_audit SET created_at = created_at - interval '1 day'
          WHERE actor_id = ANY ($1) AND created_at >= date_trunc('hour', now())`,
        [people],
      );
    });
    await pool.query(`DELETE FROM fixture WHERE id = ANY ($1)`, [fixtures]);
    fixtures = [];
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
    await pool.query(`DELETE FROM team WHERE id = ANY ($1)`, [league.teams]);
    await pool.query(`DELETE FROM season WHERE id = ANY ($1)`, [league.seasons]);
    await pool.query(`DELETE FROM competition WHERE id = ANY ($1)`, [league.competitions]);
    await app?.close();
    await done?.();
    await pool.end();
  });

  it('are for the console’s people alone, and a stranger learns nothing from a refusal', async () => {
    person = null;
    expect((await freeze(randomUUID(), { level: 1 })).status).toBe(401);
    expect((await stop('nobody', {})).status).toBe(401);
  });

  it('take a place, a count of matches and a level nobody chose', async () => {
    const before = await ever();
    const run = await aRun();
    const made = await freeze(run, {
      name: '  Half the shots ',
      reason: 'To see what it is worth',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const [first] = made.body.places;
    expect(first).toMatchObject({
      place: 1,
      name: 'Half the shots',
      reason: 'To see what it is worth',
      frozen_by: 'Person one',
      run: { id: run, frozen: true },
      matches_needed: 1000,
      counted: 0,
      missed: 0,
      coverage: 'not_supplied',
      last_updated_at: null,
      expected_on: null,
      ended_at: null,
      verdict: null,
    });
    expect(first!.level).toBeCloseTo(levelOf(before + 1), 6);
    expect(made.body.next_level).toBeCloseTo(levelOf(before + 2), 6);
    expect(await places()).toEqual(made.body.places);
    const { rows } = await pool.query(
      `SELECT actor_name, reason, previous, next FROM console_audit WHERE target_id = $1`,
      [first!.id],
    );
    expect(rows).toEqual([
      {
        actor_name: PEOPLE[0]!.username,
        reason: 'To see what it is worth',
        previous: null,
        next: expect.objectContaining({ run_id: run, place: 1, matches_needed: 1000 }),
      },
    ]);
    // Frozen once: the other person finds it running.
    person = PEOPLE[1]!;
    expect(await freeze(run)).toMatchObject({
      status: 409,
      body: { message: SETTING_REFUSED.running },
    });
  });

  it('are one in a hundred for each of the first five, and share 5% after that', () => {
    expect([1, 5, 6, 10].map(levelOf)).toEqual([0.01, 0.01, 0.05 / 6, 0.005]);
  });

  it('are five at a time, also when two people take the last place at once', async () => {
    const runs = [
      await aRun(),
      await aRun(),
      await aRun(),
      await aRun(),
      await aRun(),
      await aRun(),
    ];
    for (const run of runs.slice(0, 4)) expect((await freeze(run)).status).toBe(201);
    const last = await Promise.all(runs.slice(4).map((run) => freeze(run)));
    expect(last.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(last.find((answer) => answer.status === 409)!.body.message).toBe(SETTING_REFUSED.full);
    const taken = await places();
    expect(taken.map((one) => one?.place)).toEqual([1, 2, 3, 4, 5]);

    // Stopping the second one frees its place, and only that one.
    const second = taken[1]!;
    expect((await stop(second.id, {})).status).toBe(400);
    expect((await stop(randomUUID())).status).toBe(404);
    person = PEOPLE[1]!;
    const stopped = await stop(second.id, { reason: 'Another is better' });
    expect(stopped.status).toBe(200);
    expect(stopped.body.places.map((one) => one?.place ?? null)).toEqual([1, null, 3, 4, 5]);
    expect(stopped.body.ended[0]).toMatchObject({
      id: second.id,
      ended_by: 'Person two',
      ended_why: 'Another is better',
      expected_on: null,
    });
    expect((await call<PracticeRun>('GET', `practice/runs/${second.run.id}`)).body.frozen).toBe(
      false,
    );
    expect(await stop(second.id)).toMatchObject({
      status: 409,
      body: { message: SETTING_REFUSED.ended },
    });
    const { rows } = await pool.query<{ previous: unknown }>(
      `SELECT previous FROM console_audit WHERE target_id = $1 AND action = 'practice.setting_stopped'`,
      [second.id],
    );
    expect(rows).toEqual([
      { previous: { place: 2, name: second.name, frozen_at: second.frozen_at } },
    ]);
    // Its run may be tried again, and is counted as one more.
    const again = await freeze(second.run.id);
    expect([again.status, again.body.places[1]?.run.id]).toEqual([201, second.run.id]);
    expect(again.body.places[1]!.level).toBeCloseTo(levelOf(await ever()), 6);
  });

  it('are refused what is no setting to be judged, and what nobody may send', async () => {
    const part = await aRun({ competitions: [league.competitions[0]] });
    expect(await freeze(part)).toMatchObject({
      status: 409,
      body: { message: SETTING_REFUSED.part },
    });
    expect((await freeze(randomUUID())).status).toBe(404);
    const run = await aRun();
    for (const wrong of [
      { run_id: 'nobody' },
      { name: '' },
      { name: '  ' },
      { name: 'x'.repeat(61) },
      { name: 'two\nlines' },
      { name: 'turned \u202Eround' },
      { name: 'a@example.test' },
      { name: 5 },
      { reason: '' },
      { reason: 'ask someone@example.test' },
      { level: 0.05 },
      { place: 1 },
      { matches_needed: 2000 },
    ])
      expect((await freeze(run, wrong)).status, JSON.stringify(wrong)).toBe(400);
    expect(await places()).toEqual([null, null, null, null, null]);
    const older = edition;
    edition = await storeEdition(pool, league.competitions, MADE);
    editions.push(edition);
    expect(older).not.toBe(edition);
    expect(await freeze(run)).toMatchObject({
      status: 409,
      body: { message: SETTING_REFUSED.older },
    });
  });

  it('are ten an hour from a person, and stopping one is never refused for that', async () => {
    const one = await frozen();
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `INSERT INTO console_audit (actor_id, actor_name, action, target_type, target_id, reason)
         SELECT $1, $2, 'practice.setting_frozen', 'practice_setting', 'spec', 'spec' FROM generate_series(1, 9)`,
        [PEOPLE[0]!.id, PEOPLE[0]!.username],
      );
    });
    const run = await aRun();
    const refused = await freeze(run);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect((await stop(one.id)).status).toBe(200);
    person = PEOPLE[1]!;
    expect((await freeze(run)).status).toBe(201);
  });

  it('say of each match to come what their own weights say, once', async () => {
    const setting = await frozen();
    const match = await aMatch(soon());
    // Minutes before it: near midnight, a match of the next day waits for nothing until then.
    const later = async () =>
      (await app.get(PracticeSettings).shown(new Date(soon().getTime() - HOUR / 12))).places[0]!;
    expect((await places())[0]!.coverage).toBe('not_supplied');
    // The job meets a new setting within ten minutes: after that, nothing at all is late too.
    expect(await later()).toMatchObject({ coverage: 'delayed', last_updated_at: null });
    const row = await aRow(match);
    expect(await forecasts.run()).toEqual({ written: 1, late: 0 });
    const { table } = (await app.get(PracticeStore).edition())!;
    const { home, draw, away } = forecaster(
      table,
      setting.run.dials,
    )({
      base: [0.4, 0.1],
      numbers: [1, null, 0.5, 2],
    });
    const [forecast] = await said(setting.id);
    expect(forecast).toEqual({ coming_id: row, home, draw, away });
    expect(await forecasts.run()).toEqual({ written: 0, late: 0 });

    // A second setting and a second match, after the first run.
    const other = await frozen();
    await aRow(await aMatch(soon()), [0, 1, 1, 0]);
    const first = await later();
    expect(first).toMatchObject({ coverage: 'delayed', counted: 0, missed: 0 });
    expect(first.last_updated_at).not.toBeNull();
    expect(await forecasts.run()).toEqual({ written: 3, late: 0 });
    expect([(await said(setting.id)).length, (await said(other.id)).length]).toEqual([2, 2]);
    expect((await places()).slice(0, 2).map((one) => one!.coverage)).toEqual([
      'available',
      'available',
    ]);

    // A stopped one says nothing more.
    await stop(other.id);
    await aRow(await aMatch(soon()));
    expect(await forecasts.run()).toEqual({ written: 1, late: 0 });
    expect(await said(other.id)).toHaveLength(2);
  });

  it('stay on their own table after a newer one is made', async () => {
    const setting = await frozen();
    const row = await aRow(await aMatch(soon()));
    editions.push(await storeEdition(pool, league.competitions, MADE));
    expect(await forecasts.run()).toEqual({ written: 1, late: 0 });
    expect(await said(setting.id)).toEqual([expect.objectContaining({ coming_id: row })]);
    edition = editions.at(-1)!;
  });

  it('say nothing of a match that has begun, also when it begins while they are being written', async () => {
    const setting = await frozen();
    const [begun, next, other] = [await aMatch(soon()), await aMatch(soon()), await aMatch(soon())];
    const rows = [await aRow(begun), await aRow(next), await aRow(other)];
    await pool.query(`UPDATE fixture SET status = 'live', first_live_at = now() WHERE id = $1`, [
      begun,
    ]);
    const store = app.get(PracticeStore);
    const read = store.editionOf.bind(store);
    const late = vi.spyOn(store, 'editionOf').mockImplementation(async (id) => {
      await pool.query(`UPDATE fixture SET status = 'live', first_live_at = now() WHERE id = $1`, [
        next,
      ]);
      return read(id);
    });
    try {
      expect(await forecasts.run()).toEqual({ written: 1, late: 1 });
    } finally {
      late.mockRestore();
    }
    expect((await said(setting.id)).map((one) => one.coming_id)).toEqual([rows[2]]);
    expect(await forecasts.run()).toEqual({ written: 0, late: 0 });
  });

  it('are not held up by one setting or one match that breaks, and the run has failed', async () => {
    const [first, second] = [await frozen(), await frozen()];
    const rows = [await aRow(await aMatch(soon())), await aRow(await aMatch(soon()))];
    const table = vi
      .spyOn(app.get(PracticeStore), 'editionOf')
      .mockRejectedValueOnce(new Error('this table is broken'));
    const database = app.get<Pool>(PG_POOL);
    const ask = database.query.bind(database) as (...of: unknown[]) => Promise<unknown>;
    const one = vi.spyOn(database, 'query').mockImplementation(((...of: unknown[]) => {
      const values = of[1] as unknown[] | undefined;
      return String(of[0]).includes('INSERT INTO practice_forecast') && values?.[1] === rows[0]
        ? Promise.reject(new Error('this match is broken'))
        : ask(...of);
    }) as never);
    try {
      await expect(forecasts.run()).rejects.toThrow(
        /^practice forecasts not made for 2: Error: this table is broken$/,
      );
    } finally {
      table.mockRestore();
      one.mockRestore();
    }
    expect(await said(first.id)).toEqual([]);
    expect((await said(second.id)).map((its) => its.coming_id)).toEqual([rows[1]]);
    // The next one makes what the last could not.
    expect(await forecasts.run()).toEqual({ written: 3, late: 0 });
  });

  it('count a match by the forecast of the day it was played on, and say nothing of how they did', async () => {
    const setting = await frozen();
    const day = (days: number) => new Date(Date.now() + days * 24 * HOUR);
    /** A match played yesterday with a row of the day `made`, and a forecast written then. */
    async function played(made: number, wrote: number, status = 'finished'): Promise<string> {
      const match = await aMatch(day(-1), status);
      const row = await (async () => {
        let id = '';
        await withTriggersOff(pool, async (client) => {
          id = (
            await client.query<{ id: string }>(
              `INSERT INTO practice_coming (edition_id, fixture_id, match_day, kickoff_at, home_team_id,
                                            away_team_id, base_home, base_away, numbers)
               VALUES ($1, $2, ($3::timestamptz AT TIME ZONE 'UTC')::date, $3, $4, $5, 0.4, 0.1, '[1, 1, 1, 1]')
               RETURNING id`,
              [edition, match, day(made), league.teams[0], league.teams[1]],
            )
          ).rows[0]!.id;
          await client.query(
            `INSERT INTO practice_forecast (setting_id, coming_id, p_home, p_draw, p_away, made_at)
             VALUES ($1, $2, 0.5, 0.25, 0.25, $3)`,
            [setting.id, id, new Date(day(-1).getTime() + wrote * HOUR)],
          );
        });
        return id;
      })();
      expect(row).not.toBe('');
      if (status === 'finished') await pool.query(SCORES, [match, 3]);
      return match;
    }
    await withTriggersOff(pool, async (client) => {
      await client.query(`UPDATE practice_setting SET frozen_at = $2 WHERE id = $1`, [
        setting.id,
        day(-3),
      ]);
    });
    const good = await played(-1, -5);
    // Its row is of the day before: it was moved, and the new day has no row.
    await played(-2, -5);
    // Written after it began, by a clock that was wrong.
    await played(-1, 1);
    await played(-1, -5, 'cancelled');
    // Before this setting was there.
    await pool.query(SCORES, [await aMatch(day(-4), 'finished'), 1]);
    const now = (await places())[0]!;
    expect(now).toMatchObject({ counted: 1, missed: 2, verdict: null });

    // The same answer to the letter, whoever won.
    await pool.query(`UPDATE fixture_score SET home = 0, away = 4 WHERE fixture_id = $1`, [good]);
    expect((await places())[0]).toEqual(now);
    expect(Object.keys(now).sort()).toEqual(
      [
        ...['id', 'place', 'name', 'run', 'frozen_by', 'frozen_at', 'reason', 'matches_needed'],
        ...['level', 'counted', 'missed', 'last_updated_at', 'coverage', 'expected_on'],
        ...['ended_at', 'ended_by', 'ended_why', 'verdict'],
      ].sort(),
    );
    // Turned round since: a forecast of the other team at home is none of this match.
    await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = $1`, [good]);
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [good, league.teams[1], league.teams[0]],
    );
    expect((await places())[0]).toMatchObject({ counted: 0, missed: 3 });
  });

  it('are late for a match only once its row could be there: the next day’s are made from 23:40 UTC', async () => {
    const setting = await frozen();
    await aRow(await aMatch(soon()));
    expect((await forecasts.run()).written).toBe(1);
    const midnight = new Date(
      `${new Date(Date.now() + 48 * HOUR).toISOString().slice(0, 10)}T00:00:00Z`,
    );
    const at = (minutes: number) => new Date(midnight.getTime() + minutes * 60_000);
    await aMatch(at(30));
    const settings = app.get(PracticeSettings);
    const seen = async (minutes: number) =>
      (await settings.shown(at(minutes))).places.find((one) => one?.id === setting.id)!.coverage;
    expect(await Promise.all([-240, -11, -9, 5].map(seen))).toEqual([
      'available',
      'available',
      'delayed',
      'delayed',
    ]);
    // Another match, of that day and beyond six hours, waits for nothing yet.
    await pool.query(`UPDATE fixture SET kickoff_at = $2 WHERE id = $1`, [
      fixtures.at(-1),
      at(480),
    ]);
    expect(await seen(5)).toBe('available');
  });

  it('keep the day of the verdict once the count is full', async () => {
    const setting = await frozen();
    const start = Date.now() - 60 * 24 * HOUR;
    const ids = Array.from({ length: 1100 }, () => randomUUID());
    fixtures.push(...ids);
    await withTriggersOff(pool, async (client) => {
      await client.query(`UPDATE practice_setting SET frozen_at = $2 WHERE id = $1`, [
        setting.id,
        new Date(start),
      ]);
      await client.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         SELECT id, $2, $3::timestamptz + n * interval '1 hour', 'finished'
           FROM unnest($1::uuid[]) WITH ORDINALITY AS one (id, n)`,
        [ids, league.seasons[0], new Date(start)],
      );
      await client.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away)
         SELECT id, 'full_time', 1, 0 FROM unnest($1::uuid[]) AS one (id)`,
        [ids],
      );
      await client.query(
        `WITH row AS (
           INSERT INTO practice_coming (edition_id, fixture_id, match_day, kickoff_at, home_team_id,
                                        away_team_id, base_home, base_away, numbers)
           SELECT $1, id, (kickoff_at AT TIME ZONE 'UTC')::date, kickoff_at, $3, $4, 0.4, 0.1, '[1, 1, 1, 1]'
             FROM fixture WHERE id = ANY ($2)
           RETURNING id, kickoff_at)
         INSERT INTO practice_forecast (setting_id, coming_id, p_home, p_draw, p_away, made_at)
         SELECT $5, id, 0.5, 0.25, 0.25, kickoff_at - interval '5 hours' FROM row`,
        [edition, ids, league.teams[0], league.teams[1], setting.id],
      );
    });
    // Neither the hundred after it nor a match ahead moves the day: the thousandth filled the count.
    await aMatch(soon());
    const expected = new Date(start + 1000 * HOUR + 3 * 24 * HOUR).toISOString().slice(0, 10);
    expect((await places())[0]).toMatchObject({ counted: 1100, missed: 0, expected_on: expected });
  });

  it('expect their verdict two days after the day that fills the count', async () => {
    const setting = await frozen();
    expect(setting.expected_on).toBeNull();
    const ids = Array.from({ length: 1000 }, () => randomUUID());
    const first = Date.now() + 60 * 24 * HOUR;
    fixtures.push(...ids);
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       SELECT id, $2, $3::timestamptz + n * interval '1 hour', 'scheduled'
         FROM unnest($1::uuid[]) WITH ORDINALITY AS one (id, n)`,
      [ids, league.seasons[0], new Date(first)],
    );
    const last = new Date(first + 1000 * HOUR);
    const expected = new Date(last.getTime() + 3 * 24 * HOUR).toISOString().slice(0, 10);
    expect((await places())[0]!.expected_on).toBe(expected);
  });

  it('start no queue in a test', () => {
    expect(PracticeScheduler.enabled({})).toBe(false);
    expect(PracticeScheduler.enabled({ INGESTION_SCHEDULE: 'on' })).toBe(true);
  });

  describe('get a verdict', () => {
    const DAY = 24 * HOUR;
    /** Midnight UTC, thirty days ago. */
    const START = Math.floor(Date.now() / DAY) * DAY - 30 * DAY;
    /**
     * 52 matches a day from the first day on: the thousandth is on the twentieth, and
     * its day is the verdict's last. Those of the two days after it are played in time
     * for the verdict, and are none of its matches.
     */
    const ids = (): string[] => Array.from({ length: 1144 }, () => randomUUID());
    const LAST = new Date(START + 20 * DAY).toISOString().slice(0, 10);
    const dueAt = (hours: number): Date => new Date(START + 23 * DAY + hours * HOUR);

    /**
     * A setting frozen before all of them, with a row and a forecast of each.
     * `knows` is the chance it gave to what came; the scores go round.
     */
    async function judged(knows: number): Promise<{ setting: PracticeSetting; matches: string[] }> {
      const setting = await frozen();
      const matches = ids();
      fixtures.push(...matches);
      await withTriggersOff(pool, async (client) => {
        await client.query(`UPDATE practice_setting SET frozen_at = $2 WHERE id = $1`, [
          setting.id,
          new Date(START),
        ]);
        await client.query(
          `INSERT INTO fixture (id, season_id, kickoff_at, status)
           SELECT id, $2, $3::timestamptz + ((n - 1) / 52 + 1) * interval '1 day'
                          + (n % 20) * interval '1 hour', 'finished'
             FROM unnest($1::uuid[]) WITH ORDINALITY AS one (id, n)`,
          [matches, league.seasons[0], new Date(START)],
        );
        await client.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away)
           SELECT id, 'full_time', CASE n % 3 WHEN 0 THEN 2 ELSE 1 END, CASE n % 3 WHEN 2 THEN 3 ELSE 1 END
             FROM unnest($1::uuid[]) WITH ORDINALITY AS one (id, n)`,
          [matches],
        );
        await client.query(
          `WITH row AS (
             INSERT INTO practice_coming (edition_id, fixture_id, match_day, kickoff_at, home_team_id,
                                          away_team_id, base_home, base_away, numbers)
             SELECT $1, f.id, (kickoff_at AT TIME ZONE 'UTC')::date, kickoff_at, $3, $4, 0.4, 0.1,
                    jsonb_build_array((n % 7) / 7.0 - 0.5, null, (n % 5) / 5.0, 1)
               FROM fixture f JOIN unnest($2::uuid[]) WITH ORDINALITY AS one (id, n) USING (id)
             RETURNING id, fixture_id, kickoff_at)
           INSERT INTO practice_forecast (setting_id, coming_id, p_home, p_draw, p_away, made_at)
           SELECT $5, row.id, CASE WHEN x.home > x.away THEN $6::float8 ELSE (1 - $6::float8) / 2 END,
                  CASE WHEN x.home = x.away THEN $6::float8 ELSE (1 - $6::float8) / 2 END,
                  CASE WHEN x.home < x.away THEN $6::float8 ELSE (1 - $6::float8) / 2 END, kickoff_at - interval '5 hours'
             FROM row JOIN fixture_score x ON x.fixture_id = row.fixture_id`,
          [edition, matches, league.teams[0], league.teams[1], setting.id, knows],
        );
      });
      return { setting, matches };
    }
    const verdicts = () => app.get(PracticeVerdicts);

    /** Has `meanwhile` happen, for everybody else, right after the query that holds `after`. */
    function between(after: string, meanwhile: () => Promise<unknown>): { restore: () => void } {
      const database = app.get<Pool>(PG_POOL);
      const open = database.connect.bind(database) as (...of: unknown[]) => unknown;
      const seen = (client: PoolClient): PoolClient =>
        new Proxy(client, {
          get: (of, key) =>
            key !== 'query'
              ? (Reflect.get(of, key) as unknown)
              : async (sql: string, values?: unknown[]) => {
                  const found = await of.query(sql, values);
                  if (sql.includes(after)) await meanwhile();
                  return found;
                },
        });
      const spy = vi.spyOn(database, 'connect').mockImplementation(((...of: unknown[]) =>
        // With a callback it is the pool's own, for one query.
        of.length > 0 ? open(...of) : (open() as Promise<PoolClient>).then(seen)) as never);
      return { restore: () => spy.mockRestore() };
    }
    const page = async () => (await call<PracticeResponse>('GET', 'practice')).body;

    it('once, two days after the day that fills the count, also when two jobs run together', async () => {
      const { setting, matches } = await judged(0.45);
      // Put off, awarded and broken off: a forecast each, and no match for the verdict.
      for (const [at, status] of ['postponed', 'awarded', 'abandoned'].entries())
        await pool.query(`UPDATE fixture SET status = $2 WHERE id = $1`, [matches[at], status]);
      // Put off to the day after the last one, and played then.
      await pool.query(`UPDATE fixture SET kickoff_at = $2 WHERE id = $1`, [
        matches[3],
        new Date(START + 21 * DAY + 12 * HOUR),
      ]);
      // Played on its day, and nobody made its row.
      const without = await aMatch(new Date(START + 2 * DAY), 'finished');
      await pool.query(SCORES, [without, 1]);
      const site = vi
        .spyOn(app.get(ForecastService), 'publishedAt')
        .mockImplementation(async (asked) => {
          expect(asked).toHaveLength(1036);
          // As it stood when the numbers of the match were stored.
          const { rows } = await pool.query<{ made_at: Date }>(
            `SELECT made_at FROM practice_coming WHERE fixture_id = $1`,
            [asked[0]!.fixture_id],
          );
          expect(asked[0]!.at).toEqual(rows[0]!.made_at);
          return new Map([[asked[0]!.fixture_id, { home: 0.5, draw: 0.3, away: 0.2 }]]);
        });
      try {
        // The last minute before it: nothing is made, and nothing is told.
        expect(await verdicts().run(dueAt(-0.1))).toEqual({ made: 0 });
        expect((await places())[0]).toMatchObject({ counted: 1140, verdict: null });
        const made = await Promise.all([verdicts().run(dueAt(0)), verdicts().run(dueAt(0))]);
        expect(made.map((one) => one.made).sort()).toEqual([0, 1]);
      } finally {
        site.mockRestore();
      }
      expect(await verdicts().run(dueAt(1))).toEqual({ made: 0 });

      const { places: now, ended } = await page();
      expect(now.every((one) => one === null)).toBe(true);
      const shown = ended.find((one) => one.id === setting.id)!;
      expect(shown).toMatchObject({
        ...{ counted: 1036, missed: 1, expected_on: null, ended_by: null, ended_why: 'verdict' },
        verdict: { through_day: LAST, matches: 1036, days: 20, missed: 1, left_out: 4 },
      });
      const [first, second] = shown.verdict!.comparisons;
      expect([first!.against, first!.answer, second!.against]).toEqual([
        'strength',
        'better',
        'machine',
      ]);
      expect(first!.low).toBeGreaterThan(0);
      expect(shown.verdict!.lines.map((one) => [one.line, one.coverage, one.matches])).toEqual([
        ['usual_rates', 'available', 1036],
        ['strength', 'available', 1036],
        ['machine', 'available', 1036],
        ['published', 'limited', 1],
      ]);
      expect(shown.verdict!.lines[0]!.own_loss).toBeCloseTo(-Math.log(0.45), 6);

      const { rows: trail } = await pool.query(
        `SELECT actor_id, actor_name, action, previous, next FROM console_audit
          WHERE target_id = $1 AND action = 'practice.verdict_made'`,
        [setting.id],
      );
      expect(trail).toEqual([
        {
          actor_id: null,
          actor_name: 'automation',
          action: 'practice.verdict_made',
          previous: {
            ...{ place: 1, name: 'Half the shots' },
            frozen_at: expect.stringMatching(/^2\d{3}-\d\d-\d\dT.*Z$/) as string,
          },
          next: {
            ...{ through_day: LAST, matches: 1036, answer: 'better' },
            machine: second!.answer,
          },
        },
      ]);
    });

    it('that says the same again from what it kept, after a result is corrected', async () => {
      const { setting, matches } = await judged(0.3);
      // Said to be put off, and played after all, as is known only between the verdict's own
      // reads: it is left out, and not one that nobody made a forecast of.
      const state = (status: string) =>
        pool.query(`UPDATE fixture SET status = $2 WHERE id = $1`, [matches[70], status]);
      await state('postponed');
      const late = between('SELECT one.*', () => state('finished'));
      try {
        expect(await verdicts().run(dueAt(0))).toEqual({ made: 1 });
      } finally {
        late.restore();
      }
      const before = (await page()).ended.find((one) => one.id === setting.id)!;
      expect(before.verdict).toMatchObject({ matches: 1039, missed: 0, left_out: 1 });
      await pool.query(`UPDATE fixture_score SET home = 0, away = 9 WHERE fixture_id = ANY ($1)`, [
        matches.slice(0, 50),
      ]);
      await pool.query(`UPDATE fixture SET status = 'awarded' WHERE id = $1`, [matches[60]]);
      // The page tells what was said, and no more is counted.
      expect((await page()).ended.find((one) => one.id === setting.id)).toEqual(before);

      const { rows: kept } = await pool.query<{ evidence: [string, Ending][]; gain: number }>(
        `SELECT evidence, gain FROM practice_verdict WHERE setting_id = $1`,
        [setting.id],
      );
      const { rows } = await pool.query<{
        id: string;
        day: number;
        base_home: number;
        base_away: number;
        numbers: (number | null)[];
        home: number;
        draw: number;
        away: number;
      }>(
        `SELECT c.id, c.match_day - DATE '1970-01-01' AS day, c.base_home, c.base_away, c.numbers,
                p.p_home AS home, p.p_draw AS draw, p.p_away AS away
           FROM practice_coming c JOIN practice_forecast p ON p.coming_id = c.id
          WHERE p.setting_id = $1`,
        [setting.id],
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      const { table } = await app.get(PracticeStore).editionOf(edition);
      const again = judgementOf(
        table,
        kept[0]!.evidence.map(([id, ending]) => {
          const { day, base_home, base_away, numbers, ...said } = byId.get(id)!;
          return { day, base: [base_home, base_away], numbers, said, published: null, ending };
        }),
        setting.level,
      );
      expect(again.strength.gain).toBe(kept[0]!.gain);
      expect(again).toMatchObject({ matches: 1039, days: 20 });
      expect(before.verdict!.comparisons[0]!.gain).toBeCloseTo(again.strength.gain, 5);
      // A point is a thousandth of log loss: what was given 30% costs more than a blind guess.
      expect(again.strength.gain).toBeLessThan(POINTS * (Math.log(3) + Math.log(0.3)) + 20);
    });

    it('not when a person has stopped it, and not at the cost of the forecasts', async () => {
      const { setting } = await judged(0.45);
      expect((await stop(setting.id)).status).toBe(200);
      expect(await verdicts().run(dueAt(0))).toEqual({ made: 0 });
      const calls: string[] = [];
      const job = new PracticeScheduler(
        { run: () => (calls.push('forecasts'), Promise.reject(new Error('one broke'))) } as never,
        { run: () => (calls.push('verdicts'), Promise.reject(new Error('another did'))) } as never,
        {} as never,
      );
      await expect(job.work()).rejects.toThrow('Error: one broke; Error: another did');
      expect(calls).toEqual(['forecasts', 'verdicts']);
    });
  });
});
