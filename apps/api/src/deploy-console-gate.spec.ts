import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The console publisher's forced command (T-1927, sec-2026-11-19-03; T-2033,
// readiness item 544e4a48): `deploy/fmip-console-gate` is the copy of
// `/usr/local/bin/fmip-console-gate` on the server, run here under `sh` with
// `docker` and `logger` stubbed, so what it lets through is what the CLI gets.

const ROOT = join(__dirname, '..', '..', '..');
const GATE = readFileSync(join(ROOT, 'deploy', 'fmip-console-gate'), 'utf8');
const PREFIX = 'cd /opt/fmip && docker compose exec -T api node dist/cli/agents-console.js ';

function sandbox(): { gate: string; bin: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'fmip-gate-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const work = join(dir, 'opt-fmip');
  mkdirSync(work);
  // The stubs: docker prints what it was given, logger prints the gate's journal line.
  writeFileSync(
    join(bin, 'docker'),
    '#!/bin/sh\nprintf "docker:"; for a in "$@"; do printf " [%s]" "$a"; done; echo\n',
  );
  writeFileSync(join(bin, 'logger'), '#!/bin/sh\nshift 2; echo "journal: $*" >&2\n');
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'logger'), 0o755);
  // The one line the spec changes: the directory the gate runs the CLI from.
  const gate = join(dir, 'gate');
  writeFileSync(gate, GATE.replace(/^cd \/opt\/fmip$/m, `cd '${work}'`));
  return { gate, bin, dir };
}

const box = sandbox();

function run(command: string): { status: number | null; out: string; err: string } {
  const r = spawnSync('sh', [box.gate], {
    env: { PATH: `${box.bin}:/usr/bin:/bin`, SSH_ORIGINAL_COMMAND: command },
    encoding: 'utf8',
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const posix = process.platform !== 'win32';

describe.skipIf(!posix)('the console gate', () => {
  it('is the server copy: one cd line to /opt/fmip and the CLI as separate arguments', () => {
    expect(GATE.match(/^cd \/opt\/fmip$/gm)).toHaveLength(1);
    expect(GATE).toMatch(
      /exec docker compose exec -T api node dist\/cli\/agents-console\.js "\$verb" "\$@"/,
    );
    expect(GATE).toMatch(/^set -f$/m);
  });

  it.each([
    'load-snapshot',
    'take-commands',
    'take-messages',
    'finish-command --id abc-123 --status done',
    'post-reply --id abc',
    'list-requests',
    'request-result --id r1',
    'request-ask --id r1',
    'request-image --id r1 --thumb',
  ])('passes %s, with or without the publisher prefix', (command) => {
    for (const sent of [command, PREFIX + command]) {
      const r = run(sent);
      expect(r.status).toBe(0);
      const words = command.split(' ');
      expect(r.out.trim()).toBe(
        `docker: [compose] [exec] [-T] [api] [node] [dist/cli/agents-console.js] ${words.map((w) => `[${w}]`).join(' ')}`,
      );
    }
  });

  it('passes --with only as `take-commands --with triage` (T-1907)', () => {
    expect(run('take-commands --with triage').status).toBe(0);
    expect(run(PREFIX + 'take-commands --with triage').out).toContain('[--with] [triage]');
    expect(run('take-commands --with other').status).toBe(126);
    expect(run('take-commands --with triage --id x').status).toBe(126);
    expect(run('take-messages --with triage').status).toBe(126);
    expect(run('take-commands --with').status).toBe(126);
  });

  it.each([
    ['a command that is not a verb', 'id'],
    ['a shell separator', 'load-snapshot; id'],
    ['a quoted string', "post-reply --message 'hi'"],
    ['a substitution', 'post-reply $(id)'],
    ['a glob', 'load-snapshot *'],
    ['a tenth verb', 'invite'],
    ['an unknown flag', 'take-messages --all'],
    ['too many words', 'finish-command --id a --status b c d'],
    ['nothing', ''],
    ['the prefix alone', PREFIX],
    ['a path', 'load-snapshot ../x'],
  ])('refuses %s with 126 and a journal line', (_what, command) => {
    const r = run(command);
    expect(r.status).toBe(126);
    expect(r.out).toBe('');
    expect(r.err).toContain('journal: refused:');
  });
});
