import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FINISH_STATUSES,
  REPLY_STATUSES,
  SERVER_CLI,
  finishCall,
  replyCall,
  snapshotCommand,
  takeCommandsCommand,
  takeMessagesCommand,
} from './remote.ts';
import {
  LIST_STATUSES,
  RESULT_STATUSES,
  askCommand,
  imageCommand,
  listCommand,
  resultCommand,
} from './requests.ts';

// The console publisher's forced command (T-1927, sec-2026-11-19-03; T-2033,
// readiness item 544e4a48): `deploy/fmip-console-gate` is the copy of
// `/usr/local/bin/fmip-console-gate` on the server, run here under `sh` with
// `docker` and `logger` stubbed, so what it lets through is what the CLI gets.
//
// What must pass is not listed by hand (T-2117, arc-2026-11-27-04): it is every
// line the publisher's own builders make, with every status they accept, so a
// verb or flag added to a builder fails here until the gate allows it. The
// source checks below keep that list whole: every builder that calls
// `remoteCommand` is one this spec runs, and `publish.ts` sends nothing else.

const SRC = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(SRC, '..', '..', '..');
const GATE = readFileSync(join(ROOT, 'deploy', 'fmip-console-gate'), 'utf8');
const PREFIX = `${SERVER_CLI} `;
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

/** Every line the publisher can send, by the builder that makes it. */
const CALLS: readonly (readonly [builder: string, command: string])[] = [
  ['snapshotCommand', snapshotCommand(SERVER_CLI)],
  ['takeCommandsCommand', takeCommandsCommand(SERVER_CLI)],
  ['takeMessagesCommand', takeMessagesCommand(SERVER_CLI)],
  ...FINISH_STATUSES.map(
    (s) => ['finishCall', finishCall(SERVER_CLI, ID, s, 'x').command] as const,
  ),
  ...REPLY_STATUSES.map((s) => ['replyCall', replyCall(SERVER_CLI, ID, s, 'x').command] as const),
  ['listCommand', listCommand(SERVER_CLI, null)],
  ...LIST_STATUSES.map((s) => ['listCommand', listCommand(SERVER_CLI, s)] as const),
  ...RESULT_STATUSES.map((s) => ['resultCommand', resultCommand(SERVER_CLI, ID, s)] as const),
  ['askCommand', askCommand(SERVER_CLI, ID)],
  ['imageCommand', imageCommand(SERVER_CLI, ID)],
  ['imageCommand', imageCommand(SERVER_CLI, ID, true)],
];
const BUILDERS = new Set(CALLS.map(([builder]) => builder));

/** The exported functions of a source file whose body calls `remoteCommand`. */
function buildersIn(file: string): string[] {
  const source = readFileSync(join(SRC, file), 'utf8');
  return [...source.matchAll(/^export function (\w+)\([^]*?\n\}\n/gm)]
    .filter(([body, name]) => name !== 'remoteCommand' && body.includes('remoteCommand('))
    .map(([, name]) => name as string);
}

describe('the publisher sends only lines this spec runs through the gate (T-2117)', () => {
  it('runs every builder that calls remoteCommand', () => {
    const found = [...buildersIn('remote.ts'), ...buildersIn('requests.ts')];
    expect(found.length).toBeGreaterThan(0);
    for (const name of found)
      expect(BUILDERS, `${name} is not run through the gate`).toContain(name);
  });

  it("sends nothing from publish.ts but a builder's line", () => {
    const source = readFileSync(join(SRC, 'publish.ts'), 'utf8');
    // Every `ssh(` call but the function's own definition, by its first argument.
    const sent = [...source.matchAll(/(?<!function )\bssh\(\s*([\w.]+)(\(?)/g)].map(
      ([, first, call]) => `${first}${call}`,
    );
    expect(sent.length).toBeGreaterThan(0);
    for (const first of sent) {
      if (first === 'call.command') continue; // finishCall and replyCall
      expect(BUILDERS, `ssh(${first}...) is not a builder's line`).toContain(first.slice(0, -1));
      expect(first.endsWith('(')).toBe(true);
    }
    expect(source).not.toMatch(/remoteCommand\(/);
    expect(source).not.toMatch(/\$\{CLI\}/);
  });

  it('uses the prefix the gate takes off', () => {
    expect(GATE).toContain(`PREFIX='${PREFIX}'`);
  });
});

function sandbox(): { gate: string; bin: string; dir: string; journal: string } {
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
  // The gate sends logger's own output to /dev/null, so the stub keeps the line in a file.
  writeFileSync(
    join(bin, 'logger'),
    `#!/bin/sh
shift 2; echo "$*" >> '${join(dir, 'journal')}'
`,
  );
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'logger'), 0o755);
  // The one line the spec changes: the directory the gate runs the CLI from.
  const gate = join(dir, 'gate');
  writeFileSync(gate, GATE.replace(/^cd \/opt\/fmip$/m, `cd '${work}'`));
  return { gate, bin, dir, journal: join(dir, 'journal') };
}

const posix = process.platform !== 'win32';
const box = posix ? sandbox() : { gate: '', bin: '', dir: '', journal: '' };
afterAll(() => {
  if (posix) rmSync(box.dir, { recursive: true, force: true });
});

function run(command: string): {
  status: number | null;
  out: string;
  err: string;
  journal: string;
} {
  writeFileSync(box.journal, '');
  const r = spawnSync('sh', [box.gate], {
    env: { PATH: `${box.bin}:/usr/bin:/bin`, SSH_ORIGINAL_COMMAND: command },
    encoding: 'utf8',
  });
  return {
    status: r.status,
    out: r.stdout,
    err: r.stderr,
    journal: readFileSync(box.journal, 'utf8'),
  };
}

describe.skipIf(!posix)('the console gate', () => {
  it('is the server copy: one cd line to /opt/fmip and the CLI as separate arguments', () => {
    expect(GATE.match(/^cd \/opt\/fmip$/gm)).toHaveLength(1);
    expect(GATE).toMatch(
      /exec docker compose exec -T api node dist\/cli\/agents-console\.js "\$verb" "\$@"/,
    );
    expect(GATE).toMatch(/^set -f$/m);
  });

  it.each(CALLS.map(([builder, command]) => [builder, command.slice(PREFIX.length), command]))(
    'passes %s: %s, with or without the publisher prefix',
    (_builder, words, command) => {
      expect(command.startsWith(PREFIX)).toBe(true);
      for (const sent of [command, words]) {
        const r = run(sent);
        expect(r.status).toBe(0);
        expect(r.out.trim()).toBe(
          `docker: [compose] [exec] [-T] [api] [node] [dist/cli/agents-console.js] ${words
            .split(' ')
            .map((w) => `[${w}]`)
            .join(' ')}`,
        );
        expect(r.journal).toMatch(/^allowed: /);
      }
    },
  );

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
    // T-2116: the outcome is read from standard input only, as the CLI now insists too.
    ['the old outcome flag', 'finish-command --id a --status done --outcome x'],
    ['nothing', ''],
    ['the prefix alone', PREFIX],
    ['a path', 'load-snapshot ../x'],
  ])('refuses %s with 126 and a journal line', (_what, command) => {
    const r = run(command);
    expect(r.status).toBe(126);
    expect(r.out).toBe('');
    expect(r.err).toContain('fmip-console-gate: refused');
    expect(r.journal).toMatch(/^refused: /);
  });
});
