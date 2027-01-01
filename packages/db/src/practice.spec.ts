import { randomUUID } from 'node:crypto';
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
  ['number:shots:1', 4],
  ['number:shots:2', 4],
] as const;
/** One half-year and the coming matches: two numbers and a constant, for each side. */
const SUMS = Buffer.alloc(2 * 6 * (6 + 2) * 8);

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the practice tables', () => {
  let client: Client;
  let person: string;
  let edition: string;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
    // The five places are there once: the API's spec of them waits for its turn by the same name.
    await client.query(`SELECT pg_advisory_lock(hashtextextended('spec: practice', 0))`);
  }, 180_000);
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
      `INSERT INTO practice_edition (number, recipe, families, competitions, periods, fit, sums, first_day,
                                     last_day, learned_to, matches, records_sha256, content_sha256,
                                     built_at, built_by, reason)
       VALUES ($1, 'practice-table@1.0.0', '[{"key":"shots","version":1,"numbers":2,"covered":0.8}]',
               ARRAY[gen_random_uuid()], ARRAY['2025/2'], '{}', $4, '2025-07-01', '2025-12-31',
               '2025-12-31', 3, $2, $3, '2001-01-01', 'the spec', 'the spec') RETURNING id`,
      [number, HASH('a'), HASH('b'), SUMS],
    );
  const column = `INSERT INTO practice_column (edition_id, name, width, bytes) VALUES ($1, $2, $3, $4)`;
  async function whole(id: string): Promise<void> {
    for (const [name, width] of PLAIN)
      await client.query(column, [id, name, width, Buffer.alloc(3 * width)]);
  }
  /** Rows as another transaction left them: the guards are off for it, in this session only. */
  async function elsewhere<T>(work: () => Promise<T>): Promise<T> {
    await client.query(`SET LOCAL session_replication_role = 'replica'`);
    const made = await work();
    await client.query(`SET LOCAL session_replication_role = 'origin'`);
    return made;
  }

  const RUN = `INSERT INTO practice_run (number, edition_id, question, question_sha256, method, matches,
                                         weeks, gain, spread, bar, answer, result, run_by, run_at)
    VALUES ((SELECT coalesce(max(number), 0) + $5 FROM practice_run), $1, '{"dials":{"shots":50}}', $3,
            'practice-run@1', 3000, 50, $4, 1, 1.96, 'no_difference', '{}', $2, '2001-01-01') RETURNING id`;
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
    const id = await one(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       VALUES (gen_random_uuid(), $1, now() + make_interval(mins => $2), $3) RETURNING id`,
      [season, minutes, status],
    );
    await sides([id]);
    return id;
  }
  /** The same two teams in every match: the tables never ask who they are. */
  const sides = (fixtures: string[]) =>
    client.query(
      `WITH two AS (
         INSERT INTO team (name, kind, gender)
         VALUES ('Practice home', 'club', 'men'), ('Practice away', 'club', 'men') RETURNING id, name)
       INSERT INTO fixture_participant (fixture_id, team_id, side)
       SELECT f, two.id, CASE two.name WHEN 'Practice home' THEN 'home' ELSE 'away' END
         FROM unnest($1::uuid[]) f, two`,
      [fixtures],
    );
  /** With a kick-off of its own, which the database does not believe. */
  const COMING = `INSERT INTO practice_coming (edition_id, fixture_id, match_day, kickoff_at, home_team_id,
                    away_team_id, base_home, base_away, numbers, made_at)
    VALUES ($1, $2, '2099-06-01', '2099-06-01T12:00Z', gen_random_uuid(), gen_random_uuid(), 0.4, 0, $3,
            '2001-01-01') RETURNING id`;
  const NUMBERS = '[0.1,null]';
  const coming = (fixture: string, of = edition): Promise<string> =>
    one(COMING, [of, fixture, NUMBERS]);
  const FORECAST = `INSERT INTO practice_forecast (setting_id, coming_id, p_home, p_draw, p_away)
    VALUES ($1, $2, $3, 0.25, 0.25)`;
  const VERDICT = `INSERT INTO practice_verdict (setting_id, through_day, matches, gain, low, high, answer,
                                                 method, result, evidence)
    SELECT $1, '2099-01-01', $2::int, 0, $3, 1, $4, 'practice-verdict@1', '{}',
           (SELECT coalesce(jsonb_agg(jsonb_build_array(e.id, 0)), '[]') FROM unnest($5::text[]) e (id))`;
  const verdict = (
    id: string,
    evidence: string[],
    low = -1,
    answer = 'no_difference',
  ): unknown[] => [id, evidence.length, low, answer, evidence];
  /** A thousand matches forecast by the setting, then played. */
  async function played(id: string): Promise<string[]> {
    const last = await match(120);
    // The matches come and are played without their notices, which are not asked here.
    const { rows: made } = await elsewhere(() =>
      client.query<{ id: string }>(
        `WITH more AS (
         INSERT INTO fixture (id, season_id, kickoff_at, status)
         SELECT gen_random_uuid(), f.season_id, f.kickoff_at, 'scheduled'
           FROM fixture f, generate_series(1, 1000) WHERE f.id = $1 RETURNING id)
       SELECT id FROM more`,
        [last],
      ),
    );
    const fixtures = made.map((row) => row.id);
    await elsewhere(() => sides(fixtures));
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO practice_coming (edition_id, fixture_id, base_home, base_away, numbers)
       SELECT $1, f, 0, 0, '[0,0]'
         FROM unnest($2::uuid[]) f RETURNING id`,
      [edition, fixtures],
    );
    const ids = rows.map((row) => row.id);
    await client.query(
      `INSERT INTO practice_forecast (setting_id, coming_id, p_home, p_draw, p_away)
       SELECT $1, c, 0.5, 0.25, 0.25 FROM unnest($2::uuid[]) c`,
      [id, ids],
    );
    await elsewhere(() =>
      client.query(`UPDATE fixture SET status = 'finished' WHERE id = ANY ($1)`, [fixtures]),
    );
    return ids;
  }

  it('refuse a change, a deletion and an emptying, but for the one end of a setting', async () => {
    const id = await setting();
    await client.query(VERDICT, verdict(id, await played(id)));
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

    // One that another transaction made, before this one or during it.
    const other = await elsewhere(async () => {
      const id = await anEdition(900_003);
      await client.query(
        `UPDATE practice_edition SET built_in = '3', built_at = now() + interval '1 day' WHERE id = $1`,
        [id],
      );
      return id;
    });
    expect(await refused(column, [other, 'day', 4, Buffer.alloc(12)])).toBe('23001');
  });

  it('take no column nobody knows, and no family that does not say what it is', async () => {
    for (const [name, answer] of [
      ['price_home', 'taken'],
      ['site_away', 'taken'],
      ['number:shots:3', '23514 practice_column_known'],
      ['number:form:1', '23514 practice_column_known'],
      ['anything', '23514 practice_column_known'],
      ['fixture', '23514 practice_column_known'],
    ] as const)
      expect(await refused(column, [edition, name, 4, Buffer.alloc(12)]), name).toBe(answer);
    const own = '{"key":"shots","version":1,"numbers":2}';
    for (const [families, sums] of [
      ['[{"version":1,"numbers":2}]', SUMS],
      ['[{"key":"shots","version":1}]', SUMS],
      ['[7]', SUMS],
      [`[${own},${own}]`, SUMS],
      [`[${own}]`, SUMS.subarray(8)],
    ] as const) {
      await client.query('SAVEPOINT half');
      const half = await one(
        `INSERT INTO practice_edition (number, recipe, families, competitions, periods, fit, sums, first_day,
                                       last_day, learned_to, matches, records_sha256, content_sha256,
                                       built_by, reason)
         SELECT 900002, recipe, $2, competitions, periods, fit, $3, first_day, last_day, learned_to,
                matches, records_sha256, content_sha256, built_by, reason
           FROM practice_edition WHERE id = $1 RETURNING id`,
        [edition, families, sums],
      );
      for (const [name, width] of PLAIN)
        if (
          !name.startsWith('number') ||
          (families.includes('"key"') && families.includes('"numbers"'))
        )
          await client.query(column, [half, name, width, Buffer.alloc(3 * width)]);
      expect(await refused('SET CONSTRAINTS practice_edition_whole IMMEDIATE'), families).toBe(
        '23514 practice_edition_whole',
      );
      await client.query('ROLLBACK TO SAVEPOINT half');
    }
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
    expect(
      await refused(RUN.replace("'no_difference'", "'better'"), [
        edition,
        person,
        HASH('d'),
        'NaN',
        1,
      ]),
    ).toBe('23514 practice_run_numbers');
    expect(await refused(RUN, [edition, person, HASH('d'), 0.5, 1])).toBe('taken');
    // What was asked is in it, and the answer is its own numbers'.
    for (const question of [
      '{}',
      '[]',
      '7',
      '{"dials":[]}',
      `{"dials":{"a":"${'x'.repeat(16_384)}"}}`,
    ])
      expect(
        await refused(RUN.replace('{"dials":{"shots":50}}', question), [
          edition,
          person,
          HASH('d'),
          0.5,
          1,
        ]),
        question.slice(0, 20),
      ).toBe('23514 practice_run_question_check');
    const say = (answer: string, matches: number, weeks: number, gain: number) =>
      refused(RUN.replace('3000, 50', `${matches}, ${weeks}`).replace('no_difference', answer), [
        edition,
        person,
        HASH('d'),
        gain,
        1,
      ]);
    for (const [answer, matches, weeks, gain] of [
      ['better', 2500, 40, 1.97],
      ['worse', 2500, 40, -1.97],
      ['no_difference', 2500, 40, 1.96],
      ['too_few', 2499, 40, 50],
      ['too_few', 2500, 39, 50],
    ] as const) {
      expect(await say(answer, matches, weeks, gain), answer).toBe('taken');
      const another = answer === 'better' ? 'no_difference' : 'better';
      expect(await say(another, matches, weeks, gain), answer).toBe('23514 practice_run_answer');
    }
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
    // Nor does anything slip by as its last digits, however numbers are written.
    await client.query('SET LOCAL extra_float_digits = -13');
    expect(
      await refused(END.replace('SET ended_at', 'SET level = 0.0100001, ended_at'), [
        first,
        person,
        'a better idea',
      ]),
    ).toBe('23001');
    await client.query('SET LOCAL extra_float_digits = 1');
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

  it('take nothing about a match that has begun, nor before its eve is over', async () => {
    const next = await match(120);
    const row = await coming(next);
    const { rows: kept } = await client.query<{ own: boolean }>(
      `SELECT c.kickoff_at = f.kickoff_at AND c.match_day = (f.kickoff_at AT TIME ZONE 'UTC')::date
              AND c.home_team_id = h.team_id AND c.away_team_id = a.team_id AS own
         FROM practice_coming c
         JOIN fixture f ON f.id = c.fixture_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
        WHERE c.id = $1`,
      [row],
    );
    expect(kept).toEqual([{ own: true }]);
    expect(await refused(COMING, [edition, await match(-1), NUMBERS])).toBe('PL001');
    expect(await refused(COMING, [edition, await match(120, 'live'), NUMBERS])).toBe('PL001');
    expect(await refused(COMING, [edition, await match(120, 'cancelled'), NUMBERS])).toBe('PL001');
    expect(await refused(COMING, [edition, await match(3 * 24 * 60), NUMBERS])).toBe(
      '23514 practice_coming_eve',
    );
    const other = await match(120);
    expect(await refused(COMING, [edition, other, '[0.1]'])).toBe('23514 practice_coming_numbers');
    for (const wrong of ['[0.1,"x"]', '[[0.1,0.2],null]', '[1e400,0]'])
      expect(await refused(COMING, [edition, other, wrong]), wrong).toBe(
        '23514 practice_coming_numbers_check',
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
    const theirs = await coming(await match(120), other);
    const ours = await coming(await match(120));
    expect(await refused(FORECAST, [id, theirs, 0.5])).toBe('23514 practice_forecast_own');
    await client.query(
      `UPDATE practice_setting SET ended_at = now(), ended_by = $2, ended_why = 'stopped' WHERE id = $1`,
      [id, person],
    );
    expect(await refused(FORECAST, [id, ours, 0.5])).toBe('23514 practice_forecast_own');
  });

  it('take a verdict once, on a running setting and forecasts of its own made in time', async () => {
    const id = await setting();
    const evidence = await played(id);
    expect(await refused(VERDICT, verdict(id, evidence.slice(1)))).toBe(
      '23514 practice_verdict_due',
    );
    const own = '23514 practice_verdict_evidence_own';
    // Made up, counted twice, not played yet, or forecast after it began.
    expect(await refused(VERDICT, verdict(id, [...evidence.slice(1), randomUUID()]))).toBe(own);
    expect(await refused(VERDICT, verdict(id, [...evidence.slice(1), 'made up']))).toBe('22P02');
    expect(await refused(VERDICT, verdict(id, [...evidence.slice(1), evidence[1]!]))).toBe(own);
    const ahead = await coming(await match(120));
    await client.query(FORECAST, [id, ahead, 0.5]);
    expect(await refused(VERDICT, verdict(id, [...evidence.slice(1), ahead]))).toBe(own);
    // Nor a match that began earlier than was thought, was played on another
    // day, or was turned round.
    const its = `(SELECT fixture_id FROM practice_coming WHERE id = $1)`;
    for (const changes of [
      [`UPDATE fixture SET kickoff_at = now() - interval '1 second' WHERE id = ${its}`],
      [`UPDATE fixture SET kickoff_at = kickoff_at + interval '1 day' WHERE id = ${its}`],
      [
        `DELETE FROM fixture_participant WHERE side = 'home' AND fixture_id = ${its}`,
        `UPDATE fixture_participant SET side = 'home' WHERE fixture_id = ${its}`,
      ],
    ]) {
      await client.query('SAVEPOINT changed');
      for (const change of changes) await elsewhere(() => client.query(change, [evidence[0]]));
      expect(await refused(VERDICT, verdict(id, evidence)), changes[0]).toBe(own);
      await client.query('ROLLBACK TO SAVEPOINT changed');
    }

    expect(await refused(VERDICT, verdict(id, evidence, -1, 'better'))).toBe(
      '23514 practice_verdict_answer',
    );
    await client.query(VERDICT, verdict(id, evidence));
    // Judged, it has ended without a person, and neither says nor hears more.
    const { rows } = await client.query(
      `SELECT ended_at IS NOT NULL AS ended, ended_by, ended_why FROM practice_setting WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([{ ended: true, ended_by: null, ended_why: 'verdict' }]);
    expect(await refused(VERDICT, verdict(id, evidence))).toBe('23514 practice_verdict_due');
    const late = await coming(await match(120));
    expect(await refused(FORECAST, [id, late, 0.5])).toBe('23514 practice_forecast_own');
    const stopped = await setting(2, 'd');
    await client.query(
      `UPDATE practice_setting SET ended_at = now(), ended_by = $2, ended_why = 'stopped' WHERE id = $1`,
      [stopped, person],
    );
    expect(await refused(VERDICT, verdict(stopped, evidence))).toBe('23514 practice_verdict_due');
  });

  it('look their own tables up, not one a session made for itself', async () => {
    await run();
    await client.query('CREATE TEMP TABLE practice_run (number integer) ON COMMIT DROP');
    await client.query('SET LOCAL search_path = pg_temp, public');
    expect(
      await refused(RUN.replace('INTO practice_run', 'INTO public.practice_run'), [
        edition,
        person,
        HASH('d'),
        0.5,
        1,
      ]),
    ).toBe('23514 practice_run_next');
  });

  it('stamp every time themselves, whatever the writer sends', async () => {
    const id = await setting();
    const evidence = await played(id);
    const row = evidence[0]!;
    await client.query(VERDICT, verdict(id, evidence));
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
