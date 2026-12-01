/**
 * Tests of the dependency audit gate (T-1999, D-477), plain `node --test`
 * with no dependency, run by CI's "Dependency audit" step before the audit.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOWLIST, findingsOf, judge, parseAudit, readAllowlist } from './dependency-audit.mjs';

const SCRIPT = fileURLToPath(new URL('./dependency-audit.mjs', import.meta.url));

/** A `pnpm audit --prod --json` answer with the given advisories. */
function report(...advisories) {
  return {
    actions: [],
    advisories: Object.fromEntries(advisories.map((a, i) => [String(1000 + i), a])),
    muted: [],
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: 1, high: 1, critical: 1 },
      dependencies: 520,
    },
  };
}

function advisory(id, module_name, severity, paths, version = '1.0.0') {
  return {
    github_advisory_id: id,
    module_name,
    severity,
    title: `${module_name} is broken`,
    url: `https://github.com/advisories/${id}`,
    findings: [{ version, paths }],
  };
}

const CRITICAL = advisory('GHSA-ghv9-86vm-4v8m', 'cross-spawn', 'critical', [
  'packages__config>eslint-config-prettier>eslint>cross-spawn',
]);
const HIGH = advisory('GHSA-68fv-2mgg-jv7q', 'source-map-js', 'high', [
  'apps__web>next>postcss>source-map-js',
  'apps__api>some-runtime>source-map-js',
]);
const MODERATE = advisory('GHSA-aaaa-bbbb-cccc', 'nodemailer', 'moderate', [
  'apps__api>nodemailer',
]);

function entry(overrides = {}) {
  return {
    id: 'GHSA-ghv9-86vm-4v8m',
    package: 'cross-spawn',
    paths: ['packages__config>'],
    reason: 'only inside ESLint, lint tooling that no service ever starts',
    added: '2026-12-01',
    expires: '2026-12-31',
    ...overrides,
  };
}

test('only high and critical advisories are gated, one row per dependency path', () => {
  const rows = findingsOf(report(CRITICAL, HIGH, MODERATE));

  assert.deepEqual(
    rows.map((r) => [r.severity, r.package, r.path]),
    [
      ['critical', 'cross-spawn', 'packages__config>eslint-config-prettier>eslint>cross-spawn'],
      ['high', 'source-map-js', 'apps__web>next>postcss>source-map-js'],
      ['high', 'source-map-js', 'apps__api>some-runtime>source-map-js'],
    ],
  );
});

test('an entry accepts its advisory on its paths only, and nothing after it expires', () => {
  const rows = findingsOf(report(CRITICAL, HIGH));
  const entries = [
    entry(),
    entry({ id: 'GHSA-68fv-2mgg-jv7q', package: 'source-map-js', paths: ['apps__web>next>'] }),
  ];

  const today = judge(rows, entries, '2026-12-01');
  assert.deepEqual(
    today.accepted.map((r) => r.path),
    [
      'packages__config>eslint-config-prettier>eslint>cross-spawn',
      'apps__web>next>postcss>source-map-js',
    ],
  );
  // The same advisory by a runtime path was never judged, so it still blocks.
  assert.deepEqual(
    today.blocking.map((r) => r.path),
    ['apps__api>some-runtime>source-map-js'],
  );

  const later = judge(rows, entries, '2027-01-01');
  assert.equal(later.accepted.length, 0);
  assert.equal(later.blocking.length, 3);
  assert.equal(later.blocking[0].lapsed, '2026-12-31');
  assert.deepEqual(later.unused, []);
});

test('an entry for another package or id accepts nothing and is reported unused', () => {
  const rows = findingsOf(report(CRITICAL));
  const { blocking, unused } = judge(
    rows,
    [entry({ package: 'cross-spawn-other' }), entry({ id: 'GHSA-xxxx-yyyy-zzzz' })],
    '2026-12-01',
  );

  assert.equal(blocking.length, 1);
  assert.equal(unused.length, 2);
});

test('a malformed entry is refused with what is wrong', () => {
  const text = JSON.stringify({
    entries: [
      entry(),
      entry({ id: 'CVE-2026-1' }),
      entry({ paths: [] }),
      entry({ reason: 'not reachable' }),
      entry({ expires: '2027-06-01' }),
      entry({ added: '2026-12-01', expires: '2026-11-01' }),
      entry({ added: '1 December' }),
    ],
  });
  const { entries, problems } = readAllowlist(text);

  assert.equal(entries.length, 1);
  assert.equal(problems.length, 6);
  assert.match(problems[0], /GHSA id/);
  assert.match(problems[1], /paths/);
  assert.match(problems[2], /40 characters/);
  assert.match(problems[3], /within 90 days/);
  assert.match(problems[4], /within 90 days/);
  assert.match(problems[5], /YYYY-MM-DD/);
  assert.match(readAllowlist('{').problems[0], /not JSON/);
  assert.match(readAllowlist('{}').problems[0], /entries/);
});

test("the repository's allow-list is well formed", () => {
  const { problems } = readAllowlist(readFileSync(ALLOWLIST, 'utf8'));
  assert.deepEqual(problems, []);
});

test('an answer that is not an audit is "not checked", never a pass', () => {
  assert.equal(parseAudit('').report, null);
  assert.match(
    parseAudit('', 'ERR_PNPM_AUDIT_BAD_RESPONSE The audit endpoint responded with 503').reason,
    /503/,
  );
  assert.equal(parseAudit('{"error":{"code":"ECONNREFUSED"}}').report, null);
  assert.notEqual(parseAudit(JSON.stringify(report())).report, null);
});

test('the command: exit 1 on a blocking advisory, 0 when clean, 2 when nothing was checked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dependency-audit-'));
  const run = (content) => {
    const file = join(dir, 'audit.json');
    writeFileSync(file, content);
    const result = spawnSync(process.execPath, [SCRIPT, '--report', file], { encoding: 'utf8' });
    return { code: result.status, out: `${result.stdout}${result.stderr}` };
  };
  try {
    const blocked = run(
      JSON.stringify(
        report(advisory('GHSA-zzzz-zzzz-zzzz', 'left-pad', 'critical', ['apps__api>left-pad'])),
      ),
    );
    assert.equal(blocked.code, 1);
    assert.match(blocked.out, /BLOCKING: critical left-pad@1\.0\.0 GHSA-zzzz-zzzz-zzzz/);

    const clean = run(JSON.stringify(report(MODERATE)));
    assert.equal(clean.code, 0);
    assert.match(clean.out, /dependency-audit: passed/);

    const unreachable = run('ERR_PNPM_FETCH getaddrinfo ENOTFOUND registry.npmjs.org');
    assert.equal(unreachable.code, 2);
    assert.match(unreachable.out, /NOT CHECKED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
