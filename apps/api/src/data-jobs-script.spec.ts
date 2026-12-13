import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * scripts/data-jobs/data-job.sh (T-2123, D-517): the data jobs that ran only
 * from the maintainer's PC, now on the server from systemd timers. Run with the
 * real bash against a stub `docker` that answers the database's questions and
 * the catalogue tool's runs, and logs what it was asked: which catalogue verbs
 * ran, and the row each run recorded in `backup_run` for the watchdog.
 */
const ROOT = join(__dirname, '..', '..', '..');
const base = mkdtempSync(join(tmpdir(), 'data-jobs-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_LOG"
case "$*" in
  *catalog.mjs*--adopt-people*) printf '%s\\n' "\${STUB_PEOPLE_OUT:-12 people adopted.}"; exit "\${STUB_PEOPLE_CODE:-0}" ;;
  *catalog.mjs*--adopt-venues*) printf '%s\\n' "\${STUB_VENUES_OUT:-2 venues adopted.}"; exit 0 ;;
  *catalog.mjs*--alias-training*) printf '%s\\n' "$STUB_ALIASES_OUT"; exit "\${STUB_ALIASES_CODE:-0}" ;;
  *catalog.competition_added*) printf '%s\\n' "\${STUB_BY-admin@example.test}"; exit 0 ;;
  *fixture_detail_fetch*) printf '%s\\n' "$STUB_STATE"; exit "\${STUB_STATE_CODE:-0}" ;;
  *psql*) cat > /dev/null; printf 'RECORD %s\\n' "$*" >> "$STUB_LOG"; exit 0 ;;
esac
exit 0
`;

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  log: string[];
  /** The record_run call's psql variables, when the run recorded one. */
  record: Record<string, string> | null;
}

let n = 0;
function run(args: string[], env: Record<string, string>): Run {
  n += 1;
  const dir = join(base, `t${String(n)}`);
  for (const sub of ['scripts/data-jobs', 'scripts/backup', 'deploy', 'bin']) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  for (const file of [
    'scripts/data-jobs/data-job.sh',
    'scripts/backup/lib.sh',
    'deploy/env-file.sh',
  ]) {
    copyFileSync(join(ROOT, file), join(dir, file));
  }
  writeFileSync(join(dir, '.env'), 'POSTGRES_USER=fmip\nPOSTGRES_DB=fmip\n');
  writeFileSync(join(dir, 'bin', 'docker'), STUB);
  chmodSync(join(dir, 'bin', 'docker'), 0o755);
  const log = join(dir, 'docker.log');
  const posix = (p: string) => p.replace(/\\/g, '/');
  const script = [
    `export PATH="$(cd "${posix(join(dir, 'bin'))}" && pwd):$PATH"`,
    `export STUB_LOG="${posix(log)}"`,
    `export DATA_JOBS_LOCK="${posix(join(dir, 'jobs.lock'))}"`,
    `export DATA_JOBS_ROLLOUT_LOCK="${posix(join(dir, 'rollout.lock'))}"`,
    `bash "${posix(join(dir, 'scripts/data-jobs/data-job.sh'))}" ${args.join(' ')}`,
  ].join('\n');
  const r = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  const lines = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  const recorded = lines.find((l) => l.startsWith('RECORD '));
  let record: Record<string, string> | null = null;
  if (recorded !== undefined) {
    record = {};
    for (const m of recorded.matchAll(/-v (\w+)=(.*?)(?= -v |$)/g)) record[m[1]!] = m[2]!;
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, log: lines, record };
}

const catalogVerbs = (r: Run) =>
  r.log
    .filter((l) => l.includes('catalog.mjs'))
    .map((l) => /catalog\.mjs --([a-z-]+)/.exec(l)?.[1]);

const DAY = 24 * 3600;
// Each case starts bash a few times; slow on a Windows host.

describe(
  'data-job.sh adoption (T-2123): the PC task rule, on the server',
  { timeout: 60_000 },
  () => {
    it('adopts people then grounds when the backlog is done, someone waits, and three days have passed', () => {
      const r = run(['adoption'], { STUB_STATE: `100|100|5|1|${String(4 * DAY)}` });
      expect(r.status).toBe(0);
      expect(catalogVerbs(r)).toEqual(['adopt-people', 'adopt-venues']);
      for (const l of r.log.filter((x) => x.includes('catalog.mjs'))) {
        expect(l).toContain('run --rm --no-deps -T migrate node scripts/catalog.mjs');
        expect(l).toContain('--by admin@example.test');
      }
      expect(r.record).toMatchObject({ kind: 'person_adoption', ok: 'true' });
      expect(r.record?.detail).toBe('people: 12 people adopted.; grounds: 2 venues adopted.');
      // The actor's address is never printed.
      expect(r.stdout + r.stderr).not.toContain('admin@example.test');
    });

    it('adopts when no API-Football person was ever adopted', () => {
      const r = run(['adoption'], { STUB_STATE: '10|12|3|0|never' });
      expect(catalogVerbs(r)).toEqual(['adopt-people', 'adopt-venues']);
    });

    it('records a skip, and runs nothing, while the detail backlog is unfinished', () => {
      const r = run(['adoption'], { STUB_STATE: `100|99|5|1|${String(4 * DAY)}` });
      expect(r.status).toBe(0);
      expect(catalogVerbs(r)).toEqual([]);
      expect(r.record).toMatchObject({ kind: 'person_adoption', ok: 'true' });
      expect(r.record?.detail).toMatch(/^skipped: the detail backlog is unfinished \(99 of 100/);
    });

    it('records a skip when nobody waits, or the last adoption is under three days old', () => {
      const none = run(['adoption'], { STUB_STATE: `100|100|0|0|${String(4 * DAY)}` });
      expect(catalogVerbs(none)).toEqual([]);
      expect(none.record?.detail).toMatch(/no API-Football person or ground is waiting/);
      const recent = run(['adoption'], { STUB_STATE: `100|100|5|0|${String(2 * DAY)}` });
      expect(catalogVerbs(recent)).toEqual([]);
      expect(recent.record?.detail).toMatch(/adopted 48 hours ago; adoption waits 72/);
    });

    it("records a failure with the tool's last line, and does not go on to the grounds", () => {
      const r = run(['adoption'], {
        STUB_STATE: `100|100|5|1|${String(4 * DAY)}`,
        STUB_PEOPLE_CODE: '1',
        STUB_PEOPLE_OUT: 'No account with the e-mail x.',
      });
      expect(r.status).toBe(1);
      expect(catalogVerbs(r)).toEqual(['adopt-people']);
      expect(r.record).toMatchObject({ ok: 'false' });
      expect(r.record?.detail).toBe('--adopt-people exited 1: No account with the e-mail x.');
    });

    it('fails, recorded, on an answer it cannot read or with no audit actor', () => {
      const odd = run(['adoption'], { STUB_STATE: 'ERROR: relation does not exist' });
      expect(odd.status).toBe(1);
      expect(odd.record?.detail).toMatch(/cannot read/);
      const nobody = run(['adoption'], { STUB_STATE: `1|1|1|0|never`, STUB_BY: '' });
      expect(nobody.status).toBe(1);
      expect(catalogVerbs(nobody)).toEqual([]);
      expect(nobody.record?.detail).toMatch(/set DATA_JOBS_BY/);
    });

    it('uses DATA_JOBS_BY when set, without asking the audit log', () => {
      const r = run(['adoption'], {
        STUB_STATE: `1|1|1|0|never`,
        DATA_JOBS_BY: 'chosen@example.test',
      });
      expect(r.log.some((l) => l.includes('catalog.competition_added'))).toBe(false);
      expect(r.log.find((l) => l.includes('--adopt-people'))).toContain('--by chosen@example.test');
    });

    it('a dry run says what it would do and neither writes nor records', () => {
      const r = run(['adoption', '--dry-run'], { STUB_STATE: `1|1|3|2|never` });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('would adopt 3 people and 2 grounds');
      expect(catalogVerbs(r)).toEqual([]);
      expect(r.record).toBeNull();
    });
  },
);

describe('data-job.sh aliases (T-2123)', { timeout: 60_000 }, () => {
  const agreeing = [
    '0 alias(es) written, 268 in the list.',
    '  E0: 160 of 160 results in the newest season agree with ours (same day, same clubs, same score).',
    '  XL: 60 of 61 results in the newest season agree with ours (same day, same clubs, same score).',
  ].join('\n');

  it('applies the aliases and names a division short of full agreement in the record', () => {
    const r = run(['aliases'], { STUB_ALIASES_OUT: agreeing });
    expect(r.status).toBe(0);
    expect(catalogVerbs(r)).toEqual(['alias-training']);
    expect(r.record).toMatchObject({ kind: 'training_aliases', ok: 'true' });
    expect(r.record?.detail).toContain('0 alias(es) written, 268 in the list.');
    expect(r.record?.detail).toContain('Short of full agreement: XL 60 of 61');
  });

  it('says every division agrees when they do', () => {
    const r = run(['aliases'], { STUB_ALIASES_OUT: agreeing.split('\n').slice(0, 2).join('\n') });
    expect(r.record?.detail).toMatch(/Every division agrees in full\.$/);
  });

  it('records a failure when the tool refuses (a name the training data does not hold)', () => {
    const r = run(['aliases'], {
      STUB_ALIASES_OUT: `${agreeing}\n1 name(s) the training data does not hold -- load it first, or fix the list: G1 "X"`,
      STUB_ALIASES_CODE: '1',
    });
    expect(r.status).toBe(1);
    expect(r.record).toMatchObject({ ok: 'false' });
    expect(r.record?.detail).toMatch(/^--alias-training exited 1: 1 name\(s\) the training data/);
  });
});

describe('data-job.sh: arguments', { timeout: 60_000 }, () => {
  it('refuses an unknown job or flag, touching nothing', () => {
    for (const args of [[], ['backup'], ['adoption', '--now']]) {
      const r = run(args, {});
      expect(r.status).toBe(2);
      expect(r.log).toEqual([]);
    }
  });
});
