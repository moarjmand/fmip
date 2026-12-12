import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * deploy/env-file.sh (T-2110): every server script reads the compose
 * project's .env as Docker Compose does -- each line taken literally -- and
 * never runs it as shell code. On 2026-12-12 an unquoted
 * `DELIVERY_EMAIL_FROM=Stadiomind <...>` stopped rollout with a bash syntax
 * error while Compose read the same file fine. Run with the real bash.
 */
const ROOT = join(__dirname, '..', '..', '..');
const LOADER = join(ROOT, 'deploy', 'env-file.sh');
const dir = mkdtempSync(join(tmpdir(), 'env-file-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function load(text: string, names: string[]): Record<string, string | null> {
  const file = join(dir, `env-${String(Math.random()).slice(2)}`);
  writeFileSync(file, text);
  const script = [
    'set -euo pipefail',
    `. "${LOADER.replace(/\\/g, '/')}"`,
    `load_env_file "${file.replace(/\\/g, '/')}"`,
    ...names.map((n) => `if [ -n "\${${n}+x}" ]; then printf '%s=[%s]\\n' ${n} "$${n}"; fi`),
  ].join('\n');
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
  const out: Record<string, string | null> = Object.fromEntries(names.map((n) => [n, null]));
  for (const line of r.stdout.split('\n')) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=\[(.*)\]$/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

describe('load_env_file reads .env as Compose does (T-2110)', () => {
  it('takes a value with < and > literally, which sourcing the file could not', () => {
    expect(
      load('DELIVERY_EMAIL_FROM=Stadiomind <site@example.test>\nNEXT=1\n', [
        'DELIVERY_EMAIL_FROM',
        'NEXT',
      ]),
    ).toEqual({ DELIVERY_EMAIL_FROM: 'Stadiomind <site@example.test>', NEXT: '1' });
  });

  it('strips quotes, comments and carriage returns, and expands nothing', () => {
    const text = [
      '# a comment',
      '',
      'COMPOSE_FILE=deploy/docker-compose.prod.yml\r',
      'QUOTED="Stadiomind <site@example.test>"   # who sends',
      "SINGLE='a b  c'",
      'TRAILING=value   # note',
      'HASH=abc#def',
      'DOLLAR=pa$$word${HOME}',
      'export EXPORTED=yes',
      'EMPTY=',
      'not a line at all',
      '1BAD=no',
    ].join('\n');
    expect(
      load(text, [
        'COMPOSE_FILE',
        'QUOTED',
        'SINGLE',
        'TRAILING',
        'HASH',
        'DOLLAR',
        'EXPORTED',
        'EMPTY',
      ]),
    ).toEqual({
      COMPOSE_FILE: 'deploy/docker-compose.prod.yml',
      QUOTED: 'Stadiomind <site@example.test>',
      SINGLE: 'a b  c',
      TRAILING: 'value',
      HASH: 'abc#def',
      DOLLAR: 'pa$$word${HOME}',
      EXPORTED: 'yes',
      EMPTY: '',
    });
  });

  it('exports what it reads, so a child process sees it', () => {
    const file = join(dir, 'child');
    writeFileSync(file, 'CHILD_SEES=it\n');
    const r = spawnSync(
      'bash',
      [
        '-c',
        `. "${LOADER.replace(/\\/g, '/')}"; load_env_file "${file.replace(/\\/g, '/')}"; bash -c 'printf %s "$CHILD_SEES"'`,
      ],
      { encoding: 'utf8' },
    );
    expect(r.stdout).toBe('it');
  });

  it('is what every server script that reads .env uses, never a sourced .env', () => {
    for (const script of [
      'deploy/rollout.sh',
      'deploy/check-setup.sh',
      'deploy/verify-rollout.sh',
      'scripts/backup/backup.sh',
      'scripts/backup/pitr.sh',
      'scripts/backup/restore-drill.sh',
    ]) {
      const text = readFileSync(join(ROOT, script), 'utf8');
      expect(text, script).toContain('load_env_file ./.env');
      expect(text, script).not.toMatch(/\.\s+<\(tr -d '\\r' < \.\/\.env\)/);
    }
  });
});
