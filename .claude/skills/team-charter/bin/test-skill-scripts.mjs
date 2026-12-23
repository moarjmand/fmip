// The agents' own scripts, without a server (T-2240): `node --test .claude/skills/team-charter/bin/test-skill-scripts.mjs`.
// CI runs it. Run it after any change to a .sql or .sh file of a skill, or to boundary-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skills = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scripts = readdirSync(skills, { recursive: true })
  .map(String)
  .filter((name) => /\.(sql|sh)$/.test(name));

/**
 * psql reads a quote in `\echo` as the start of a quoted string, so a heading with one apostrophe is
 * cut there and "unterminated quoted string" is printed (ops-2026-11-02-02, soc-2026-11-05-01); a
 * backtick would run a command. Double quotes in pairs are harmless.
 */
const quotedHeadings = (text) =>
  text
    .split(/\r?\n/)
    .filter((line) => /^\s*\\echo\b/.test(line))
    .filter((line) => /['`]/.test(line) || line.split('"').length % 2 === 0);

test('no \\echo heading of a skill holds a quote psql would trip on', () => {
  assert.ok(scripts.length >= 10, `only ${scripts.length} scripts found`);
  for (const name of scripts)
    assert.deepEqual(quotedHeadings(readFileSync(join(skills, name), 'utf8')), [], name);
});

test('the heading check sees the line that broke, and leaves the same words in SQL alone', () => {
  assert.equal(quotedHeadings("\\echo == the channel's own posts\nSELECT 'x';").length, 1);
  assert.equal(quotedHeadings("\\echo == posts of the channel\nSELECT 'the channel''s';").length, 0);
});

test('the boundary check names each kind of crossing and nothing else', () => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-'));
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    const mods = 'apps/api/src/modules';
    put(`${mods}/fixtures/fixtures.service.ts`, "import { store } from './internal/store';\n");
    put(`${mods}/fixtures/internal/store.ts`, "import { api } from '../../ingestion/ingestion.service';\n");
    put(`${mods}/ingestion/ingestion.service.ts`, "import x from '@fmip/ingestion/adapters/api-football';\n");
    put(
      `${mods}/chat/chat.service.ts`,
      [
        "import { a } from '../fixtures/fixtures.service';", // public: allowed
        "import { b } from '../fixtures/internal/store';", // internal
        "import type { c } from '../fixtures/score-shape';", // any other file
        "import { d } from '../../database/pool';", // not a module
      ].join('\n'),
    );
    put(`${mods}/chat/internal/deep.ts`, "import {\n  e,\n} from '../../fixtures/internal/store.js';\n");
    put(`${mods}/chat/chat.service.spec.ts`, "import { f } from '../fixtures/internal/store';\n");
    put('apps/web/src/lib/x.ts', "import y from '@fmip/ingestion/adapters/highlightly';\n");
    put('packages/db/migrations/100_a.sql', '');
    put('packages/db/migrations/100_b.sql', '');
    const run = spawnSync(process.execPath, [join(skills, 'fmip-architecture', 'boundary-check.mjs'), root], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    const lines = run.stdout.split('\n').filter((line) => / \| (apps)/.test(line)).sort();
    assert.deepEqual(
      lines.map((line) => line.split(' | ').slice(0, 2)),
      [
        ['adapter-outside-ingestion', 'apps/web/src/lib/x.ts'],
        ['file-import', `${mods}/chat/chat.service.ts`],
        ['internal-import', `${mods}/chat/chat.service.ts`],
        ['internal-import', `${mods}/chat/internal/deep.ts`],
      ],
    );
    assert.match(run.stdout, /== 4 boundary crossings/);
    assert.match(run.stdout, /shared: 100/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the boundary check says so when it is not run on the repository', () => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-'));
  try {
    const run = spawnSync(process.execPath, [join(skills, 'fmip-architecture', 'boundary-check.mjs'), root], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 2);
    assert.match(run.stdout, /BOUNDARY-ERROR/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
