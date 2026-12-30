#!/usr/bin/env node
// An agent's own queue (T-2241, D-550): what it filed that still waits for somebody, the shipped
// fixes nobody has re-checked first. Read-only, plain Node; every fact comes from `finding.mjs list`.
//
//   node .claude/skills/team-charter/bin/queue.mjs <agent> [--recheck 5] [--rest 15]
//
// Why: on 2026-12-24, 62 findings were `fixed-unverified`, with a median age of 17 days, and most of
// the closing lines had been written by the engineering session, not by the agent that found them.
//
// A security finding is security's whoever filed it (T-2486): it alone may close one.
import { readFindings } from './read-findings.mjs';

const RANK = { critical: 0, major: 1, minor: 2, info: 3 };

function fail(message) {
  process.stderr.write(`queue: ${message}\n`);
  process.exit(2);
}

const args = process.argv.slice(2);
const agent = args[0];
if (!agent || agent.startsWith('-')) fail('usage: queue.mjs <agent> [--recheck n] [--rest n]');
const limits = { '--recheck': 5, '--rest': 15 };
for (let i = 1; i < args.length; i += 2) {
  const n = Number(args[i + 1]);
  if (!(args[i] in limits) || !Number.isInteger(n) || n < 0) fail(`bad option ${args[i]}`);
  limits[args[i]] = n;
}

let read;
try {
  read =
    agent === 'security'
      ? readFindings('--status', 'alive')
      : readFindings('--agent', agent, '--status', 'alive');
} catch (error) {
  fail(error.message);
}
const alive =
  agent === 'security'
    ? read.findings.filter((f) => f.agent === agent || f.id.startsWith('sec-'))
    : read.findings;

const cut = (text, n) => {
  const one = String(text ?? '').replace(/\s+/g, ' ');
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const bySeverityThenWait = (a, b) =>
  (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9) || b.quiet_days - a.quiet_days;

const shipped = alive.filter((f) => f.status === 'fixed-unverified').sort(bySeverityThenWait);
const rest = alive.filter((f) => f.status !== 'fixed-unverified').sort(bySeverityThenWait);

const out = [];
if (read.unread.length > 0) {
  out.push('## COULD NOT READ: the queue below is incomplete, say so in your report');
  out.push(...read.unread.map((line) => `- ${line}`), '');
  process.exitCode = 1;
}
out.push(`## ${agent}: ${shipped.length} fixed but not re-checked, ${rest.length} still open`);
if (shipped.length > 0) {
  const shown = shipped.slice(0, limits['--recheck']);
  out.push('', `### Re-check these ${shown.length} now (worst and longest waiting first)`);
  for (const f of shown) {
    out.push(
      `- ${f.id} | ${f.severity} | last line ${f.quiet_days} days ago${f.agent === agent ? '' : ` | filed by ${f.agent}`}${f.verify ? ' | has a verify' : ''} | ${cut(f.title, 140)}`,
      `    said: ${cut(f.evidence, 220)}`,
    );
  }
  out.push(
    '',
    'Close or reopen each with what you saw (never on the fix note alone):',
    `  node .claude/skills/team-charter/bin/finding.mjs seen <id> --status resolved --as ${agent} --evidence-file "<file>"`,
    '  or `--status open` when it is still wrong; leave it when you could not look, and say why.',
  );
}
if (rest.length > 0) {
  out.push('', '### Already filed: a sighting of one of these is `seen <id>`, never a new finding');
  for (const f of rest.slice(0, limits['--rest'])) {
    out.push(
      `- ${f.id} | ${f.severity} | ${f.status} | quiet ${f.quiet_days} days${f.agent === agent ? '' : ` | filed by ${f.agent}`} | ${cut(f.title, 110)}`,
    );
  }
  if (rest.length > limits['--rest']) {
    out.push(`- … ${rest.length - limits['--rest']} more: finding.mjs list --agent ${agent} --status alive`);
  }
}
process.stdout.write(`${out.join('\n')}\n`);
