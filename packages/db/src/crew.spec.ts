import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import { CREW, change, check, list, parseArgs, quiet } from '../scripts/crew.mjs';

/**
 * The crew's tables and the command that makes them (T-2451, D-658): only from
 * the list, only by an administrator with a reason, born stopped and hidden,
 * speaking with nobody who is not on their list, and what they planned and did
 * never rewritten.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

interface Persona {
  name: string;
  version: number;
  display_name: string;
  display_name_fa: string;
  language: string;
  lean: string;
  mission: string;
  voice: string;
  teams: { id: string; name: string }[];
  competitions: { id: string; name: string }[];
  habits: Record<string, number>;
}
const crew = CREW as Persona[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('the list', () => {
  it('is twenty, each with a name that says it is a robot, in both languages', () => {
    expect(crew).toHaveLength(20);
    for (const key of ['name', 'display_name', 'display_name_fa'] as const)
      expect(new Set(crew.map((one) => one[key])).size).toBe(20);
    for (const one of crew) {
      expect(one.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(`agent-crew-${one.name}`.length).toBeLessThanOrEqual(40);
      expect(one.display_name).toMatch(/^Agent [A-Z]/);
      expect(one.display_name_fa).toMatch(/^ربات /);
      expect(Number.isInteger(one.version) && one.version > 0).toBe(true);
    }
  });

  it('says of each what the plan and the words need, with teams and competitions by id', () => {
    for (const one of crew) {
      expect(['en', 'fa']).toContain(one.language);
      expect(one.voice.trim()).not.toBe('');
      expect([one.lean, one.mission].every((word) => /^[a-z]+(_[a-z]+)*$/.test(word))).toBe(true);
      expect(Object.keys(one.habits).sort()).toEqual([
        'groups',
        'predict',
        'read',
        'social',
        'talk',
      ]);
      for (const habit of Object.values(one.habits)) expect([1, 2, 3, 4, 5]).toContain(habit);
      expect(one.teams.length).toBeGreaterThan(0);
      expect(one.competitions.length).toBeGreaterThan(0);
      for (const { id } of [...one.teams, ...one.competitions]) expect(id).toMatch(UUID);
    }
  });
});

describe('the arguments', () => {
  const asked = ['--by', 'a@b.test', '--reason', 'the spec'];

  it('reads a listing, one of the crew, all of them, and a member', () => {
    expect(parseArgs(['--list'])).toEqual({ command: 'list' });
    expect(parseArgs(['--check'])).toEqual({ command: 'check' });
    expect(parseArgs(['--create', 'rabona', ...asked])).toEqual({
      command: 'create',
      names: ['rabona'],
      by: 'a@b.test',
      reason: 'the spec',
    });
    expect(parseArgs([...asked, '--stop', 'all'])).toMatchObject({
      command: 'stop',
      // Whoever there is, by the database and not by the list.
      names: 'all',
    });
    expect(parseArgs(['--no-contact', 'somebody', ...asked])).toEqual({
      command: 'no-contact',
      member: 'somebody',
      by: 'a@b.test',
      reason: 'the spec',
    });
  });

  it('says which one is wrong', () => {
    const wrong = (...argv: string[]): string => parseArgs(argv).error;
    expect(wrong('--create', 'messi', ...asked)).toContain('no "messi"');
    expect(wrong('--create', 'rabona', '--by', 'a@b.test', '--reason', ' ')).toContain('--reason');
    expect(wrong('--contact', 'somebody', '--reason', 'why')).toContain('--by is required');
    expect(wrong('--contact', ' ', ...asked)).toContain('needs a username');
    expect(wrong('--stop', ' ', ...asked)).toContain('one of rabona');
    expect(wrong('--create', 'all', '--contact', 'every-member', ...asked)).toContain(
      'Give one of',
    );
    expect(wrong('--show', 'rabona', ...asked)).toContain('Unknown option');
    expect(wrong('--list', '--create', 'all')).toContain('takes no other');
    expect(wrong('rabona')).toContain('Unexpected argument');
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the command', () => {
  let client: Client;
  const said: string[] = [];
  const say = (line: string): number => said.push(line);
  const by = 'crew-command-spec@example.test';

  // The command's own BEGIN and COMMIT stand inside this spec's transaction,
  // which is never committed: none of the crew is left behind.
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
  const run = (
    command: string,
    names: string[] | string,
    from: Persona[] = crew,
  ): Promise<number> => {
    said.length = 0;
    return change(within, { command, names, by, reason: 'the crew spec' }, say, say, from);
  };
  const speak = (command: string, member: string): Promise<number> => {
    said.length = 0;
    return change(within, { command, member, by, reason: 'the crew spec' }, say, say);
  };
  const looked = (): Promise<number> => {
    said.length = 0;
    return check(within, say, say);
  };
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
  const person = async (username: string, email = `${username}@example.test`): Promise<string> =>
    (
      await one<{ id: string }>(
        `WITH place AS (
           INSERT INTO country (code, name) VALUES ('ZCC', 'Crew command spec')
           ON CONFLICT (code) DO UPDATE SET name = excluded.name RETURNING id)
         INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
         SELECT $1, 'Crew command spec', $2, id, 'en', 'UTC', now() FROM place RETURNING id`,
        [username, email],
      )
    ).id;
  const rabona = () =>
    one<Record<string, unknown>>(
      `SELECT u.id, u.kind, u.username, u.display_name, u.email, u.status, u.preferred_language,
              c.acting
         FROM crew_member c JOIN user_account u ON u.id = c.user_id WHERE c.name = 'rabona'`,
    );
  const noted = async (action: string) =>
    (
      await client.query(
        `SELECT actor_id, target_type, target_id, reason, previous, next FROM audit_log
          WHERE action = $1 ORDER BY created_at`,
        [action],
      )
    ).rows;

  let adminId = '';

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query('BEGIN');
    adminId = await person('crew_cmd_spec', by);
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });
  const administrator = () =>
    client.query(
      `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'the crew spec')`,
      [adminId],
    );

  it('refuses one who is not an administrator', async () => {
    expect(await run('create', ['rabona'])).toBe(1);
    expect(await speak('contact', 'crew_cmd_spec')).toBe(1);
    expect(said).toEqual(['--by names no active administrator of this site.']);
    expect(await rabona()).toBeUndefined();
  });

  it('makes each stopped and hidden, with its persona and one row of who and why', async () => {
    await administrator();
    expect(await run('create', ['rabona', 'azadi'])).toBe(0);
    expect(said[0]).toBe('Agent Rabona (@agent-crew-rabona) is made, stopped and hidden.');
    const made = await rabona();
    expect(made).toMatchObject({
      kind: 'crew',
      username: 'agent-crew-rabona',
      email: null,
      status: 'suspended',
      preferred_language: 'en',
      acting: false,
    });
    const { persona } = await one<{ persona: Persona }>(
      `SELECT persona FROM crew_persona WHERE name = 'rabona' AND version = 1`,
    );
    expect(persona).toMatchObject({ mission: 'match_talk', language: 'en' });
    expect(persona).not.toHaveProperty('name');
    const rows = await noted('crew.created');
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      actor_id: adminId,
      target_type: 'crew',
      target_id: made['id'],
      reason: 'the crew spec',
      previous: null,
      next: {
        username: 'agent-crew-rabona',
        persona_version: 1,
        status: 'suspended',
        acting: false,
      },
    });

    // A second time writes nothing.
    expect(await run('create', ['rabona'])).toBe(0);
    expect(said[0]).toContain('is there already');
    expect(await noted('crew.created')).toHaveLength(2);
  });

  it('starts one in sight, and a stop ends its sessions too', async () => {
    await administrator();
    expect(await run('start', ['rabona'])).toBe(1);
    expect(said[0]).toContain('has not been made yet');
    await run('create', ['rabona']);
    expect(await run('start', ['rabona'])).toBe(0);
    const made = await rabona();
    expect(made).toMatchObject({ acting: true, status: 'active' });
    expect(await run('start', ['rabona'])).toBe(0);
    expect(said[0]).toContain('acts already');

    await client.query(
      `INSERT INTO session (user_id, token_hash, expires_at)
       VALUES ($1, 'crew-command-spec', now() + interval '1 hour')`,
      [made['id']],
    );
    expect(await run('stop', 'rabona')).toBe(0);
    expect(said[0]).toContain('Session(s) ended: 1.');
    expect(await rabona()).toMatchObject({ acting: false, status: 'active' });
    expect(
      await one(
        `SELECT count(*)::int AS n FROM session WHERE user_id = $1 AND revoked_at IS NULL`,
        [made['id']],
      ),
    ).toEqual({ n: 0 });
    expect(await noted('crew.stopped')).toHaveLength(1);
    expect((await noted('crew.started'))[0]).toMatchObject({
      previous: { acting: false, status: 'suspended' },
      next: { acting: true, status: 'active' },
    });
  });

  it('stops every one there is, made or not made, in the list or out of it', async () => {
    await administrator();
    expect(await run('stop', 'all')).toBe(0);
    expect(said).toEqual(['Nobody to stop: none has been made on this deployment.']);
    expect(await run('stop', 'nutmeg')).toBe(0);
    expect(said).toEqual(['Nobody to stop: "nutmeg" has not been made on this deployment.']);
    await run('create', ['rabona', 'azadi']);
    await run('start', ['rabona', 'azadi']);
    // Eighteen have no account yet, and Azadi has left the list since.
    const shorter = crew.filter(({ name }) => name !== 'azadi');
    expect(await run('stop', 'all', shorter)).toBe(0);
    expect(said).toHaveLength(2);
    expect(
      await one('SELECT count(*)::int AS n, bool_or(acting) AS acting FROM crew_member'),
    ).toEqual({ n: 2, acting: false });
    await run('start', ['azadi']);
    expect(await run('stop', 'azadi', shorter)).toBe(0);
    expect(said[0]).toContain('does nothing more');
    expect(await run('stop', 'messi')).toBe(1);
    expect(said[0]).toContain('There is no "messi"');
  });

  it('says after a stop whether an act is still under way (T-2461)', async () => {
    await administrator();
    await run('create', ['rabona']);
    const say = (line: string) => said.push(line);
    said.length = 0;
    expect(await quiet(client, 'all', say, 0)).toBe(0);
    await client.query(
      `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed, status,
                                started_at)
       VALUES ('rabona', 1, '2026-12-30', 1, now(), 'search', 's', 'running', now())`,
    );
    expect(await quiet(client, 'azadi', say, 0)).toBe(0);
    expect(await quiet(client, 'rabona', say, 0)).toBe(1);
    expect(await quiet(client, 'all', say, 0)).toBe(1);
    expect(said.at(-1)).toContain('1 act(s) still under way');
  });

  it('changes a persona only as a new version, and starts nobody on an older one', async () => {
    await administrator();
    await run('create', ['rabona']);
    const [first] = crew as [Persona];
    const reworded = [{ ...first, voice: 'Quieter than before.' }];
    expect(await run('persona', ['rabona'], reworded)).toBe(1);
    expect(said[0]).toContain('a changed persona is a new version');

    const second = [{ ...reworded[0]!, version: 2 }];
    expect(await run('start', ['rabona'], second)).toBe(1);
    expect(said[0]).toContain('--persona first');
    expect(await run('persona', ['rabona'], second)).toBe(0);
    expect(await run('start', ['rabona'], second)).toBe(0);
    expect((await noted('crew.persona_changed'))[0]).toMatchObject({
      previous: { persona_version: 1 },
      next: { persona_version: 2 },
    });
    // The list went back: what is newer in the database is not undone.
    expect(await run('persona', ['rabona'])).toBe(1);
    expect(said[0]).toContain('newer than the list');
    expect(await refused(`UPDATE crew_persona SET version = 3 WHERE version = 2`)).toBe('23001');
    expect(await refused(`DELETE FROM crew_persona`)).toBe('23001');
  });

  it('keeps the list of members it may speak with, of people and by name', async () => {
    await administrator();
    const sara = await person('crew_spec_sara');
    await client.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [
      await person('crew_spec_gone'),
    ]);
    await run('create', ['rabona']);
    expect(await speak('contact', 'crew_spec_sara')).toBe(0);
    expect(said).toEqual(['@crew_spec_sara may be spoken with by the crew.']);
    expect(
      await one('SELECT added_by, reason FROM crew_contact WHERE member_id = $1', [sara]),
    ).toEqual({ added_by: adminId, reason: 'the crew spec' });
    // Her own row: the database may hold others' of before.
    const about = (rows: { target_id: string }[]) => rows.filter((row) => row.target_id === sara);
    expect(about(await noted('crew.contact_added'))).toMatchObject([
      { target_type: 'user_account', target_id: sara },
    ]);

    expect(await speak('contact', 'nobody_at_all')).toBe(1);
    expect(await speak('contact', 'crew_spec_gone')).toBe(1);
    expect(said[0]).toContain('is not active');
    expect(await speak('contact', 'agent-crew-rabona')).toBe(1);
    expect(said[0]).toContain('is no person');
    const { id } = await rabona();
    expect(
      await refused(`INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'x')`, [id]),
    ).toBe('PL026');

    // Everybody of today, without the suspended one; and off again.
    expect(await speak('contact', 'every-member')).toBe(0);
    const listed = async () =>
      (
        await client.query(
          `SELECT username FROM crew_contact c JOIN user_account u ON u.id = c.member_id
            WHERE username LIKE 'crew\\_%' ORDER BY 1`,
        )
      ).rows.map((row: { username: string }) => row.username);
    expect(await listed()).toEqual(['crew_cmd_spec', 'crew_spec_sara']);
    expect(await speak('no-contact', 'crew_spec_sara')).toBe(0);
    expect(await listed()).toEqual(['crew_cmd_spec']);
    expect(about(await noted('crew.contact_removed'))).toHaveLength(1);

    // An account is held from its reading on: one deleted meanwhile would fail the
    // whole command. Nothing is written for somebody who is not on the list, so a
    // lock on that row (its xmax) can only be the reading's own.
    const unlisted = await person('crew_spec_free');
    const lock = async () =>
      (
        await one<{ held: string }>('SELECT xmax::text AS held FROM user_account WHERE id = $1', [
          unlisted,
        ])
      ).held;
    const free = await lock();
    expect(await speak('no-contact', 'crew_spec_free')).toBe(0);
    expect(said).toEqual(['@crew_spec_free is off the list already.']);
    expect(await lock()).not.toBe(free);
  });

  it('looks in every closed column, and says what it finds', async () => {
    await administrator();
    await run('create', ['rabona']);
    expect(await looked()).toBe(0);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(
      /^\d+ of the crew, \d+ column\(s\) closed to it, 0 thing\(s\) found\.$/,
    );

    await client.query('SAVEPOINT off');
    await client.query('ALTER TABLE message DISABLE TRIGGER USER');
    expect(await looked()).toBe(1);
    expect(said).toContain('message.author_id: its guard is switched off.');
    await client.query('ROLLBACK TO off');

    // Rows that came in while the guards were off, as a restore would leave them.
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query(
      `INSERT INTO user_role (user_id, role, reason)
       SELECT id, 'editor', 'the crew spec' FROM user_account WHERE username = 'agent-crew-rabona'`,
    );
    await client.query(`UPDATE crew_persona SET persona = persona || '{"voice":"Another"}'`);
    await client.query(`UPDATE crew_member SET user_id = NULL WHERE name = 'rabona'`);
    await client.query("SET LOCAL session_replication_role = 'origin'");
    expect(await looked()).toBe(1);
    expect(said).toEqual(
      expect.arrayContaining([
        'user_role.user_id: 1 row(s) of the crew.',
        "@agent-crew-rabona: a crew account that is nobody's.",
        "rabona: its persona, version 1, is not the list's.",
      ]),
    );
  });

  it('keeps the name and its journal when the account goes, and makes it again', async () => {
    await administrator();
    await run('create', ['rabona']);
    await run('start', ['rabona']);
    const { id } = await rabona();
    await client.query(
      `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed)
       VALUES ('rabona', 1, '2026-12-30', 1, now(), 'read_match', 's')`,
    );
    // Not from under one that acts.
    expect(await refused('DELETE FROM user_account WHERE id = $1', [id])).toBe('23514');
    await run('stop', 'rabona');
    await client.query('DELETE FROM user_account WHERE id = $1', [id]);
    said.length = 0;
    await list(within, say);
    expect(said).toContain('rabona: its account has been removed, 0 act(s) in the journal');
    expect(await run('start', ['rabona'])).toBe(1);

    expect(await run('create', ['rabona'])).toBe(0);
    expect((await rabona())['id']).not.toBe(id);
    expect(await looked()).toBe(0);
  });

  it('never rewrites a plan or an act that has ended, but lets its own words go', async () => {
    await administrator();
    await run('create', ['rabona']);
    const plan = (number: number) =>
      one<{ id: string }>(
        `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, target, seed)
         VALUES ('rabona', 1, '2026-12-30', $1, now(), 'post_panel', '{"fixture":"x"}', 's')
         RETURNING id`,
        [number],
      );
    const { id } = await plan(1);
    // The day's plan has no target yet: it is written once, when the act finds it.
    await client.query(
      `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed)
       VALUES ('rabona', 1, '2026-12-30', 2, now(), 'post_panel', 's')`,
    );
    const aim = (target: string) =>
      refused(`UPDATE crew_action SET target = $1 WHERE number = 2 AND name = 'rabona'`, [target]);
    expect(await aim('{"fixture":"y"}')).toBeNull();
    expect(await aim('{"fixture":"z"}')).toBe('23001');
    await client.query('SAVEPOINT twice');
    await expect(plan(1)).rejects.toMatchObject({ code: '23505' });
    await client.query('ROLLBACK TO twice');

    for (const change of [
      `act = 'read_match'`,
      `target = '{}'`,
      `planned_for = now() + interval '1 day'`,
      `seed = 't'`,
    ])
      expect(await refused(`UPDATE crew_action SET ${change} WHERE id = $1`, [id])).toBe('23001');
    // It ends as something that happened, not as an empty "done".
    expect(await refused(`UPDATE crew_action SET status = 'done' WHERE id = $1`, [id])).toBe(
      '23514',
    );
    expect(
      await refused(
        `UPDATE crew_action SET status = 'refused', started_at = now(), finished_at = now(),
                http_status = 403 WHERE id = $1`,
        [id],
      ),
    ).toBe('23514');
    await client.query(
      `UPDATE crew_action SET status = 'running', started_at = now() WHERE id = $1`,
      [id],
    );
    expect(await refused(`UPDATE crew_action SET status = 'planned' WHERE id = $1`, [id])).toBe(
      '23001',
    );
    await client.query(
      `UPDATE crew_action SET status = 'done', finished_at = now(), http_status = 201, took_ms = 80,
              route = 'POST /fixtures/:id/panel', said = 'One goal is plenty.', seen = true,
              made = '{"post":"p"}'
        WHERE id = $1`,
      [id],
    );
    expect(await refused(`UPDATE crew_action SET seen = false WHERE id = $1`, [id])).toBe('23001');
    expect(await refused(`UPDATE crew_action SET said = 'Another' WHERE id = $1`, [id])).toBe(
      '23001',
    );
    expect(await refused(`DELETE FROM crew_action WHERE id = $1`, [id])).toBe('23001');
    expect(
      await refused(
        `UPDATE crew_action SET said = NULL, said_gone_at = now(), seen = false WHERE id = $1`,
        [id],
      ),
    ).toBe('23001');
    expect(
      await refused(`UPDATE crew_action SET said = NULL, said_gone_at = now() WHERE id = $1`, [id]),
    ).toBeNull();
    // The ids it names go too, and are never turned into others.
    expect(await refused(`UPDATE crew_action SET target = '{"a":"b"}' WHERE id = $1`, [id])).toBe(
      '23001',
    );
    expect(
      await refused(`UPDATE crew_action SET target = '{}', made = NULL WHERE id = $1`, [id]),
    ).toBeNull();
    // When its words went is written once.
    expect(
      await refused(
        `UPDATE crew_action SET said_gone_at = now() + interval '1 day' WHERE id = $1`,
        [id],
      ),
    ).toBe('23001');
    expect(await refused(`UPDATE crew_action SET made = '{}' WHERE id = $1`, [id])).toBe('23001');
  });
});
