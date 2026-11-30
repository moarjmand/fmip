// Runs guard.mjs on every case in guard.cases.json (T-1682) and team-guard.mjs on every case in
// team-guard.cases.json (T-1885): `node .claude/hooks/test-guard.mjs`.
// Run it from the repository root after any change to either guard; it exits 1 on a wrong verdict.
//
// A guard.cases.json row is [expected, tool, value]: value is the command (Bash) or the file
// path, or a whole tool_input object (a PowerShell call, an Edit with its text).
// A team-guard.cases.json row is { expect, agent, tool, input } with optional `cwd` and
// `scratchpad`: `agent` becomes the hook input's agent_type (null: the field is absent, as for the
// engineering session), `input` is the whole tool_input. In any string, ${REPO}, ${REPO_BASH},
// ${REPO_WIN}, ${TMP}, ${TMP_BASH}, ${TMP_WIN} and ${SCRATCH} are replaced with this machine's
// paths (the main checkout, also when this file runs from a worktree), so the cases hold anywhere.
// ${HOME_DIR} (also _BASH, _WIN) is the home folder, for the maintainer's files as the file tools name them.
// ${OPS_REAL} and ${MEMORY_REAL} (each also _BASH and _WIN) are where E:/FMIP/ops and the
// checkout's .claude/agent-memory really land: the private ops repository on a computer with the
// 2026-11-21 junctions, the folders themselves without them (T-1951). ${LINKS} (also _BASH, _WIN)
// is a folder under <temp>/claude/ this file makes for the run, holding three junctions:
// to-controls (the checkout's .claude), to-hooks (its .claude/hooks) and to-plain (a plain folder
// beside them); a case that names it is skipped where no link can be made. The budget checks
// (T-1981) generate their own large lines, and one runs the guard with TEAM_GUARD_BUDGET_MS=1.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { availableParallelism, homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const slash = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');
const gitBash = (p) => p.replace(/^([a-zA-Z]):/, (_, d) => `/${d.toLowerCase()}`);
const repo = slash(here).replace(/\/\.claude\/hooks$/, '').replace(/\/\.claude\/worktrees\/[^/]+$/, '');
const tmp = slash(tmpdir());
/** Where a folder really lands, or the path itself where it does not exist. */
const realOr = (p) => {
  try {
    return slash(realpathSync.native(p));
  } catch {
    return p;
  }
};
const PLACES = {
  REPO: repo,
  REPO_BASH: gitBash(repo),
  REPO_WIN: repo.replace(/\//g, '\\'),
  TMP: tmp,
  TMP_BASH: gitBash(tmp),
  TMP_WIN: tmp.replace(/\//g, '\\'),
  SCRATCH: 'D:/claude-scratch/session-1/scratchpad', // a string only; nothing is written there
};
const spell = (name, path) => Object.assign(PLACES, { [name]: path, [`${name}_BASH`]: gitBash(path), [`${name}_WIN`]: path.replace(/\//g, '\\') });
spell('OPS_REAL', realOr('E:/FMIP/ops'));
spell('MEMORY_REAL', realOr(`${repo}/.claude/agent-memory`));
spell('HOME_DIR', slash(homedir())); // not ${HOME}: a shell's own $HOME is for the guard to expand
spell('REPO_GLOB', `${repo.slice(0, -1)}?`); // the checkout's path with its last letter a `?` (T-1981, rev-2026-11-29-09)

// Real junctions, made here under <temp>/claude/ (a folder a team agent may write in) and taken
// away again one by one, never by a recursive delete, which would follow them.
const links = [];
let linkRoot = null;
try {
  mkdirSync(join(tmpdir(), 'claude'), { recursive: true });
  linkRoot = mkdtempSync(join(tmpdir(), 'claude', 'team-guard-links-'));
  mkdirSync(join(linkRoot, 'plain'));
  for (const [name, target] of [['to-controls', join(repo, '.claude')], ['to-hooks', join(repo, '.claude', 'hooks')], ['to-plain', join(linkRoot, 'plain')]]) {
    symlinkSync(target, join(linkRoot, name), 'junction');
    links.push(join(linkRoot, name));
  }
  spell('LINKS', slash(linkRoot));
} catch (error) {
  console.log(`SKIPPED  the junction cases: no link could be made here (${error.message})`);
}

function place(value) {
  if (typeof value === 'string') return value.replace(/\$\{([A-Z_]+)\}/g, (all, name) => PLACES[name] ?? all);
  if (Array.isArray(value)) return value.map(place);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, place(v)]));
  return value;
}

/** One run of a guard on one hook input: its verdict and what it said. */
function verdict(guard, input, env = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [join(here, guard)], { stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, ...env } });
    let said = '';
    // The settings give each hook 60 s (T-1949: a cold start from the external drive took 7 s); a
    // warm run takes about 1 s, so one that takes over 10 s here is still a wrong verdict.
    const late = setTimeout(() => child.kill(), 10000);
    child.stderr.setEncoding('utf8').on('data', (chunk) => (said += chunk));
    child.on('error', (error) => resolve({ got: `did not start (${error.message})`, said }));
    child.on('close', (code) => {
      clearTimeout(late);
      resolve({ got: code === 2 ? 'block' : code === 0 ? 'pass' : code === null ? 'no answer in 10 s' : `exit ${code}`, said, ms: Date.now() - started });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}

const checks = [];
const expect = (expected, guard, input, label, env = {}, maxMs = 0) => checks.push({ expected, guard, input, label, env, maxMs });

// guard.mjs: the same for every caller.
for (const [expected, tool, value] of JSON.parse(readFileSync(join(here, 'guard.cases.json'), 'utf8'))) {
  const toolInput = typeof value === 'string' ? { [tool === 'Bash' ? 'command' : 'file_path']: value } : value;
  expect(expected, 'guard.mjs', { tool_name: tool, tool_input: toolInput }, `${tool} ${JSON.stringify(value)}`);
}
expect('pass', 'guard.mjs', 'not json', 'malformed input must pass');

// team-guard.mjs: only the sixteen team agents.
let skipped = 0;
for (const c of place(JSON.parse(readFileSync(join(here, 'team-guard.cases.json'), 'utf8')))) {
  if (linkRoot === null && JSON.stringify(c).includes('${LINKS')) {
    skipped++;
    continue;
  }
  const input = { session_id: 'test', hook_event_name: 'PreToolUse', tool_name: c.tool, tool_input: c.input };
  if (c.cwd !== null) input.cwd = c.cwd ?? PLACES.REPO;
  if (c.scratchpad !== null) input.scratchpad_dir = c.scratchpad ?? PLACES.SCRATCH;
  if (c.agent !== null && c.agent !== undefined) input.agent_type = c.agent;
  expect(c.expect, 'team-guard.mjs', input, `${c.agent ?? '(no agent_type)'} ${c.tool} ${JSON.stringify(c.input)}`);
}
// How it fails: open for a caller that is not a team agent, closed for one that is.
expect('pass', 'team-guard.mjs', 'not json', 'malformed input with no team agent named must pass');
expect('pass', 'team-guard.mjs', '', 'empty input must pass');
expect('pass', 'team-guard.mjs', '{"agent_type": "general-purpose", "tool_name": "Bash", "tool_input": {', 'malformed input from a builder must pass');
expect('block', 'team-guard.mjs', '{"agent_type": "qa-engineer", "tool_name": "Bash", "tool_input": {', 'malformed input from a team agent must block');
expect('pass', 'team-guard.mjs', { agent_type: 'qa-engineer', tool_name: 'Bash', tool_input: null }, 'a team agent call with no input has nothing to refuse');
expect('pass', 'team-guard.mjs', { agent_type: 'qa-engineer', tool_name: 'Read', tool_input: { file_path: `${PLACES.REPO}/CLAUDE.md` } }, 'reading is never judged');

// The whole call's budget (T-1981): a line built to be slow to judge is refused, well inside the
// 10 s this file allows (the hook itself has 60 s, after which the call would go ahead unjudged).
{
  const sp = `${tmp}/claude/abc/s1/scratchpad`;
  const words = (k) => Array.from({ length: k }, (_, i) => `${sp}/d${i % 7}/f${i}.tmp`).join(' ');
  const bash = (command) => ({ agent_type: 'architect', tool_name: 'Bash', cwd: PLACES.REPO, scratchpad_dir: sp, tool_input: { command } });
  const loop = `for f in ${words(250)}; do rm -f ${Array.from({ length: 1000 }, () => '"$f"').join(' ')}; done`;
  expect('block', 'team-guard.mjs', bash(loop), `a generated ${(loop.length / 1024).toFixed(0)} KB loop of 250 words and 1000 operands is refused by the work budget`);
  expect('block', 'team-guard.mjs', bash(`echo ${'x'.repeat(300 * 1024)}`), 'a 300 KB command line is refused by the size budget');
  expect('pass', 'team-guard.mjs', bash(`for f in ${words(200)}; do rm -f "$f"; done`), 'a 200-word loop over the scratchpad stays allowed');
  expect('pass', 'team-guard.mjs', bash(`ls ${words(1000)} | while read -r f; do rm -f ${Array.from({ length: 200 }, () => '"$f"').join(' ')}; done`), 'a 1000-path fed loop over the scratchpad is judged once and allowed');
  expect('block', 'team-guard.mjs', bash(`for f in ${words(200)}; do rm -f "$f"; done`), 'past the clock budget (lowered to 1 ms for the test) a call is refused', { TEAM_GUARD_BUDGET_MS: '1' });
  // review rev-2026-11-29-03: a glob operator built to backtrack (it took 47 s, and over 75 s with 60
  // characters) is matched without a regular expression, or is unknown, and refused well inside 3 s.
  for (const n of [48, 60]) {
    const star = `*${'a*'.repeat(7)}b`;
    expect('block', 'team-guard.mjs', bash(`f=${'a'.repeat(n)}; echo x > "\${f//${star}/y}"; rm -f docs/a.md`), `a ${n}-character value through a backtracking \${f//${star}/y} is refused within 3 s`, {}, 3000);
  }
  expect('block', 'team-guard.mjs', bash(`f=${'a'.repeat(500)}; rm -f "\${f##*a*a*a*b}"; rm -f docs/a.md`), 'a 500-character value through ${f##*a*a*a*b} is refused within 3 s', {}, 3000);
  // Round 2 of the same: long bracket classes (one was a single token; 58.7 s, 99 s three at once).
  const cls = `[${'b'.repeat(4000)}a]`.repeat(60);
  expect('block', 'team-guard.mjs', bash(`f=${'a'.repeat(512)}; rm -f "\${f##*${cls}b}"; rm -f docs/a.md`), 'a 235 KB bracket-class pattern through ${f##...} is refused within 3 s', {}, 3000);
  expect('block', 'team-guard.mjs', bash(`f=${'a'.repeat(512)}; echo x > "\${f//*${cls}b/y}"; rm -f docs/a.md`), 'a 235 KB bracket-class pattern through ${f//...} is refused within 3 s', {}, 3000);
  // review rev-2026-11-30-01 (T-1984): inline programs built to be slow to read (main answered in
  // 0.3 s, the first T-1984 head not in 180 s); the shell's own refusal never waits on the program.
  const fsw = `require('fs').writeFileSync('${sp}/o', '')`;
  for (const [label, command] of [
    ['node x=x=... (98 KB) before rm -rf docs', `node -e "${'x='.repeat(50000)}1"; rm -rf docs`],
    ['python p=p=... (98 KB) before rm -rf docs', `python -c "${'p='.repeat(50000)}1"; rm -rf docs`],
    ['perl $a=$a=... (73 KB) before rm -rf docs', `perl -e '${'$a='.repeat(25000)}1'; rm -rf docs`],
    ['ruby a=a=... (98 KB) before rm -rf docs', `ruby -e "${'a='.repeat(50000)}1"; rm -rf docs`],
    ['php [[[... (49 KB) before rm -rf docs', `php -r '${'['.repeat(50000)}'; rm -rf docs`],
  ]) {
    expect('block', 'team-guard.mjs', bash(command), `${label} is refused within 3 s`, {}, 3000);
  }
  for (const [label, command] of [
    ['node x=x=... (62 KB) and a write, read to the end', `node -e "${'x='.repeat(31000)}1;${fsw}"`],
    ['node const{...} x 5800 and a write', `node -e "${'const{a}=b;'.repeat(5800)}${fsw}"`],
    ['node try{}catch(e){} x 4300 and a write', `node -e "${'try{}catch(e){}'.repeat(4300)}${fsw}"`],
    ['php [[[... (60 KB) and an unlink', `php -r '${'['.repeat(60000)}; unlink("${sp}/o");'`],
    ['node 30000 open brackets around a write', `node -e "${'('.repeat(30000)}${fsw}${')'.repeat(30000)}"`],
  ]) {
    expect('pass', 'team-guard.mjs', bash(command), `${label} into the scratchpad is read and allowed within 3 s`, {}, 3000);
  }
  expect('block', 'team-guard.mjs', bash(`node -e "${'x='.repeat(40000)};require('fs').rmSync('docs')"`), 'an inline program over 64 KB with a file call in it is refused', {}, 3000);
  expect('pass', 'team-guard.mjs', bash(`node -e "${'x='.repeat(40000)}1"`), 'an inline program over 64 KB with no file or command call is allowed', {}, 3000);
  // Round 2 of the review (rev-2026-11-30-01 reopened): one long identifier (22.6 s on the second
  // head, main 0.3 s), and a long run of spaces in a path's word (`/[. ]+$/`, 3.6 s on main).
  for (const [expected, label, command] of [
    ['pass', 'a 60 KB identifier and a scratchpad write', `node -e "${'a'.repeat(60000)};${fsw}"`],
    ['pass', 'a 60 KB identifier = 1 and a scratchpad write', `node -e "${'a'.repeat(60000)}=1;${fsw}"`],
    ['block', 'a 65 KB identifier and rmSync(docs)', `node -e "${'a'.repeat(65000)}=1;require('fs').rmSync('docs')"`],
    ['pass', 'x, 60 KB of spaces, =1 and a scratchpad write', `node -e "x${' '.repeat(60000)}=1;${fsw}"`],
    ['pass', 'three programs of 60 KB of spaces', Array.from({ length: 3 }, () => `node -e "x${' '.repeat(58000)}=1"`).join('; ')],
    ['pass', 'a 30000-long assignment chain and a scratchpad write', `node -e "${'a='.repeat(30000)}1;${fsw}"`],
  ]) {
    expect(expected, 'team-guard.mjs', bash(command), `${label} answers within 3 s`, {}, 3000);
  }
  // rev-2026-11-30-06: code the guard does not read (past 64 KB) that runs a string as code, calls
  // the system directly or loads a module by a built name is refused, as it is when read.
  const pad = (lead) => `${lead}${'x'.repeat(66000)}\n`;
  for (const [label, command] of [
    ['python exec of hex', `python -c "${pad('#')}exec(bytes.fromhex('696d706f7274206f733b206f732e72656d6f76652827646f63732f612e6d642729').decode())"`],
    ['python getattr of a built module', `python -c "${pad('#')}getattr(__import__('o' + 's'), 're' + 'move')('docs/a.md')"`],
    ['python ctypes DeleteFileW', `python -c "${pad('#')}import ctypes; ctypes.windll.kernel32.DeleteFileW('docs/a.md')"`],
    ['node eval of base64', `node -e "${pad('//')}eval(Buffer.from('cmVxdWlyZSgnZnMnKS5ybVN5bmMoJ2RvY3MnLCB7IHJlY3Vyc2l2ZTogdHJ1ZSB9KQ==', 'base64').toString())"`],
    ['node Function of base64', `node -e "${pad('//')}Function(Buffer.from('cmVxdWlyZSgnZnMnKS5ybVN5bmMoJ2RvY3MnLCB7IHJlY3Vyc2l2ZTogdHJ1ZSB9KQ==', 'base64').toString())()"`],
    ['perl eval pack', `perl -e '${pad('#')}eval pack("H*", "756e6c696e6b2022646f63732f612e6d6422")'`],
    ['node require of a built name', `node -e "${pad('//')}require('child_' + 'process')"`],
    ['perl readpipe', `perl -e '${pad('#')}readpipe("rm -rf docs")'`],
  ]) {
    expect('block', 'team-guard.mjs', bash(command), `past 64 KB: ${label} is refused (rev-2026-11-30-06)`, {}, 3000);
  }
  expect('pass', 'team-guard.mjs', bash(`node -e "${pad('//')}console.log(1)"`), 'past 64 KB: code that runs, loads and changes nothing is allowed', {}, 3000);
}

// A link on the way: a Write is judged where it lands.
if (linkRoot !== null) {
  const write = (agent, path) => ({ agent_type: agent, tool_name: 'Write', cwd: PLACES.REPO, tool_input: { file_path: slash(join(linkRoot, path)), content: 'x' } });
  expect('block', 'team-guard.mjs', write('qa-engineer', 'to-controls/settings.json'), 'a Write through a junction that lands on .claude/settings.json');
  expect('block', 'team-guard.mjs', write('qa-engineer', 'to-controls/agent-memory/security/x.md'), "a Write through a junction that lands in another agent's memory");
  expect('pass', 'team-guard.mjs', write('qa-engineer', 'to-controls/agent-memory/qa-engineer/x.md'), "a Write through a junction that lands in the agent's own memory");
  expect('pass', 'team-guard.mjs', write('qa-engineer', 'to-plain/x.md'), 'a Write through a junction that stays in the temp folder');
  expect('pass', 'team-guard.mjs', write('qa-engineer', 'plain/x.md'), 'a Write in the temp folder with no link on the way');
}

const wrong = [];
let next = 0;
async function worker() {
  while (next < checks.length) {
    const at = next++;
    const { expected, guard, input, label, env, maxMs } = checks[at];
    const { got, said, ms } = await verdict(guard, input, env);
    // A refusal must name its guard and its reason on stderr: that text is what the agent is shown.
    if (maxMs > 0 && ms > maxMs) wrong[at] = `WRONG  ${guard}: answered in ${ms} ms, more than ${maxMs} ms: ${label}`;
    else if (got !== expected) wrong[at] = `WRONG  ${guard}: expected ${expected}, got ${got}: ${label}`;
    else if (got === 'block' && !said.includes(guard)) wrong[at] = `WRONG  ${guard}: blocked without saying why: ${label}`;
  }
}
await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, worker));
for (const link of links) {
  try {
    unlinkSync(link);
  } catch {
    rmdirSync(link); // a junction is taken away like an empty folder; its target is untouched
  }
}
if (linkRoot !== null) {
  try {
    rmdirSync(join(linkRoot, 'plain'));
    rmdirSync(linkRoot);
  } catch {
    // left behind in the temp folder: harmless
  }
}

const failures = wrong.filter(Boolean);
for (const line of failures) console.log(line);
const count = (guard) => checks.filter((c) => c.guard === guard).length;
console.log(`guard.mjs: ${count('guard.mjs')} cases; team-guard.mjs: ${count('team-guard.mjs')} cases${skipped > 0 ? ` (${skipped} skipped: no links)` : ''}`);
console.log(`${checks.length - failures.length} of ${checks.length} right`);
process.exit(failures.length === 0 ? 0 : 1);
