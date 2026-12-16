/** The decision record's index and archive (T-2173, D-530): `node --test scripts/decisions.test.mjs`. */
import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { archive, check, headingOf, rangeFile } from './decisions.mjs';

const entry = (n, title) =>
  `## D-${String(n).padStart(3, '0')} — ${title}\n\n**Status:** Accepted · 2026-12-16\n\nText of ${n}.\n\n---\n\n`;

function repo(ids) {
  const root = mkdtempSync(join(tmpdir(), 'decisions-'));
  mkdirSync(join(root, 'docs'));
  writeFileSync(
    join(root, 'docs/00-decisions.md'),
    `# Decision log\n\nAppend-only.\n\n---\n\n${ids.map((n) => entry(n, `Title ${n}`)).join('')}`,
  );
  return root;
}

test('a range file per hundred, the first one from D-001', () => {
  assert.equal(rangeFile('D-007'), 'D-001-D-099.md');
  assert.equal(rangeFile('D-100'), 'D-100-D-199.md');
  assert.equal(rangeFile('D-530'), 'D-500-D-599.md');
  assert.deepEqual(headingOf('## D-100, continued (T-833) — More'), {
    id: 'D-100',
    label: 'D-100 (continued)',
    title: 'More',
  });
});

test('archiving keeps the newest in full, moves the rest unchanged and indexes every one', () => {
  const root = repo([1, 2, 99, 100, 101, 102]);
  assert.deepEqual(archive(root, 2), { moved: 4, kept: 2 });
  assert.deepEqual(check(root), []);
  assert.deepEqual(readdirSync(join(root, 'docs/decisions')).sort(), [
    'D-001-D-099.md',
    'D-100-D-199.md',
  ]);
  const log = readFileSync(join(root, 'docs/00-decisions.md'), 'utf8');
  assert.match(log, /^- D-001 — Title 1$/m);
  assert.match(log, /^## D-102 — Title 102$/m);
  assert.doesNotMatch(log, /^## D-001 /m);
  const all = [
    log,
    ...readdirSync(join(root, 'docs/decisions')).map((f) =>
      readFileSync(join(root, 'docs/decisions', f), 'utf8'),
    ),
  ].join('\n');
  for (const n of [1, 2, 99, 100, 101, 102]) assert.ok(all.includes(`Text of ${n}.`));
});

test('a decision appended after the archive is reachable, and the next archive moves it', () => {
  const root = repo([1, 2, 3]);
  archive(root, 1);
  appendFileSync(join(root, 'docs/00-decisions.md'), entry(4, 'Title 4'));
  appendFileSync(join(root, 'docs/00-decisions.md'), entry(5, 'Title 5'));
  assert.deepEqual(check(root), []);
  assert.deepEqual(archive(root, 1), { moved: 2, kept: 1 });
  assert.deepEqual(check(root), []);
  const range = readFileSync(join(root, 'docs/decisions/D-001-D-099.md'), 'utf8');
  assert.deepEqual(
    [...range.matchAll(/^## (D-\d+)/gm)].map((m) => m[1]),
    ['D-001', 'D-002', 'D-003', 'D-004'],
  );
  assert.equal((range.match(/^---$/gm) ?? []).length, 5);
});

test('an indexed decision whose text is gone, or one filed in the wrong range, is a problem', () => {
  const root = repo([1, 2, 150]);
  archive(root, 1);
  const file = join(root, 'docs/decisions/D-001-D-099.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/## D-002[\s\S]*$/, ''));
  appendFileSync(file, entry(160, 'Misfiled'));
  assert.deepEqual(check(root), [
    'D-160 is in D-001-D-099.md, not D-100-D-199.md',
    'D-160 (D-001-D-099.md) is missing from the index',
    'D-002 is in the index but its text is nowhere',
  ]);
});
