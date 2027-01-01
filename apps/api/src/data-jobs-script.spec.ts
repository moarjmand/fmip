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
  *PRACTICE_PASSWORD*) printf 'ROLE %s\\n' "$(tr '\\n' ' ')" >> "$STUB_LOG"; exit "\${STUB_ROLE_CODE:-0}" ;;
  *fmip_model.practice*)
    printf 'AS %s\\n' "$(printf '%s' "$DATABASE_URL" | sed 's/:[0-9a-f]\\{64\\}@/:SECRET@/')" >> "$STUB_LOG"
    given="$(cat)"; [ -z "$given" ] || printf 'GIVEN %s\\n' "$given" >> "$STUB_LOG"
    sleep "\${STUB_PRACTICE_SECONDS:-0}"
    printf '%s\\n' "$STUB_PRACTICE_OUT"; exit "\${STUB_PRACTICE_CODE:-0}" ;;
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
/**
 * `script` is the one started, with `input` on its standard input. `first` is
 * a line of bash before the job's own, in the same shell. `stopAt`
 * is a log line on which the job is stopped as systemd stops one: SIGTERM, to
 * all of its processes at once.
 */
function run(
  args: string[],
  env: Record<string, string>,
  {
    first = '',
    stopAt,
    script: started = 'data-job.sh',
    input,
  }: { first?: string; stopAt?: string; script?: string; input?: string } = {},
): Run {
  n += 1;
  const dir = join(base, `t${String(n)}`);
  for (const sub of ['scripts/data-jobs', 'scripts/backup', 'deploy', 'bin']) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  for (const file of [
    'scripts/data-jobs/data-job.sh',
    'scripts/data-jobs/practice.sh',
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
  const job = `bash "${posix(join(dir, 'scripts/data-jobs', started))}" ${args.join(' ')}`;
  const script = [
    `export PATH="$(cd "${posix(join(dir, 'bin'))}" && pwd):$PATH"`,
    `export STUB_LOG="${posix(log)}"`,
    `export DATA_JOBS_LOCK="${posix(join(dir, 'jobs.lock'))}"`,
    `export DATA_JOBS_ROLLOUT_LOCK="${posix(join(dir, 'rollout.lock'))}"`,
    `export PRACTICE_LOCK="${posix(join(dir, 'practice.lock'))}"`,
    first,
    ...(stopAt === undefined
      ? [job]
      : [
          `setsid ${job} & pid=$!`,
          `until grep -qs '^${stopAt}' "$STUB_LOG"; do sleep 0.1; done`,
          'pkill -TERM -s "$pid"; wait "$pid"',
        ]),
  ].join('\n');
  const r = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    input,
    env: { ...process.env, ...env },
    // A run that waits for what never comes fails its test, and does not hold the suite.
    timeout: 60_000,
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

describe('data-job.sh practice (T-2506, D-665)', { timeout: 60_000 }, () => {
  const line = 'edition 1: 57 matches written, 3 there already, 0 begun or moved';

  it('runs the command as its own role, apart from the model service, and records what it wrote', () => {
    const r = run(['practice'], {
      STUB_PRACTICE_OUT: `${line}\n2 matches wait for the last result of one of their clubs`,
    });
    expect(r.status).toBe(0);
    const ran = r.log.find((l) => l.includes('fmip_model.practice'));
    expect(ran).toContain('run --rm --no-deps -T --name fmip-practice-job -e DATABASE_URL model');
    expect(ran).toMatch(/python -m fmip_model\.practice coming$/);
    expect(r.log).toContain('AS postgresql://fmip_practice:SECRET@postgres:5432/fmip');
    expect(r.record).toMatchObject({
      kind: 'practice',
      ok: 'true',
      detail: `${line}; 2 matches wait for the last result of one of their clubs`,
    });
  });

  it('gives the role a password for the run, by name alone, and takes it away at the end', () => {
    const r = run(['practice'], { STUB_PRACTICE_OUT: line });
    const roles = r.log.filter((l) => l.startsWith('ROLE '));
    expect(roles).toHaveLength(2);
    expect(roles[0]).toContain("interval '45 minutes'");
    expect(roles[1]).toBe('ROLE ALTER ROLE fmip_practice NOLOGIN PASSWORD NULL; ');
    expect(r.log.join('\n') + r.stdout + r.stderr).not.toMatch(/[0-9a-f]{64}/);
    // Its container is taken away before, when a kill left one, and after.
    expect(r.log.filter((l) => l === 'rm -f fmip-practice-job')).toHaveLength(2);
  });

  it('records a failure in known words only: an error may name the database’s address', () => {
    const r = run(['practice'], {
      STUB_PRACTICE_CODE: '1',
      STUB_PRACTICE_OUT: [
        'edition 2 is left out: a secret of 172.18.0.5',
        line,
        'edition 3: not written (53300)',
        'connection to server at "172.18.0.5", port 5432 failed: password authentication failed',
      ].join('\n'),
    });
    expect(r.status).toBe(1);
    expect(r.record).toMatchObject({
      ok: 'false',
      detail: `practice.sh coming exited 1 (journalctl -u fmip-practice.service); edition 2 is left out; ${line}; edition 3: not written (53300)`,
    });
    expect(r.log.filter((l) => l.startsWith('ROLE '))).toHaveLength(2);
  });

  it('fails, recorded, and runs nothing when the role is not there', () => {
    const r = run(['practice'], { STUB_ROLE_CODE: '3', STUB_PRACTICE_OUT: line });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('bash deploy/app-role.sh makes it');
    expect(r.log.some((l) => l.includes('fmip_model.practice'))).toBe(false);
    expect(r.record).toMatchObject({ kind: 'practice', ok: 'false' });
  });

  // A developer's Windows machine has no flock; the server and the checks do.
  const locks = spawnSync('bash', ['-c', 'command -v flock']).status === 0;
  it.runIf(locks)('leaves a run by hand alone: its container and its password are its own', () => {
    const r = run(
      ['practice'],
      { PRACTICE_LOCK_WAIT: '1', STUB_PRACTICE_OUT: line },
      { first: 'exec 7>> "$PRACTICE_LOCK"; flock 7' },
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('another run of the practice command is still going');
    expect(r.log.filter((l) => l.startsWith('ROLE ') || l.startsWith('rm '))).toEqual([]);
    expect(r.record).toMatchObject({ kind: 'practice', ok: 'false' });
  });

  it.runIf(locks)('records a run that was stopped, and leaves nothing of it', () => {
    const r = run(
      ['practice'],
      { STUB_PRACTICE_SECONDS: '30', STUB_PRACTICE_OUT: line },
      { stopAt: 'AS ' },
    );
    expect(r.status).toBe(143);
    expect(r.record).toMatchObject({
      kind: 'practice',
      ok: 'false',
      detail: expect.stringContaining('stopped with exit 143 before it finished'),
    });
    expect(r.log.filter((l) => l.startsWith('ROLE ')).at(-1)).toContain('NOLOGIN PASSWORD NULL');
    expect(r.log.filter((l) => l === 'rm -f fmip-practice-job')).toHaveLength(2);
  });

  it('hands the walk of the site’s method to the run that asks for it, and to no other (D-667)', () => {
    const edition = ['edition', '--by', 'me', '--reason', 'why'];
    const options = { script: 'practice.sh', input: 'version,id,day,home,draw,away' };
    const asked = run([...edition, '--site-line', '-'], {}, options);
    expect(asked.status).toBe(0);
    expect(asked.log).toContain('GIVEN version,id,day,home,draw,away');
    expect(asked.log.filter((l) => l.startsWith('ROLE ')).at(-1)).toContain('NOLOGIN PASSWORD');
    const plain = run(edition, {}, options);
    expect(plain.status).toBe(0);
    expect(plain.log.some((l) => l.startsWith('GIVEN '))).toBe(false);
  });

  it('a dry run starts nothing', () => {
    const r = run(['practice', '--dry-run'], {});
    expect(r.status).toBe(0);
    expect(r.log).toEqual([]);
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
