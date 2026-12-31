import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The tables of the practice page (T-2499, D-662): a run cannot leave the
 * count, an edition is whole and closed, a frozen setting ends once, and
 * nothing about a match is written once it has begun, whoever writes it.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

const HASH = (letter: string): string => letter.repeat(64);
const PLAIN = [
  ['fixture', 16],
  ['day', 4],
  ['competition', 1],
  ['period', 1],
  ['outcome', 1],
  ['base_home', 4],
  ['base_away', 4],
  ['start_home', 4],
  ['start_away', 4],
  ['alone_home', 4],
  ['alone_away', 4],
  ['family:shots:home', 4],
  ['family:shots:away', 4],
] as const;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the practice tables', () => {
  let client: Client;
  let person: string;
  let edition: string;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query('BEGIN');
    person = await one(
      `INSERT INTO console_user (username, display_name, password_hash)
       VALUES ('practice_spec', 'Spec', 'x') RETURNING id`,
    );
    edition = await anEdition(900_001);
    await whole(edition);
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  async function one(sql: string, values: unknown[] = []): Promise<string> {
    const { rows } = await client.query<{ id: string }>(sql, values);
    return rows[0]!.id;
  }
  /** What the database answers to a statement it refuses: its code, and the rule's name. */
  async function refused(sql: string, values: unknown[] = []): Promise<string> {
    await client.query('SAVEPOINT s');
    try {
      await client.query(sql, values);
      return 'taken';
    } catch (error) {
      const { code, constraint } = error as { code: string; constraint?: string };
      return constraint === undefined ? code : `${code} ${constraint}`;
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT s');
    }
  }

  const anEdition = (number: number): Promise<string> =>
    one(
      `INSERT INTO practice_edition (number, recipe, families, competitions, periods, fit, first_day,
                                     last_day, learned_to, matches, records_sha256, content_sha256,
                                     built_at, built_by, reason)
       VALUES ($1, 'practice-table@1.0.0', '[{"key":"shots","version":1,"covered":0.8}]',
               ARRAY[gen_random_uuid()], ARRAY['2025/2'], '{}', '2025-07-01', '2025-12-31',
               '2025-12-31', 3, $2, $3, '2001-01-01', 'the spec', 'the spec') RETURNING id`,
      [number, HASH('a'), HASH('b')],
    );
  const column = `INSERT INTO practice_column (edition_id, name, width, bytes) VALUES ($1, $2, $3, $4)`;
  async function whole(id: string): Promise<void> {
    for (const [name, width] of PLAIN)
      await client.query(column, [id, name, width, Buffer.alloc(3 * width)]);
  }

  const RUN = `INSERT INTO practice_run (number, edition_id, question, question_sha256, method, matches,
                                         gain, spread, bar, answer, result, run_by, run_at)
    VALUES ((SELECT coalesce(max(number), 0) + $5 FROM practice_run), $1, '{"dials":{"shots":50}}', $3,
            'practice-run@1', 3, $4, 1, 1.96, 'no_difference', '{}', $2, '2001-01-01') RETURNING id`;
  const run = (letter = 'c'): Promise<string> => one(RUN, [edition, person, HASH(letter), 0.5, 1]);

  const SETTING = `INSERT INTO practice_setting (run_id, place, name, reason, matches_needed, level, frozen_by)
    VALUES ($1, $2, 'Shots at half', 'the spec', $4, 0.01, $3) RETURNING id`;
  const setting = async (place = 1, letter = 'c'): Promise<string> =>
    one(SETTING, [await run(letter), place, person, 1000]);

  /** A match of the spec's own, kicking off that many minutes from now. */
  async function match(minutes: number, status = 'scheduled'): Promise<string> {
    const competition = await one(
      `INSERT INTO competition (name, kind, scope, gender)
       VALUES ('Practice spec', 'league', 'continental', 'men') RETURNING id`,
    );
    const season = await one(
      `INSERT INTO season (id, competition_id, label, start_date, end_date)
       VALUES (gen_random_uuid(), $1, 'spec', '2099-01-01', '2099-12-31') RETURNING id`,
      [competition],
    );
    return one(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       VALUES (gen_random_uuid(), $1, now() + make_interval(mins => $2), $3) RETURNING id`,
      [season, minutes, status],
    );
  }
  const COMING = `INSERT INTO practice_coming (edition_id, fixture_id, through_day, kickoff_at, base_home,
                    base_away, start_home, start_away, alone_home, alone_away, effects, made_at)
    SELECT $1, f.id, (f.kickoff_at AT TIME ZONE 'UTC')::date - $3::int, f.kickoff_at, 0.4, 0, 0.4, 0, 0.5,
           -0.1, '{"shots":[0.1,-0.1]}', '2001-01-01'
      FROM fixture f WHERE f.id = $2 RETURNING id`;
  const coming = (fixture: string, daysBefore = 1, of = edition): Promise<string> =>
    one(COMING, [of, fixture, daysBefore]);
  const FORECAST = `INSERT INTO practice_forecast (setting_id, coming_id, p_home, p_draw, p_away)
    VALUES ($1, $2, $3, 0.25, 0.25)`;
  const VERDICT = `INSERT INTO practice_verdict (setting_id, through_day, matches, gain, low, high, answer,
                                                 method, result, evidence)
    SELECT $1, '2099-01-01', $2::int, 0, -1, 1, 'no_difference', 'practice-verdict@1', '{}',
           coalesce(jsonb_agg(jsonb_build_array(g, 0)), '[]') FROM generate_series(1, $2::int) g`;

  it('refuse a change, a deletion and an emptying, but for the one end of a setting', async () => {
    const id = await setting();
    const row = await coming(await match(600));
    await client.query(FORECAST, [id, row, 0.5]);
    await client.query(VERDICT, [id, 1000]);
    for (const [table, change] of [
      ['practice_edition', `reason = 'another'`],
      ['practice_column', `width = 4`],
      ['practice_run', `note = 'another'`],
      ['practice_coming', `base_home = 0`],
      ['practice_forecast', `p_home = 0.4`],
      ['practice_verdict', `gain = 0.5`],
    ] as const) {
      expect([table, await refused(`UPDATE ${table} SET ${change}`)]).toEqual([table, '23001']);
      expect([table, await refused(`DELETE FROM ${table}`)]).toEqual([table, '23001']);
    }
    expect(await refused(`DELETE FROM practice_setting`)).toBe('23001');
    for (const change of [`place = 2`, `matches_needed = 6000`, `level = 0.05`, `name = 'another'`])
      expect(await refused(`UPDATE practice_setting SET ${change}`)).toBe('23001');
    expect(await refused('TRUNCATE practice_forecast')).toBe('23001');
  });

  it('take an edition only whole, and close it with its transaction', async () => {
    const half = await anEdition(900_002);
    expect(await refused('SET CONSTRAINTS practice_edition_whole IMMEDIATE')).toBe(
      '23514 practice_edition_whole',
    );
    expect(await refused(column, [half, 'day', 4, Buffer.alloc(11)])).toBe(
      '23514 practice_column_length',
    );
    await whole(half);
    expect(await refused('SET CONSTRAINTS practice_edition_whole IMMEDIATE')).toBe('taken');

    // One committed earlier: written here without the triggers, a day old.
    await client.query(`SET LOCAL session_replication_role = 'replica'`);
    const old = await anEdition(900_003);
    await client.query(`SET LOCAL session_replication_role = 'origin'`);
    expect(await refused(column, [old, 'day', 4, Buffer.alloc(12)])).toBe('23001');
  });

  it('number the runs one after the other, and take a question once', async () => {
    await run();
    expect(await refused(RUN, [edition, person, HASH('d'), 0.5, 2])).toBe(
      '23514 practice_run_next',
    );
    expect(await refused(RUN, [edition, person, HASH('d'), 0.5, 0])).toBe(
      '23514 practice_run_next',
    );
    expect(await refused(RUN, [edition, person, HASH('c'), 0.5, 1])).toBe(
      '23505 practice_run_question_once',
    );
    expect(await refused(RUN, [edition, person, HASH('d'), 'NaN', 1])).toBe(
      '23514 practice_run_numbers',
    );
    expect(await refused(RUN, [edition, person, HASH('d'), 0.5, 1])).toBe('taken');
  });

  it('hold five running settings, each run in one place, and end one once', async () => {
    const first = await setting(1, 'c');
    for (const [place, letter] of [
      [2, 'd'],
      [3, 'e'],
      [4, 'f'],
      [5, '0'],
    ] as const)
      await setting(place, letter);
    const sixth = await run('1');
    expect(await refused(SETTING, [sixth, 6, person, 1000])).toMatch(/^23514/);
    expect(await refused(SETTING, [sixth, 5, person, 1000])).toBe(
      '23505 practice_setting_place_idx',
    );
    expect(await refused(SETTING, [sixth, 5, person, 999])).toMatch(/^23514/);

    // Nobody's name is a verdict's alone; a person gives a reason.
    const END = `UPDATE practice_setting SET ended_at = '2001-01-01', ended_by = $2, ended_why = $3 WHERE id = $1`;
    expect(await refused(END, [first, null, 'its verdict'])).toBe(
      '23514 practice_setting_ended_by',
    );
    expect(await refused(END, [first, person, null])).toBe('23514 practice_setting_end');
    await client.query(END, [first, person, 'a better idea']);
    expect(await refused(END, [first, person, 'again'])).toBe('23001');
    expect(
      await refused(
        `UPDATE practice_setting SET ended_at = NULL, ended_by = NULL, ended_why = NULL WHERE id = $1`,
        [first],
      ),
    ).toBe('23001');
    // Its place is free again.
    expect(await refused(SETTING, [sixth, 1, person, 1000])).toBe('taken');
  });

  it('take nothing about a match that has begun, nor a day it was played on', async () => {
    const row = await coming(await match(600));
    expect(await refused(COMING, [edition, await match(-1), 1])).toBe('PL001');
    expect(await refused(COMING, [edition, await match(600, 'live'), 1])).toBe('PL001');
    expect(await refused(COMING, [edition, await match(600, 'cancelled'), 1])).toBe('PL001');
    expect(await refused(COMING, [edition, await match(600), 0])).toBe(
      '23514 practice_coming_earlier_days',
    );

    const id = await setting();
    expect(await refused(FORECAST, [id, row, 0.4])).toBe('23514 practice_forecast_whole');
    expect(await refused(FORECAST, [id, row, 0.5])).toBe('taken');
    // The row was made in time; the match began before the forecast.
    await client.query(
      `UPDATE fixture SET kickoff_at = clock_timestamp()
                         WHERE id = (SELECT fixture_id FROM practice_coming WHERE id = $1)`,
      [row],
    );
    expect(await refused(FORECAST, [id, row, 0.5])).toBe('PL001');
  });

  it('take no forecast of another edition or of a setting that has ended', async () => {
    const other = await anEdition(900_004);
    const id = await setting();
    const theirs = await coming(await match(600), 1, other);
    const ours = await coming(await match(600));
    expect(await refused(FORECAST, [id, theirs, 0.5])).toBe('23514 practice_forecast_own');
    await client.query(
      `UPDATE practice_setting SET ended_at = now(), ended_by = $2, ended_why = 'stopped' WHERE id = $1`,
      [id, person],
    );
    expect(await refused(FORECAST, [id, ours, 0.5])).toBe('23514 practice_forecast_own');
  });

  it('take a verdict once, on a running setting and all its matches', async () => {
    const id = await setting();
    expect(await refused(VERDICT, [id, 999])).toBe('23514 practice_verdict_due');
    await client.query(VERDICT, [id, 1000]);
    expect(await refused(VERDICT, [id, 1000])).toMatch(/^23505/);
    await client.query(
      `UPDATE practice_setting SET ended_at = now(), ended_why = 'its verdict' WHERE id = $1`,
      [id],
    );
    const stopped = await setting(2, 'd');
    await client.query(
      `UPDATE practice_setting SET ended_at = now(), ended_by = $2, ended_why = 'stopped' WHERE id = $1`,
      [stopped, person],
    );
    expect(await refused(VERDICT, [stopped, 1000])).toBe('23514 practice_verdict_due');
  });

  it('stamp every time themselves, whatever the writer sends', async () => {
    const id = await setting();
    const row = await coming(await match(600));
    await client.query(FORECAST, [id, row, 0.5]);
    await client.query(VERDICT, [id, 1000]);
    await client.query(
      `UPDATE practice_setting SET ended_at = '2001-01-01', ended_why = 'its verdict' WHERE id = $1`,
      [id],
    );
    const { rows } = await client.query<{ own: boolean }>(
      `SELECT bool_and(t >= now()) AS own FROM (
         SELECT built_at AS t FROM practice_edition WHERE id = $1
         UNION ALL SELECT run_at FROM practice_run WHERE edition_id = $1
         UNION ALL SELECT frozen_at FROM practice_setting WHERE id = $2
         UNION ALL SELECT ended_at FROM practice_setting WHERE id = $2
         UNION ALL SELECT made_at FROM practice_coming WHERE id = $3
         UNION ALL SELECT made_at FROM practice_forecast WHERE setting_id = $2
         UNION ALL SELECT made_at FROM practice_verdict WHERE setting_id = $2) all_times`,
      [edition, id, row],
    );
    expect(rows).toEqual([{ own: true }]);
  });
});
