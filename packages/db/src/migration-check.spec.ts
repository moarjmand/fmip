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

describe('big-table: an index', () => {
  it('refuses an index on a big table without a reasoned marker, even with the lock timeout', () => {
    const problems = check(migration(`${LOCK}\nCREATE INDEX incident_x ON incident (minute);`));

    expect(rules(problems)).toEqual(['big-table']);
    expect(problems[0]?.message).toContain('allow big-table');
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

    expect(onBase(migration(`${declare}\n${index}`))).toEqual(['lock-timeout', 'big-table']);
    expect(onBase(migration(declare), migration(index))).toEqual(['lock-timeout', 'big-table']);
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

const MARK_TABLE =
  '-- migration-check: allow big-table: about 60k rows, the scan took 0.3 s on a copy (T-1234)';

describe('DDL run through EXECUTE or a function the migration calls (sec-2026-12-01-06)', () => {
  // The shape of `pg_temp.widen_check` in 1764760000000_match-alerts.sql.
  const WIDEN = [
    'CREATE FUNCTION pg_temp.widen_check(p_table text, p_constraint text, p_values text[])',
    '  RETURNS void LANGUAGE plpgsql AS $$',
    'DECLARE',
    '  def text;',
    'BEGIN',
    '  SELECT pg_get_constraintdef(c.oid) INTO STRICT def FROM pg_constraint c',
    '   WHERE c.conrelid = p_table::regclass AND c.conname = p_constraint;',
    "  def := regexp_replace(def, '(ARRAY\\[[^\\]]*)\\]', '\\1, ''x''::text]');",
    "  EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', p_table, p_constraint);",
    "  EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', p_table, p_constraint, def);",
    'END $$;',
  ].join('\n');
  const CALL_BIG =
    "SELECT pg_temp.widen_check('notification', 'notification_kind_check', ARRAY['match_goal']);";
  const CALL_SMALL =
    "SELECT pg_temp.widen_check('console_user', 'console_user_role_check', ARRAY['viewer']);";

  it('reads the match-alerts helper at its call: locking, and big with a big table among the arguments', () => {
    const problems = check(migration(`${WIDEN}\n\n${CALL_BIG}`));

    expect([...new Set(rules(problems))]).toEqual(['lock-timeout', 'big-table']);
    expect(problems.every((p) => p.line === 15)).toBe(true);
    expect(problems[0]?.message).toContain('in `pg_temp.widen_check`, called here');
    expect(rules(check(migration(`${LOCK}\n${WIDEN}\n${CALL_BIG}`)))).toEqual([
      'big-table',
      'big-table',
    ]);
    expect(check(migration(`${MARK_TABLE}\n${LOCK}\n${WIDEN}\n${CALL_BIG}`))).toEqual([]);
    expect(check(migration(`${LOCK}\n${WIDEN}\n${CALL_SMALL}`))).toEqual([]);
  });

  it('leaves a function that is created and never called, and reads PERFORM and CALL', () => {
    expect(check(migration(WIDEN))).toEqual([]);
    expect(
      rules(
        check(
          migration(
            `${WIDEN}\nDO $$ BEGIN PERFORM pg_temp.widen_check('rate_window', 'k', '{}'); END $$;`,
          ),
        ),
      ),
    ).toContain('lock-timeout');
    const procedure =
      'CREATE PROCEDURE drop_round() LANGUAGE plpgsql AS $$ BEGIN ALTER TABLE fixture DROP COLUMN round; END $$;\nCALL drop_round();';
    expect(rules(check(migration(`${LOCK}\n${procedure}`)))).toEqual(['destructive']);
  });

  it("reads `DO $$ BEGIN EXECUTE 'ALTER TABLE fixture DROP COLUMN round'; END $$` as that statement", () => {
    const up = "DO $$ BEGIN EXECUTE 'ALTER TABLE fixture DROP COLUMN round'; END $$;";

    expect(rules(check(migration(up)))).toEqual(['lock-timeout', 'destructive']);
    expect(rules(check(migration(`${LOCK}\n${up}`)))).toEqual(['destructive']);
    expect(check(migration(`${MARK_DESTRUCTIVE}\n${LOCK}\n${up}`))).toEqual([]);
  });

  it('reads a format() string with its literal arguments, and leaves an EXECUTE that is not DDL', () => {
    expect(
      rules(
        check(
          migration(
            `${LOCK}\nDO $$ BEGIN EXECUTE format('ALTER TABLE %I ADD COLUMN x text', 'fixture'); END $$;`,
          ),
        ),
      ),
    ).toEqual(['big-table']);
    expect(
      rules(
        check(migration("DO $$ BEGIN EXECUTE 'TRUNCATE ' || quote_ident('rate_window'); END $$;")),
      ),
    ).toEqual(['lock-timeout', 'big-table']);
    expect(check(migration("DO $$ BEGIN EXECUTE 'SELECT count(*) FROM fixture'; END $$;"))).toEqual(
      [],
    );
    expect(
      rules(
        check(
          migration(
            `${LOCK}\nDO $$ BEGIN EXECUTE pg_catalog.format('ALTER TABLE %I DROP COLUMN x', 'fixture'); END $$;`,
          ),
        ),
      ),
    ).toEqual(['big-table', 'destructive']);
  });

  it('reads CREATE TRIGGER ... EXECUTE FUNCTION as a trigger, in a DO body and at the top (rev-2026-12-01-09)', () => {
    for (const trigger of [
      'CREATE TRIGGER t1 BEFORE UPDATE ON fixture FOR EACH ROW EXECUTE FUNCTION f();',
      'CREATE TRIGGER t1 BEFORE UPDATE ON fixture FOR EACH ROW EXECUTE PROCEDURE f();',
    ]) {
      const inDo = `DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 't1') THEN\n    ${trigger}\n  END IF;\nEND $$;`;
      for (const up of [trigger, inDo]) {
        expect(rules(check(migration(up))), up).toEqual(['lock-timeout']);
        expect(check(migration(`${LOCK}\n${up}`)), up).toEqual([]);
      }
    }
  });

  it("does not run a trigger's function at CREATE TRIGGER: it runs when the trigger fires", () => {
    expect(
      check(
        migration(
          [
            'CREATE TABLE scratch (id int);',
            'CREATE FUNCTION trg_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN TRUNCATE console_user; RETURN NEW; END $$;',
            'CREATE TRIGGER t BEFORE INSERT ON scratch FOR EACH ROW EXECUTE FUNCTION trg_fn();',
          ].join('\n'),
        ),
      ),
    ).toEqual([]);
  });

  it('prints the statement as written, literals included', () => {
    const problems = check(
      migration(
        `${LOCK}\nALTER TABLE fixture ADD CONSTRAINT k CHECK (source IN ('feed', 'editor'));`,
      ),
    );

    expect(problems[0]?.message).toContain("CHECK (source IN ('feed', 'editor'))");
  });
});

describe('big-table: holds for a whole scan or rewrite (sec-2026-12-01-08)', () => {
  const longHolds = [
    'ALTER TABLE fixture ADD CONSTRAINT fixture_ref_key UNIQUE (provider_ref);',
    'ALTER TABLE fixture ADD PRIMARY KEY (id);',
    'ALTER TABLE fixture ADD CONSTRAINT fixture_no_overlap EXCLUDE USING gist (period WITH &&);',
    'ALTER TABLE fixture ADD CONSTRAINT fixture_score_check CHECK (home_score >= 0);',
    'ALTER TABLE fixture ADD CONSTRAINT fixture_venue_fk FOREIGN KEY (venue_id) REFERENCES venue (id);',
    'ALTER TABLE fixture ALTER COLUMN note TYPE varchar(200);',
    'ALTER TABLE fixture ALTER note SET DATA TYPE text;',
    'ALTER TABLE fixture ALTER COLUMN note SET NOT NULL;',
    'ALTER TABLE fixture ADD COLUMN token uuid DEFAULT gen_random_uuid();',
    'ALTER TABLE fixture ADD COLUMN r float8 NOT NULL DEFAULT random();',
    'ALTER TABLE fixture ADD COLUMN total int GENERATED ALWAYS AS (home + away) STORED;',
    'ALTER TABLE fixture ADD COLUMN seq bigserial;',
    'ALTER TABLE fixture ADD COLUMN n int GENERATED BY DEFAULT AS IDENTITY;',
    'ALTER TABLE fixture ADD COLUMN venue_id uuid REFERENCES venue (id);',
  ];

  it.each(longHolds)(
    'refuses %s on a big table without the marker, even with the lock timeout',
    (up) => {
      const problems = check(migration(`${LOCK}\n${up}`));

      expect(rules(problems)).toEqual(['big-table']);
      expect(problems[0]?.message).toContain('allow big-table');
    },
  );

  it.each(longHolds)('passes %s with the marker, or its T-1999 name', (up) => {
    expect(check(migration(`${MARK_TABLE}\n${LOCK}\n${up}`))).toEqual([]);
    expect(check(migration(`${MARK_INDEX}\n${LOCK}\n${up}`))).toEqual([]);
  });

  it('leaves the short forms, and the long ones on a small table', () => {
    expect(
      check(
        migration(
          [
            LOCK,
            'ALTER TABLE fixture ADD CONSTRAINT fixture_ref_key UNIQUE USING INDEX fixture_ref_idx;',
            'ALTER TABLE fixture ADD CONSTRAINT fixture_score_check CHECK (home_score >= 0) NOT VALID;',
            'ALTER TABLE fixture ADD CONSTRAINT fixture_venue_fk FOREIGN KEY (venue_id) REFERENCES venue (id) NOT VALID;',
            'ALTER TABLE fixture ADD COLUMN seen_at timestamptz NOT NULL DEFAULT now();',
            "ALTER TABLE fixture ADD COLUMN source text NOT NULL DEFAULT 'feed';",
            'ALTER TABLE fixture ADD COLUMN serial_no text;',
            'ALTER TABLE fixture ALTER COLUMN note DROP NOT NULL, ALTER COLUMN note SET DEFAULT random();',
            ...longHolds.map((up) => up.replace('fixture', 'console_user')),
          ].join('\n'),
        ),
      ),
    ).toEqual([]);
  });
});

describe('smaller lock and drop forms (sec-2026-12-01-08)', () => {
  it('reads REFERENCES to an existing table, in CREATE TABLE or ADD COLUMN, and LOCK TABLE as locking', () => {
    for (const up of [
      'CREATE TABLE match_alert (key text PRIMARY KEY, fixture_id uuid REFERENCES fixture (id));',
      'CREATE TABLE note (id int);\nALTER TABLE note ADD COLUMN fixture_id uuid REFERENCES fixture (id);',
      'LOCK TABLE fixture IN SHARE ROW EXCLUSIVE MODE;',
      'LOCK console_user;',
    ]) {
      expect(rules(check(migration(up))), up).toEqual(['lock-timeout']);
      expect(check(migration(`${LOCK}\n${up}`)), up).toEqual([]);
    }
    expect(
      check(
        migration(
          'CREATE TABLE thread (id int PRIMARY KEY, parent int REFERENCES thread (id));\nCREATE TABLE post (thread_id int REFERENCES thread (id));',
        ),
      ),
    ).toEqual([]);
  });

  it('refuses RESET lock_timeout and a later session-wide SET', () => {
    for (const later of [
      'RESET lock_timeout;',
      'RESET ALL;',
      "SET lock_timeout = '0';",
      "SET SESSION lock_timeout TO '1min';",
    ])
      expect(
        rules(check(migration(`${LOCK}\nALTER TABLE console_user ADD x text;\n${later}`))),
        later,
      ).toEqual(['lock-timeout']);
  });

  it.each([
    'DROP SCHEMA archive CASCADE;',
    'DROP TYPE match_state CASCADE;',
    'DROP FUNCTION merge_person(uuid, uuid);',
    'DROP PROCEDURE IF EXISTS rebuild_table();',
  ])('refuses %s as destructive', (up) => {
    expect(rules(check(migration(`${LOCK}\n${up}`)))).toEqual(['destructive']);
    expect(check(migration(`${MARK_DESTRUCTIVE}\n${LOCK}\n${up}`))).toEqual([]);
  });

  it("leaves a pg_temp helper's or this file's own function dropped, and a type without CASCADE", () => {
    expect(
      check(
        migration(
          [
            'CREATE FUNCTION pg_temp.f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;',
            'DROP FUNCTION pg_temp.f();',
            'CREATE OR REPLACE FUNCTION scratch_fn() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;',
            'DROP FUNCTION scratch_fn();',
            'DROP TYPE IF EXISTS scratch_kind;',
          ].join('\n'),
        ),
      ),
    ).toEqual([]);
  });

  it('refuses a view created again before its drop, not after', () => {
    expect(
      rules(
        check(
          migration(
            'CREATE OR REPLACE VIEW fixture_view AS SELECT id FROM fixture;\nDROP VIEW fixture_view;',
          ),
        ),
      ),
    ).toEqual(['destructive']);
  });

  it('counts a marker only outside the down section', () => {
    expect(
      rules(check(migration(`${LOCK}\nDROP TABLE news_fetch;`, `${MARK_DESTRUCTIVE}\nSELECT 1;`))),
    ).toEqual(['marker', 'destructive']);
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

// Each case spawns git and node several times: well inside 5 s on CI, not on every host.
describe('the command against a git repository', { timeout: 30_000 }, () => {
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
