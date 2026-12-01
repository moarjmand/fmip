#!/usr/bin/env node
/**
 * The dependency audit gate (T-1999, D-477): `pnpm audit --prod` judged in CI,
 * so a pull request that brings a high or critical advisory into the
 * production dependencies fails instead of waiting for the monthly review.
 *
 *     node scripts/dependency-audit.mjs                   # ask the registry, then judge
 *     node scripts/dependency-audit.mjs --report <file>   # judge a saved `pnpm audit --prod --json`
 *
 * An advisory is accepted only by an entry in `.github/audit-allowlist.json`
 * that names its GHSA id and package, the dependency paths it was judged on
 * (prefixes, so the same advisory arriving by another path still fails), a
 * reason of at least 40 characters, and an expiry at most 90 days after the
 * day it was added. The security agent reviews every entry in its pull
 * request. An expired entry no longer accepts anything.
 *
 * Exit 0 clean, 1 with a finding (an advisory or a malformed entry), 2 when
 * nothing was checked (the registry did not answer, the output was not an
 * audit): the step is red then, never silently green. The registry is the
 * public one; no token is read.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ALLOWLIST = join(ROOT, '.github', 'audit-allowlist.json');
export const GATED = ['high', 'critical'];
export const MAX_DAYS = 90;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GHSA = /^GHSA(?:-[0-9a-z]{4}){3}$/;

function days(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The allow-list's entries, and what is wrong with any of them. */
export function readAllowlist(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { entries: [], problems: [`the allow-list is not JSON: ${error.message}`] };
  }
  if (!Array.isArray(parsed?.entries))
    return { entries: [], problems: ['the allow-list has no `entries` array'] };
  const problems = [];
  const entries = [];
  parsed.entries.forEach((entry, index) => {
    const name = `entry ${index + 1}${typeof entry?.id === 'string' ? ` (${entry.id})` : ''}`;
    const wrong = [];
    if (typeof entry?.id !== 'string' || !GHSA.test(entry.id)) wrong.push('`id` is not a GHSA id');
    if (typeof entry?.package !== 'string' || entry.package.trim() === '')
      wrong.push('`package` is missing');
    if (
      !Array.isArray(entry?.paths) ||
      entry.paths.length === 0 ||
      entry.paths.some((path) => typeof path !== 'string' || path.trim() === '')
    )
      wrong.push('`paths` must list the dependency paths (prefixes) the advisory was judged on');
    if (typeof entry?.reason !== 'string' || entry.reason.trim().length < 40)
      wrong.push('`reason` must say in at least 40 characters why the advisory cannot be reached');
    const added = typeof entry?.added === 'string' && DAY.test(entry.added) ? entry.added : null;
    const expires =
      typeof entry?.expires === 'string' && DAY.test(entry.expires) ? entry.expires : null;
    if (added === null) wrong.push('`added` is not a YYYY-MM-DD day');
    if (expires === null) wrong.push('`expires` is not a YYYY-MM-DD day');
    if (added !== null && expires !== null) {
      const span = days(added, expires);
      if (!(span >= 0 && span <= MAX_DAYS))
        wrong.push(`\`expires\` must be within ${MAX_DAYS} days after \`added\` (it is ${span})`);
    }
    if (wrong.length > 0) problems.push(`${name}: ${wrong.join('; ')}`);
    else entries.push(entry);
  });
  return { entries, problems };
}

/** One row per gated advisory and dependency path, from `pnpm audit --json`. */
export function findingsOf(report) {
  const rows = [];
  for (const advisory of Object.values(report.advisories ?? {})) {
    if (!GATED.includes(advisory.severity)) continue;
    for (const finding of advisory.findings ?? [])
      for (const path of finding.paths ?? [])
        rows.push({
          id: advisory.github_advisory_id,
          package: advisory.module_name,
          severity: advisory.severity,
          title: advisory.title,
          url: advisory.url,
          version: finding.version,
          path,
        });
  }
  return rows;
}

/** Which rows are accepted, which block, and which entries no longer match anything. */
export function judge(rows, entries, today) {
  const blocking = [];
  const accepted = [];
  const used = new Set();
  for (const row of rows) {
    const matching = entries.filter(
      (entry) =>
        entry.id === row.id &&
        entry.package === row.package &&
        entry.paths.some((prefix) => row.path.startsWith(prefix)),
    );
    const live = matching.find((entry) => entry.expires >= today);
    if (live !== undefined) {
      used.add(live);
      accepted.push({ ...row, expires: live.expires });
    } else {
      for (const entry of matching) used.add(entry);
      const lapsed = matching
        .map((entry) => entry.expires)
        .sort()
        .at(-1);
      blocking.push(lapsed === undefined ? row : { ...row, lapsed });
    }
  }
  const unused = entries.filter((entry) => !used.has(entry));
  return { blocking, accepted, unused };
}

/** `pnpm audit --prod --json`, parsed; null with the reason when it is not an audit. */
export function runAudit(spawn = spawnSync) {
  const options = { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
  // On Windows pnpm is a .cmd shim, which only a shell starts; the command is
  // a fixed string, so there is nothing to escape.
  const result =
    process.platform === 'win32'
      ? spawn('pnpm audit --prod --json', { ...options, shell: true })
      : spawn('pnpm', ['audit', '--prod', '--json'], options);
  return parseAudit(result.stdout ?? '', `${result.stderr ?? ''}${result.error?.message ?? ''}`);
}

export function parseAudit(stdout, stderr = '') {
  try {
    const report = JSON.parse(stdout);
    if (report !== null && typeof report.advisories === 'object' && report.metadata !== undefined)
      return { report };
  } catch {
    // Not JSON: said below with what pnpm printed.
  }
  const said = `${stdout}\n${stderr}`.trim().split('\n').slice(0, 8).join('\n');
  return { report: null, reason: said === '' ? 'pnpm printed nothing' : said };
}

function line(row) {
  return `${row.severity} ${row.package}@${row.version} ${row.id} "${row.title}"\n    path ${row.path}\n    ${row.url}`;
}

export function main(argv = process.argv.slice(2), today = new Date().toISOString().slice(0, 10)) {
  let audit;
  if (argv[0] === '--report' && argv[1] !== undefined && argv.length === 2)
    audit = parseAudit(readFileSync(argv[1], 'utf8'));
  else if (argv.length === 0) audit = runAudit();
  else {
    console.error('usage: dependency-audit.mjs [--report <pnpm audit --prod --json output>]');
    return 2;
  }
  if (audit.report === null) {
    console.error(
      'dependency-audit: NOT CHECKED. `pnpm audit --prod --json` gave no audit (is the registry reachable?):',
    );
    console.error(audit.reason);
    return 2;
  }

  const allowlist = readAllowlist(readFileSync(ALLOWLIST, 'utf8'));
  const rows = findingsOf(audit.report);
  const { blocking, accepted, unused } = judge(rows, allowlist.entries, today);
  const counts = audit.report.metadata.vulnerabilities ?? {};

  console.log(
    `dependency-audit: ${audit.report.metadata.dependencies ?? '?'} production dependencies; advisories: ${[
      'critical',
      'high',
      'moderate',
      'low',
    ]
      .map((level) => `${counts[level] ?? 0} ${level}`)
      .join(', ')} (only high and critical are gated)`,
  );
  for (const row of accepted)
    console.log(`accepted until ${row.expires} (.github/audit-allowlist.json): ${line(row)}`);
  for (const entry of unused)
    console.log(
      `note: the allow-list entry ${entry.id} (${entry.package}) ${entry.expires < today ? `expired ${entry.expires}` : 'accepts nothing today'}; remove it`,
    );
  for (const problem of allowlist.problems) console.log(`ALLOW-LIST: ${problem}`);
  for (const row of blocking)
    console.log(
      `BLOCKING${row.lapsed === undefined ? '' : ` (its allow-list entry expired ${row.lapsed})`}: ${line(row)}`,
    );

  if (blocking.length > 0)
    console.log(
      'Update the dependency (pnpm update, or an override in package.json) so the patched version is used; ' +
        'only an advisory that cannot be reached goes to .github/audit-allowlist.json, with its paths, the reason and an expiry, for the security agent to review.',
    );
  const failed = blocking.length > 0 || allowlist.problems.length > 0;
  console.log(
    failed
      ? `dependency-audit: failed (${blocking.length} blocking, ${allowlist.problems.length} allow-list problem(s), ${accepted.length} accepted)`
      : `dependency-audit: passed (${accepted.length} accepted by the allow-list)`,
  );
  return failed ? 1 : 0;
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('dependency-audit.mjs')) {
  process.exitCode = main();
}
