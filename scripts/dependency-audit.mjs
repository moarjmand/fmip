#!/usr/bin/env node
/**
 * The dependency audit gate (T-1999, D-477): `pnpm audit --prod` judged in CI,
 * so a pull request that brings a high or critical advisory into the
 * production dependencies fails instead of waiting for the monthly review.
 *
 *     node scripts/dependency-audit.mjs                   # ask the registry, then judge
 *     node scripts/dependency-audit.mjs --report <file>   # judge a saved `pnpm audit --prod --json --audit-level low`
 *
 * An advisory is accepted only by an entry in `.github/audit-allowlist.json`
 * that names its GHSA id, the package and the exact versions judged, says
 * `"reachable": false` with a reason of at least 40 characters, names the
 * security finding that reviewed it (`sec-YYYY-MM-DD-NN`), and expires at
 * most 90 days after both the day it was added and today. Not by dependency
 * path: pnpm 10 prints each package version once, at the first path it meets
 * in importer order, so a runtime path can hide behind a development one
 * (sec-2026-12-01-02). An expired entry accepts nothing.
 *
 * Fails closed: exit 2, "NOT CHECKED", when pnpm gives no audit, when the
 * answer has a shape this script does not know, when the advisories listed
 * do not add up to the counts in `metadata`, or when a setting that filters
 * advisories before they are printed (`auditConfig` in package.json or
 * pnpm-workspace.yaml, an `audit` key in .npmrc) is present. The call forces
 * `--audit-level low` for the same reason (sec-2026-12-01-03). Also exit 2
 * when a tool a production image runs (`RUNTIME_TOOLS`: node-pg-migrate in the
 * `migrate` image) is not a production dependency, since `--prod` would not
 * see its tree (sec-2026-12-01-05, T-2002). Exit 1 with an
 * advisory not accepted or a malformed entry; 0 clean. The registry is the
 * public one; no token is read.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ALLOWLIST = join(ROOT, '.github', 'audit-allowlist.json');
export const GATED = ['high', 'critical'];
export const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];
export const MAX_DAYS = 90;
export const AUDIT_ARGS = ['audit', '--prod', '--json', '--audit-level', 'low'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GHSA = /^GHSA(?:-[0-9a-z]{4}){3}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const REVIEW = /^sec-\d{4}-\d{2}-\d{2}-\d{2,}$/;

function days(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The allow-list's entries, and what is wrong with any of them, as of `today`. */
export function readAllowlist(text, today) {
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
      !Array.isArray(entry?.versions) ||
      entry.versions.length === 0 ||
      entry.versions.some((version) => typeof version !== 'string' || !VERSION.test(version))
    )
      wrong.push('`versions` must list the exact versions judged (as `1.2.3`)');
    if (entry?.reachable !== false)
      wrong.push('`reachable` must be `false`: only an advisory that cannot be reached is listed');
    if (typeof entry?.reason !== 'string' || entry.reason.trim().length < 40)
      wrong.push('`reason` must say in at least 40 characters why the advisory cannot be reached');
    if (typeof entry?.review !== 'string' || !REVIEW.test(entry.review))
      wrong.push('`review` must name the security finding that reviewed it (`sec-YYYY-MM-DD-NN`)');
    const added = typeof entry?.added === 'string' && DAY.test(entry.added) ? entry.added : null;
    const expires =
      typeof entry?.expires === 'string' && DAY.test(entry.expires) ? entry.expires : null;
    if (added === null) wrong.push('`added` is not a YYYY-MM-DD day');
    if (expires === null) wrong.push('`expires` is not a YYYY-MM-DD day');
    if (added !== null && added > today) wrong.push(`\`added\` ${added} is after today (${today})`);
    if (added !== null && expires !== null) {
      const span = days(added, expires);
      if (!(span >= 0 && span <= MAX_DAYS))
        wrong.push(`\`expires\` must be within ${MAX_DAYS} days after \`added\` (it is ${span})`);
    }
    if (expires !== null && days(today, expires) > MAX_DAYS)
      wrong.push(`\`expires\` must be within ${MAX_DAYS} days of today (${today})`);
    if (wrong.length > 0) problems.push(`${name}: ${wrong.join('; ')}`);
    else entries.push(entry);
  });
  return { entries, problems };
}

/**
 * Settings that make pnpm drop advisories before it prints them while
 * `metadata` still counts them: an `auditConfig` (ignoreCves, ignoreGhsas;
 * `pnpm audit --ignore` writes one) or an `audit` key in .npmrc.
 */
export function settingsProblems({ packageJson = '', workspaceYaml = '', npmrc = '' }) {
  const problems = [];
  let manifest = {};
  try {
    manifest = packageJson === '' ? {} : JSON.parse(packageJson);
  } catch {
    problems.push('package.json is not JSON');
  }
  if (manifest?.pnpm?.auditConfig !== undefined)
    problems.push('package.json sets `pnpm.auditConfig`, which hides advisories from the audit');
  if (/^\s*["']?audit(?:Config|Level)["']?\s*:/m.test(workspaceYaml))
    problems.push('pnpm-workspace.yaml sets `auditConfig` or `auditLevel`, which hides advisories');
  if (/^\s*audit[\w-]*\s*=/im.test(npmrc))
    problems.push('.npmrc sets an `audit` key, which can hide advisories');
  return problems;
}

/**
 * Packages a production image installs and runs although no request reaches
 * them: `--prod` audits only `dependencies`, so each must be one there, or its
 * tree goes unaudited (sec-2026-12-01-05, T-2002).
 */
export const RUNTIME_TOOLS = [
  {
    manifest: 'packages/db/package.json',
    name: 'node-pg-migrate',
    why: 'the `migrate` image runs it on every deploy',
  },
];

/** The runtime tools of `RUNTIME_TOOLS` that `--prod` would not see, from each manifest's text. */
export function scopeProblems(read, tools = RUNTIME_TOOLS) {
  const problems = [];
  for (const tool of tools) {
    let manifest;
    try {
      manifest = JSON.parse(read(tool.manifest));
    } catch {
      problems.push(`${tool.manifest} could not be read as JSON`);
      continue;
    }
    if (manifest?.dependencies?.[tool.name] === undefined)
      problems.push(
        `${tool.name} is not in ${tool.manifest}'s \`dependencies\`, so \`pnpm audit --prod\` does not see its tree, though ${tool.why}`,
      );
  }
  return problems;
}

/** What in a `pnpm audit --json` answer this script does not know or cannot trust. */
export function shapeProblems(report) {
  if (!isObject(report)) return ['the answer is not a JSON object'];
  const problems = [];
  if (!isObject(report.advisories)) problems.push('`advisories` is not an object');
  const counts = report.metadata?.vulnerabilities;
  if (!isObject(counts) || GATED.some((level) => !Number.isInteger(counts[level])))
    problems.push('`metadata.vulnerabilities` does not count high and critical');
  if (problems.length > 0) return problems;

  const seen = Object.fromEntries(GATED.map((level) => [level, 0]));
  for (const [key, advisory] of Object.entries(report.advisories)) {
    if (!isObject(advisory) || !SEVERITIES.includes(advisory.severity)) {
      problems.push(`advisory ${key} has no severity this script knows`);
      continue;
    }
    if (!GATED.includes(advisory.severity)) continue;
    // pnpm's `metadata` counts each advisory once per installed version it
    // finds (GHSA-37g9-w4hg-h9qr: ws 8.21.3 and 8.21.0 count 2), so the list
    // is counted the same way, by distinct versions among the findings.
    seen[advisory.severity] += Array.isArray(advisory.findings)
      ? new Set(advisory.findings.map((finding) => finding?.version)).size
      : 0;
    if (typeof advisory.github_advisory_id !== 'string' || !GHSA.test(advisory.github_advisory_id))
      problems.push(`advisory ${key} has no GHSA id`);
    if (typeof advisory.module_name !== 'string' || advisory.module_name === '')
      problems.push(`advisory ${key} names no package`);
    if (
      !Array.isArray(advisory.findings) ||
      advisory.findings.length === 0 ||
      advisory.findings.some((finding) => typeof finding?.version !== 'string')
    )
      problems.push(`advisory ${key} (${advisory.module_name}) lists no installed version`);
  }
  for (const level of GATED)
    if (seen[level] !== counts[level])
      problems.push(
        `the answer lists ${seen[level]} ${level} advisory-version pairs but counts ${counts[level]}: something filtered them`,
      );
  return problems;
}

/** One row per gated advisory and installed version (the first path pnpm met, for reading only). */
export function findingsOf(report) {
  const rows = [];
  for (const advisory of Object.values(report.advisories)) {
    if (!GATED.includes(advisory.severity)) continue;
    const versions = new Map();
    for (const finding of advisory.findings)
      if (!versions.has(finding.version)) versions.set(finding.version, finding.paths?.[0]);
    for (const [version, path] of versions)
      rows.push({
        id: advisory.github_advisory_id,
        package: advisory.module_name,
        severity: advisory.severity,
        title: advisory.title,
        url: advisory.url,
        version,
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
        entry.versions.includes(row.version),
    );
    const live = matching.find((entry) => entry.expires >= today);
    if (live !== undefined) {
      used.add(live);
      accepted.push({ ...row, expires: live.expires, review: live.review });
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

/** `pnpm audit --prod --json --audit-level low`, parsed; null with the reason when it is not JSON. */
export function runAudit(spawn = spawnSync) {
  const options = { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
  // On Windows pnpm is a .cmd shim, which only a shell starts; the command is
  // a fixed string, so there is nothing to escape.
  const result =
    process.platform === 'win32'
      ? spawn(`pnpm ${AUDIT_ARGS.join(' ')}`, { ...options, shell: true })
      : spawn('pnpm', AUDIT_ARGS, options);
  return parseAudit(result.stdout ?? '', `${result.stderr ?? ''}${result.error?.message ?? ''}`);
}

export function parseAudit(stdout, stderr = '') {
  try {
    const report = JSON.parse(stdout);
    if (isObject(report) && 'advisories' in report && 'metadata' in report) return { report };
  } catch {
    // Not JSON: said below with what pnpm printed.
  }
  const said = `${stdout}\n${stderr}`.trim().split('\n').slice(0, 8).join('\n');
  return { report: null, reason: said === '' ? 'pnpm printed nothing' : said };
}

function line(row) {
  return `${row.severity} ${row.package}@${row.version} ${row.id} "${row.title}"\n    first path pnpm printed: ${row.path ?? '(none)'}\n    ${row.url}`;
}

function readIfThere(file) {
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

function notChecked(why) {
  console.error('dependency-audit: NOT CHECKED.');
  for (const reason of why) console.error(`  ${reason}`);
  return 2;
}

export function main(argv = process.argv.slice(2), today = new Date().toISOString().slice(0, 10)) {
  let audit;
  if (argv[0] === '--report' && argv[1] !== undefined && argv.length === 2)
    audit = parseAudit(readFileSync(argv[1], 'utf8'));
  else if (argv.length === 0) audit = runAudit();
  else {
    console.error(
      'usage: dependency-audit.mjs [--report <pnpm audit --prod --json --audit-level low output>]',
    );
    return 2;
  }

  const settings = settingsProblems({
    packageJson: readIfThere(join(ROOT, 'package.json')),
    workspaceYaml: readIfThere(join(ROOT, 'pnpm-workspace.yaml')),
    npmrc: readIfThere(join(ROOT, '.npmrc')),
  });
  if (settings.length > 0) return notChecked(settings);
  const scope = scopeProblems((path) => readFileSync(join(ROOT, path), 'utf8'));
  if (scope.length > 0) return notChecked(scope);
  if (audit.report === null)
    return notChecked([
      `\`pnpm ${AUDIT_ARGS.join(' ')}\` gave no audit (is the registry reachable?):`,
      audit.reason,
    ]);
  const shape = shapeProblems(audit.report);
  if (shape.length > 0) return notChecked(shape);

  const allowlist = readAllowlist(readFileSync(ALLOWLIST, 'utf8'), today);
  const rows = findingsOf(audit.report);
  const { blocking, accepted, unused } = judge(rows, allowlist.entries, today);
  const counts = audit.report.metadata.vulnerabilities;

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
    console.log(
      `accepted until ${row.expires} (.github/audit-allowlist.json, reviewed in ${row.review}): ${line(row)}`,
    );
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
      'Update the dependency (pnpm update, or an override in pnpm-workspace.yaml) so the patched version is used. ' +
        'Only an advisory that cannot be reached by any path goes to .github/audit-allowlist.json, ' +
        'by GHSA id, package and exact versions, with the reason, an expiry and the security finding that reviewed it.',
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
