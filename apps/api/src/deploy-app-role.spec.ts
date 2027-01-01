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
 * deploy/app-role.sh (T-2270, D-563), run with the real bash against a stub
 * `docker` that logs its arguments and the SQL it is given. That the grants are
 * enough is shown by the API's own specs run as the role; that they are not too
 * many, by `app-role-check.sql` on the server.
 */
const ROOT = join(__dirname, '..', '..', '..');
const read = (...path: string[]): string => readFileSync(join(ROOT, ...path), 'utf8');
const base = mkdtempSync(join(tmpdir(), 'app-role-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const STUB = `#!/usr/bin/env bash
sql=$(cat)
printf '%s | %s\\n' "$*" "$(printf '%s' "$sql" | head -n 1)" >> "$STUB_LOG"
printf 'ENV %s %s\\n' "$APP_DB_USER" "$APP_DB_PASSWORD" >> "$STUB_LOG"
case "$*" in *' -U "$APP_DB_USER"'*) exit "\${STUB_CHECK:-0}" ;; esac
exit "\${STUB_CODE:-0}"
`;

let n = 0;
function run(env: string, args = '', stubCode = '0', stubCheck = '0') {
  n += 1;
  const dir = join(base, `t${String(n)}`);
  for (const sub of ['deploy', 'bin']) mkdirSync(join(dir, sub), { recursive: true });
  for (const f of [
    'app-role.sh',
    'app-role.sql',
    'app-role-check.sql',
    'practice-role.sql',
    'env-file.sh',
  ])
    copyFileSync(join(ROOT, 'deploy', f), join(dir, 'deploy', f));
  writeFileSync(join(dir, '.env'), `POSTGRES_USER=fmip\nPOSTGRES_DB=fmip\n${env}`);
  writeFileSync(join(dir, 'bin', 'docker'), STUB);
  chmodSync(join(dir, 'bin', 'docker'), 0o755);
  const posix = (p: string) => p.replace(/\\/g, '/');
  const log = join(dir, 'docker.log');
  const result = spawnSync(
    'bash',
    [
      '-c',
      [
        `export PATH="$(cd "${posix(join(dir, 'bin'))}" && pwd):$PATH"`,
        `export STUB_LOG="${posix(log)}" STUB_CODE=${stubCode} STUB_CHECK=${stubCheck}`,
        `bash "${posix(join(dir, 'deploy/app-role.sh'))}" ${args}`,
      ].join('\n'),
    ],
    { encoding: 'utf8', env: { ...process.env, APP_DB_USER: '', APP_DB_PASSWORD: '' } },
  );
  return {
    status: result.status,
    out: result.stdout + result.stderr,
    env: readFileSync(join(dir, '.env'), 'utf8'),
    leftover: existsSync(join(dir, '.env.app-role')),
    log: existsSync(log) ? readFileSync(log, 'utf8') : '',
  };
}

describe('deploy/app-role.sh (T-2270)', { timeout: 60_000 }, () => {
  it('makes a password, sets the role, then writes both names to .env, printing no secret', () => {
    const r = run('SESSION_SECRET=kept\n');
    expect(r.status).toBe(0);
    const password = /^APP_DB_PASSWORD=([0-9a-f]{64})$/m.exec(r.env)?.[1];
    expect(password).toBeDefined();
    expect(r.env).toMatch(/^APP_DB_USER=fmip_app$/m);
    expect(r.env).toMatch(/^SESSION_SECRET=kept$/m);
    expect(r.leftover).toBe(false);
    expect(r.out).not.toContain(password);
    // Handed over by name in the environment, never on a command line.
    expect(r.log).toContain(`ENV fmip_app ${password ?? ''}`);
    expect(r.log.split('\n').filter((l) => !l.startsWith('ENV'))).not.toContainEqual(
      expect.stringContaining(password ?? 'none'),
    );
  });

  it('leaves .env as it was when the role could not be made', () => {
    const r = run('', '', '3');
    expect(r.status).not.toBe(0);
    expect(r.env).not.toContain('APP_DB_');
  });

  it('leaves .env as it was when the role did not pass its check', () => {
    const r = run('', '', '0', '3');
    expect(r.status).not.toBe(0);
    expect(r.log).toContain('-U fmip -d fmip');
    expect(r.env).not.toContain('APP_DB_');
    expect(r.leftover).toBe(false);
  });

  it('renews the grants of a role already named, keeping its password', () => {
    const r = run('APP_DB_USER=fmip_app\nAPP_DB_PASSWORD=abc123\n');
    expect(r.status).toBe(0);
    expect(r.log).toContain('ENV fmip_app abc123');
    expect(r.env.match(/APP_DB_PASSWORD=/g)).toHaveLength(1);
  });

  it.each([
    ['only one of the two names', 'APP_DB_USER=fmip_app\n', '', 'go together'],
    ['the owner as the role', 'APP_DB_USER=fmip\nAPP_DB_PASSWORD=abc\n', '', 'owner itself'],
    ['a name a URL would break on', 'APP_DB_USER=a@b\nAPP_DB_PASSWORD=abc\n', '', 'plain'],
    ['a password a URL would break on', 'APP_DB_USER=a\nAPP_DB_PASSWORD=a/b\n', '', 'letters'],
    ['a check with no role set up', '', '--check', 'not set up'],
  ])('refuses %s', (_name, env, args, says) => {
    const r = run(env, args);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(says);
    expect(r.log).toBe('');
  });
});

describe('the practice command (T-2506, D-665)', { timeout: 60_000 }, () => {
  it('has its role set with the API’s, and never a password here', () => {
    const r = run('');
    expect(r.status).toBe(0);
    const calls = r.log.split('\n').filter((line) => line.includes('ON_ERROR_STOP=1 -U fmip'));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("-- The practice command's own database role");
    expect(read('deploy', 'practice-role.sql')).toContain('NOLOGIN');
    expect(read('deploy', 'practice-role.sql')).not.toMatch(/PASSWORD (?!NULL)/);
  });

  it('is the one writer of its three tables: the API’s role only reads them', () => {
    for (const file of ['app-role.sql', 'practice-role.sql']) {
      const sql = read('deploy', file).replace(/\s+/g, ' ');
      expect(sql).toContain(
        file === 'app-role.sql'
          ? 'REVOKE INSERT, UPDATE, DELETE ON practice_edition, practice_column, practice_coming FROM'
          : 'GRANT SELECT, INSERT ON practice_edition, practice_column, practice_coming TO',
      );
    }
  });
});

describe('who connects as what (T-2270)', () => {
  const compose = read('deploy', 'docker-compose.prod.yml');
  const urls = [...compose.matchAll(/^ {6}DATABASE_URL: (.*)$/gm)].map((m) => m[1]);

  it('gives the API its own role, and the owner to the migrations and the model', () => {
    const owner = 'postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}';
    expect(urls).toEqual([
      owner,
      owner,
      'postgresql://${APP_DB_USER:-${POSTGRES_USER}}:${APP_DB_PASSWORD:-${POSTGRES_PASSWORD}}@postgres:5432/${POSTGRES_DB}',
    ]);
  });

  it('grants rows and never structure', () => {
    const granted = read('deploy', 'app-role.sql')
      .split('\n')
      .filter((line) => !line.startsWith('--'))
      .join('\n');
    expect(granted).not.toMatch(
      /GRANT[^;]*\b(ALL PRIVILEGES|TRUNCATE|TRIGGER|REFERENCES|CREATE)\b/,
    );
    expect(granted).not.toMatch(/\bOWNER TO\b/);
  });
});
