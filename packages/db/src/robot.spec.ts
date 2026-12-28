import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import { CLOSED_COLUMNS, ROBOTS, change, check, list, parseArgs } from '../scripts/robot.mjs';

/**
 * The robots' tables and the command that makes them (T-2358, D-610): only
 * from the list, only by an administrator with a reason, born stopped and
 * hidden, and what they did never rewritten.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

interface Listed {
  name: string;
  display_name: string;
  display_name_fa: string;
  version: number;
  rule_en: string;
  rule_fa: string;
}
const robots = ROBOTS as Listed[];

describe('the list', () => {
  it('gives each robot a name that says it is one, in both languages, and its rule', () => {
    expect(new Set(robots.map((robot) => robot.name)).size).toBe(robots.length);
    for (const robot of robots) {
      expect(`agent-${robot.name}`).toMatch(/^agent(-[a-z0-9]+)+$/);
      expect(`agent-${robot.name}`.length).toBeLessThanOrEqual(30);
      expect(robot.display_name).toMatch(/^Agent [A-Z]/);
      expect(robot.display_name_fa).toMatch(/^ربات /);
      expect(Number.isInteger(robot.version) && robot.version > 0).toBe(true);
      expect(robot.rule_en.trim()).not.toBe('');
      expect(robot.rule_fa).toMatch(/[آ-ی]/);
    }
  });
});

describe('the arguments', () => {
  const asked = ['--by', 'a@b.test', '--reason', 'the spec'];

  it('reads a listing, one robot and all of them', () => {
    expect(parseArgs(['--list'])).toEqual({ command: 'list' });
    expect(parseArgs(['--check'])).toEqual({ command: 'check' });
    expect(parseArgs(['--create', 'form', ...asked])).toEqual({
      command: 'create',
      names: ['form'],
      by: 'a@b.test',
      reason: 'the spec',
    });
    expect(parseArgs([...asked, '--stop', 'all'])).toMatchObject({
      command: 'stop',
      names: robots.map((robot) => robot.name),
    });
  });

  it('says which one is wrong', () => {
    const wrong = (...argv: string[]): string => parseArgs(argv).error;
    expect(wrong('--create', 'messi', ...asked)).toContain('no robot "messi"');
    expect(wrong('--create', 'form', '--by', 'a@b.test')).toContain('--reason is required');
    expect(wrong('--create', 'form', '--by', 'a@b.test', '--reason', '  ')).toContain('--reason');
    expect(wrong('--create', 'form', '--reason', 'why')).toContain('--by is required');
    expect(wrong('--create', 'form', '--start', 'form', ...asked)).toContain('Give one of');
    expect(wrong(...asked)).toContain('Give one of');
    expect(wrong('--show', 'form', ...asked)).toContain('Unknown option');
    expect(wrong('--create')).toContain('needs a value');
    expect(wrong('--list', '--create', 'all')).toContain('takes no other');
    expect(wrong('form')).toContain('Unexpected argument');
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the command', () => {
  let client: Client;
  const said: string[] = [];
  const by = 'robot-command-spec@example.test';

  // The command's own BEGIN and COMMIT stand inside this spec's transaction,
  // which is never committed: no robot of the list is left behind.
  const within = {
    query: (sql: string, values?: unknown[]) =>
      client.query(
        {
          BEGIN: 'SAVEPOINT cmd',
          'BEGIN READ ONLY': 'SAVEPOINT cmd',
          COMMIT: 'RELEASE cmd',
          ROLLBACK: 'ROLLBACK TO cmd',
        }[sql] ?? sql,
        values,
      ),
    escapeIdentifier: (name: string) => client.escapeIdentifier(name),
  };
  const run = (command: string, names: string[], reason = 'the robot spec'): Promise<number> =>
    change(
      within,
      { command, names, by, reason },
      (line: string) => said.push(line),
      (line: string) => said.push(line),
    );
  const one = async <T>(sql: string, values: unknown[] = []): Promise<T> =>
    (await client.query(sql, values)).rows[0] as T;
  /** The error code a statement ends with, or null; the transaction goes on. */
  const refused = async (sql: string, values: unknown[] = []): Promise<string | null> => {
    await client.query('SAVEPOINT s');
    try {
      await client.query(sql, values);
      await client.query('RELEASE s');
      return null;
    } catch (error) {
      await client.query('ROLLBACK TO s');
      return (error as { code: string }).code;
    }
  };

  let adminId = '';

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    said.length = 0;
    await client.query('BEGIN');
    const made = await one<{ id: string }>(
      `WITH place AS (
         INSERT INTO country (code, name) VALUES ('ZRC', 'Robot command spec')
         ON CONFLICT (code) DO UPDATE SET name = excluded.name RETURNING id)
       INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
       SELECT 'robot_cmd_spec', 'Robot command spec', $1, id, 'en', 'UTC', now() FROM place
       RETURNING id`,
      [by],
    );
    adminId = made.id;
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });
  const administrator = () =>
    client.query(
      `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'the robot spec')`,
      [adminId],
    );

  it('refuses one who is not an administrator, and one who is no longer active', async () => {
    expect(await run('create', ['form'])).toBe(1);
    await administrator();
    await client.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [adminId]);
    expect(await run('create', ['form'])).toBe(1);
    expect(said).toEqual(Array(2).fill('--by names no active administrator of this site.'));
    expect(
      await one(`SELECT count(*)::int AS n FROM user_account WHERE username = 'agent-form'`),
    ).toEqual({ n: 0 });
  });

  it('looks in every closed column, and names the one a robot came into', async () => {
    await administrator();
    await run('create', ['coin']);
    said.length = 0;
    const looked = () =>
      check(
        within,
        (line: string) => said.push(line),
        (line: string) => said.push(line),
      );
    expect(await looked()).toBe(0);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^\d+ robot\(s\), \d+ closed column\(s\), 0 row\(s\) found\.$/);
    const { closed } = await one<{ closed: number }>(
      `SELECT sum(tgnargs)::int AS closed FROM pg_trigger
        WHERE tgfoid = 'refuse_robot_row()'::regprocedure AND NOT tgisinternal`,
    );
    expect(said[0]).toContain(` ${closed} closed column(s)`);
    expect(closed).toBe(CLOSED_COLUMNS);

    // A guard switched off is one that is missing.
    said.length = 0;
    await client.query('SAVEPOINT off');
    await client.query('ALTER TABLE user_role DISABLE TRIGGER USER');
    expect(await looked()).toBe(1);
    expect(said[0]).toContain('a guard is missing or switched off');
    await client.query('ROLLBACK TO off');

    // A pick with no note of the rule that made it.
    said.length = 0;
    await client.query('SAVEPOINT loose');
    await client.query(
      `WITH c AS (INSERT INTO competition (name, kind, scope, gender)
                  VALUES ('Robot check spec', 'cup', 'international', 'men') RETURNING id),
            s AS (INSERT INTO season (competition_id, label, start_date, end_date)
                  SELECT id, 'robot-check', now(), now() + interval '30 days' FROM c RETURNING id),
            f AS (INSERT INTO fixture (season_id, kickoff_at, status)
                  SELECT id, now() + interval '1 day', 'scheduled' FROM s RETURNING id)
       INSERT INTO user_prediction (user_id, fixture_id)
       SELECT u.id, f.id FROM f, user_account u WHERE u.username = 'agent-coin'`,
    );
    expect(await looked()).toBe(1);
    expect(said[0]).toBe('1 prediction(s) of a robot with no note of the rule that made it.');
    await client.query('ROLLBACK TO loose');

    // A row that came in while the guards were off, as a restore would leave it.
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query(
      `INSERT INTO user_role (user_id, role, reason)
       SELECT id, 'editor', 'the robot spec' FROM user_account WHERE username = 'agent-coin'`,
    );
    await client.query("SET LOCAL session_replication_role = 'origin'");
    said.length = 0;
    expect(await looked()).toBe(1);
    expect(said[0]).toBe('user_role.user_id: 1 row(s) of a robot.');
  });

  it('makes each robot stopped and hidden, with its rule and one row of who and why', async () => {
    await administrator();
    const names = robots.map((robot) => robot.name);
    expect(await run('create', names)).toBe(0);
    const { rows } = await client.query(
      `SELECT u.username, u.status, u.kind, r.acting, l.version, l.rule_fa,
              a.action, a.actor_id, a.reason, a.previous
         FROM robot r
         JOIN user_account u ON u.id = r.user_id
         JOIN robot_rule l ON l.robot_id = r.user_id
         JOIN audit_log a ON a.target_type = 'robot' AND a.target_id = r.user_id::text`,
    );
    expect(rows).toHaveLength(robots.length);
    for (const robot of robots) {
      expect(rows).toContainEqual({
        username: `agent-${robot.name}`,
        status: 'suspended',
        kind: 'robot',
        acting: false,
        version: robot.version,
        rule_fa: robot.rule_fa,
        action: 'robot.created',
        actor_id: adminId,
        reason: 'the robot spec',
        previous: null,
      });
    }
    // Asked again it writes nothing, and says so.
    said.length = 0;
    expect(await run('create', ['form'])).toBe(0);
    expect(said).toEqual(['Agent Form (@agent-form) is there already. Nothing written.']);
  });

  it('starts and stops one, keeping what it was before', async () => {
    await administrator();
    expect(await run('start', ['form'])).toBe(1);
    expect(said.at(-1)).toContain('has not been made yet');
    await run('create', ['form', 'coin']);
    await run('start', ['form']);
    await run('start', ['form']);
    expect(said.at(-1)).toContain('acts already');
    await run('stop', ['form', 'coin'], 'enough');
    expect(said.at(-1)).toContain('is stopped already');
    const { rows } = await client.query(
      `SELECT a.action, a.reason, a.previous, a.next FROM audit_log a
         JOIN user_account u ON u.id::text = a.target_id AND u.username = 'agent-form'
        WHERE a.action <> 'robot.created' ORDER BY a.action`,
    );
    expect(rows).toEqual([
      {
        action: 'robot.started',
        reason: 'the robot spec',
        previous: { acting: false },
        next: { acting: true },
      },
      {
        action: 'robot.stopped',
        reason: 'enough',
        previous: { acting: true },
        next: { acting: false },
      },
    ]);
    said.length = 0;
    await list(within, (line: string) => said.push(line));
    expect(said).toContain('Agent Form (@agent-form): stopped, hidden, rule 1, 0 pick(s)');
  });

  it('writes a newer version of a rule beside the older, and nothing else', async () => {
    await administrator();
    const listed = robots.find((robot) => robot.name === 'form')!;
    const rule = (changes: Partial<Listed>): Promise<number> =>
      change(
        within,
        { command: 'rule', names: ['form'], by, reason: 'a better rule' },
        (line: string) => said.push(line),
        (line: string) => said.push(line),
        [{ ...listed, ...changes }],
      );
    expect(await rule({})).toBe(1);
    expect(said.at(-1)).toContain('has not been made yet');
    await run('create', ['form']);
    expect(await rule({})).toBe(0);
    expect(said.at(-1)).toContain('already');
    // A changed rule under its old number would rewrite what the picks say of themselves.
    expect(await rule({ rule_en: 'Another rule.' })).toBe(1);
    expect(said.at(-1)).toContain('a changed rule is a new version');

    const next = listed.version + 1;
    expect(await rule({ version: next, rule_en: 'Another rule.' })).toBe(0);
    expect(await rule({})).toBe(1);
    expect(said.at(-1)).toContain("newer than the list's");
    const { rows } = await client.query(
      `SELECT l.version, l.rule_en, a.previous, a.next, a.reason
         FROM robot_rule l JOIN user_account u ON u.id = l.robot_id AND u.username = 'agent-form'
         LEFT JOIN audit_log a ON a.target_id = u.id::text AND a.action = 'robot.rule_changed'
        ORDER BY l.version`,
    );
    const kept = {
      previous: { rule_version: listed.version },
      next: { rule_version: next },
      reason: 'a better rule',
    };
    expect(rows).toEqual([
      { version: listed.version, rule_en: listed.rule_en, ...kept },
      { version: next, rule_en: 'Another rule.', ...kept },
    ]);
  });

  it('takes a robot’s account alone, and never rewrites what a robot did', async () => {
    await administrator();
    // A person is no robot, whoever writes the row.
    expect(await refused('INSERT INTO robot (user_id) VALUES ($1)', [adminId])).toBe('23503');
    await run('create', ['coin']);
    const { id } = await one<{ id: string }>(
      `SELECT id FROM user_account WHERE username = 'agent-coin'`,
    );
    const fixture = await one<{ id: string }>(
      `WITH c AS (INSERT INTO competition (name, kind, scope, gender)
                  VALUES ('Robot command cup', 'cup', 'continental', 'men') RETURNING id),
            s AS (INSERT INTO season (competition_id, label, start_date, end_date)
                  SELECT id, 'spec', '2098-01-01', '2098-12-31' FROM c RETURNING id)
       INSERT INTO fixture (season_id, kickoff_at, status)
       SELECT id, '2098-02-03T18:00:00Z', 'scheduled' FROM s RETURNING id`,
    );
    const facts = await one<{ id: string }>(
      `INSERT INTO robot_facts (fixture_id, shape, facts) VALUES ($1, 1, '{"home": {}}') RETURNING id`,
      [fixture.id],
    );
    const call = (outcome: string, reason: string | null, factsId: string | null) =>
      refused(
        `INSERT INTO robot_call (robot_id, fixture_id, rule_version, outcome, reason, facts_id)
         VALUES ($1, $2, 1, $3, $4, $5)`,
        [id, fixture.id, outcome, reason, factsId],
      );
    // Half a story is refused: a pick without its prediction, a pass without a reason.
    expect(await call('picked', null, facts.id)).toBe('23514');
    expect(await call('passed', null, facts.id)).toBe('23514');
    expect(await call('missed', 'late', facts.id)).toBe('23514');
    // Words go with a pick, in both languages or not at all.
    expect(
      await refused(
        `INSERT INTO robot_call
           (robot_id, fixture_id, rule_version, outcome, reason, facts_id, sentence, said_en, said_fa)
         VALUES ($1, $2, 1, 'passed', 'too_few_matches', $3, 'coin.1', 'Heads.', 'شیر.')`,
        [id, fixture.id, facts.id],
      ),
    ).toBe('23514');
    expect(await call('passed', 'too_few_matches', facts.id)).toBeNull();
    // The facts of another match are not this one's.
    const other = await one<{ id: string }>(
      `INSERT INTO fixture (season_id, kickoff_at, status)
       SELECT season_id, kickoff_at, status FROM fixture WHERE id = $1 RETURNING id`,
      [fixture.id],
    );
    expect(
      await refused(
        `INSERT INTO robot_call (robot_id, fixture_id, rule_version, outcome, reason, facts_id)
         VALUES ($1, $2, 1, 'passed', 'too_few_matches', $3)`,
        [id, other.id, facts.id],
      ),
    ).toBe('23503');
    // Nor is another account's prediction this robot's pick.
    const theirs = await one<{ id: string }>(
      `INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id`,
      [adminId, other.id],
    );
    const otherFacts = await one<{ id: string }>(
      `INSERT INTO robot_facts (fixture_id, shape, facts) VALUES ($1, 1, '{"home": {}}') RETURNING id`,
      [other.id],
    );
    expect(
      await refused(
        `INSERT INTO robot_call (robot_id, fixture_id, rule_version, outcome, facts_id, prediction_id)
         VALUES ($1, $2, 1, 'picked', $3, $4)`,
        [id, other.id, otherFacts.id, theirs.id],
      ),
    ).toBe('23503');
    // One a match.
    expect(await call('missed', 'late', null)).toBe('23505');
    for (const [table, set] of [
      ['robot_rule', `rule_en = 'another'`],
      ['robot_facts', `facts = '{}'`],
      ['robot_call', `reason = 'another'`],
    ]) {
      expect([table, await refused(`UPDATE ${table} SET ${set}`)]).not.toContain(null);
      expect([table, await refused(`DELETE FROM ${table}`)]).not.toContain(null);
    }
  });
});
