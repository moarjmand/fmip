#!/usr/bin/env node
// The chief of staff's inputs, counted once and the same way every day (T-2241, D-550).
// Read-only, plain Node; reads $OPS_ROOT (E:/FMIP/ops) and this checkout's docs, never the network.
//
//   node .claude/skills/daily-brief/brief-inputs.mjs [--day YYYY-MM-DD] [--root <checkout>]
//
// It prints: the open questions with their age, the answers of the last two days, the findings that
// changed since yesterday, what waits and since when, the open task rows, each agent's last report, and
// how old each register is. The brief is still the agent's judgement; this is only its arithmetic.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, readFindings } from '../team-charter/bin/read-findings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const AUDIT = process.env.OPS_ROOT ? join(OPS, 'data-audit') : join(OPS, '..', 'data-audit');
const AGENTS = [
  ...['ops-release', 'data-auditor', 'qa-engineer', 'content-community', 'social-media'],
  ...['model-scientist', 'seo-search', 'growth-analyst', 'marketing-manager'],
  ...['security', 'architect', 'product-strategist', 'business-adviser', 'code-reviewer', 'designer'],
  'crew-watch',
];
const REGISTERS = [
  ['tech-debt.md', 31],
  ['licences.md', 31],
  ['marketing/plan.md', 14],
  ['marketing/keywords.md', 31],
  ['raid.md', 7],
];

function fail(message) {
  process.stderr.write(`brief-inputs: ${message}\n`);
  process.exit(2);
}

const args = process.argv.slice(2);
let day = new Date().toISOString().slice(0, 10);
let root = resolve(HERE, '..', '..', '..');
for (let i = 0; i < args.length; i += 2) {
  if (args[i] === '--day' && /^\d{4}-\d{2}-\d{2}$/.test(args[i + 1] ?? '')) day = args[i + 1];
  else if (args[i] === '--root' && args[i + 1]) root = args[i + 1];
  else fail(`bad option ${args[i]}`);
}
const daysSince = (date) => Math.round((Date.parse(day) - Date.parse(String(date).slice(0, 10))) / 864e5);
const yesterday = new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
const cut = (text, n) => {
  const one = String(text ?? '').replace(/\s+/g, ' ');
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const out = [];
/** What could not be read is said, never skipped: a missing file must not look like "nothing open". */
const missing = [];
const json = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    missing.push(`${path}: ${error.code ?? 'not JSON'}`);
    return null;
  }
};
const files = (dir, end) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(end)) : []);

// ---------- questions and answers ----------
const answers = {};
/** Two people, two different answers: the brief puts the question back on the desk with both named. */
const split = [];
const answered = (id, a) => {
  const before = answers[id];
  if (before !== undefined && before.answer !== a.answer) split.push([id, before, a]);
  answers[id] = a;
};
if (!existsSync(join(OPS, 'desk/answers'))) missing.push(`${join(OPS, 'desk/answers')}: ENOENT`);
for (const f of files(join(OPS, 'desk/answers'), '.json')) {
  for (const [id, a] of Object.entries(json(join(OPS, 'desk/answers', f)) ?? {})) {
    answered(id, { answer: a.choice, note: a.note, by: f.slice(0, -5), at: a.at });
  }
}
for (const [id, a] of Object.entries(json(join(OPS, 'console/state.json'))?.answers ?? {})) answered(id, a);

const questionDir = join(OPS, 'desk/decisions');
if (!existsSync(questionDir)) missing.push(`${questionDir}: ENOENT`);
const questions = files(questionDir, '.json')
  .map((f) => ({ id: f.slice(0, -5), ...json(join(questionDir, f)) }))
  // As the console does: a question with no answer is open, whether or not its file says so.
  .filter((q) => !['closed', 'decided', 'answered'].includes(q.status) && !answers[q.id])
  .sort((a, b) => daysSince(b.raised) - daysSince(a.raised));
out.push(`## Open questions: ${questions.length}`);
for (const q of questions) {
  out.push(`- ${q.id} | ${daysSince(q.raised)} days | ${q.from ?? '?'} | ${cut(q.q, 130)}`);
}
const fresh = Object.entries(answers).filter(([, a]) => String(a.at ?? '').slice(0, 10) >= yesterday);
out.push('', `## Answers since ${yesterday}: ${fresh.length}`);
for (const [id, a] of fresh) {
  out.push(`- ${id} | ${a.answer} | ${a.by ?? '?'} | ${String(a.at).slice(0, 10)}${a.note ? ` | ${cut(a.note, 160)}` : ''}`);
}
// Only while it is news: a pair settled long ago would come back every morning.
const unsettled = split.filter(([, a, b]) => [a.at, b.at].some((at) => String(at ?? '').slice(0, 10) >= yesterday));
if (unsettled.length > 0) {
  out.push('', `## Two different answers: ${unsettled.length}`);
  for (const [id, a, b] of unsettled) out.push(`- ${id} | ${a.by ?? '?'}: ${a.answer} | ${b.by ?? '?'}: ${b.answer}`);
}

// ---------- findings ----------
let read;
try {
  read = readFindings();
} catch (error) {
  fail(error.message);
}
const all = read.findings;
missing.push(...read.unread);
const CLOSED = new Set(['resolved', 'accepted', 'rejected', 'duplicate', 'stale']);
const live = all.filter((f) => !CLOSED.has(f.status));
const count = (list, key) => {
  const n = {};
  for (const f of list) n[f[key]] = (n[f[key]] ?? 0) + 1;
  return Object.entries(n)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
};
out.push('', `## Findings not closed: ${live.length}`);
out.push(`- by status: ${count(live, 'status') || 'none'}`);
out.push(`- by owner: ${count(live, 'owner') || 'none'}`);
const RANK = { critical: 0, major: 1, minor: 2, info: 3 };
const order = (a, b) =>
  (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9) || Number(b.visible_to_users) - Number(a.visible_to_users);
// A security finding gives its id, severity and status only (the charter, D-340).
const line = (f) =>
  `- ${f.id} | ${f.severity} | ${f.status}${f.visible_to_users ? ' | visible' : ''} | ${f.owner}` +
  (f.id.startsWith('sec-') || f.agent === 'security' ? '' : ` | ${cut(f.title, 120)}`);
// A withheld id takes its whole line off the console, so the lines below name no security finding.
const longest = (list, n) =>
  list
    .filter((f) => !f.id.startsWith('sec-') && f.agent !== 'security')
    .sort((a, b) => b.age_days - a.age_days)
    .slice(0, n)
    .map((f) => `${f.id} (${f.age_days} days, ${f.severity})`)
    .join(', ');
const waiting = live.filter((f) => f.last_line < yesterday);
const severe = waiting.filter((f) => f.severity === 'critical' || f.severity === 'major');
out.push(`- waiting (nothing said since ${yesterday}): ${waiting.length}, ${severe.length} of them critical or major`);
out.push(`- longest waiting, security apart: ${longest(severe.length > 0 ? severe : waiting, 1) || 'none'}`);
const shipped = live.filter((f) => f.status === 'fixed-unverified');
out.push(`- fixed but never re-checked: ${shipped.length} (${count(shipped, 'agent') || 'none'}); oldest: ${longest(shipped, 3) || 'none'}`);
const changed = all.filter((f) => f.last_line >= yesterday && f.last_line <= day).sort(order);
const news = changed.filter((f) => !CLOSED.has(f.status));
out.push('', `## Changed since ${yesterday}: ${news.length} live, ${changed.length - news.length} closed`);
out.push(...news.slice(0, 40).map(line));
if (news.length > 40) out.push(`- … ${news.length - 40} more, less severe`);
const old = live
  .filter((f) => f.last_line < yesterday && (f.severity === 'critical' || f.severity === 'major'))
  .sort(order);
out.push('', `## Critical or major, and nothing said since: ${old.length}`);
out.push(...old.slice(0, 15).map(line));
if (old.length > 15) out.push(`- … ${old.length - 15} more`);

// ---------- tasks ----------
const taskDir = join(root, 'docs');
const taskFiles = files(taskDir, '.md').filter((f) => f.startsWith('04-tasks-'));
if (taskFiles.length === 0) missing.push(`${taskDir}/04-tasks-*.md: none`);
out.push('', '## Open task rows');
for (const f of taskFiles) {
  const rows = readFileSync(join(taskDir, f), 'utf8')
    .split('\n')
    .filter((l) => /^\|\s*`\[ \]`/.test(l));
  if (rows.length > 0) out.push(`- docs/${f}: ${rows.length}`);
}

// ---------- who reported, and the registers ----------
out.push('', '## Last report of each agent (a schedule can be weekly or monthly: the charter)');
for (const agent of AGENTS) {
  const dirs = [join(OPS, 'reports', agent)];
  if (agent === 'data-auditor') dirs.push(join(AUDIT, 'reports'));
  const dates = dirs
    .flatMap((d) => files(d, '.md'))
    .map((f) => f.slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= day)
    .sort();
  const last = dates.at(-1);
  const filed = all.filter((f) => f.agent === agent && f.last_line >= yesterday).length;
  out.push(
    `- ${agent}: ${last ? `${last} (${daysSince(last)} days)` : 'none'}, ${filed} of its findings changed since ${yesterday}, by anyone`,
  );
}

out.push('', '## Registers');
for (const [path, max] of REGISTERS) {
  const full = join(OPS, path);
  if (!existsSync(full)) {
    out.push(`- ${path}: MISSING`);
    continue;
  }
  const age = daysSince(statSync(full).mtime.toISOString());
  out.push(`- ${path}: ${age} days old${age > max ? ' (OVERDUE)' : ''}`);
}
if (missing.length > 0) out.push('', '## Could not read (say so in the brief)', ...missing.map((m) => `- ${m}`));
process.stdout.write(`${out.join('\n')}\n`);
