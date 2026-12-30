// The two read-only helpers of T-2241: an agent's own queue, and the chief of staff's inputs.
// `node --test .claude/skills/team-charter/bin/test-queue.mjs`. Every run points OPS_ROOT at a
// temp folder, so the team's real files are never read.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = dirname(fileURLToPath(import.meta.url));
const QUEUE = join(BIN, 'queue.mjs');
const INPUTS = join(BIN, '..', '..', 'daily-brief', 'brief-inputs.mjs');
const DAY = '2026-12-23';
const root = mkdtempSync(join(tmpdir(), 'fmip-queue-'));
after(() => rmSync(root, { recursive: true, force: true }));

const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const finding = (id, agent, over) => ({
  id,
  agent,
  severity: 'minor',
  visible_to_users: false,
  title: `title of ${id}`,
  evidence: 'seen',
  likely_cause: 'unknown',
  proposal: 'fix it',
  owner: 'engineering-session',
  confidence: 'high',
  status: 'open',
  first_seen: id.slice(id.indexOf('-') + 1, id.lastIndexOf('-')),
  ...over,
});
const day = (date, ...lines) =>
  put(`ops/findings/${date}.jsonl`, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);

day(
  '2026-12-10',
  finding('qa-2026-12-10-01', 'qa-engineer', { status: 'fixed-unverified', evidence: 'PR 7 shipped' }),
  finding('qa-2026-12-10-02', 'qa-engineer', { severity: 'major', status: 'fixed-unverified' }),
  finding('qa-2026-12-10-03', 'qa-engineer', { severity: 'major' }),
  finding('qa-2026-12-10-04', 'qa-engineer'),
  finding('ops-2026-12-10-01', 'ops-release', { severity: 'critical' }),
);
const FIRST_23 = [
  finding('qa-2026-12-10-04', 'qa-engineer', { status: 'resolved' }),
  finding('sec-2026-12-23-01', 'security', { severity: 'major', title: 'secret weakness', status: 'new' }),
];
day('2026-12-23', ...FIRST_23);
put('ops/desk/decisions/d-2026-12-13-01.json', JSON.stringify({ q: 'still open?', raised: '2026-12-13', from: 'ops-release', status: 'open' }));
put('ops/desk/decisions/d-2026-12-14-01.json', JSON.stringify({ q: 'answered in the console', raised: '2026-12-14', status: 'open' }));
put('ops/desk/decisions/d-2026-12-15-01.json', JSON.stringify({ q: 'answered on the old desk', raised: '2026-12-15', status: 'open' }));
put('ops/desk/answers/teammate.json', JSON.stringify({ 'd-2026-12-15-01': { choice: 'a', at: '2026-12-16T00:00:00Z' } }));
put('ops/desk/decisions/d-2026-12-16-01.json', JSON.stringify({ q: 'no status in the file', raised: '2026-12-16' }));
put('ops/console/state.json', JSON.stringify({ answers: { 'd-2026-12-15-01': { answer: 'b', by: 'maintainer', at: '2026-12-22T09:00:00Z' }, 'd-2026-12-14-01': { answer: 'keep', by: 'teammate', at: '2026-12-22T10:00:00Z' } } }));
put('ops/reports/ops-release/2026-12-20.md', 'report');
put('repo/docs/04-tasks-launch.md', '| `[ ]` T-1 | a |\n| `[x]` T-2 | b |\n| `[~]` T-3 | c |\n| `[ ]` T-4 | d |\n');

const run = (script, args, ops = 'ops') =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, OPS_ROOT: join(root, ops) },
  });
const section = (text, heading) => {
  const from = text.indexOf(`## ${heading}`);
  assert.ok(from >= 0, `no section "${heading}" in:\n${text}`);
  const to = text.indexOf('\n## ', from);
  return text.slice(from, to < 0 ? undefined : to);
};

test('security sees what another agent filed for it, and nobody else does (T-2486)', () => {
  day(
    '2026-12-23',
    finding('sec-2026-12-23-07', 'crew-watch', { severity: 'critical', owner: 'security', status: 'new' }),
    finding('crw-2026-12-23-01', 'crew-watch', { status: 'new' }),
    finding('sec-2026-12-23-08', 'security'),
  );
  mkdirSync(join(root, 'filed'), { recursive: true });
  cpSync(join(root, 'ops', 'findings'), join(root, 'filed', 'findings'), { recursive: true });
  day('2026-12-23', ...FIRST_23);
  const seen = run(QUEUE, ['security'], 'filed');
  assert.equal(seen.status, 0);
  assert.match(seen.stdout, /^## security: 0 fixed but not re-checked, 2 still open/);
  assert.match(seen.stdout, /sec-2026-12-23-07 .* filed by crew-watch/);
  assert.doesNotMatch(seen.stdout, /sec-2026-12-23-08 .* filed by|crw-/);
  assert.match(run(QUEUE, ['crew-watch'], 'filed').stdout, /2 still open/);
});

test('an agent sees its own unverified fixes first, the worst at the top', () => {
  const { status, stdout } = run(QUEUE, ['qa-engineer']);
  assert.equal(status, 0);
  assert.match(stdout, /^## qa-engineer: 2 fixed but not re-checked, 1 still open/);
  const at = (id) => stdout.indexOf(id);
  assert.ok(at('qa-2026-12-10-02') < at('qa-2026-12-10-01'));
  assert.ok(at('qa-2026-12-10-01') < at('qa-2026-12-10-03'));
  assert.match(stdout, /PR 7 shipped/);
  assert.equal(at('qa-2026-12-10-04'), -1, 'a resolved finding is not in the queue');
  assert.equal(at('ops-2026-12-10-01'), -1, "another agent's finding is not in the queue");
});

test('the queue is capped and says what it left out', () => {
  const { stdout } = run(QUEUE, ['qa-engineer', '--recheck', '1', '--rest', '0']);
  assert.match(stdout, /Re-check these 1 now/);
  assert.doesNotMatch(stdout, /- qa-2026-12-10-01 /);
  assert.match(stdout, /… 1 more/);
});

test('an unknown agent or option is refused, never an empty queue', () => {
  assert.notEqual(run(QUEUE, ['nobody']).status, 0);
  assert.notEqual(run(QUEUE, []).status, 0);
  assert.notEqual(run(QUEUE, ['qa-engineer', '--recheck', 'x']).status, 0);
});

test("the chief's inputs: only unanswered questions, with their age", () => {
  const { status, stdout, stderr } = run(INPUTS, ['--day', DAY, '--root', join(root, 'repo')]);
  assert.equal(status, 0, stderr);
  const open = section(stdout, 'Open questions');
  assert.match(open, /Open questions: 2/);
  assert.match(open, /d-2026-12-16-01/, 'a question whose file gives no status is open, as on the console');
  assert.match(section(stdout, 'Two different answers: 1'), /d-2026-12-15-01 \| teammate: a \| maintainer: b/);
  assert.match(open, /d-2026-12-13-01 \| 10 days/);
  assert.match(section(stdout, 'Answers since 2026-12-22'), /d-2026-12-14-01 \| keep \| teammate/);
});

test("the chief's inputs: changes, stale majors, tasks and reports", () => {
  const { stdout } = run(INPUTS, ['--day', DAY, '--root', join(root, 'repo')]);
  assert.match(section(stdout, 'Findings not closed'), /waiting .*: 4, 3 of them critical or major/);
  assert.match(section(stdout, 'Findings not closed'), /never re-checked: 2 \(qa-engineer 2\)/);
  assert.match(section(stdout, 'Changed since'), /1 live, 1 closed/);
  assert.match(section(stdout, 'Critical or major'), /ops-2026-12-10-01 \| critical/);
  assert.match(section(stdout, 'Open task rows'), /04-tasks-launch\.md: 2/);
  assert.match(section(stdout, 'Last report'), /ops-release: 2026-12-20 \(3 days\)/);
  assert.match(section(stdout, 'Registers'), /raid\.md: MISSING/);
});

test('a security finding shows its id and severity, never its title', () => {
  const { stdout } = run(INPUTS, ['--day', DAY, '--root', join(root, 'repo')]);
  assert.match(stdout, /sec-2026-12-23-01 \| major/);
  assert.doesNotMatch(stdout, /secret weakness/);
});

test('files that cannot be read are named, not passed off as nothing open', () => {
  put('broken/findings/2026-12-23.jsonl', `${JSON.stringify(finding('qa-2026-12-23-01', 'qa-engineer'))}\n`);
  const { status, stdout } = run(INPUTS, ['--day', DAY, '--root', join(root, 'nowhere')], 'broken');
  assert.equal(status, 0);
  const unread = section(stdout, 'Could not read');
  assert.match(unread, /desk\/decisions|desk\\decisions/);
  assert.match(unread, /state\.json/);
  assert.match(unread, /04-tasks/);
});

test('findings that cannot be read are never shown as none', () => {
  put('empty/desk/x', '');
  put('bad/findings/2026-12-23.jsonl', `${JSON.stringify(finding('qa-2026-12-23-01', 'qa-engineer'))}\n{"id": "qa-\n`);
  for (const [ops, said] of [['empty', /findings: missing/], ['bad', /2026-12-23\.jsonl:2: not JSON/]]) {
    const queue = run(QUEUE, ['qa-engineer'], ops);
    assert.equal(queue.status, 1);
    assert.match(queue.stdout, /^## COULD NOT READ/);
    assert.match(queue.stdout, said);
    const inputs = run(INPUTS, ['--day', DAY, '--root', join(root, 'repo')], ops);
    assert.match(section(inputs.stdout, 'Could not read'), said);
  }
});
