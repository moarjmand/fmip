#!/usr/bin/env node
// An agent's own queue (T-2241, D-550): what it filed that still waits for somebody, the shipped
// fixes nobody has re-checked first. Read-only, plain Node; every fact comes from `finding.mjs list`.
//
//   node .claude/skills/team-charter/bin/queue.mjs <agent> [--recheck 5] [--rest 15]
//
// Why: on 2026-12-24, 62 findings were `fixed-unverified`, with a median age of 17 days, and most of
// the closing lines had been written by the engineering session, not by the agent that found them.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FINDING = join(dirname(fileURLToPath(import.meta.url)), 'finding.mjs');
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

const run = spawnSync(process.execPath, [FINDING, 'list', '--agent', agent, '--status', 'alive'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
if (run.status !== 0) fail(`finding.mjs list failed: ${(run.stderr || '').trim()}`);
const alive = JSON.parse(run.stdout);

const cut = (text, n) => {
  const one = String(text ?? '').replace(/\s+/g, ' ');
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const bySeverityThenWait = (a, b) =>
  (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9) || b.quiet_days - a.quiet_days;

const shipped = alive.filter((f) => f.status === 'fixed-unverified').sort(bySeverityThenWait);
const rest = alive.filter((f) => f.status !== 'fixed-unverified').sort(bySeverityThenWait);

const out = [`## ${agent}: ${shipped.length} fixed but not re-checked, ${rest.length} still open`];
if (shipped.length > 0) {
  const shown = shipped.slice(0, limits['--recheck']);
  out.push('', `### Re-check these ${shown.length} now (worst and longest waiting first)`);
  for (const f of shown) {
    out.push(
      `- ${f.id} | ${f.severity} | fixed ${f.quiet_days} days ago${f.verify ? ' | has a verify' : ''} | ${cut(f.title, 140)}`,
      `    fix: ${cut(f.evidence, 220)}`,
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
      `- ${f.id} | ${f.severity} | ${f.status} | quiet ${f.quiet_days} days | ${cut(f.title, 110)}`,
    );
  }
  if (rest.length > limits['--rest']) {
    out.push(`- … ${rest.length - limits['--rest']} more: finding.mjs list --agent ${agent} --status alive`);
  }
}
process.stdout.write(`${out.join('\n')}\n`);
