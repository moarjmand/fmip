import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The door in the eight tables that refuse a deletion (T-2462, D-658 point 9):
 * it opens for a row of the crew's own while a removal that names its account
 * runs, for the transaction that works for that removal, and for nothing else.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

type Kind = 'person' | 'robot' | 'crew';

/** In an order their keys allow: what hangs on another comes first. */
const KEY = (table: string): string =>
  table === 'community_analysis_review' ? 'submission_id' : 'id';
const TABLES = [
  'community_analysis_review',
  'community_analysis_version',
  'community_analysis_submission',
  'settlement',
  'panel_post',
  'prediction_version',
  'message',
  'moderation_suggestion',
];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the removal door', () => {
  let client: Client;
  let made = 0;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  // One transaction's, never committed: neither a row nor a running removal is left.
  beforeEach(async () => {
    await client.query('BEGIN');
    // One removal runs at a time on a database: the specs that start one take turns.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('specs that remove the crew'))");
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  const id = async (sql: string, values: unknown[]): Promise<string> =>
    (await client.query<{ id: string }>(sql, values)).rows[0]!.id;

  async function account(kind: Kind): Promise<string> {
    made += 1;
    const slug = `door-spec-${made}`;
    if (kind !== 'person')
      return id(
        `INSERT INTO user_account
           (kind, username, display_name, preferred_language, timezone, accepted_rules_version)
         VALUES ($1, $2, 'Door Spec', 'en', 'UTC', NULL) RETURNING id`,
        [kind, kind === 'crew' ? `agent-crew-${slug}` : `agent-${slug}`],
      );
    return id(
      `WITH place AS (
         INSERT INTO country (code, name) VALUES ('ZDS', 'Door Spec')
         ON CONFLICT (code) DO UPDATE SET name = excluded.name RETURNING id
       )
       INSERT INTO user_account
         (username, display_name, preferred_language, timezone, email, country_id, accepted_rules_at)
       SELECT $1::text, 'Door Spec', 'en', 'UTC', $1::text || '@example.test', id, now()
         FROM place RETURNING id`,
      [slug.replace(/-/g, '_')],
    );
  }

  /**
   * One row in each of the eight tables, all of this account. Written with the
   * other guards asleep: who may write them, and on which match, is asked elsewhere.
   */
  async function rowsOf(who: string): Promise<Record<string, string>> {
    await client.query('SET LOCAL session_replication_role = replica');
    const [match, run] = [randomUUID(), randomUUID()];
    const pick = await id(
      'INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id',
      [who, match],
    );
    const version = await id(
      `INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
       VALUES ($1, 1, 'home', 3) RETURNING id`,
      [pick],
    );
    const settlement = await id(
      `INSERT INTO settlement
         (run_id, prediction_id, version_id, fixture_id, status, void_reason, score_predicted, confidence)
       VALUES ($1, $2, $3, $4, 'void', 'postponed', false, 3) RETURNING id`,
      [run, pick, version, match],
    );
    const analysis = await id(
      'INSERT INTO community_analysis (fixture_id, author_id) VALUES ($1, $2) RETURNING id',
      [match, who],
    );
    const submission = await id(
      `INSERT INTO community_analysis_submission
         (analysis_id, attempt, predicted_outcome, confidence, reasoning)
       VALUES ($1, 1, 'home', 3, 'Why.') RETURNING id`,
      [analysis],
    );
    const published = await id(
      `INSERT INTO community_analysis_version
         (analysis_id, submission_id, version_number, predicted_outcome, confidence, reasoning)
       VALUES ($1, $2, 1, 'home', 3, 'Why.') RETURNING id`,
      [analysis, submission],
    );
    const review = await id(
      `INSERT INTO community_analysis_review (submission_id, reviewer_id, decision, reason)
       VALUES ($1, $2, 'approved', 'Sound.') RETURNING submission_id AS id`,
      [submission, randomUUID()],
    );
    const room = await id(
      "INSERT INTO conversation (kind, group_id) VALUES ('group', $1) RETURNING id",
      [randomUUID()],
    );
    const message = await id(
      `INSERT INTO message (conversation_id, seq, author_id, body)
       VALUES ($1, 1, $2, 'A line.') RETURNING id`,
      [room, who],
    );
    const post = await id(
      `INSERT INTO panel_post (fixture_id, author_id, body, link_kind, link_prediction_version_id)
       VALUES ($1, $2, 'A post.', 'prediction', $3) RETURNING id`,
      [match, who, version],
    );
    const report = await id(
      `INSERT INTO report (reporter_id, subject_type, subject_id, reason)
       VALUES ($1, 'message', $2, 'spam') RETURNING id`,
      [who, message],
    );
    const suggestion = await id(
      `INSERT INTO moderation_suggestion
         (report_id, version_number, state, rejection, prompt_version, model)
       VALUES ($1, 1, 'rejected', 'No words.', 'p1', 'spec') RETURNING id`,
      [report],
    );
    await client.query('SET LOCAL session_replication_role = origin');
    return {
      community_analysis_review: review,
      community_analysis_version: published,
      community_analysis_submission: submission,
      settlement,
      panel_post: post,
      prediction_version: version,
      message,
      moderation_suggestion: suggestion,
    };
  }

  const removal = (members: string[]): Promise<string> =>
    id(
      `INSERT INTO crew_removal (scope, members, names, reason, preview)
       VALUES ('activity', $1::uuid[], ARRAY['spec'], 'the spec', '{}') RETURNING id`,
      [members],
    );
  const worksFor = (which: string): Promise<unknown> =>
    client.query("SELECT set_config('fmip.crew_removal', $1, true)", [which]);

  /** Whether one statement was refused, the transaction kept as it was. */
  async function refused(sql: string, values: unknown[] = []): Promise<boolean> {
    await client.query('SAVEPOINT attempt');
    try {
      const { rowCount } = await client.query(sql, values);
      if (rowCount !== 1) throw new Error(`${rowCount} rows: ${sql}`);
      return false;
    } catch (error) {
      const code = (error as { code?: string }).code;
      // Both of the guards' own words, and no other reason.
      if (code === '23001' || code === 'PL007') return true;
      throw error;
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT attempt');
    }
  }
  async function refusedIn(rows: Record<string, string>): Promise<string[]> {
    const out: string[] = [];
    for (const table of TABLES) {
      // The keys are not what is asked: each table is asked alone.
      await client.query('SAVEPOINT alone');
      for (const other of TABLES.slice(0, TABLES.indexOf(table))) {
        await client.query('SET LOCAL session_replication_role = replica');
        await client.query(`DELETE FROM ${other} WHERE ${KEY(other)} = $1`, [rows[other]]);
        await client.query('SET LOCAL session_replication_role = origin');
      }
      if (await refused(`DELETE FROM ${table} WHERE ${KEY(table)} = $1`, [rows[table]]))
        out.push(table);
      await client.query('ROLLBACK TO SAVEPOINT alone');
    }
    return out;
  }

  it('lets the crew’s own rows go, in every table, while their removal runs', async () => {
    const crew = await account('crew');
    const rows = await rowsOf(crew);
    await worksFor(await removal([crew]));
    expect(await refusedIn(rows)).toEqual([]);
    // One after another in this order, each for good.
    for (const table of TABLES) {
      const { rowCount } = await client.query(`DELETE FROM ${table} WHERE ${KEY(table)} = $1`, [
        rows[table],
      ]);
      expect([table, rowCount]).toEqual([table, 1]);
    }
  });

  it('refuses a person’s row and a robot’s with the removal running, even one that names them', async () => {
    const [crew, person, robot] = [
      await account('crew'),
      await account('person'),
      await account('robot'),
    ];
    await worksFor(await removal([crew, person, robot]));
    expect(await refusedIn(await rowsOf(person))).toEqual(TABLES);
    expect(await refusedIn(await rowsOf(robot))).toEqual(TABLES);
  });

  it('refuses the crew’s own without the removal: none named, another, one over, or not of theirs', async () => {
    const [crew, other] = [await account('crew'), await account('crew')];
    const rows = await rowsOf(crew);
    expect(await refusedIn(rows)).toEqual(TABLES);
    const running = await removal([crew]);
    // One runs, and this transaction does not say it works for it.
    expect(await refusedIn(rows)).toEqual(TABLES);
    await worksFor(randomUUID());
    expect(await refusedIn(rows)).toEqual(TABLES);
    await worksFor(running);
    expect(await refusedIn(rows)).toEqual([]);
    await client.query(
      "UPDATE crew_removal SET state = 'done', finished_at = now() WHERE id = $1",
      [running],
    );
    expect(await refusedIn(rows)).toEqual(TABLES);
    await worksFor(await removal([other]));
    expect(await refusedIn(rows)).toEqual(TABLES);
  });

  it('asks the site’s own tables, and keeps whose an analysis and a report are', async () => {
    const [crew, person] = [await account('crew'), await account('person')];
    const rows = await rowsOf(person);
    await worksFor(await removal([crew, person]));
    // The ways a row of a person could be passed off as the crew's.
    const passOff = (table: string, column: string): Promise<boolean> =>
      refused(`UPDATE ${table} SET ${column} = $1 WHERE ${column} = $2`, [crew, person]);
    expect(await passOff('community_analysis', 'author_id')).toBe(true);
    expect(await passOff('report', 'reporter_id')).toBe(true);
    // Another row in the place of theirs: the keys are asked at the statement's end.
    for (const [table, whose] of [
      ['user_account', 'id'],
      ['community_analysis', 'author_id'],
      ['report', 'reporter_id'],
    ] as const)
      expect(
        await refused(`UPDATE ${table} SET id = gen_random_uuid() WHERE ${whose} = $1`, [person]),
        table,
      ).toBe(true);
    // Nor a new row under the id of theirs, deleted in the same statement.
    const again: Record<string, string> = {
      user_account: `INSERT INTO user_account
          (id, kind, username, display_name, preferred_language, timezone, accepted_rules_version)
        SELECT id, 'crew', 'agent-crew-door-again', 'Door Spec', 'en', 'UTC', NULL FROM gone`,
      user_prediction: `INSERT INTO user_prediction (id, user_id, fixture_id)
        SELECT id, $2, gen_random_uuid() FROM gone`,
      community_analysis: `INSERT INTO community_analysis (id, author_id, fixture_id)
        SELECT id, $2, gen_random_uuid() FROM gone`,
      report: `INSERT INTO report (id, reporter_id, subject_type, subject_id, reason)
        SELECT id, $2, 'message', gen_random_uuid(), 'spam' FROM gone`,
    };
    const whose = {
      user_prediction: 'user_id',
      community_analysis: 'author_id',
      report: 'reporter_id',
    };
    for (const [table, insert] of Object.entries(again)) {
      await client.query('SAVEPOINT again');
      const column = table in whose ? whose[table as keyof typeof whose] : 'id';
      const values = insert.includes('$2') ? [person, crew] : [person];
      await expect(
        client.query(
          `WITH gone AS (DELETE FROM ${table} WHERE ${column} = $1 RETURNING id) ${insert}`,
          values,
        ),
        table,
      ).rejects.toThrow(`a new row of ${table} does not take an id that others hang on`);
      await client.query('ROLLBACK TO SAVEPOINT again');
    }
    await client.query(
      `CREATE TEMPORARY TABLE user_account ON COMMIT DROP AS
       SELECT id, 'crew'::text AS kind FROM public.user_account WHERE id = $1`,
      [person],
    );
    await client.query('SET LOCAL search_path = pg_temp, public');
    expect(await refusedIn(rows)).toEqual(TABLES);
  });

  // Emptying a table is `append-only-guards.spec.ts`: tried here, its lock would stand in the way of the specs beside it.
  it('refuses a rewrite as before', async () => {
    const crew = await account('crew');
    const rows = await rowsOf(crew);
    await worksFor(await removal([crew]));
    const clock: Record<string, string> = {
      community_analysis_version: 'published_at',
      community_analysis_submission: 'submitted_at',
      prediction_version: 'submitted_at',
      settlement: 'settled_at',
      moderation_suggestion: 'generated_at',
    };
    for (const table of TABLES) {
      const column = clock[table] ?? 'created_at';
      expect([
        table,
        await refused(
          `UPDATE ${table} SET ${column} = ${column} - interval '1 day' WHERE ${KEY(table)} = $1`,
          [rows[table]],
        ),
      ]).toEqual([table, true]);
    }
  });

  it('runs once at a time, and what was asked and done is not rewritten', async () => {
    const crew = await account('crew');
    const first = await removal([crew]);
    await client.query('SAVEPOINT second');
    await expect(removal([crew])).rejects.toMatchObject({ code: '23505' });
    await client.query('ROLLBACK TO SAVEPOINT second');
    const change = (what: string): Promise<boolean> =>
      refused(`UPDATE crew_removal SET ${what} WHERE id = $1`, [first]);
    expect(await change("held = 'open_report', gone = '{\"message\": 3}'")).toBe(false);
    for (const what of [
      "reason = 'another'",
      "members = '{}'",
      'preview = \'{"a": 1}\'',
      "scope = 'accounts'",
    ])
      expect([what, await change(what)]).toEqual([what, true]);
    expect(await refused('DELETE FROM crew_removal WHERE id = $1', [first])).toBe(true);
    await client.query(
      "UPDATE crew_removal SET state = 'done', finished_at = now() WHERE id = $1",
      [first],
    );
    expect(await change("state = 'running', finished_at = NULL")).toBe(true);
    expect(await change('gone = \'{"message": 4}\'')).toBe(true);
    await removal([crew]);
  });
});
