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
import {
  ALLOWLIST,
  AUDIT_ARGS,
  findingsOf,
  judge,
  parseAudit,
  readAllowlist,
  runAudit,
  scopeProblems,
  settingsProblems,
  shapeProblems,
} from './dependency-audit.mjs';

const SCRIPT = fileURLToPath(new URL('./dependency-audit.mjs', import.meta.url));
const TODAY = '2026-12-01';

function advisory(id, module_name, severity, findings) {
  return {
    github_advisory_id: id,
    module_name,
    severity,
    title: `${module_name} is broken`,
    url: `https://github.com/advisories/${id}`,
    findings,
  };
}

/**
 * A `pnpm audit --prod --json` answer whose counts match its advisories, as
 * pnpm counts them: once per advisory and installed version.
 */
function report(...advisories) {
  const count = (level) =>
    advisories
      .filter((a) => a.severity === level)
      .reduce((sum, a) => sum + new Set(a.findings.map((f) => f.version)).size, 0);
  return {
    actions: [],
    advisories: Object.fromEntries(advisories.map((a, i) => [String(1000 + i), a])),
    muted: [],
    metadata: {
      vulnerabilities: Object.fromEntries(
        ['info', 'low', 'moderate', 'high', 'critical'].map((level) => [level, count(level)]),
      ),
      dependencies: 520,
    },
  };
}

const CROSS_SPAWN = advisory('GHSA-ghv9-86vm-4v8m', 'cross-spawn', 'critical', [
  { version: '7.0.6', paths: ['packages__config>eslint-config-prettier>eslint>cross-spawn'] },
]);
const SOURCE_MAP = advisory('GHSA-68fv-2mgg-jv7q', 'source-map-js', 'high', [
  { version: '1.2.1', paths: ['apps__web>next>postcss>source-map-js'] },
  { version: '1.0.9', paths: ['apps__api>old>source-map-js'] },
]);
const MODERATE = advisory('GHSA-aaaa-bbbb-cccc', 'nodemailer', 'moderate', [
  { version: '10.0.10', paths: ['apps__api>nodemailer'] },
]);

function entry(overrides = {}) {
  return {
    id: 'GHSA-ghv9-86vm-4v8m',
    package: 'cross-spawn',
    versions: ['7.0.6'],
    reachable: false,
    reason: 'no fix released yet; every installed copy runs only inside lint tooling',
    review: 'sec-2026-12-01-09',
    added: '2026-12-01',
    expires: '2026-12-31',
    ...overrides,
  };
}

test('the audit is asked for every level, so a configured level cannot filter it', () => {
  assert.deepEqual(AUDIT_ARGS, ['audit', '--prod', '--json', '--audit-level', 'low']);
  let called;
  runAudit((...args) => {
    called = args;
    return { stdout: JSON.stringify(report()) };
  });
  assert.match(called.flat().join(' '), /audit --prod --json --audit-level low/);
});

test('only high and critical advisories are gated, one row per installed version', () => {
  const rows = findingsOf(report(CROSS_SPAWN, SOURCE_MAP, MODERATE));

  assert.deepEqual(
    rows.map((r) => [r.severity, r.package, r.version]),
    [
      ['critical', 'cross-spawn', '7.0.6'],
      ['high', 'source-map-js', '1.2.1'],
      ['high', 'source-map-js', '1.0.9'],
    ],
  );
});

test('an entry accepts its advisory at its versions on any path, never another version, and nothing once expired', () => {
  // pnpm prints each version once, at the first path it meets: the path a
  // row shows says nothing about where else that version is installed, so it
  // plays no part in the judgement (sec-2026-12-01-02).
  const rows = findingsOf(
    report(
      advisory('GHSA-ghv9-86vm-4v8m', 'cross-spawn', 'critical', [
        {
          version: '7.0.6',
          paths: ['packages__social-video>@remotion/renderer>execa>cross-spawn'],
        },
      ]),
      SOURCE_MAP,
    ),
  );
  const entries = [
    entry(),
    entry({ id: 'GHSA-68fv-2mgg-jv7q', package: 'source-map-js', versions: ['1.2.1'] }),
  ];

  const today = judge(rows, entries, TODAY);
  assert.deepEqual(
    today.accepted.map((r) => `${r.package}@${r.version}`),
    ['cross-spawn@7.0.6', 'source-map-js@1.2.1'],
  );
  assert.deepEqual(
    today.blocking.map((r) => `${r.package}@${r.version}`),
    ['source-map-js@1.0.9'],
  );

  const later = judge(rows, entries, '2027-01-01');
  assert.equal(later.accepted.length, 0);
  assert.equal(later.blocking.length, 3);
  assert.equal(later.blocking[0].lapsed, '2026-12-31');
  assert.deepEqual(later.unused, []);
});

test('an entry for another package or id accepts nothing and is reported unused', () => {
  const rows = findingsOf(report(CROSS_SPAWN));
  const { blocking, unused } = judge(
    rows,
    [entry({ package: 'cross-spawn-other' }), entry({ id: 'GHSA-xxxx-yyyy-zzzz' })],
    TODAY,
  );

  assert.equal(blocking.length, 1);
  assert.equal(unused.length, 2);
});

test('a malformed entry is refused with what is wrong', () => {
  const cases = [
    [{ id: 'CVE-2026-1' }, /GHSA id/],
    [{ versions: [] }, /versions/],
    [{ versions: ['^7.0.0'] }, /versions/],
    [{ reachable: undefined }, /reachable/],
    [{ reachable: 'no' }, /reachable/],
    [{ reason: 'not reachable' }, /40 characters/],
    [{ review: 'the security agent' }, /review/],
    [{ expires: '2027-06-01' }, /within 90 days after `added`/],
    [{ expires: '2026-11-01' }, /within 90 days after `added`/],
    [{ added: '1 December' }, /YYYY-MM-DD/],
    // A day in the future does not stretch the 90 days (sec-2026-12-01-04).
    [{ added: '2027-06-01', expires: '2027-08-30' }, /after today/],
    [{ added: '2027-06-01', expires: '2027-08-30' }, /within 90 days of today/],
  ];
  for (const [overrides, wanted] of cases) {
    const { entries, problems } = readAllowlist(
      JSON.stringify({ entries: [entry(overrides)] }),
      TODAY,
    );
    assert.equal(entries.length, 0, JSON.stringify(overrides));
    assert.match(problems[0], wanted, JSON.stringify(overrides));
  }
  assert.deepEqual(readAllowlist(JSON.stringify({ entries: [entry()] }), TODAY).problems, []);
  assert.match(readAllowlist('{', TODAY).problems[0], /not JSON/);
  assert.match(readAllowlist('{}', TODAY).problems[0], /entries/);
});

test("the repository's allow-list is well formed", () => {
  const today = new Date().toISOString().slice(0, 10);
  const { problems } = readAllowlist(readFileSync(ALLOWLIST, 'utf8'), today);
  assert.deepEqual(problems, []);
});

test("node-pg-migrate's tree is audited: a production dependency of @fmip/db, and its advisories gated (T-2002)", () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  assert.deepEqual(
    scopeProblems((path) => readFileSync(join(root, path), 'utf8')),
    [],
  );
  const glob = advisory('GHSA-aaaa-bbbb-cccc', 'glob', 'high', [
    { version: '13.0.6', paths: ['packages__db>node-pg-migrate>glob'] },
  ]);
  const { blocking } = judge(findingsOf(report(glob)), [], TODAY);
  assert.deepEqual(
    blocking.map((r) => [r.package, r.version]),
    [['glob', '13.0.6']],
  );
});

test('a runtime tool moved back to devDependencies stops the check as "not checked"', () => {
  const manifest = JSON.stringify({ devDependencies: { 'node-pg-migrate': '^9.0.0' } });
  const problems = scopeProblems(() => manifest);
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /node-pg-migrate is not in packages\/db\/package\.json's `dependencies`/,
  );
  assert.match(scopeProblems(() => 'not json')[0], /could not be read/);
});

test('a setting that filters advisories before they are printed stops the check', () => {
  assert.deepEqual(
    settingsProblems({ packageJson: '{"name":"fmip"}', workspaceYaml: 'packages:\n  - apps/*\n' }),
    [],
  );
  assert.deepEqual(
    settingsProblems({
      workspaceYaml: "packages:\n  - 'apps/*'\noverrides:\n  cross-spawn: 7.1.2\n",
      npmrc: 'link-workspace-packages=true\n',
    }),
    [],
  );
  for (const files of [
    { packageJson: '{"pnpm":{"auditConfig":{"ignoreGhsas":["GHSA-ghv9-86vm-4v8m"]}}}' },
    { workspaceYaml: 'auditConfig:\n  ignoreCves:\n    - CVE-2026-1\n' },
    { workspaceYaml: 'auditLevel: critical\n' },
    { npmrc: 'audit-level=critical\n' },
  ])
    assert.equal(settingsProblems(files).length, 1, JSON.stringify(files));
});

test('an answer whose shape is not known, or whose list does not add up to its counts, is refused', () => {
  assert.deepEqual(shapeProblems(report(CROSS_SPAWN, SOURCE_MAP, MODERATE)), []);

  // pnpm drops advisories under a configured level or an ignore but keeps
  // the counts (sec-2026-12-01-03).
  const filtered = report(CROSS_SPAWN);
  filtered.metadata.vulnerabilities.high = 5;
  assert.match(
    shapeProblems(filtered).join('\n'),
    /lists 0 high advisory-version pairs but counts 5/,
  );

  assert.match(
    shapeProblems({ advisories: null, metadata: { vulnerabilities: { high: 0, critical: 0 } } })[0],
    /advisories/,
  );
  assert.match(shapeProblems({ advisories: {}, metadata: {} })[0], /metadata/);
  assert.match(shapeProblems([])[0], /object/);
  assert.match(
    shapeProblems(report(advisory('GHSA-ghv9-86vm-4v8m', 'cross-spawn', 'critical', [])))[0],
    /no installed version/,
  );
  assert.match(
    shapeProblems(report(advisory('GHSA-ghv9-86vm-4v8m', 'cross-spawn', 'severe', [])))[0],
    /severity/,
  );
  assert.match(
    shapeProblems(report(advisory('1250823', 'cross-spawn', 'critical', CROSS_SPAWN.findings)))[0],
    /GHSA/,
  );
});

test('an answer that is not JSON is "not checked", never a pass', () => {
  assert.equal(parseAudit('').report, null);
  assert.match(
    parseAudit('', 'ERR_PNPM_AUDIT_BAD_RESPONSE The audit endpoint responded with 503').reason,
    /503/,
  );
  assert.equal(parseAudit('{"error":{"code":"ECONNREFUSED"}}').report, null);
  assert.notEqual(parseAudit(JSON.stringify(report())).report, null);
});

/**
 * The answer of 2026-12-02 (main's Verify, run 46734014529), trimmed to the
 * fields the script reads: one advisory found at two installed versions, which
 * pnpm's `metadata` counts as two.
 */
const WS_2026_12_02 = {
  actions: [],
  advisories: {
    1251030: {
      github_advisory_id: 'GHSA-37g9-w4hg-h9qr',
      module_name: 'ws',
      severity: 'high',
      title: 'ws: Memory exhaustion DoS via unbounded automatic pong responses',
      url: 'https://github.com/advisories/GHSA-37g9-w4hg-h9qr',
      vulnerable_versions: '>=8.0.0 <8.23.0',
      findings: [
        { version: '8.21.3', paths: ['apps__api>ws'] },
        { version: '8.21.0', paths: ['packages__social-video>@remotion/renderer>ws'] },
      ],
    },
  },
  muted: [],
  metadata: {
    vulnerabilities: { info: 0, low: 0, moderate: 0, high: 2, critical: 0 },
    dependencies: 539,
  },
};

test('one advisory at two installed versions counts two, as pnpm counts it, and blocks at both', () => {
  assert.deepEqual(shapeProblems(WS_2026_12_02), []);
  const dir = mkdtempSync(join(tmpdir(), 'dependency-audit-ws-'));
  try {
    const file = join(dir, 'audit.json');
    writeFileSync(file, JSON.stringify(WS_2026_12_02));
    const result = spawnSync(process.execPath, [SCRIPT, '--report', file], { encoding: 'utf8' });
    const out = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, out);
    assert.doesNotMatch(out, /NOT CHECKED/);
    assert.match(out, /BLOCKING: high ws@8\.21\.3 GHSA-37g9-w4hg-h9qr/);
    assert.match(out, /BLOCKING: high ws@8\.21\.0 GHSA-37g9-w4hg-h9qr/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // A version pnpm counted but the list dropped is still "not checked".
  const dropped = structuredClone(WS_2026_12_02);
  dropped.advisories[1251030].findings.pop();
  assert.match(
    shapeProblems(dropped).join('\n'),
    /lists 1 high advisory-version pairs but counts 2/,
  );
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
        report(
          advisory('GHSA-zzzz-zzzz-zzzz', 'left-pad', 'critical', [
            { version: '1.0.0', paths: ['apps__api>left-pad'] },
          ]),
        ),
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

    const filtered = report(MODERATE);
    filtered.metadata.vulnerabilities.critical = 1;
    const hidden = run(JSON.stringify(filtered));
    assert.equal(hidden.code, 2);
    assert.match(hidden.out, /NOT CHECKED[\s\S]*counts 1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
