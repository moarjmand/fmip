import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BIG_TABLES,
  checkAll,
  checkChanges,
  fromFiles,
  lockTimeoutMs,
  parseArgs,
  tablesOf,
  // @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
} from '../scripts/migration-check.mjs';

/**
 * The migration safety check (T-1999, D-477). Each rule has a fixture that
 * breaks it and one that keeps it, and the comparison with the base branch is
 * run against a throwaway git repository, as CI runs it.
 */

interface Problem {
  file: string;
  line: number;
  rule: string;
  message: string;
}

const SCRIPT = join(__dirname, '..', 'scripts', 'migration-check.mjs');

/** One migration file around an up section (and an optional down section). */
function migration(up: string, down = 'SELECT 1;'): string {
  return `-- Up Migration\n\n${up}\n\n-- Down Migration\n\n${down}\n`;
}

function check(...files: string[]): Problem[] {
  return checkAll({
    added: files.map((sql, i) => ({ file: `176590200000${i}_fixture-${i}.sql`, sql })),
  }) as Problem[];
}

const rules = (problems: Problem[]) => problems.map((p) => p.rule);

const LOCK = "SET LOCAL lock_timeout = '5s';";
const MARK_DESTRUCTIVE =
  '-- migration-check: allow destructive: the API stopped reading it in T-1234, two releases ago';
const MARK_INDEX =
  '-- migration-check: allow big-index: about 60k rows, the build took 0.4 s on a copy (T-1234)';

describe('lock-timeout', () => {
  it('refuses ALTER TABLE on a table that exists before the branch without one, naming the line', () => {
    const problems = check(migration('ALTER TABLE fixture ADD COLUMN x text;'));

    expect(rules(problems)).toEqual(['lock-timeout']);
    expect(problems[0]?.line).toBe(3);
    expect(problems[0]?.message).toContain("SET LOCAL lock_timeout = '5s'");
  });

  it('passes the same statement after SET LOCAL lock_timeout', () => {
    expect(check(migration(`${LOCK}\nALTER TABLE fixture ADD COLUMN x text;`))).toEqual([]);
    expect(
      check(migration(`SET LOCAL lock_timeout TO 5000;\nALTER TABLE fixture ADD x text;`)),
    ).toEqual([]);
  });

  it('refuses a timeout set after the statement, a session-wide one, zero, and one too long', () => {
    for (const up of [
      `ALTER TABLE fixture ADD COLUMN x text;\n${LOCK}`,
      "SET lock_timeout = '5s';\nALTER TABLE fixture ADD COLUMN x text;",
      "SET LOCAL lock_timeout = '0';\nALTER TABLE fixture ADD COLUMN x text;",
      "SET LOCAL lock_timeout = '30s';\nALTER TABLE fixture ADD COLUMN x text;",
      'SET LOCAL lock_timeout = DEFAULT;\nALTER TABLE fixture ADD COLUMN x text;',
    ])
      expect(rules(check(migration(up))), up).toContain('lock-timeout');
  });

  it('reads the units Postgres takes', () => {
    expect(lockTimeoutMs("SET LOCAL lock_timeout = '5s'")).toBe(5000);
    expect(lockTimeoutMs('SET LOCAL lock_timeout TO 250')).toBe(250);
    expect(lockTimeoutMs("SET LOCAL lock_timeout = '1min'")).toBe(60_000);
    expect(lockTimeoutMs('SET LOCAL lock_timeout = DEFAULT')).toBeNaN();
  });

  it('covers CREATE and DROP INDEX, CREATE and DROP TRIGGER and TRUNCATE on an existing table', () => {
    for (const up of [
      'CREATE INDEX console_user_owner ON console_user (owner);',
      'CREATE UNIQUE INDEX IF NOT EXISTS x ON ONLY public.console_user (owner);',
      'DROP INDEX console_canvas_card_live;',
      'CREATE TRIGGER t BEFORE UPDATE OF state ON social_post FOR EACH ROW EXECUTE FUNCTION f();',
      'CREATE OR REPLACE TRIGGER t AFTER INSERT ON social_post FOR EACH ROW EXECUTE FUNCTION f();',
      'DROP TRIGGER IF EXISTS t ON social_post;',
      'TRUNCATE TABLE rate_window;',
    ])
      expect(rules(check(migration(up))), up).toEqual(['lock-timeout']);
  });

  it('leaves a table, an index or a trigger this branch creates, in this file or another', () => {
    const create = 'CREATE TABLE console_thing (id uuid PRIMARY KEY, owner boolean);';
    expect(
      check(
        migration(
          `${create}\nALTER TABLE console_thing ADD COLUMN y text;\nCREATE INDEX console_thing_owner ON console_thing (owner);\nCREATE TRIGGER t BEFORE UPDATE ON console_thing FOR EACH ROW EXECUTE FUNCTION f();`,
        ),
      ),
    ).toEqual([]);
    expect(
      check(
        migration(create),
        migration(
          'CREATE INDEX console_thing_owner ON console_thing (owner);\nDROP INDEX console_thing_owner;\nALTER TABLE "console_thing" ADD COLUMN z text;',
        ),
      ),
    ).toEqual([]);
  });

  it('reads a DO block as code and a function body, a comment or a literal as text', () => {
    expect(
      rules(
        check(
          migration(
            'DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1) THEN\n    ALTER TABLE fixture ADD COLUMN x text;\n  END IF;\nEND\n$$;',
          ),
        ),
      ),
    ).toEqual(['lock-timeout']);
    expect(
      check(
        migration(
          [
            'CREATE OR REPLACE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $body$',
            'BEGIN ALTER TABLE fixture ADD COLUMN x text; RETURN NEW; END',
            '$body$;',
            '-- ALTER TABLE fixture DROP COLUMN home;',
            '/* DROP TABLE fixture; /* nested */ still a comment */',
            "COMMENT ON TABLE fixture IS 'never ALTER TABLE fixture; DROP TABLE fixture';",
            "SELECT E'it\\'s; DROP TABLE fixture';",
          ].join('\n'),
        ),
      ),
    ).toEqual([]);
  });

  it('reads only the up section', () => {
    expect(
      check(
        migration('CREATE TABLE t (id int);', 'ALTER TABLE fixture DROP COLUMN x;\nDROP TABLE t;'),
      ),
    ).toEqual([]);
  });
});

describe('big-index', () => {
  it('refuses an index on a big table without a reasoned marker, even with the lock timeout', () => {
    const problems = check(migration(`${LOCK}\nCREATE INDEX incident_x ON incident (minute);`));

    expect(rules(problems)).toEqual(['big-index']);
    expect(problems[0]?.message).toContain('allow big-index');
  });

  it('passes it with the marker, and a small table needs none', () => {
    expect(
      check(migration(`${MARK_INDEX}\n${LOCK}\nCREATE INDEX incident_x ON incident (minute);`)),
    ).toEqual([]);
    expect(
      check(migration(`${LOCK}\nCREATE INDEX console_user_x ON console_user (owner);`)),
    ).toEqual([]);
  });

  it('lists the tables that grow with every match, story and member action', () => {
    for (const table of ['fixture', 'incident', 'lineup', 'article_version', 'training.match'])
      expect(BIG_TABLES.has(table), table).toBe(true);
  });
});

describe('concurrently', () => {
  it('refuses CONCURRENTLY, which cannot run inside the one migration transaction', () => {
    for (const up of [
      'CREATE INDEX CONCURRENTLY incident_x ON incident (minute);',
      'DROP INDEX CONCURRENTLY IF EXISTS incident_x;',
    ]) {
      const problems = check(migration(`${MARK_INDEX}\n${LOCK}\n${up}`));
      expect(rules(problems), up).toEqual(['concurrently']);
      expect(problems[0]?.message).toContain('one transaction');
    }
  });
});

describe('destructive', () => {
  const cases = [
    'DROP TABLE IF EXISTS news_fetch CASCADE;',
    'ALTER TABLE fixture DROP COLUMN home_score;',
    'ALTER TABLE fixture DROP IF EXISTS home_score;',
    'ALTER TABLE fixture ADD COLUMN a text, DROP away_score;',
    'ALTER TABLE fixture RENAME COLUMN kickoff TO kick_off;',
    'ALTER TABLE fixture RENAME kickoff TO kick_off;',
    'ALTER TABLE fixture RENAME TO match;',
    'ALTER TABLE fixture RENAME CONSTRAINT fixture_pkey TO match_pkey;',
    'ALTER TABLE fixture SET SCHEMA archive;',
    'ALTER VIEW fixture_view RENAME TO match_view;',
    'ALTER FUNCTION merge_person(uuid, uuid) RENAME TO merge_people;',
    "ALTER TYPE match_state RENAME VALUE 'live' TO 'in_play';",
    'DROP VIEW IF EXISTS fixture_view;',
  ];

  it.each(cases)('refuses %s in the up section', (up) => {
    const problems = check(migration(`${LOCK}\n${up}`));

    expect(rules(problems)).toEqual(['destructive']);
    expect(problems[0]?.message).toContain('allow destructive');
  });

  it.each(cases)('passes %s with a reasoned marker', (up) => {
    expect(check(migration(`${MARK_DESTRUCTIVE}\n${LOCK}\n${up}`))).toEqual([]);
  });

  it('leaves what is not a drop or a rename of something the old release reads', () => {
    expect(
      check(
        migration(
          [
            LOCK,
            'ALTER TABLE fixture DROP CONSTRAINT fixture_x_check, ALTER COLUMN note DROP NOT NULL, ALTER COLUMN y DROP DEFAULT;',
            'ALTER INDEX fixture_x RENAME TO fixture_y;',
            'DROP VIEW IF EXISTS fixture_view;',
            'CREATE VIEW fixture_view AS SELECT id FROM fixture;',
            'CREATE TABLE scratch (id int);',
            'ALTER TABLE scratch DROP COLUMN id;',
            'DROP TABLE scratch;',
            'CREATE TEMP TABLE named ON COMMIT DROP AS SELECT 1;',
          ].join('\n'),
        ),
      ),
    ).toEqual([]);
  });
});

describe('a table the base already has is never new (sec-2026-12-01-07)', () => {
  const BASE = [
    { sql: migration('CREATE TABLE fixture (id uuid PRIMARY KEY, kickoff_at timestamptz);') },
    { sql: migration('CREATE TABLE scratch (id int);') },
    { sql: migration('DROP TABLE scratch;\nCREATE TEMP TABLE zero_entity AS SELECT 1;') },
  ];
  const onBase = (...files: string[]) =>
    rules(
      checkAll({
        added: files.map((sql, i) => ({ file: `176590200000${i}_fixture-${i}.sql`, sql })),
        baseTables: tablesOf(BASE),
      }) as Problem[],
    );

  it("reads the base's tables in order, without the dropped and the temporary ones", () => {
    expect([...tablesOf(BASE)]).toEqual(['fixture']);
  });

  it('keeps every rule on a base table re-declared IF NOT EXISTS, in the same file or another', () => {
    const declare = 'CREATE TABLE IF NOT EXISTS fixture (id uuid);';
    const index = 'CREATE INDEX fixture_kickoff_idx ON fixture (kickoff_at);';

    expect(onBase(migration(`${declare}\n${index}`))).toEqual(['lock-timeout', 'big-index']);
    expect(onBase(migration(declare), migration(index))).toEqual(['lock-timeout', 'big-index']);
  });

  it('reads a drop and a create of a base table as a drop', () => {
    expect(onBase(migration('DROP TABLE fixture;\nCREATE TABLE fixture (id uuid);'))).toEqual([
      'lock-timeout',
      'destructive',
    ]);
  });

  it('still exempts a table that is new, or that the base dropped', () => {
    expect(
      onBase(
        migration(
          'CREATE TABLE scratch (id int);\nALTER TABLE scratch DROP COLUMN id;\nCREATE TABLE zero_entity (id int);\nCREATE INDEX zero_entity_id ON zero_entity (id);',
        ),
      ),
    ).toEqual([]);
  });

  it('--files reads as the base the migrations that sort before the named ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'migration-files-'));
    try {
      writeFileSync(join(dir, '1765901898600_base.sql'), BASE[0]!.sql);
      writeFileSync(
        join(dir, '1765901899900_later.sql'),
        migration('CREATE TABLE later (id int);'),
      );
      const file = join(dir, '1765901899000_new.sql');
      writeFileSync(file, migration('CREATE TABLE IF NOT EXISTS fixture (id uuid);'));

      const run = fromFiles([file], dir);
      expect([...run.baseTables]).toEqual(['fixture']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('markers', () => {
  it('refuses a marker without a task, a short reason, an unknown rule or one that has no exception', () => {
    for (const marker of [
      '-- migration-check: allow destructive: nothing reads it any more, promise',
      '-- migration-check: allow destructive: T-1 ok',
      '-- migration-check: allow everything: because T-1234 said it was fine to do',
      '-- migration-check: allow lock-timeout: the table is tiny and quiet, T-1234',
      '-- migration-check: skip please',
    ]) {
      const problems = check(migration(`${marker}\n${LOCK}\nDROP TABLE news_fetch;`));
      expect(rules(problems), marker).toEqual(['marker', 'destructive']);
      expect(problems[0]?.line).toBe(3);
    }
  });

  it('refuses a file without an up section', () => {
    expect(rules(check('ALTER TABLE fixture DROP COLUMN x;\n'))).toEqual(['sections']);
  });
});

describe('the comparison with the base branch', () => {
  const baseFiles = ['1765901898600_fixture-venue-source.sql', '1765901899400_readiness.sql'];

  it('refuses a shipped migration changed, deleted or renamed', () => {
    const problems = checkChanges({
      baseFiles,
      changes: [
        { status: 'M', path: 'packages/db/migrations/1765901898600_fixture-venue-source.sql' },
        { status: 'D', path: 'packages/db/migrations/1765901899400_readiness.sql' },
      ],
    }) as Problem[];

    expect(rules(problems)).toEqual(['shipped', 'shipped']);
    expect(problems[1]?.message).toContain('deleted or renamed');
  });

  it("refuses a new migration that does not sort after the base branch's newest", () => {
    const problems = checkChanges({
      baseFiles,
      changes: [
        { status: 'A', path: 'packages/db/migrations/1765901899000_late.sql' },
        { status: 'A', path: 'packages/db/migrations/1765901899400_same.sql' },
        { status: 'A', path: 'packages/db/migrations/2026-12-01_bad-name.sql' },
        { status: 'A', path: 'packages/db/migrations/1765901899500_fine.sql' },
      ],
    }) as Problem[];

    expect(problems.map((p) => [p.rule, p.file.split('/').at(-1)])).toEqual([
      ['order', '1765901899000_late.sql'],
      ['order', '1765901899400_same.sql'],
      ['order', '2026-12-01_bad-name.sql'],
    ]);
  });

  it('reads its arguments and refuses what it does not know', () => {
    expect(parseArgs([])).toEqual({ base: 'origin/main', files: [] });
    expect(parseArgs(['--base', 'HEAD^1'])).toMatchObject({ base: 'HEAD^1' });
    expect(parseArgs(['--files', 'a.sql', 'b.sql'])).toMatchObject({ files: ['a.sql', 'b.sql'] });
    expect(parseArgs(['--files']).error).toContain('--files');
    expect(parseArgs(['--fix']).error).toContain('unknown argument');
  });
});

describe('the command against a git repository', () => {
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=check', '-c', 'user.email=check@example.invalid', ...args],
      {
        cwd: repo,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  const write = (name: string, sql: string) =>
    writeFileSync(join(repo, 'packages', 'db', 'migrations', name), sql);
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: join(repo, 'packages', 'db'),
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ACTIONS: '' },
    });
    return { code: result.status, out: `${result.stdout}${result.stderr}` };
  };

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), 'migration-check-'));
    mkdirSync(join(repo, 'packages', 'db', 'migrations'), { recursive: true });
    git('init', '--quiet', '--initial-branch=main');
    write('1765901898600_fixture-venue-source.sql', migration('CREATE TABLE a (id int);'));
    git('add', '.');
    git('commit', '--quiet', '-m', 'base');
    git('checkout', '--quiet', '-b', 'work');
  });

  afterAll(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it('passes a branch whose new migration keeps every rule', () => {
    write('1765901899000_good.sql', migration(`${LOCK}\nALTER TABLE a ADD COLUMN b text;`));
    git('add', '.');
    git('commit', '--quiet', '-m', 'good');

    const { code, out } = run('--base', 'main');
    expect(out).toContain('1 new migration(s), no finding');
    expect(code).toBe(0);
  });

  it('fails a branch that edits a shipped migration and adds an unsafe one, from any folder', () => {
    write('1765901898600_fixture-venue-source.sql', migration('CREATE TABLE a (id int, c int);'));
    write('1765901899100_bad.sql', migration('ALTER TABLE a DROP COLUMN id;'));
    // `a` is on the base, so declaring it again does not make it new.
    write(
      '1765901899200_redeclared.sql',
      migration('CREATE TABLE IF NOT EXISTS a (id int);\nALTER TABLE a ADD COLUMN z int;'),
    );
    git('add', '.');
    git('commit', '--quiet', '-m', 'bad');

    const { code, out } = run('--base', 'main');
    expect(out).toContain(
      'packages/db/migrations/1765901898600_fixture-venue-source.sql:1: [shipped]',
    );
    expect(out).toContain('packages/db/migrations/1765901899100_bad.sql:3: [lock-timeout]');
    expect(out).toContain('packages/db/migrations/1765901899100_bad.sql:3: [destructive]');
    expect(out).toContain('packages/db/migrations/1765901899200_redeclared.sql:4: [lock-timeout]');
    expect(code).toBe(1);
  });

  it('says it did not check, and fails, when the base is unknown', () => {
    const { code, out } = run('--base', 'no-such-branch');
    expect(out).toContain('not checked');
    expect(code).toBe(2);
  });
});
