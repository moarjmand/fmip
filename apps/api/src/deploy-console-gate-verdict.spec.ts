import { execFile, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const SCRIPT = join(__dirname, '..', '..', '..', 'deploy', 'console-gate-verdict.sh');

/**
 * The Console gate line of `deploy/check-setup.sh` (T-2117, arc-2026-11-27-04):
 * the installed gate against the repository's copy, by sha256. Sourced from the
 * file and called through bash, as check-setup.sh calls it.
 */
async function verdict(installed: string, repo: string): Promise<string[]> {
  const { stdout } = await run(
    'bash',
    ['-c', '. "$0"; console_gate_verdict "$@"', SCRIPT, installed, repo],
    {
      env: { PATH: process.env.PATH ?? '' },
    },
  );
  return stdout.replace(/\n$/, '').split('|');
}

const hasTools = spawnSync('bash', ['-c', 'command -v sha256sum']).status === 0;
const dir = mkdtempSync(join(tmpdir(), 'fmip-gate-verdict-'));
const repo = join(dir, 'repo-gate');
writeFileSync(repo, '#!/bin/sh\necho gate\n');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!hasTools)('console gate verdict', () => {
  it('says ON when the installed gate is the repository copy byte for byte', async () => {
    const installed = join(dir, 'same');
    writeFileSync(installed, '#!/bin/sh\necho gate\n');
    const [state, detail, note] = await verdict(installed, repo);
    expect(state).toBe('ON');
    expect(detail).toContain("is the repository's copy");
    expect(note).toBe('');
  });

  it('says DIFFERS with both hashes and the install line when one byte differs', async () => {
    const installed = join(dir, 'other');
    writeFileSync(installed, '#!/bin/sh\necho gate \n');
    const [state, detail, note] = await verdict(installed, repo);
    expect(state).toBe('DIFFERS');
    expect(detail).toMatch(/^installed sha256 [0-9a-f]{12}, repository [0-9a-f]{12}$/);
    expect(note).toContain('install -o root -m 755');
  });

  it('says off when no gate is installed', async () => {
    const [state, , note] = await verdict(join(dir, 'missing'), repo);
    expect(state).toBe('off');
    expect(note).toBe('');
  });

  it('says unknown when the checkout has no copy', async () => {
    const [state] = await verdict(repo, join(dir, 'no-copy'));
    expect(state).toBe('unknown');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'says unknown when the installed gate cannot be read',
    async () => {
      const installed = join(dir, 'locked');
      writeFileSync(installed, 'x');
      chmodSync(installed, 0o000);
      const [state] = await verdict(installed, repo);
      expect(state).toBe('unknown');
    },
  );
});
