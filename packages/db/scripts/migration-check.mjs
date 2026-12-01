#!/usr/bin/env node
/**
 * The migration safety check (T-1999, D-477): every migration a branch adds
 * is read before CI applies it, against the rules of `docs/09-deploy.md`
 * section 6 that until now were only a convention.
 *
 *     node packages/db/scripts/migration-check.mjs [--base <ref>]
 *     node packages/db/scripts/migration-check.mjs --files <a.sql> [<b.sql> ...]
 *
 * With `--base` (default `origin/main`; CI passes `HEAD^1`, the base side of a
 * pull request's merge commit) the files under `packages/db/migrations/` are
 * compared between the merge base and HEAD's commit. With `--files` the named
 * files are read as new together, against this package's migrations that sort
 * before them. A table is "new" (exempt from the content rules) only when no
 * migration on the base leaves one by that name, whatever the change says
 * (`CREATE TABLE IF NOT EXISTS`, a drop then a create).
 *
 * The rules (the ids are what a finding and a marker name):
 *
 * - `shipped`: a migration present on the base branch is never changed,
 *   renamed or deleted (CLAUDE.md section 5).
 * - `order`: a new migration's timestamp is after every one on the base
 *   branch; node-pg-migrate refuses to run one that precedes an applied one.
 * - `lock-timeout`: `ALTER TABLE`, `CREATE INDEX`, `DROP INDEX`, `CREATE` or
 *   `DROP TRIGGER`, `TRUNCATE`, `LOCK TABLE`, and a `REFERENCES` (in `CREATE
 *   TABLE` or `ADD COLUMN`) on a table that exists before the branch need
 *   `SET LOCAL lock_timeout` (above zero, at most 10 s) earlier in the up
 *   section: `rollout.sh` migrates while the old release serves, and a
 *   statement waiting for its lock queues every query on that table behind
 *   it. `RESET lock_timeout` (or `RESET ALL`) and a session-wide `SET
 *   lock_timeout` are refused: they undo it for everything after.
 * - `big-table`: on one of `BIG_TABLES`, a statement that holds its lock for a
 *   whole build, scan or rewrite (an index; `ADD` UNIQUE, PRIMARY KEY or
 *   EXCLUDE without `USING INDEX`; a CHECK or FOREIGN KEY without `NOT
 *   VALID`; `ALTER COLUMN ... TYPE`; `SET NOT NULL`; `ADD COLUMN` with a
 *   volatile default, a stored generated, identity or serial column, or an
 *   inline constraint) needs a marker saying why that is fine: `lock_timeout`
 *   bounds the wait for a lock, not how long it is held (sec-2026-12-01-08).
 * - `concurrently`: `CREATE`/`DROP INDEX CONCURRENTLY` cannot run here, since
 *   node-pg-migrate runs every pending migration in one transaction.
 * - `destructive`: `DROP TABLE`, `DROP VIEW` not created again after it, a
 *   dropped column, `DROP SCHEMA`, `DROP TYPE ... CASCADE`, `DROP FUNCTION`
 *   or `PROCEDURE` (not a `pg_temp` one or one this file creates), and any
 *   `RENAME` or `SET SCHEMA` in the up section break the release still
 *   serving during the rollout; refused unless the file carries a marker.
 *
 * What runs now is read as code: a `DO` block's body, a function's body from
 * the moment the same up section calls it (`SELECT`, `PERFORM`, `CALL`; the
 * `pg_temp.widen_check` shape), placed at the call, and an `EXECUTE` of a
 * literal or `format()` string, read as the statement it runs. A placeholder
 * there is a table named at run time: locking, and `big-table` when a big
 * table is among the literal arguments (sec-2026-12-01-06). An `EXECUTE` of a
 * variable is still not read.
 *
 * A marker is one comment line in the file, outside the down section, with a
 * reason of at least 20 characters that names the task (`allow big-index`,
 * T-1999's name, is the same marker as `allow big-table`):
 *
 *     -- migration-check: allow destructive: <why nothing reads it any more, T-nnnn>
 *     -- migration-check: allow big-table: <the table's rows and the measured time, T-nnnn>
 *
 * Exit 0 clean, 1 with findings, 2 when the check could not run (an unknown
 * argument, a ref git does not know): never a silent pass.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_PATH = 'packages/db/migrations';
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** `docs/09-deploy.md` section 6 and D-472: a lock is waited for briefly, never forever. */
export const MAX_LOCK_TIMEOUT_MS = 10_000;

/**
 * Tables that grow with every match, event, story or member action, where an
 * index build that holds off writes is long enough to matter. Kept by hand
 * from the schema (an estimate of 2026-12-01, not a measurement): when in
 * doubt a table belongs here, and a marker with the measured size settles it.
 */
export const BIG_TABLES = new Set([
  'absence_history',
  'article',
  'article_entity',
  'article_version',
  'audit_log',
  'auth_rate_window',
  'data_quality_finding',
  'entity_alias',
  'evaluation',
  'fixture',
  'fixture_absence',
  'fixture_box_score',
  'fixture_participant',
  'fixture_period',
  'fixture_player_expected',
  'fixture_player_stat',
  'fixture_score',
  'fixture_stat',
  'forecast',
  'http_error_count',
  'incident',
  'ingest_run',
  'input_snapshot',
  'lineup',
  'message',
  'news_fetch',
  'notification',
  'notification_delivery',
  'person',
  'player_career_season',
  'player_season_stat',
  'points_transaction',
  'prediction_version',
  'provider_mapping',
  'rate_window',
  'rating_snapshot',
  'session',
  'settlement',
  'story',
  'team_squad_member',
  'training.absence',
  'training.elo',
  'training.fixture_lineup',
  'training.fixture_stat',
  'training.match',
  'training.own_elo',
  'transfer_listing',
  'user_prediction',
]);

/** The rules a marker may allow; the others have no exception. */
export const ALLOWABLE = ['destructive', 'big-table'];
/** T-1999's `allow big-index` is the same marker: the rule grew from indexes to every long hold. */
const MARKER_ALIASES = { 'big-index': 'big-table' };

const FILENAME = /^(\d{13})_([a-z0-9]+(?:-[a-z0-9]+)*)\.sql$/;
const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][\w$]*)`;
const NAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;

/** `public.Fixture` and `"fixture"` are both `fixture`; `training.match` keeps its schema. */
export function normaliseName(raw) {
  const parts = raw
    .split('.')
    .map((part) => part.trim())
    .map((part) =>
      part.startsWith('"') ? part.slice(1, -1).replace(/""/g, '"') : part.toLowerCase(),
    );
  if (parts.length === 2 && parts[0] === 'public') parts.shift();
  return parts.join('.');
}

function namesOf(list) {
  return list
    .split(',')
    .map((part) => part.trim().replace(/\s*\*$/, ''))
    .filter((part) => part !== '')
    .map(normaliseName);
}

/**
 * The SQL with every comment and literal blanked to spaces (newlines kept, so
 * offsets and line numbers still match the original), and the dollar-quoted
 * bodies' places, so a `DO` block's body can be read as code.
 */
export function mask(sql) {
  let out = '';
  const dollars = [];
  const blank = (text) => text.replace(/[^\n]/g, ' ');
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      out += blank(sql.slice(i, stop));
      i = stop;
    } else if (c === '/' && next === '*') {
      // Postgres block comments nest.
      let depth = 1;
      let j = i + 2;
      while (j < sql.length && depth > 0) {
        if (sql[j] === '/' && sql[j + 1] === '*') {
          depth += 1;
          j += 2;
        } else if (sql[j] === '*' && sql[j + 1] === '/') {
          depth -= 1;
          j += 2;
        } else j += 1;
      }
      out += blank(sql.slice(i, j));
      i = j;
    } else if (c === "'") {
      const escapes = /[eE]/.test(sql[i - 1] ?? '') && !/[\w$]/.test(sql[i - 2] ?? '');
      let j = i + 1;
      while (j < sql.length) {
        if (escapes && sql[j] === '\\') j += 2;
        else if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j += 1;
      }
      const stop = Math.min(j + 1, sql.length);
      out += blank(sql.slice(i, stop));
      i = stop;
    } else if (c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '"' && sql[j + 1] === '"') j += 2;
        else if (sql[j] === '"') break;
        else j += 1;
      }
      const stop = Math.min(j + 1, sql.length);
      out += sql.slice(i, stop);
      i = stop;
    } else if (c === '$' && !/[\w$]/.test(sql[i - 1] ?? '')) {
      const tag = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i))?.[0];
      if (tag === undefined) {
        out += c;
        i += 1;
      } else {
        const close = sql.indexOf(tag, i + tag.length);
        const bodyEnd = close === -1 ? sql.length : close;
        const stop = close === -1 ? sql.length : close + tag.length;
        dollars.push({ start: i, bodyStart: i + tag.length, bodyEnd });
        out += blank(sql.slice(i, stop));
        i = stop;
      }
    } else {
      out += c;
      i += 1;
    }
  }
  return { masked: out, dollars };
}

/** Commas at depth zero only: `ADD CONSTRAINT x CHECK (a IN (1, 2)), DROP y` is two actions. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  parts.push(text.slice(from).trim());
  return parts.filter((part) => part !== '');
}

const re = (source) => new RegExp(source, 'i');
const TAIL = String.raw`(?:\s+(?:CASCADE|RESTRICT))?$`;

/** The tables a statement's `REFERENCES` clauses name: each is locked while the key is added. */
function referencesIn(text) {
  return [...text.matchAll(new RegExp(String.raw`\bREFERENCES\s+(${NAME})`, 'gi'))].map((m) =>
    normaliseName(m[1]),
  );
}

/**
 * Calls a column default may make without rewriting the table: Postgres
 * evaluates a non-volatile default once. Anything else (random(),
 * gen_random_uuid(), clock_timestamp(), nextval(), a function of ours, which
 * is VOLATILE unless declared otherwise) fills every row.
 */
const STABLE_CALLS = new Set([
  'now',
  'transaction_timestamp',
  'statement_timestamp',
  'current_setting',
  'coalesce',
  'nullif',
  'greatest',
  'least',
  'lower',
  'upper',
  'btrim',
  'trim',
  'length',
  'jsonb_build_object',
  'jsonb_build_array',
  'json_build_object',
  'json_build_array',
  'to_jsonb',
  'to_json',
  'make_interval',
  'array',
  'varchar',
  'numeric',
  'decimal',
  'char',
  'character',
  'timestamp',
  'timestamptz',
  'time',
  'interval',
]);

const CONSTRAINT_PREFIX = String.raw`(?:CONSTRAINT\s+${IDENT}\s+)?`;

/**
 * Why one `ALTER TABLE` action holds ACCESS EXCLUSIVE for a whole scan or
 * rewrite once it has the lock (sec-2026-12-01-08); null when it does not.
 * `lock_timeout` bounds only the wait, so on a big table these need a marker.
 */
export function longHold(action) {
  let m;
  if (
    (m = re(String.raw`^ADD\s+${CONSTRAINT_PREFIX}(UNIQUE|PRIMARY\s+KEY|EXCLUDE)\b`).exec(
      action,
    )) &&
    !/\bUSING\s+INDEX\b/i.test(action)
  )
    return `builds the index of a ${m[1].replace(/\s+/g, ' ').toUpperCase()} constraint (build the unique index first, then \`ADD CONSTRAINT ... USING INDEX\`)`;
  if (
    (m = re(String.raw`^ADD\s+${CONSTRAINT_PREFIX}(CHECK|FOREIGN\s+KEY)\b`).exec(action)) &&
    !/\bNOT\s+VALID\b/i.test(action)
  )
    return `checks the ${m[1].replace(/\s+/g, ' ').toUpperCase()} on every row (add it \`NOT VALID\`, and \`VALIDATE CONSTRAINT\` in a later release: every pending migration runs in one transaction, which keeps the lock)`;
  if (re(String.raw`^ALTER\s+(?:COLUMN\s+)?${IDENT}\s+(?:SET\s+DATA\s+)?TYPE\b`).test(action))
    return 'changes a column type, which rewrites or rescans every row';
  if (re(String.raw`^ALTER\s+(?:COLUMN\s+)?${IDENT}\s+SET\s+NOT\s+NULL\b`).test(action))
    return 'scans every row to prove `NOT NULL`';
  if (!/^ADD\b/i.test(action) || /^ADD\s+CONSTRAINT\b/i.test(action)) return null;
  if (re(String.raw`^ADD\s+(?:UNIQUE|PRIMARY\s+KEY|EXCLUDE|CHECK|FOREIGN\s+KEY)\b`).test(action))
    return null;
  const rest = action.replace(
    re(String.raw`^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?${IDENT}\s*`),
    '',
  );
  if (/\bGENERATED\s+ALWAYS\s+AS\s*\(/i.test(rest) && /\bSTORED\b/i.test(rest))
    return 'adds a stored generated column, which rewrites every row';
  if (
    /\bGENERATED\s+(?:ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b/i.test(rest) ||
    /^(?:small|big)?serial[248]?\b/i.test(rest)
  )
    return 'adds an identity or serial column, which fills every row';
  const fill = volatileDefault(rest);
  if (fill !== null)
    return `adds a column whose default calls \`${fill}()\`, volatile or not known to be stable, so every row is rewritten`;
  if (/\b(?:CHECK|UNIQUE|PRIMARY\s+KEY|REFERENCES)\b/i.test(rest))
    return 'adds a column with a constraint that is checked or indexed over every row';
  return null;
}

function volatileDefault(rest) {
  const d = /\bDEFAULT\b(.*)$/i.exec(rest);
  if (d === null) return null;
  const expression = d[1].split(
    /\b(?:NOT\s+NULL|NULL|CHECK|REFERENCES|UNIQUE|PRIMARY\s+KEY|CONSTRAINT|GENERATED|COLLATE)\b/i,
  )[0];
  for (const call of expression.matchAll(new RegExp(String.raw`(${NAME})\s*\(`, 'g'))) {
    const name = normaliseName(call[1]);
    if (!STABLE_CALLS.has(name)) return name;
  }
  return null;
}

/** What one statement does, from its masked text with whitespace collapsed; null when nothing here cares. */
export function classify(s) {
  let m;
  if (re(String.raw`^SET\s+LOCAL\s+lock_timeout\b`).test(s)) return { kind: 'set-lock-timeout' };
  if (
    re(String.raw`^SET\s+(?:SESSION\s+)?lock_timeout\b`).test(s) ||
    re(String.raw`^RESET\s+(?:lock_timeout|ALL)\b`).test(s)
  )
    return { kind: 'unset-lock-timeout' };
  if (
    (m = re(
      String.raw`^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?((?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${NAME})`,
    ).exec(s))
  )
    return {
      kind: 'create-table',
      table: normaliseName(m[2]),
      temporary: /^TEMP/i.test(m[1] ?? ''),
      references: referencesIn(s),
    };
  if (
    (m = re(String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\s+(${NAME})\s*\(`).exec(
      s,
    ))
  )
    return { kind: 'create-function', name: normaliseName(m[1]) };
  if (
    (m = re(String.raw`^DROP\s+(?:FUNCTION|PROCEDURE)\s+(?:IF\s+EXISTS\s+)?(.+?)${TAIL}`).exec(s))
  )
    return {
      kind: 'drop-function',
      names: splitTopLevel(m[1]).map((part) => normaliseName(part.replace(/\s*\(.*$/s, ''))),
    };
  if ((m = re(String.raw`^DROP\s+SCHEMA\s+(?:IF\s+EXISTS\s+)?(.+?)${TAIL}`).exec(s)))
    return { kind: 'drop-schema', names: namesOf(m[1]) };
  if ((m = re(String.raw`^DROP\s+TYPE\s+(?:IF\s+EXISTS\s+)?(.+?)\s+CASCADE$`).exec(s)))
    return { kind: 'drop-type-cascade', names: namesOf(m[1]) };
  if (
    (m = re(
      String.raw`^LOCK\s+(?:TABLE\s+)?(?:ONLY\s+)?(.+?)(?:\s+IN\s+[A-Z ]+?\s+MODE)?(?:\s+NOWAIT)?$`,
    ).exec(s))
  )
    return { kind: 'lock', tables: namesOf(m[1]) };
  if (
    (m = re(
      String.raw`^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:(${IDENT})\s+)?ON\s+(?:ONLY\s+)?(${NAME})`,
    ).exec(s))
  )
    return {
      kind: 'create-index',
      concurrently: m[1] !== undefined,
      index: m[2] === undefined ? undefined : normaliseName(m[2]),
      table: normaliseName(m[3]),
    };
  if (
    (m = re(String.raw`^DROP\s+INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?(.+?)${TAIL}`).exec(s))
  )
    return { kind: 'drop-index', concurrently: m[1] !== undefined, indexes: namesOf(m[2]) };
  if (
    (m = re(
      String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+${IDENT}\s+.*?\bON\s+(${NAME})`,
    ).exec(s))
  )
    return { kind: 'trigger', table: normaliseName(m[1]) };
  if ((m = re(String.raw`^DROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?${IDENT}\s+ON\s+(${NAME})`).exec(s)))
    return { kind: 'trigger', table: normaliseName(m[1]) };
  if ((m = re(String.raw`^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+?)${TAIL}`).exec(s)))
    return { kind: 'drop-table', tables: namesOf(m[1]) };
  if (
    (m = re(String.raw`^DROP\s+(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+EXISTS\s+)?(.+?)${TAIL}`).exec(s))
  )
    return { kind: 'drop-view', views: namesOf(m[1]) };
  if (
    (m = re(
      String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY)\s+)?(?:RECURSIVE\s+)?(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(${NAME})`,
    ).exec(s))
  )
    return { kind: 'create-view', view: normaliseName(m[1]) };
  if (
    (m = re(
      String.raw`^TRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?(.+?)(?:\s+(?:RESTART|CONTINUE)\s+IDENTITY)?${TAIL}`,
    ).exec(s))
  )
    return { kind: 'truncate', tables: namesOf(m[1]) };
  if (
    (m = re(
      String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${NAME})\s*\*?\s+(.+)$`,
    ).exec(s))
  ) {
    const actions = splitTopLevel(m[2]);
    const table = normaliseName(m[1]);
    if (table === 'all') return null; // ALTER TABLE ALL IN TABLESPACE
    return { kind: 'alter-table', table, actions, references: referencesIn(m[2]) };
  }
  if (
    (m = re(
      String.raw`^ALTER\s+(VIEW|MATERIALIZED\s+VIEW|FUNCTION|PROCEDURE|TYPE|SEQUENCE|SCHEMA|DOMAIN)\s+(.+)$`,
    ).exec(s)) &&
    /\bRENAME\b|\bSET\s+SCHEMA\b/i.test(m[2])
  )
    return { kind: 'rename', object: m[1].replace(/\s+/g, ' ').toLowerCase(), what: m[2] };
  return null;
}

const STATEMENT_START = /\b(?:ALTER|CREATE|DROP|TRUNCATE|SET|RESET|LOCK)\b/gi;

/** The name `EXECUTE format('ALTER TABLE %I ...', t)` gives the table it cannot know. */
export const DYNAMIC = '%dynamic%';
const DDL_VERB = /^(?:ALTER|CREATE|DROP|TRUNCATE|LOCK)\b/i;
/** PL/pgSQL's `EXECUTE` of a string; not the `EXECUTE FUNCTION` that ends a `CREATE TRIGGER`. */
const EXECUTE_STRING = /\bEXECUTE\b(?!\s+(?:FUNCTION|PROCEDURE)\b)/i;
/** How deep a function the migration creates and calls is followed into the functions it calls. */
const MAX_CALL_DEPTH = 4;

function literalsOf(text) {
  return [...text.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'"));
}

/**
 * `EXECUTE '<sql>'` or `EXECUTE format('<sql>', ...)` read as the statement it
 * runs (sec-2026-12-01-06): a placeholder (`%I`, `%s`, `%L`) or a string
 * concatenated on is a table this check cannot know (`DYNAMIC`), and the big
 * tables among the literal arguments (the EXECUTE's own, and those of the
 * call that ran the function it sits in) say which tables it may be.
 */
function executed(source, callArgs) {
  const m = /^EXECUTE\s+(?:(?:pg_catalog\s*\.\s*)?format\s*\(\s*)?[eE]?'((?:[^']|'')*)'/i.exec(
    source,
  );
  if (m === null) return null;
  const text = m[1]
    .replace(/''/g, "'")
    .replace(/%(?:\d+\$)?-?[ILs]/g, `"${DYNAMIC}"`)
    .replace(/\s+/g, ' ')
    .trim();
  if (!DDL_VERB.test(text)) return null;
  const args = [...literalsOf(source.slice(m[0].length)), ...callArgs];
  const bigArgs = [
    ...new Set(args.map((arg) => normaliseName(arg.trim())).filter((n) => BIG_TABLES.has(n))),
  ];
  // A string cut short (`'ALTER TABLE ' || quote_ident(t) || ...`) classifies as nothing.
  const what = classify(text) ?? { kind: 'dynamic' };
  return { ...what, dynamic: true, bigArgs };
}

/**
 * An `ALTER TABLE`'s actions as written, literals and all, for messages: the
 * masked text has the original's length, so its top-level commas cut both.
 */
function actionSources(masked, original) {
  const head = re(
    String.raw`^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}\s*\*?\s+`,
  ).exec(masked);
  if (head === null) return [];
  const parts = [];
  let depth = 0;
  let from = head[0].length;
  for (let i = from; i <= masked.length; i += 1) {
    if (masked[i] === '(') depth += 1;
    else if (masked[i] === ')') depth -= 1;
    else if (i === masked.length || (masked[i] === ',' && depth === 0)) {
      if (masked.slice(from, i).trim() !== '') parts.push(original.slice(from, i).trim());
      from = i + 1;
    }
  }
  return parts;
}

/** Whether a statement acts on a table named only at run time. */
export function unknownTarget(s) {
  return (
    s.kind === 'dynamic' ||
    s.table === DYNAMIC ||
    (s.tables ?? []).includes(DYNAMIC) ||
    (s.indexes ?? []).includes(DYNAMIC)
  );
}

/**
 * Every statement in `sql` with its absolute offset. A `DO` block's body is
 * read too (it runs now, unlike a function's), where a statement may follow
 * `BEGIN`, `THEN` or `LOOP`, so its verb is looked for anywhere, and an
 * `EXECUTE` of a string is read as the statement it runs. A function's body
 * is text until the same section calls it (`SELECT`, `PERFORM`, `CALL`, a
 * `pg_temp` helper above all): from the call on, its statements are read as
 * if written at the call, which is where they run (sec-2026-12-01-06).
 */
export function statements(sql, offset = 0, nested = false, context = undefined) {
  const ctx = context ?? { functions: new Map(), args: [], stack: [] };
  const { masked, dollars } = mask(sql);
  const found = [];
  let from = 0;
  for (let i = 0; i <= masked.length; i += 1) {
    if (i < masked.length && masked[i] !== ';') continue;
    const text = masked.slice(from, i);
    const lead = text.length - text.trimStart().length;
    const flat = text.replace(/\s+/g, ' ').trim();
    if (flat !== '') {
      if (/^DO\b/i.test(flat)) {
        for (const body of dollars.filter((d) => d.start >= from && d.start < i))
          found.push(
            ...statements(
              sql.slice(body.bodyStart, body.bodyEnd),
              offset + body.bodyStart,
              true,
              ctx,
            ),
          );
      } else {
        let what = null;
        let at = from + lead;
        // `EXECUTE FUNCTION`/`PROCEDURE` ends a `CREATE TRIGGER` and runs nothing
        // now (rev-2026-12-01-09); an EXECUTE that is not a DDL string falls
        // back to the verb search.
        const execute = nested ? EXECUTE_STRING.exec(text) : null;
        if (execute !== null) {
          what = executed(sql.slice(from + execute.index, i), ctx.args);
          if (what !== null) at = from + execute.index;
        }
        if (!nested) what = classify(flat);
        else if (what === null)
          for (const verb of text.matchAll(STATEMENT_START)) {
            what = classify(text.slice(verb.index).replace(/\s+/g, ' ').trim());
            if (what !== null) {
              at = from + verb.index;
              break;
            }
          }
        if (what?.kind === 'alter-table')
          what.actionSources = actionSources(masked.slice(at, i), sql.slice(at, i));
        if (what !== null)
          found.push({ ...what, offset: offset + at, source: sql.slice(at, i).trim() });
        if (what?.kind === 'create-function') {
          const body = dollars.find((d) => d.start >= from && d.start < i);
          if (body !== undefined)
            ctx.functions.set(what.name, {
              sql: sql.slice(body.bodyStart, body.bodyEnd),
              offset: offset + body.bodyStart,
            });
        } else found.push(...callsIn(text, from, i));
      }
    }
    from = i + 1;
  }
  return found;

  /** The statements of each function this section created that `text` calls, placed at the call. */
  function callsIn(text, from, to) {
    const out = [];
    for (const call of text.matchAll(new RegExp(String.raw`(${NAME})\s*\(`, 'g'))) {
      // A trigger's function runs when the trigger fires, not when it is created.
      if (/\bEXECUTE\s+(?:FUNCTION|PROCEDURE)\s+$/i.test(text.slice(0, call.index))) continue;
      const name = normaliseName(call[1]);
      const fn = ctx.functions.get(name);
      if (fn === undefined || ctx.stack.includes(name) || ctx.stack.length >= MAX_CALL_DEPTH)
        continue;
      const inner = statements(fn.sql, fn.offset, true, {
        functions: ctx.functions,
        args: literalsOf(sql.slice(from, to)),
        stack: [...ctx.stack, name],
      });
      for (const s of inner)
        out.push({
          ...s,
          offset: offset + from + call.index,
          via: s.via === undefined ? name : `${name} > ${s.via}`,
        });
    }
    return out;
  }
}

/** `'5s'`, `5000`, `'1min'` in milliseconds; NaN for anything else (`DEFAULT` included). */
export function lockTimeoutMs(source) {
  const value = /lock_timeout\s*(?:=|\bTO\b)\s*(.+)$/is
    .exec(source)?.[1]
    ?.trim()
    .replace(/^'(.*)'$/s, '$1')
    .trim();
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|min|h|d)?$/i.exec(value ?? '');
  if (m === null) return Number.NaN;
  const unit = { ms: 1, s: 1000, min: 60_000, h: 3_600_000, d: 86_400_000 }[
    (m[2] ?? 'ms').toLowerCase()
  ];
  return Number(m[1]) * unit;
}

/** The `-- migration-check:` lines, read or refused. */
export function markersOf(sql) {
  const allowed = new Map();
  const problems = [];
  const section = upSection(sql);
  const lines = sql.split('\n');
  // The down section starts at its heading; a marker there allows nothing.
  const downAt = section.found
    ? lines.findIndex(
        (text, index) =>
          index >= lineOf(sql, section.start) && /^--\s*Down Migration\s*$/.test(text),
      )
    : -1;
  lines.forEach((text, index) => {
    const line = /^\s*--\s*migration-check\s*:\s*(.*)$/i.exec(text);
    if (line === null) return;
    const m = /^allow\s+([a-z-]+)\s*:\s*(.*)$/i.exec(line[1].trim());
    const fail = (message) => problems.push({ rule: 'marker', line: index + 1, message });
    if (downAt !== -1 && index > downAt)
      return fail('a marker in the down section allows nothing; put it above the up section');
    if (m === null)
      return fail('a marker reads `-- migration-check: allow <rule>: <reason naming the task>`');
    const rule = MARKER_ALIASES[m[1].toLowerCase()] ?? m[1].toLowerCase();
    const reason = m[2].trim();
    if (!ALLOWABLE.includes(rule))
      return fail(
        `\`${rule}\` cannot be allowed by a marker; only ${ALLOWABLE.map((r) => `\`${r}\``).join(' and ')} can`,
      );
    if (reason.length < 20 || !/\bT-\d+\b/.test(reason))
      return fail(
        `the reason for \`${rule}\` must say why in at least 20 characters and name the task (T-nnnn)`,
      );
    allowed.set(rule, index + 1);
  });
  return { allowed, problems };
}

function lineOf(text, offset) {
  return text.slice(0, offset).split('\n').length;
}

function short(source) {
  const flat = source.replace(/\s+/g, ' ');
  return flat.length > 70 ? `${flat.slice(0, 69)}…` : flat;
}

/**
 * The tables the base's migrations leave behind, read in order (a table one of
 * them drops is gone). Temporary tables end with their transaction.
 */
export function tablesOf(files) {
  const tables = new Set();
  for (const { sql } of files)
    for (const s of statements(upSection(sql).up)) {
      if (s.kind === 'create-table' && !s.temporary) tables.add(s.table);
      if (s.kind === 'drop-table') for (const table of s.tables) tables.delete(table);
    }
  return tables;
}

/**
 * What a set of new files creates, so statements on those tables are not
 * "existing". A table the base already has is never new, whatever the change
 * says about it (`CREATE TABLE IF NOT EXISTS`, or a drop and a create):
 * sec-2026-12-01-07.
 */
export function createdBy(files, baseTables = new Set()) {
  const tables = new Set();
  const indexes = new Set();
  for (const { sql } of files) {
    for (const s of statements(upSection(sql).up)) {
      if (s.kind === 'create-table' && (s.temporary || !baseTables.has(s.table)))
        tables.add(s.table);
      if (s.kind === 'create-index' && s.index !== undefined) indexes.add(s.index);
    }
  }
  return { tables, indexes };
}

/** The text between `-- Up Migration` and `-- Down Migration`, and where it starts. */
export function upSection(sql) {
  const up = /^--\s*Up Migration\s*$/m.exec(sql);
  if (up === null) return { up: '', start: 0, found: false };
  const start = up.index + up[0].length;
  const down = /^--\s*Down Migration\s*$/m.exec(sql.slice(start));
  return {
    up: sql.slice(start, down === null ? sql.length : start + down.index),
    start,
    found: true,
  };
}

/**
 * The content rules for one new file. `created` is what every new file of the
 * same run creates (`createdBy`).
 */
export function checkMigration({ file, sql }, created = createdBy([{ sql }])) {
  const problems = [];
  const add = (rule, offset, message) =>
    problems.push({
      file,
      line: typeof offset === 'number' ? lineOf(sql, offset) : 1,
      rule,
      message,
    });
  const section = upSection(sql);
  if (!section.found) {
    add(
      'sections',
      undefined,
      'no `-- Up Migration` line, so nothing here is read as the up section',
    );
    return problems;
  }
  const markers = markersOf(sql);
  for (const p of markers.problems) problems.push({ file, ...p });
  const isNew = (table) => created.tables.has(table);

  let lockTimeoutAt = null;
  const locking = [];
  const destructive = [];
  const bigTable = [];
  const createdFunctions = new Set();
  const read = statements(section.up, section.start);
  const viewCreations = read.filter((s) => s.kind === 'create-view');
  /** The existing tables a new table's foreign keys lock (SHARE ROW EXCLUSIVE) while they are added. */
  const keyTargets = (s) =>
    [...new Set(s.references ?? [])].filter((table) => table !== s.table && !isNew(table));
  const lockedByKey = (s) => {
    const targets = keyTargets(s);
    if (targets.length > 0) locking.push({ ...s, keyTargets: targets });
  };

  for (const s of read) {
    if (s.dynamic && unknownTarget(s) && s.bigArgs.length > 0)
      bigTable.push({
        ...s,
        what: `\`${short(s.source)}\`${via(s)} runs DDL through EXECUTE on a table named at run time, with the big table ${s.bigArgs.map((t) => `\`${t}\``).join(', ')} among its arguments, and`,
      });
    switch (s.kind) {
      case 'unset-lock-timeout':
        add(
          'lock-timeout',
          s.offset,
          `\`${short(s.source)}\`${via(s)} undoes the transaction's lock timeout for every statement after it, in this migration and the ones after it in the same run; set \`SET LOCAL lock_timeout\` once and leave it`,
        );
        break;
      case 'create-table':
        lockedByKey(s);
        break;
      case 'create-function':
        createdFunctions.add(s.name);
        break;
      case 'lock':
        if (s.tables.some((table) => !isNew(table))) locking.push(s);
        break;
      case 'dynamic':
        locking.push(s);
        break;
      case 'drop-schema':
        for (const name of s.names) destructive.push({ ...s, what: `\`DROP SCHEMA ${name}\`` });
        break;
      case 'drop-type-cascade':
        for (const name of s.names)
          destructive.push({ ...s, what: `\`DROP TYPE ${name} CASCADE\`` });
        break;
      case 'drop-function':
        for (const name of s.names.filter(
          (n) => !n.startsWith('pg_temp.') && !createdFunctions.has(n),
        ))
          destructive.push({ ...s, what: `dropping function \`${name}\`` });
        break;
      case 'set-lock-timeout': {
        const ms = lockTimeoutMs(s.source);
        if (!(ms > 0 && ms <= MAX_LOCK_TIMEOUT_MS))
          add(
            'lock-timeout',
            s.offset,
            `\`${short(s.source)}\`: the wait must be above zero and at most ${MAX_LOCK_TIMEOUT_MS / 1000} s ('5s' is the house value, D-472)`,
          );
        else lockTimeoutAt ??= s.offset;
        break;
      }
      case 'alter-table': {
        if (isNew(s.table)) {
          lockedByKey(s);
          break;
        }
        locking.push(s);
        if (BIG_TABLES.has(s.table))
          s.actions.forEach((action, k) => {
            const why = longHold(action);
            if (why !== null)
              bigTable.push({
                ...s,
                what: `\`ALTER TABLE ${s.table} ${short(written(s, k))}\`${via(s)} ${why}; it`,
              });
          });
        s.actions.forEach((action, k) => {
          if (/^RENAME\b/i.test(action) || /^SET\s+SCHEMA\b/i.test(action))
            destructive.push({ ...s, what: `\`ALTER TABLE ${s.table} ${short(written(s, k))}\`` });
          else if (/^DROP\b/i.test(action) && !/^DROP\s+CONSTRAINT\b/i.test(action)) {
            const column = action
              .replace(/^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?/i, '')
              .split(/\s/)[0];
            destructive.push({
              ...s,
              what: `dropping column \`${s.table}.${normaliseName(column)}\``,
            });
          }
        });
        break;
      }
      case 'create-index':
        if (isNew(s.table)) break;
        if (s.concurrently) concurrently(s);
        else {
          locking.push(s);
          if (BIG_TABLES.has(s.table))
            bigTable.push({
              ...s,
              what: `\`${short(s.source)}\`${via(s)} builds an index on \`${s.table}\` and`,
            });
        }
        break;
      case 'drop-index':
        if (s.concurrently) concurrently(s);
        else if (s.indexes.some((index) => !created.indexes.has(index))) locking.push(s);
        break;
      case 'trigger':
        if (!isNew(s.table)) locking.push(s);
        break;
      case 'truncate':
        if (s.tables.some((table) => !isNew(table))) locking.push(s);
        break;
      case 'drop-table':
        for (const table of s.tables.filter((t) => !isNew(t)))
          destructive.push({ ...s, what: `\`DROP TABLE ${table}\`` });
        if (s.tables.some((table) => !isNew(table))) locking.push(s);
        break;
      case 'drop-view':
        for (const view of s.views.filter(
          (v) => !viewCreations.some((c) => c.view === v && c.offset > s.offset),
        ))
          destructive.push({
            ...s,
            what: `dropping view \`${view}\` without creating it again after`,
          });
        break;
      case 'rename':
        destructive.push({ ...s, what: `\`${short(s.source)}\`` });
        break;
      default:
        break;
    }
  }

  function concurrently(s) {
    add(
      'concurrently',
      s.offset,
      `\`${short(s.source)}\`: node-pg-migrate runs every pending migration in one transaction (rollout.sh, CI), and CONCURRENTLY cannot run inside one; build it plainly, with \`allow big-index\` if the table is big`,
    );
  }

  for (const s of locking) {
    if (lockTimeoutAt !== null && lockTimeoutAt < s.offset) continue;
    add(
      'lock-timeout',
      s.offset,
      `\`${short(s.source)}\`${via(s)} ${s.keyTargets === undefined ? 'locks a table' : `adds a foreign key to ${s.keyTargets.map((t) => `\`${t}\``).join(', ')}, locking a table`} that exists before this branch${s.kind === 'dynamic' || unknownTarget(s) ? ' (named at run time, so any of them)' : ''}; put \`SET LOCAL lock_timeout = '5s';\` above it, so the rollout gives up instead of queueing every query on that table (docs/09-deploy.md section 6)`,
    );
  }
  if (!markers.allowed.has('big-table'))
    for (const s of bigTable)
      add(
        'big-table',
        s.offset,
        `${s.what} holds a big table's lock (writes, and for most forms reads too) for the whole build, scan or rewrite; \`lock_timeout\` bounds only the wait for it. Say why that is fine with \`-- migration-check: allow big-table: <rows, measured time, T-nnnn>\``,
      );
  if (!markers.allowed.has('destructive'))
    for (const s of destructive)
      add(
        'destructive',
        s.offset,
        `${s.what}${via(s)} in the up section: the release still serving during the rollout reads the old name. Do it in a later release once nothing reads it, with \`-- migration-check: allow destructive: <why, T-nnnn>\``,
      );
  return problems;
}

/** An `ALTER TABLE` action as written (literals kept), or as read when that is not known. */
function written(s, k) {
  return s.actionSources?.length === s.actions.length ? s.actionSources[k] : s.actions[k];
}

/** Where a statement read from a function body came from. */
function via(s) {
  return s.via === undefined ? '' : ` (in \`${s.via}\`, called here)`;
}

/** The comparison with the base branch: shipped files untouched, new ones after the base's last. */
export function checkChanges({ changes, baseFiles }) {
  const problems = [];
  const newest = baseFiles
    .map((file) => FILENAME.exec(file)?.[1])
    .filter((stamp) => stamp !== undefined)
    .sort()
    .at(-1);
  for (const { status, path } of changes) {
    const file = basename(path);
    if (status !== 'A') {
      problems.push({
        file: path,
        line: 1,
        rule: 'shipped',
        message: `a migration on the base branch was ${{ M: 'changed', D: 'deleted or renamed', T: 'changed' }[status] ?? `touched (${status})`}; a shipped migration is never edited: write a new one (CLAUDE.md section 5)`,
      });
      continue;
    }
    const m = FILENAME.exec(file);
    if (m === null) {
      problems.push({
        file: path,
        line: 1,
        rule: 'order',
        message:
          'the name is not `<13-digit timestamp>_<slug>.sql`, the order node-pg-migrate applies by',
      });
    } else if (newest !== undefined && m[1] <= newest) {
      problems.push({
        file: path,
        line: 1,
        rule: 'order',
        message: `timestamp ${m[1]} is not after the base branch's newest migration (${newest}); node-pg-migrate refuses a migration older than one already applied, so give it a later timestamp`,
      });
    }
  }
  return problems;
}

export function parseArgs(argv) {
  const args = { base: 'origin/main', files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base' && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
      args.base = argv[i + 1];
      i += 1;
    } else if (arg === '--files') {
      while (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
        args.files.push(argv[i + 1]);
        i += 1;
      }
      if (args.files.length === 0) return { error: '--files needs at least one path' };
    } else return { error: `unknown argument: ${arg}` };
  }
  return args;
}

function gitIn(cwd) {
  return (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** The files to check and the comparison's findings, from git. Throws when git cannot answer. */
export function fromGit(base, cwd = process.cwd()) {
  // Paths in a pathspec and in `<rev>:<path>` are read from the top of the
  // work tree, wherever the command was started.
  const top = gitIn(cwd)('rev-parse', '--show-toplevel').trim();
  const git = gitIn(top);
  git('rev-parse', '--verify', '--quiet', `${base}^{commit}`);
  const mergeBase = git('merge-base', base, 'HEAD').trim();
  const changes = git(
    'diff',
    '--name-status',
    '--no-renames',
    mergeBase,
    'HEAD',
    '--',
    MIGRATIONS_PATH,
  )
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [status, path] = line.split('\t');
      return { status: status.charAt(0), path };
    })
    .filter(({ path }) => path.endsWith('.sql'));
  const baseFiles = git('ls-tree', '--name-only', `${base}:${MIGRATIONS_PATH}`)
    .split('\n')
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const baseTables = tablesOf(
    readBlobs(
      top,
      baseFiles.map((file) => `${base}:${MIGRATIONS_PATH}/${file}`),
    ).map((sql) => ({ sql })),
  );
  const added = changes
    .filter(({ status }) => status === 'A')
    .map(({ path }) => ({ file: path, sql: git('show', `HEAD:${path}`) }));
  return { changes, baseFiles, baseTables, added, mergeBase };
}

/** Many blobs in one `git cat-file --batch` (sizes are bytes, so read as a buffer). */
function readBlobs(cwd, specs) {
  if (specs.length === 0) return [];
  const out = execFileSync('git', ['cat-file', '--batch'], {
    cwd,
    input: `${specs.join('\n')}\n`,
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const blobs = [];
  let at = 0;
  for (const spec of specs) {
    const eol = out.indexOf(0x0a, at);
    const header = out.subarray(at, eol).toString('utf8');
    const m = /^[0-9a-f]+ blob (\d+)$/.exec(header);
    if (m === null) throw new Error(`git cat-file could not read ${spec}: ${header}`);
    const size = Number(m[1]);
    blobs.push(out.subarray(eol + 1, eol + 1 + size).toString('utf8'));
    at = eol + 1 + size + 1;
  }
  return blobs;
}

/**
 * `--files`: the named files as new, and as the base every migration of this
 * package that sorts before the earliest of them (all the others when no name
 * carries a timestamp).
 */
export function fromFiles(files, dir = MIGRATIONS_DIR) {
  const added = files.map((file) => ({ file, sql: readFileSync(file, 'utf8') }));
  const given = new Set(files.map((file) => basename(file)));
  const first = files
    .map((file) => FILENAME.exec(basename(file))?.[1])
    .filter((stamp) => stamp !== undefined)
    .sort()[0];
  const before = readdirSync(dir)
    .filter((file) => file.endsWith('.sql') && !given.has(file))
    .filter((file) => first === undefined || (FILENAME.exec(file)?.[1] ?? '') < first)
    .sort()
    .map((file) => ({ sql: readFileSync(join(dir, file), 'utf8') }));
  return { added, baseTables: tablesOf(before) };
}

/** Every finding for a run: the comparison's (if any) and each file's. */
export function checkAll({ added, changes = [], baseFiles = [], baseTables = new Set() }) {
  const created = createdBy(added, baseTables);
  return [
    ...checkChanges({ changes, baseFiles }),
    ...added.flatMap((migration) => checkMigration(migration, created)),
  ];
}

function report(problems, checked, log = console.log) {
  for (const p of problems) {
    log(`${p.file}:${p.line}: [${p.rule}] ${p.message}`);
    if (process.env.GITHUB_ACTIONS === 'true')
      log(`::error file=${p.file},line=${p.line},title=migration-check ${p.rule}::${p.message}`);
  }
  log(
    problems.length === 0
      ? `migration-check: ${checked} new migration(s), no finding`
      : `migration-check: ${problems.length} finding(s) in ${checked} new migration(s)`,
  );
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.error !== undefined) {
    console.error(`migration-check: ${args.error}`);
    console.error('usage: migration-check.mjs [--base <ref>] | --files <a.sql> [<b.sql> ...]');
    return 2;
  }
  let run;
  try {
    run = args.files.length > 0 ? fromFiles(args.files) : fromGit(args.base);
  } catch (error) {
    console.error(
      `migration-check: not checked, could not read the migrations (${String(error.stderr || error.message).trim()})`,
    );
    return 2;
  }
  if (run.mergeBase !== undefined)
    console.log(
      `migration-check: comparing HEAD with ${args.base} (merge base ${run.mergeBase.slice(0, 12)})`,
    );
  const problems = checkAll(run);
  report(problems, run.added.length);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('migration-check.mjs')) {
  process.exitCode = main();
}
