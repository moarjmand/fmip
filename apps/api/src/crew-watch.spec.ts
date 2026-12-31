import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertCrew } from './testing/robot';

/**
 * The crew watch's queries and its matcher (T-2467, D-658) on a planted journal:
 * `.claude/skills/crew-watch/crew-watch.sql` as it is, on the migrated schema, so
 * a renamed column fails CI and not the morning's read; and `faults.mjs` beside
 * the findings' own door, in a folder of its own: a planted fault is one finding,
 * and the same fault again is still that one.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const SKILLS = join(__dirname, '..', '..', '..', '.claude', 'skills');
const SQL = readFileSync(join(SKILLS, 'crew-watch', 'crew-watch.sql'), 'utf8').replace(
  /^\s*--.*\n/gm,
  '',
);
/** What comes before the first heading, then each heading with its one statement. */
const [BEFORE, ...PARTS] = SQL.split(/^\\echo /m) as [string, ...string[]];
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-7);

describe('what the crew watch may read (T-2467)', () => {
  it('reads the crew’s own tables, and nothing of whom an act was with', () => {
    const made = [...SQL.matchAll(/(?:\bWITH|,|\))\s+([a-z]+) AS \(/g)].map((m) => m[1]!);
    const read = [...SQL.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/g)].map((m) => m[1]!);
    expect(new Set(read.filter((name) => !made.includes(name)))).toEqual(
      new Set(['crew_member', 'crew_persona', 'crew_contact', 'crew_action', 'crew_removal']),
    );
    expect(SQL).not.toMatch(/\b(target|made|added_by|asked_by|members)\b/);
    expect(PARTS.filter((part) => /\bsaid\b/.test(part))).toHaveLength(1);
    expect(PARTS.at(-1)).toContain("act IN ('post_panel', 'reply_panel', 'write_analysis')");
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('a watch of the crew', () => {
  const client = new Client({ connectionString: DATABASE_URL });
  const ops = mkdtempSync(join(tmpdir(), 'crew-watch-'));
  const kept = join(ops, 'crew.txt');
  const [one, two] = [`w${RUN}a`, `w${RUN}b`] as const;
  const at = (path: string) => `${path}/${RUN}`;

  let number = 0;
  const act = async (name: string, hours: number, end: Record<string, unknown>, times = 1) => {
    const row: Record<string, unknown> = {
      act: 'read_home',
      status: 'done',
      http_status: 200,
      took_ms: 40,
      ...end,
    };
    const columns = Object.keys(row);
    for (let n = 0; n < times; n += 1) {
      number += 1;
      await client.query(
        `INSERT INTO crew_action (name, persona_version, day, number, planned_for, seed, started_at,
           finished_at, ${columns.join(', ')})
         SELECT $1, 1, (t AT TIME ZONE 'UTC')::date, $2, t, 's', t, t, ${columns.map((_, i) => `$${String(i + 4)}`).join(', ')}
           FROM (SELECT now() - $3 * interval '1 hour' AS t) AS past`,
        [name, number, hours, ...Object.values(row)],
      );
    }
  };
  const refused = (route: string, refusal: string, expected = false) => ({
    act: 'join_group',
    status: 'refused',
    http_status: 403,
    route,
    refusal,
    expected,
  });

  /** As `run.sh` prints the file; what each heading holds. */
  const run = async (): Promise<Map<string, string[]>> => {
    const out: string[] = [];
    const parts = new Map<string, string[]>();
    await client.query('SAVEPOINT watch');
    await client.query(BEFORE.replace(/^\\pset.*$/gm, ''));
    for (const part of PARTS) {
      const [heading, ...statement] = part.split('\n') as [string, ...string[]];
      const { rows } = await client.query<(string | null)[]>({
        text: statement.join('\n'),
        rowMode: 'array',
        types: { getTypeParser: () => (value: unknown) => value },
      } as never);
      const lines = rows.map((row) => row.map((value) => value ?? '').join(' | '));
      out.push(heading, ...lines);
      parts.set(/^== ([a-z -]+)/.exec(heading)![1]!.trim(), lines);
    }
    await client.query('ROLLBACK TO SAVEPOINT watch');
    writeFileSync(kept, `${out.join('\n')}\n`);
    return parts;
  };
  const node = (script: string, ...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(SKILLS, script), ...args],
      {
        encoding: 'utf8',
        env: { ...process.env, OPS_ROOT: ops, MSYS_NO_PATHCONV: '1' },
      },
    );
    return { status, stdout, stderr };
  };
  const faults = () => node('crew-watch/faults.mjs', kept);
  const door = (...args: string[]) => node('team-charter/bin/finding.mjs', ...args);
  /** A finding as the agent files it: its evidence is the line the matcher printed. */
  const add = (agent: string, title: string, evidence: string, owner = 'engineering-session') => {
    const file = join(ops, 'evidence.txt');
    writeFileSync(file, evidence);
    const added = door(
      ...['add', '--agent', agent, '--severity', 'minor', '--visible', 'true', '--title', title],
      ...['--evidence-file', file, '--cause', 'unknown', '--proposal', 'say why on the page'],
      ...['--owner', owner, '--confidence', 'high', '--new'],
    );
    expect(added.stderr).toBe('');
    return /[a-z]+-\d{4}-\d{2}-\d{2}-\d{2}/.exec(added.stdout)![0];
  };
  const mine = (lines: string[] | undefined) => (lines ?? []).filter((line) => line.includes(RUN));

  beforeAll(async () => {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    for (const name of [one, two]) {
      const id = await insertCrew(client, name);
      await client.query('INSERT INTO crew_member (name, user_id, acting) VALUES ($1, $2, true)', [
        name,
        id,
      ]);
      await client.query('INSERT INTO crew_persona (name, version, persona) VALUES ($1, 1, $2)', [
        name,
        JSON.stringify({ language: 'fa' }),
      ]);
    }
  });
  afterAll(async () => {
    await client.query('ROLLBACK');
    await client.end();
    rmSync(ops, { recursive: true, force: true });
  });

  it('makes one line of the same fault, whoever met it, and none of what is no fault', async () => {
    // The same refusal of two robots, and once five days ago; another word is another fault.
    await act(one, 3, refused(at('POST /groups/:slug'), 'members_only'));
    await act(two, 30, refused(at('POST /groups/:slug'), 'members_only'));
    await act(one, 120, refused(at('POST /groups/:slug'), 'members_only'));
    await act(one, 4, refused(at('POST /groups/:slug'), 'group_full'));
    await act(one, 4, refused(at('POST /groups/:slug'), 'gone_private', true));
    // One route broke under two acts.
    const broke = {
      status: 'failed',
      http_status: 503,
      reason: 'site_fault',
      route: at('GET /scores'),
    };
    await act(one, 5, broke);
    await act(two, 5, { ...broke, act: 'predict' });
    await act(two, 5, { ...broke, http_status: null, took_ms: null, reason: 'no_answer' });
    await act(one, 5, {
      act: `own_${RUN.replace(/\d/g, 'x')}`,
      status: 'failed',
      http_status: null,
      took_ms: null,
      reason: 'own_fault',
    });
    await act(one, 6, {
      status: 'failed',
      http_status: 201,
      reason: 'let_in',
      route: at('PUT /door'),
    });
    await act(two, 6, { route: at('PUT /vote'), seen: false });
    await act(two, 6, { route: at('GET /slow'), took_ms: 2_500 }, 3);
    await act(two, 6, { route: at('GET /twice'), took_ms: 2_500 }, 2);
    // None of these is a fault of these two days.
    await act(one, 72, {
      status: 'failed',
      http_status: 500,
      reason: 'site_fault',
      route: at('GET /old'),
    });
    await act(one, 2, {
      status: 'failed',
      http_status: null,
      took_ms: null,
      reason: 'cut_off',
      route: at('GET /cut'),
    });
    await act(one, 2, {
      act: 'vote_poll',
      status: 'skipped',
      http_status: null,
      took_ms: null,
      reason: 'no_open_poll',
    });

    const parts = await run();
    const found = (parts.get('faults') ?? []).filter(
      (line) => line.includes(RUN) || line.includes('own_'),
    );
    expect(found.map((line) => line.split(' | ').slice(0, 5).join(' | '))).toEqual([
      `[door; ${at('PUT /door')}; 201; let_in] | 1 | 1 | 1 | read_home`,
      `[broke; ${at('GET /scores')}; 503; site_fault] | 2 | 3 | 2 | predict, read_home`,
      `[broke; ${at('GET /scores')}; -; no_answer] | 1 | 3 | 1 | read_home`,
      expect.stringMatching(/^\[broke; own_\w+; -; own_fault\] \| 1 \| 1 \| 1 \| own_/),
      `[lost; ${at('PUT /vote')}; 200; -] | 1 | 1 | 1 | read_home`,
      `[refused; ${at('POST /groups/:slug')}; 403; members_only] | 2 | 4 | 2 | join_group`,
      `[refused; ${at('POST /groups/:slug')}; 403; group_full] | 1 | 4 | 1 | join_group`,
      `[slow; ${at('GET /slow')}; -; -] | 3 | 3 | 1 | read_home`,
    ]);
    // Three days of the last fourteen, the slowest answer beside them.
    expect(found[5]).toMatch(/ \| [23] \| 40$/);
    expect(mine(parts.get('expected refusals in two days'))).toEqual([
      `${at('POST /groups/:slug')} | 403 | gone_private | 1 | 1`,
    ]);
    const [stuck] = parts.get('stuck')!;
    expect(Number(stuck!.split(' | ')[3])).toBeGreaterThanOrEqual(1);
    const votes = parts.get('acts in seven days')!.find((line) => line.startsWith('vote_poll |'));
    expect(votes).toMatch(/\| no_open_poll \| \d+$/);
  });

  it('prints a robot’s words of a public place, and of no other', async () => {
    const words = (n: string) => `${n} ${RUN}\nand a second line`;
    await act(one, 1, { act: 'post_panel', said: words('In public') });
    for (const other of [
      'direct_message',
      'group_message',
      'open_thread',
      'create_poll',
      'edit_profile',
    ])
      await act(one, 1, { act: other, said: words('Not for a report') });
    const parts = await run();
    expect(mine(parts.get('what they wrote in public in two days'))).toEqual([
      `${one} | post_panel | In public ${RUN} and a second line`,
    ]);
    expect(readFileSync(kept, 'utf8')).not.toContain('Not for a report');
  });

  it('files one finding a fault: the same again is the same finding', async () => {
    add('qa-engineer', 'another agent’s finding', 'unrelated');
    await run();
    const first = faults();
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    const key = `[refused; ${at('POST /groups/:slug')}; 403; members_only]`;
    const says = first.stdout.split('\n').find((line) => line.startsWith(`- fault ${key}`))!;
    expect(first.stdout.indexOf('### New')).toBeLessThan(first.stdout.indexOf(says));
    const id = add('crew-watch', 'joining a group is refused without a reason', says.slice(2));
    expect(id).toMatch(/^crw-/);

    // Met again: it is known by its key, whatever its title says.
    await act(two, 1, refused(at('POST /groups/:slug'), 'members_only'));
    await run();
    const again = faults().stdout;
    const known = again.slice(again.indexOf('### Known: '));
    expect(known).toContain(`- ${id} (new) | joining a group is refused without a reason`);
    expect(known).toContain(`fault ${key}: 3 of 5 times`);
    expect(again.split(key)).toHaveLength(2);

    // Closed in other words, and met again: still that one.
    door(
      'seen',
      id,
      '--status',
      'resolved',
      '--as',
      'crew-watch',
      '--evidence',
      'looked, it is right now',
    );
    expect(faults().stdout).toContain(`- ${id} (resolved) |`);
    // It came back; and what a person then decides is not opened by a sighting.
    door('seen', id, '--status', 'open', '--as', 'crew-watch', '--evidence', 'back again');
    door('seen', id, '--status', 'rejected', '--by', 'mostafa', '--evidence', 'as it should be');
    expect(faults().stdout).toContain(
      `- ${id} (rejected: decided already, a line in the report only)`,
    );
  });

  it('says a known fault is gone only when its route was used enough without it', async () => {
    const route = at('GET /mended');
    const id = add(
      'crew-watch',
      'a page that broke',
      `fault [broke; ${route}; 500; site_fault]: 2 of 9 times`,
    );
    await act(one, 1, { route }, 9);
    await run();
    expect(faults().stdout).toContain(
      `${id} [broke; ${route}; 500; site_fault]: its route was used 9 times, too few`,
    );
    await act(one, 1, { route });
    await run();
    expect(faults().stdout).toContain(`used 10 times without it: \`seen ${id} --status resolved\``);
  });

  it('files an open door as a security finding, which it does not close', async () => {
    const route = at('PUT /private');
    const id = add(
      'crew-watch',
      'an act that had to be refused was let in',
      `fault [door; ${route}; 201; let_in]: 1 of 1 times`,
      'security',
    );
    // By this id the console's publisher keeps its route and cause on this computer (D-340).
    expect(id).toMatch(/^sec-/);
    await act(one, 1, { route }, 10);
    await run();
    const said = faults()
      .stdout.split('\n')
      .find((line) => line.includes(id));
    expect(said).toContain('the security agent closes it');
    expect(
      door('seen', id, '--status', 'resolved', '--as', 'crew-watch', '--evidence', 'x').status,
    ).not.toBe(0);
  });

  it('refuses an output of another day', async () => {
    await run();
    const today = readFileSync(kept, 'utf8');
    writeFileSync(kept, today.replace(/(== taken\n)\S+/, '$12026-12-01T06:00:00Z'));
    expect(faults()).toMatchObject({ status: 2, stdout: '' });
    writeFileSync(kept, today);
    expect(faults().status).toBe(0);
  });

  it('takes a run that failed or was cut short for no clean day', async () => {
    await run();
    const whole = readFileSync(kept, 'utf8');
    for (const [text, why] of [
      [`${whole}AUDIT-ERROR: exit 3`, 'the queries did not run'],
      [whole.slice(0, whole.indexOf('== what they wrote')), 'not a whole run'],
      ['', 'not a whole run'],
    ] as const) {
      writeFileSync(kept, text);
      const { status, stderr, stdout } = faults();
      expect([status, stdout], why).toEqual([2, '']);
      expect(stderr).toContain(why);
    }
  });
});
