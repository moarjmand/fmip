// PreToolUse guard for the team's agents only (T-1885, D-457 point 1). It stands beside
// guard.mjs, which stays as it is and still judges every call of every session.
//
// Who it judges. The hook input's `agent_type` ("Present when the session uses --agent or the
// hook fires inside a subagent", code.claude.com/docs/en/hooks). A call whose `agent_type` is one
// of the names in TEAM below is judged; every other call (the engineering session, a builder,
// general-purpose, claude, Explore, Plan, a missing field) leaves at once with exit 0.
//
// How it fails.
//   - FAIL OPEN for everyone who is not a team agent: input that is not JSON and names no team
//     agent, a missing `agent_type`, an unknown one, all exit 0 before any policy code runs, so a
//     bug here cannot lock the engineering session out.
//   - FAIL CLOSED for a team agent: input that does not parse but carries a team agent's
//     `agent_type`, or any error while judging the call, exits 2 (the call is refused).
//   - What it cannot make fail closed: a syntax error in this file, or a run that outlives the
//     hook's timeout, is a "non-blocking error" to Claude Code and the call goes ahead for
//     everyone. `node .claude/hooks/test-guard.mjs` is the check that this file loads and judges.
//
// What a team agent may do (the policy, in one place):
//   - Edit / Write / MultiEdit / NotebookEdit only under E:/FMIP/ops/, E:/FMIP/data-audit/, the
//     session scratchpad (`scratchpad_dir`, and <temp>/claude/ where scratchpads live) and its own
//     memory folder .claude/agent-memory/<agent>/ (main checkout or a worktree's copy). The path
//     is judged where it really lands: links and junctions on the way are resolved first.
//   - The findings files (E:/FMIP/ops/findings/) have one door, `node
//     .claude/skills/team-charter/bin/finding.mjs` (T-1884). Every other write is refused: the
//     file tools, and from the shell `>`, `>>`, a heredoc into `cat >>`, `tee -a`, Add-Content,
//     Out-File -Append, cp, mv, sed -i, rm, an inline node or python program that names the
//     folder, any program this file does not know that is handed a findings path. Reading them
//     (cat, grep, jq, head, `finding.mjs list`) is free.
//   - The post-deploy verifier, `node .claude/skills/team-charter/bin/verify.mjs` (T-1896), is the
//     coordinator's: it reaches the server and appends verdicts, so it is refused for them all,
//     a dry run, a copy and a preload (`node -r`, `--import`) included; its tests (test-verify.mjs)
//     stop before they run unless stand-ins stand for ssh, and pass. At the findings door (D-463):
//     `--as` and `add --agent` must be the agent's own name; `--by` and `--public` (a person's
//     word) are refused; a word the shell would still change (`$`, `{`, a backtick, a command's
//     output, a PowerShell splat) is refused, as is finding.mjs run through xargs.
//   - Bash / PowerShell: read-only git (an allow-list of verbs), read-only gh (an allow-list), no
//     console write (publish.ts: only lab-check and providers-check), no SQL write through psql,
//     no merge of catalogue entities without --dry-run, no deploy/rollout.sh, no recursive delete
//     outside the scratchpad and temp folders, no shell write to the .claude controls (settings,
//     hooks, agents, skills, another agent's memory), no shell write, copy, move, removal or
//     unpacking into the repository (its own memory apart: a relative redirect after `cd` into
//     the checkout is refused like an Edit; T-1951; of removals only a build file, *.tsbuildinfo
//     or .eslintcache, one by one) nor into the private ops repository outside the roots, no
//     link or junction that touches the repository or the findings folder or whose target holds
//     a root. A remover fed by xargs, a PowerShell pipeline or `find -exec` is judged by the
//     paths written elsewhere on its line, as `rm -r` of each. A remover's or a move's operand
//     that a `for` loop fills is judged with each of the loop's words put in (`for f in docs/*.md;
//     do rm "$f"` is `rm docs/*.md`); one filled by what the guard cannot place (a command's output
//     `$(...)`, a `while read` loop, PowerShell's `foreach` and `$_`, "$@") makes it a fed remover,
//     judged also by the paths in that command and the input the line reads, as is a PowerShell
//     remover with no path of its own (`Remove-Item (Get-ChildItem x)`) (T-1980). A shell's
//     positional parameters (`$1`, `${2}`, `$@`, `$*`; `$N` stands for word N and every later one,
//     for `shift`) are the words after its `-c` script or `-s` (`bash -c 'rm "$@"' _ docs/*.md`),
//     or a `set --` line's, and, when xargs runs the shell, also the line's input (`xargs sh -c 'rm
//     "$@"' _`); where nothing binds them, and for bash's `$_`, they are a fed source. find -exec
//     already puts each start before `{}`. A command run by xargs with a replace string (`-I R`,
//     `-i`, `--replace`, BSD `-J`) is judged as written, with every check, and then once more with
//     R in the program's arguments (never its name) as `./$1`, a fed operand in the current folder;
//     a program named by its input (`$1`, `"$@"`, xargs' `./$1`) is refused (review rev-2026-11-29-01).
//     The words as written are always judged first, with every check, so what a loop or xargs puts
//     in can only add refusals. Since T-1981 the same holds for
//     writes (a redirect `>`/`>>`, tee, touch, truncate, sed -i, cp's destination, sort -o, dd of=)
//     and for a variable set by an assignment on the line (`f=docs/a.md`, `export F=...`, a
//     PowerShell `$f = '...'` or `Join-Path`; from a command's output or `+=`, a fed source);
//     `$PWD` in a loop's words or an assignment is the folder of that moment, `$OLDPWD` the one
//     before the last cd; bash's operators (`${f:-x}`, `${f:+x}`, `${f#x}`, `${f%x}`, `${f/x/y}`)
//     are applied when their pattern is literal, and otherwise (`${f:1:3}`, `${!f}`) the value is a
//     fed source; `$(mktemp)` is where mktemp puts it; cmd's `for %f in (...) do` binds `%f`. A
//     loop's body also sees what it binds later (the next pass). shred and busybox are removers, a
//     move fed by xargs is a fed remover, a script echoed into a shell is read, and PowerShell's
//     `ForEach-Object Delete` and `$args` are judged like `.Delete()` and `$_`. A shell's options
//     are read as bash reads them, wherever `-c` stands among them (`bash -c -e '...'`, `bash -c
//     -o pipefail '...'`, `sh -c +x '...'`, `bash -c -- '...'`); the bodies of `for name do ...`
//     and `function name { ... }` are judged; `coproc` is a wrapper; a function body's positional
//     parameters are its call's (fed); `${!x}` and `${!#}` are fed; and after `eval` or `source`
//     the positional parameters may be anything (fed) (review rev-2026-11-29-02).
//   - The folder a relative path is placed in (T-1981): every folder the shell may stand in at that
//     point is judged. A cd holds for the rest of its `&&` chain; after `;`, `||`, a newline or `&`
//     the folders it passed through all stay possible (a cd may fail). A bash `( ... )` is a
//     subshell, so the folder from before it comes back after it; a pipeline's parts each start
//     where it starts; a compound command (for, while, if, case, `{ ...; }`) and a PowerShell or
//     cmd bracket or block leave the folders from before and from inside. Where the folder cannot
//     be known (`cd "$X"`, `cd -` with no folder before, popd, more than eight possible) a relative
//     write, copy, move or removal is refused: the guard fails closed. Only the cd forms it models
//     exactly move the shell (cdTarget: bash's -L -P -e -@ and one operand, `pushd -n` stays,
//     CDPATH set on the line or in the environment makes a bare name unknown; cmd's `/d`, and
//     without it no move to another drive; PowerShell's -Path, -LiteralPath, `-Path:x`,
//     -StackName); any other form is unknown. A loop whose body moves the shell, a function's body
//     (it runs where it is called), a trap's action, -execdir, a sourced file, and `eval` of a cd
//     leave a folder the guard cannot know; `env -C dir` judges its command in dir; after `! cd x`
//     the `&&` runs where the shell was; `cd x || exit 1`, and `set -e` (or PowerShell's
//     `$ErrorActionPreference = 'Stop'`) before a lone cd, leave only x (review of #988:
//     rev-2026-11-29-04 and -05). A program named through a variable the line sets (`c=cd; $c x`,
//     `g=git; $g push`) is judged as its value, `iex $s` as the text it binds, cmd's `%F%` as its
//     `set F=...`. Bash's glob operators are matched without a regular expression, linearly, a
//     pattern over 128 characters (a bracket's included), 64 parts or 4 `*`, or a value over 512,
//     being unknown; every character test counts as work and the clock is read on every unit
//     (rev-2026-11-29-03). Final review of #988: cmd's cd to another drive without /d keeps that
//     drive's folder, and `X:` in cmd or PowerShell leaves the folder unknown (-06); once a
//     function or a trap that moves the shell is defined, every later command may run it, so its
//     folder is unknown (-07); a program named through a variable is judged as written and as each
//     value, and refused when the variable may hold anything (`eval`, `printf -v`, `declare -n`,
//     `read`, after `eval` or `source` on the line) (-08); a glob in a folder of the path may name
//     a closed place, and is judged as landing there (-09); `$0` as a program, `env -S'...'` and
//     `--split-string=`, and xargs' long options with a separate value are read (-10); `set -e`
//     counts only at the top of the line before `--`, and `cd x || exit [n]` only exactly, ended by
//     `;` or a newline, on a line that does not define `exit` (-11). A refusal's reason is cut at
//     1500 characters.
//   - The whole call has a budget: 50000 path judgements, 15 s, a 256 KB command line. Past it the
//     call is refused, never left to the hook's 60 s timeout, after which it would run (T-1981).
//   - An interpreter's inline code (`node -e`/`-p`/`--eval`, `python -c`, `perl -e`, `ruby -e`,
//     `php -r`, `lua -e`, `deno eval`, `bun -e`, or the same fed by a heredoc or `<<<`) that
//     writes, removes, renames, copies or links a file, or runs a command, is judged like the shell
//     command it amounts to (T-1984): the path each call changes (fs.writeFileSync, fs.rmSync,
//     os.remove, shutil.rmtree, open(..., 'w'), Path(...).unlink(), Perl's unlink and open '>',
//     File.delete, FileUtils.rm_rf, ...) as `> p` or `rm [-r] p` would be, read as the code builds
//     it (strings, names set plainly, each value when set more than once, loops over a list written
//     out, a helper's parameters from its direct calls, joins, path.join, os.path.join, Path / 'x',
//     the words after the code through argv); a command it runs (child_process, os.system,
//     subprocess, system) as that command line, an argument it cannot read being a variable to it;
//     after a chdir its relative paths are unknown. A changed path it cannot read, a program it
//     cannot read, code the shell fills in, and a call reached by another name (eval of a built
//     string, getattr, send, `fs['rmSync']`, a function handed on) are refused. Code that only
//     reads is as free as before; a script run by its path (or its text eval'd from the file, or a
//     module required by a name) is judged as before; `make -f <makefile from elsewhere>` in the
//     checkout is refused. Review of #993, what is covered and what is not:
//     -02 the options are read as each interpreter reads them (`python -c"..."`, `perl -le'...'`,
//     every `-e`; an option the guard does not know may take the next word, which is then not taken
//     for the script, but `node --experimental-*` options are taken as flags), through npx, pnpm
//     exec/dlx, yarn, bunx, uv run and the like; `data:` URLs on node's own command line are refused.
//     -03 an escape that codes a character (`\x45`, `\u0045`, `\105`) makes a string unreadable, and
//     a JavaScript, Ruby or Lua line that goes on (`.slice(...)`), after any run of white space,
//     is read on (a run longer than the guard looks at counts as going on, so the value is
//     unreadable). -04 a list changed in place by a
//     method or an index on its own name (`L.push(x)`, `L[0] = x`, `push @L, x`), a name set by a
//     pattern (`a, b = ...`, `[p] = ...`) and argv after the interpreter's own options or a shift
//     are unreadable. -05 a module loaded by a built name, an alias (`m = os`, `F = FileUtils`),
//     `sys.modules`, `include FileUtils`, `system { } LIST` and foreign-function calls (ctypes) are
//     refused where the code could change or run. -01 inline code is judged after the rest of the
//     call, its reading is counted in the budget and bounded (64 KB, 4096 assignments, every
//     pattern of the reader capped or anchored), so a refusal the shell words give never waits on
//     it. -06 code the guard does not read (past 64 KB, or with a quote it sees left open) is
//     refused when it names a file or command call, runs a string as code, loads a module or calls
//     the system directly. A program piped in from `echo`, `printf`, `cat <<EOF` or a PowerShell
//     string is read too. T-1993 (review of #993 -02, -04, -05, -11), "only what is known safe":
//     only setting an environment variable is judged (naming one only reads it): NODE_OPTIONS (a
//     data: URL), PERL5OPT and PERL5DB (code after -M or -d), LUA_INIT (code, not `@file`) set on
//     the line are refused, BROWSER, PAGER, GIT_PAGER, EDITOR and the like are judged as the command
//     line they hold, and any of them set where the guard cannot read the name or the value (a name
//     the shell builds, SetEnvironmentVariable, Set-Item or New-Item on env:, read, printf -v) is
//     refused; Perl's `-M`/`-d:` text that is more than a module's name is inline code; `python -m
//     timeit` reads its statements as inline code, `-m runpy <module>` is that module, cProfile,
//     profile, pdb and trace are read through (`-m`, `-o`, `-C`, `-f` as writes, pdb's `-c` refused),
//     and code fed on the input of `-m code`, `-m asyncio` or `python -i` is inline code (pdb's
//     input is refused); pnpm and yarn run an unknown command as `exec` (from the first interpreter
//     among its words), a package manager named with its version (`pnpm@9`) is that manager,
//     pipenv run and corepack are entered (any other program after corepack is refused), and
//     Start-Process is read as PowerShell binds it (`-ArgumentList` before the program, a
//     program in a variable or a splat refused; an interpreter's, shell's, runner's, remover's or
//     writer's arguments plain words only, so `-ArgumentList '--version'` is refused too: run the
//     program directly); node's `--experimental-*` options other than the known flags may take a
//     value. A list is bound only where its name appears in nothing but its assignments and one
//     use (a call that only reads it, `print(files)`, `len(L)`, `L.length`, is no use), in Ruby
//     every name; Perl code that changes `$_`, `@_`, a loop's variable or takes a reference binds
//     no name. A loop's list is read past a newline that does not end the statement, 4096
//     characters at most. A module name set again (`os = ...`, `m, = (os,)`) is unknown, and where
//     the code hands a module on as a value (`[os][0]`, `(lambda: os)()`, `globals()`, `File.tap`,
//     `({os})[1]`) a file call's name on a receiver that is not a plain name, or on a name the code
//     sets, is refused; a Python module loaded by a name is read as the code builds it, and one the
//     guard cannot read is refused; Python's string runners (timeit, cProfile, profile, pdb, code,
//     runpy, doctest...) are refused except `timeit.timeit/repeat/Timer` and cProfile's
//     `run`/`runctx` with written-out code (judged; the stats file as a write) and `runpy.run_path`;
//     `builtins.exec`, `x.exec(...)`, pickle's and marshal's loads, Ruby's `Kernel.eval`,
//     `.instance_eval`, TOPLEVEL_BINDING and ObjectSpace, and Lua's `package.loaded` are strings or
//     modules reached another way; Perl's readpipe is a command line; ERB is a string run as code;
//     a JavaScript data: URL of code, or any data: or blob: string in code that loads a module or a
//     worker, or `import(x)` of a name the guard does not read, is refused; `rimraf` is `rm -r`.
//     T-2006 (review of #1008 round 2, -10, -13, -15, -20, -21, -22): git configuration that runs a
//     command (`-c core.fsmonitor=...`, a pager, an editor, sshCommand, diff.external, a textconv,
//     a credential helper, gpg.program, a `!` alias; also through GIT_CONFIG_KEY_n/VALUE_n and
//     GIT_CONFIG_PARAMETERS) is judged as that command line, and `--config-env`, `--exec-path=`,
//     core.hooksPath, includes, a configuration file from the environment and protocol.*.allow are
//     refused; GIT_ASKPASS, GIT_SSH_COMMAND and PROMPT_COMMAND are command lines and PS4 may not
//     run one; `git grep -O<cmd>`, `--upload-pack` and `--output` are judged; mshta, rundll32,
//     WMI and CIM methods, scheduled tasks, COM shells, .NET's Process, setx, reg other than
//     query and compare and PowerShell writes in the registry are refused, forfiles' `/c` line is
//     judged and conhost is a wrapper; a cmdlet's `-Name:value` is `-Name value`; env: reached by a
//     variable, a joined bracket, `Set-Location Env:` or a rename is judged as a variable set; an
//     assignment alone (`env -S'NODE_OPTIONS=...;'`) is judged; `from builtins import exec as e`
//     is a call by another name; Ruby's Kernel open and IO's readers with a `|` path, or a path the
//     guard cannot read, run a command; python -m json.tool, zipfile, tarfile, venv, sqlite3, gzip,
//     compileall, py_compile, pydoc -w, zipapp, pickletools, lib2to3 and ensurepip are judged by
//     what they write; shx is a wrapper and trash-cli a removal; node's (deno's, bun's) `--env-file`
//     is refused but for the checkout's own .env files, the scratchpad and the temp folder. Review
//     of #1011: every value set twice is judged; ext:: is refused; COM, a type built from strings,
//     Add-Type, .NET's registry and a WMI method call are refused outside readers; `start` is
//     Start-Process; Tee-Object, iwr -OutFile, Export-Csv, Expand-Archive and certutil are judged by
//     what they write; `pkg@version` is pkg; Python code is read NFKC-normalised.
//   - The maintainer's own files, by name and in every spelling (~, $HOME, %USERPROFILE%,
//     C:\Users\..., where they really land): everything under ~/.claude/ (CLAUDE.md,
//     settings*.json, projects/<key>/memory/, commands, transcripts), ~/.claude.json, any
//     CLAUDE.md or CLAUDE.local.md outside the temp folder (E:/FMIP/CLAUDE.md, the ops
//     repository's) and the ops repository's memory/ are never written, from the shell or the
//     file tools; inline code naming that memory or ~/.claude.json is refused like the findings.
//   - The roots themselves (E:/FMIP/ops, E:/FMIP/data-audit, the checkout's .claude/agent-memory),
//     their known targets in the private ops repository (E:/FMIP/fmip-ops/ops and
//     E:/FMIP/fmip-ops/agent-memory) and every folder that holds one are never removed, moved,
//     re-linked or unpacked over: rm, rmdir, mv, ln, mklink, New-Item -ItemType Junction,
//     Remove-Item, `(Get-Item x).Delete()`, tar -x -C (and robocopy /MIR or rsync --delete into
//     one is a removal of a tree). A root's real path is trusted only when it
//     is the root itself or its known target, so a re-pointed junction never widens what may be
//     written (T-1951); the scratchpad's and <temp>/claude's only when they stay in the temp folder.
//   - A shell path is judged as written and where it really lands: links and junctions resolved,
//     and in Git Bash a `..` after a junction applied to its target's parent, as MSYS does (also
//     for the folder a `cd` moved to). PowerShell applies `..` to the text, so for it the text is
//     enough. Every reading is judged; the call is refused if any is refused.
//   - A pull request's code on disk, read-only: `git worktree add [--detach] <path> <ref>`,
//     `git clone --local|--no-hardlinks <this repository> <path>` and `git archive <ref>` (piped
//     to `tar -x -C <path>`, or `-o <file>`), each only with <path> in the scratchpad or the temp
//     folder; `git worktree remove <that path>` and `git worktree prune` to tidy up.
//   - A wrapper is entered where its command can be read (env, command, timeout, cmd /c and
//     Git Bash's `cmd //c`, bash -c, powershell -Command, find -exec ...); where it cannot (xargs or Start-Process
//     running git, gh, ssh or psql: the arguments come from elsewhere) the call is refused.
//   - The server: only through the six read-only scripts (data-audit/run.sh,
//     ops-check/ops-check.sh, fmip-security/server-hardening.sh, product-strategy/seo-check.sh,
//     search-visibility/structured-data.sh, and growth-funnel/launch-measure.sh, which reaches
//     the database only through run.sh; T-1968: setting a MEASURE_ variable is refused, so it
//     runs as it is) and the raw `ssh fmip-prod '...'` read shapes in
//     RAW_SSH, which are exactly the ones the agents' files and skills name for ops-release,
//     security and model-scientist. Raw psql on the server is refused
//     whatever it says. A command that names the server and is not one of the above is refused
//     for them all; the name as data (a grep pattern, an echo) is not a command. For
//     chief-of-staff and marketing-manager: never the server, by any of these, and its name on
//     any command line is refused; only a heredoc's body and the findings door may carry it.
//   - The browser (navigate, preview_start, browser_batch): never the agents console or an admin
//     path; content-community, social-media and qa-engineer only our own site and local previews.
//
// It reads the text of a call: a seatbelt, not a sandbox. Residuals, known and accepted:
//   - a script file an agent writes to its scratchpad and then runs is not read;
//   - a shell write outside the repository, the team's folders and the maintainer's own files
//     (`> C:/x`, another checkout such as E:/FMIP/fmip-1682) is not judged; a redirect, tee or
//     Set-Content target that starts with a variable the guard does not expand (`> "$OUT"`,
//     `$(pwd)/x`) cannot be placed and is judged by its text only (a copy, move or install with
//     one is placed in the current folder, as before T-1951); a program the guard does not know
//     that writes through its own options (`curl -o apps/x`) is judged for the findings, another
//     agent's memory and the maintainer's files only; a list of files read from a file
//     (`cat list | xargs rm`, `rm $(cat list)`, `mapfile a < list`) is judged by that file's folder
//     only; a variable from the environment, not set on the line (`rm "$OUT"`), is not expanded; an
//     operand that is written with a variable is still judged as written first, so a recursive
//     remove through one (`rm -rf "$d"`) and a copy or move through one from the checkout stay
//     refused even where every value the guard can see is in the scratchpad;
//   - a command built from variables or aliases (`g=git; $g push`, `$g = 'git'; & $g push`), from
//     an encoding (base64 piped to a shell), by dot-sourcing, or by Invoke-Expression on a variable
//     is not recognised; in inline code (T-1984) a file call the guard does not list (a library's
//     own writer other than pandas' and numpy's), Perl's, Ruby's or PHP's code taken from an
//     environment variable, a symbolic reference, and a program piped into an interpreter from
//     another command (`cat x.py | python`) are not read; PowerShell's .NET file calls (`[IO.File]::WriteAllText(...)`,
//     `(Get-Item x).Delete()`) are judged by the paths written on their line only, each as if it
//     were written (so `[IO.File]::Copy('<checkout file>', <temp>)` is refused: Copy-Item reads it);
//   - WebFetch and WebSearch are not limited by host, so data an agent may read can leave in a
//     URL; the browser's javascript_tool is not read either;
//   - a query file given to run.sh is not read (run.sh's read-only session is that lock);
//   - a removal, move or link of a path the guard cannot place (`rmdir "$D"/ops`) is judged by its
//     text only (after `cd "$D"` a relative one is refused, T-1981);
//   - an agent started as general-purpose (the console chat, until T-1891) is not a team agent
//     to this hook.
// Its cases are team-guard.cases.json, run by test-guard.mjs.
import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const TEAM = new Set([
  'architect',
  'business-adviser',
  'chief-of-staff',
  'code-reviewer',
  'content-community',
  'crew-watch',
  'data-auditor',
  'designer',
  'growth-analyst',
  'marketing-manager',
  'model-scientist',
  'ops-release',
  'product-strategist',
  'qa-engineer',
  'security',
  'seo-search',
  'social-media',
]);

/** Never the server: no ssh in any shape, none of the six scripts, not its name on a command line. */
const NO_SERVER = new Set(['chief-of-staff', 'marketing-manager']);
/** The browser only on our own site and local previews. */
const OWN_SITE_ONLY = new Set(['content-community', 'social-media', 'qa-engineer']);
const OUR_HOSTS = ['traveltohormuz.ir'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** The agents console and the admin pages, as one of a path's first three segments. */
const CLOSED_SEGMENTS = new Set(['agents', 'admin', 'console']);

/** Folders outside the repository the team writes in (the team charter, "Folders"). */
const WRITE_ROOTS = ['e:/fmip/ops', 'e:/fmip/data-audit'];
const FINDINGS = 'e:/fmip/ops/findings';
/**
 * Where the roots really land since 2026-11-21: junctions into the private ops repository. A
 * root's real path is trusted only when it is the root itself or this target (T-1951); the
 * memory folder is `<repository>/.claude/agent-memory`. E:/FMIP/data-audit is a plain folder.
 */
const OPS_REPO = 'e:/fmip/fmip-ops';
const KNOWN_TARGETS = { 'e:/fmip/ops': `${OPS_REPO}/ops`, memory: `${OPS_REPO}/agent-memory` };
const SERVER = 'fmip-prod';

const SERVER_SCRIPT =
  /(^|\/)\.claude\/skills\/(data-audit\/run\.sh|ops-check\/ops-check\.sh|fmip-security\/server-hardening\.sh|product-strategy\/seo-check\.sh|search-visibility\/structured-data\.sh|growth-funnel\/launch-measure\.sh)$/i;
/**
 * A MEASURE_ variable set on a command line: a `NAME=value` word (a prefix, `env`, `export`,
 * `declare`) or PowerShell's environment drive. launch-measure.sh reads only MEASURE_LOCAL_DB (a
 * local read-only run), and the team runs it as it is. A grep for `MEASURE_X=` is refused too.
 */
const MEASURE_SET = /^(?:\$?env:)?MEASURE_\w*\+?=/i;
const MEASURE_PS = /^\$?env:MEASURE_/i;
const FINDING_DOOR = /(^|\/)\.claude\/skills\/team-charter\/bin\/finding\.mjs$/i;
/** The post-deploy verifier (T-1896): it reaches the server and closes findings, so the coordinator runs it. */
const VERIFIER = /(^|\/)verify\.mjs$/i;
const ROLLOUT = /(^|\/)deploy\/rollout\.sh$|^rollout\.sh$/i;

/**
 * The raw read shapes each agent's own file already allows, matched against the whole remote
 * command (one quoted argument after `ssh fmip-prod`). Anchored, with no room for `;`, `|`, `>`,
 * `$(` or a quote: anything else on the server goes through the six scripts.
 */
const RAW_SSH = {
  // ops-release.md: `bash deploy/check-setup.sh` on the server. ops-check/SKILL.md: `git log
  // --oneline -2` on the server (the rollback), `docker system df` and `docker builder du`.
  'ops-release': [
    /^(cd \/opt\/fmip && )?bash deploy\/check-setup\.sh( 2>&1)?$/,
    /^(cd \/opt\/fmip && )?git log --oneline -\d{1,2}( 2>&1)?$/,
    /^docker system df( -v)?( 2>&1)?$/,
    /^docker builder du( 2>&1)?$/,
  ],
  // security.md: "listing, `ss`, `sshd -T`, `ufw status`, `curl -I`" (sudo -n as server-hardening.sh has it).
  security: [
    /^ss -[a-zA-Z]+( 2>&1)?$/,
    /^(sudo -n )?sshd -T( 2>&1)?$/,
    /^(sudo -n )?ufw status( verbose| numbered)?( 2>&1)?$/,
    /^curl -(I|sI|Is)( (-m|--max-time) \d+)? https?:\/\/[\w.:/%?=&~+,@-]+$/,
    /^ls( -[a-zA-Z]+)?( \/[\w./-]*)+( 2>&1)?$/,
  ],
  // model-scientist.md and model-watch/SKILL.md: the lab's logs, `~/fmip-lab/` on the server, read only.
  'model-scientist': [
    /^(ls|cat|head|tail|wc|du|stat)( -[a-zA-Z0-9]+| \d+)*( (~|\$HOME)\/fmip-lab(\/[\w*-][\w.*-]*)*\/?)+( 2>&1)?$/,
  ],
};
const SSH_VALUE_OPTIONS = new Set(['-o', '-i', '-p', '-l', '-F', '-J', '-L', '-R', '-D', '-E', '-b', '-c', '-m', '-S', '-W', '-w', '-B', '-e', '-I', '-O', '-Q']);
const SSH_PLAIN_OPTIONS = new Set(['-n', '-T', '-q', '-4', '-6', '-x', '-a', '-k']);
const SSH_O_VALUES = /^(BatchMode=yes|ConnectTimeout=\d+|ServerAliveInterval=\d+|ServerAliveCountMax=\d+|StrictHostKeyChecking=(yes|accept-new)|LogLevel=\w+)$/i;

/** git verbs that only read. Everything else is refused; the dual-use ones are judged below. */
const GIT_READ = new Set([
  'status', 'diff', 'log', 'show', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'ls-remote', 'cat-file', 'blame', 'annotate',
  'grep', 'shortlog', 'describe', 'merge-base', 'name-rev', 'for-each-ref', 'show-ref', 'show-branch', 'diff-tree', 'diff-index',
  'diff-files', 'range-diff', 'cherry', 'whatchanged', 'verify-commit', 'verify-tag', 'check-ignore', 'check-attr',
  'check-ref-format', 'count-objects', 'var', 'version', 'help', 'fsck', 'fetch', 'branch', 'tag', 'stash', 'worktree', 'remote',
  'config', 'reflog', 'symbolic-ref',
]);
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env', '--attr-source']);
const GIT_LISTING = /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at|--format|--sort|-a|-r|--all|--remotes|-n\d*|-v|--verify)(=.*)?$/;
const GIT_BRANCH_WRITE = /^(-[a-zA-Z]*[dDmMcCfut][a-zA-Z]*|--delete|--move|--copy|--force|--set-upstream-to|--unset-upstream|--edit-description|--track|--no-track|--create-reflog)(=.*)?$/;
const GIT_TAG_WRITE = /^(-[a-zA-Z]*[adsfmFeu][a-zA-Z]*|--annotate|--delete|--sign|--force|--message|--file|--edit|--local-user|--create-reflog|--cleanup)(=.*)?$/;

/** gh commands that only read: group -> verbs (null: every verb). */
const GH_READ = {
  pr: ['list', 'view', 'diff', 'checks', 'status'],
  issue: ['list', 'view', 'status'],
  run: ['list', 'view', 'watch'],
  repo: ['view', 'list'],
  workflow: ['list', 'view'],
  label: ['list'],
  cache: ['list'],
  ruleset: ['list', 'view', 'check'],
  search: null,
  status: null,
  version: null,
  help: null,
};
const PUBLISHER_READ = new Set(['lab-check', 'providers-check']);

const SQL_WRITE =
  /\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE|GRANT|REVOKE|MERGE|COPY|REINDEX|VACUUM|REFRESH|CALL|LOCK|SETVAL|NEXTVAL)\b|\bDO\s*\$|transaction_read_only|\bREAD\s+WRITE\b|\\(copy|i|ir|include|o|w|gexec|!)(?![a-z])/i;

/** For text the lexer cannot enter (an interpreter's inline code, a shell fed by a pipe). */
const OPAQUE = [
  [/\bgit(\.exe)?['"]?(\s+-[Cc]\s+\S+)*[\s,'"[(]+(commit|push|pull|merge|rebase|reset|checkout|switch|restore|stash|tag|cherry-pick|revert|apply|am|add|rm|mv|clean|worktree|update-ref)\b/, 'changes the repository or its working tree through git'],
  [/\bgh(\.exe)?['"]?[\s,'"[(]+(pr|issue|release|repo|run|workflow|secret|variable|auth|gist|label|api)\b/, 'calls gh'],
  [/\b(ssh|scp|sftp|rsync)\b|\bfmip-prod\b/, 'reaches another machine'],
  [/\bpsql\b|\bpg_restore\b|\bdropdb\b/, 'runs SQL outside data-audit/run.sh'],
  [/publish\.ts['"]?[\s,'"[(]+(?!lab-check\b|providers-check\b)[a-z]/, 'writes to or syncs the agents console'],
  [/deploy\/rollout\.sh/, 'runs the deploy'],
  [/[\\/]ops[\\/]+findings\b/i, 'names the findings folder (finding.mjs is its only door; read it with cat, grep, jq or `finding.mjs list`)'],
];

const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{', '}', 'time', 'function']);
const READERS = new Set([
  'echo', 'printf', 'cat', 'type', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'head', 'tail', 'less', 'more', 'wc', 'ls', 'll', 'dir',
  'tree', 'jq', 'yq', 'cut', 'sort', 'uniq', 'tr', 'test', '[', '[[', ']]', 'diff', 'cmp', 'comm', 'file', 'stat', 'basename', 'dirname',
  'realpath', 'readlink', 'date', 'sleep', 'true', 'false', 'pwd', 'which', 'where', 'whereis', 'export', 'set', 'unset', 'read',
  'local', 'declare', 'typeset', 'readonly', 'return', 'exit', 'break', 'continue', 'shift', 'for', 'case', 'esac', 'select', 'fi',
  'done', 'wait', 'df', 'du', 'ps', 'uname', 'whoami', 'hostname', 'id', 'md5sum', 'sha1sum', 'sha256sum', 'xxd', 'od',
  'hexdump', 'strings', 'nl', 'tac', 'rev', 'column', 'fold', 'paste', 'join', 'expr', 'seq', 'clear', 'in',
  'get-content', 'gc', 'get-childitem', 'gci', 'select-string', 'sls', 'write-output', 'write-host', 'test-path', 'get-item',
  'get-date', 'measure-object', 'select-object', 'sort-object', 'where-object', 'foreach-object', 'format-table', 'format-list',
  'out-null', 'out-string', 'convertfrom-json', 'convertto-json', 'get-command', 'resolve-path', 'split-path', 'join-path',
  'start-sleep', 'get-location', 'get-process', 'foreach',
]);
/**
 * Commands whose arguments name files they change. `write`: every argument is a target, judged
 * for the controls and the findings files. `copy`: the destination (the last argument, or
 * -t / -Destination) is the target; `move`: every argument is. For those two the whole
 * repository is closed as well.
 */
const WRITERS = {
  tee: 'write', touch: 'write', truncate: 'write', chmod: 'write', chown: 'write', 'set-content': 'write', sc: 'write',
  'add-content': 'write', ac: 'write', 'out-file': 'write', 'new-item': 'write', ni: 'write', 'clear-content': 'write', clc: 'write',
  mkdir: 'write', md: 'write', // a new folder is a write (rev-2026-12-01-25)
  cp: 'copy', install: 'copy', 'copy-item': 'copy', cpi: 'copy', copy: 'copy', xcopy: 'copy', robocopy: 'copy',
  mv: 'move', 'move-item': 'move', mi: 'move', move: 'move', 'rename-item': 'move', rni: 'move', ren: 'move',
};
/** PowerShell parameters whose value is not a path. */
const PS_VALUE_PARAMETERS = /^-(value|encoding|filter|include|exclude|itemtype|type|credential|stream|delimiter|width|name)$/i;
const LINK_TYPES = /^(junction|symboliclink|hardlink)$/i;
/** PowerShell's and cmd's redirect targets that are no file (`2> $null`, `> nul`): never "in the repository". */
const NULL_DEVICE = /^(\$null|\$\{null\}|nul:?|con:?)$/i;
/** PowerShell calling .NET to write, remove, move or link a file (WebClient's DownloadFile, an object's Save: rev-2026-12-01-25): the paths on its line are judged. */
const NET_CHANGE =
  /\]::\s*(write|append)all\w*\s*\(|\]::\s*(create\w*|copy|move|delete\w*|replace|setattributes|openwrite)\s*\(|\.\s*(delete|moveto|copyto|createasymboliclink|createsubdirectory|appendtext|createtext|openwrite|downloadfile\w*|save|saveas|writeto)\s*\(|\b(foreach-object|foreach|%)\s+(-membername\s+)?['"]?(delete|moveto|copyto)\b/i;
const CD_NAMES = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl', 'push-location', 'popd', 'pop-location']);
/** Build files a test run leaves in the checkout: the only files a team agent may remove there, one by one (T-1885). */
const BUILD_FILES = /(^|\/)([^/]+\.tsbuildinfo|\.eslintcache)$/;
/** A CLAUDE.md or CLAUDE.local.md: instructions the maintainer's sessions load. */
const INSTRUCTIONS = /(^|\/)claude(\.local)?\.md$/;
/** A cmd or Windows switch, `/s` or (Git Bash, which would turn `/s` into a drive) `//s`. */
const SWITCH = /^\/{1,2}[a-zA-Z]$/;
const REMOVERS = new Set(['rm', 'del', 'erase', 'rd', 'rmdir', 'ri', 'remove-item', 'unlink', 'shred']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ash', 'ksh', 'fish']);
/** Programs that run another program or code from their words (Start-Process of one: T-1993). */
const CARRIER = /^(?:(?:python|pythonw|pypy)\d*(?:\.\d+)*w?|pyw|powershell|pwsh|cmd|npx|pnpm|pnpx|yarn|bunx|npm|uv|uvx|pipx|pipenv|poetry|pdm|hatch|corepack|wsl|env|make|gmake|xargs|busybox)$/;
const INTERPRETERS = new Set(['node', 'nodejs', 'deno', 'bun', 'tsx', 'ts-node', 'python', 'python3', 'py', 'perl', 'ruby', 'php', 'lua']);
const AWKS = new Set(['awk', 'gawk', 'mawk']);
const REMOTE_TOOLS = new Set(['scp', 'sftp', 'pscp', 'plink', 'putty', 'mosh', 'telnet', 'autossh', 'sshpass']);
const DB_WRITERS = new Set(['pg_restore', 'createdb', 'dropdb', 'createuser', 'dropuser']);
/** Looked for among the arguments of a command this file does not know (a wrapper it has not met). */
const SENSITIVE = new Set(['git', 'gh', 'ssh', 'scp', 'sftp', 'psql']);

class Deny extends Error {}
const deny = (why) => {
  throw new Deny(why);
};

/**
 * The whole call's budget (T-1981). A call the hook does not answer within its 60 s timeout is a
 * "non-blocking error" and goes ahead, so a line built to be slow to judge would run unjudged: past
 * the budget it is refused instead. `work` counts path judgements (shellPlaces) and loop words put
 * in; `ms` is the clock (TEAM_GUARD_BUDGET_MS may only lower it, for the tests); `bytes` the text.
 */
const BUDGET = { work: 50000, ms: Math.min(15000, Number(process.env.TEAM_GUARD_BUDGET_MS) || 15000), bytes: 256 * 1024 };
const SPENT = { work: 0, since: Date.now() };
function work() {
  SPENT.work++;
  if (SPENT.work > BUDGET.work) deny(`takes more than the guard's budget to judge (${BUDGET.work} path judgements in one call): split it into smaller commands, or name the files outright`);
  // The clock on every unit (review rev-2026-11-29-03, round 2): no unit is long, and a reading costs nanoseconds.
  if (Date.now() - SPENT.since > BUDGET.ms) deny(`takes longer than the guard's ${BUDGET.ms / 1000} s budget to judge: split it into smaller commands`);
}

/**
 * Filled once the caller is known to be a team agent. `memory`: the memory folder's real path
 * when it is the known target (what a write may use); `memoryAny`: wherever it lands now, if
 * outside the repository (what no write may touch). `anchors`: the roots, their known targets
 * and the memory folder, never removed, moved or linked over.
 */
const S = {
  agent: '', tmp: '', home: '', homes: [], repo: '', memory: '', memoryAny: '', scratch: false, temps: [], shellTemps: [], pool: [],
  writeRoots: WRITE_ROOTS, findings: [FINDINGS], anchors: [],
};

// ---------------------------------------------------------------------------------------------
// Paths. String work only (never node:path), so a verdict is the same on every machine.

/**
 * A path as one lower-case, forward-slash, dot-resolved string: `E:\FMIP\ops`, `E:/FMIP/ops`,
 * `/e/FMIP/ops` (Git Bash) and `/mnt/e/FMIP/ops` (WSL) all become `e:/fmip/ops`. Relative paths
 * are joined to `cwd`; null when the path cannot be placed. `shell` also expands the few
 * variables a shell would (`$TEMP`, `~`, `$CLAUDE_PROJECT_DIR`) and Git Bash's `/tmp`.
 */
function normPath(value, cwd, shell = false) {
  return canonPath(value, cwd, shell)?.toLowerCase() ?? null;
}

/**
 * normPath with the letters' case kept, for the places that ask the file system (realPath).
 * `physical`: a `..` is applied to the real path of what comes before it, as Git Bash (MSYS)
 * does, so `/e/FMIP/ops/..` is E:/FMIP/fmip-ops when E:/FMIP/ops is a junction (T-1951).
 */
/** A path part without its trailing dots and spaces, in one pass (`/[. ]+$/` is quadratic on a long run of spaces: rev-2026-11-30-01). */
function trimDotsSpaces(part) {
  let end = part.length;
  while (end > 0 && (part[end - 1] === '.' || part[end - 1] === ' ')) end--;
  return end === part.length ? part : part.slice(0, end);
}

function canonPath(value, cwd, shell = false, physical = false) {
  let s = String(value ?? '').trim().replace(/\\/g, '/');
  if (s === '') return null;
  s = s.replace(/^\/\/[?.]\//, '');
  if (shell) {
    s = s
      .replace(/^(\$\{?(env:)?(TEMP|TMP|TMPDIR)\}?|%(TEMP|TMP)%)(?=\/|$)/i, S.tmp)
      .replace(/^(~|\$\{?(env:)?(HOME|USERPROFILE)\}?|%USERPROFILE%)(?=\/|$)/i, S.home)
      .replace(/^(\$\{?(env:)?CLAUDE_PROJECT_DIR\}?|%CLAUDE_PROJECT_DIR%)(?=\/|$)/i, S.repo)
      .replace(/^\/tmp(?=\/|$)/i, S.tmp);
    if (cwd) s = s.replace(/^\$\{?PWD\}?(?=\/|$)/i, cwd);
  }
  s = s.replace(/^\/(mnt|cygdrive)\/([a-zA-Z])(?=\/|$)/, '$2:').replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:');
  if (/^[a-zA-Z]:[^/]/.test(s)) return null; // `E:foo`, relative to that drive's own folder
  if (!/^[a-zA-Z]:(\/|$)/.test(s) && !s.startsWith('/')) {
    if (!cwd) return null;
    s = `${cwd}/${s}`;
  }
  const unc = s.startsWith('//');
  const lead = unc ? '//' : s.startsWith('/') ? '/' : '';
  const out = [];
  for (const part of s.split('/')) {
    const seg = part === '.' || part === '..' ? part : trimDotsSpaces(part); // Windows drops trailing dots and spaces
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      const head = `${lead}${out.join('/')}`;
      if (physical && out.length > 0 && resolvable(head)) out.splice(0, out.length, ...realCase(head).split('/').filter(Boolean));
      if (out.length > 1 || (out.length === 1 && !/^[a-zA-Z]:$/.test(out[0]))) out.pop();
      continue;
    }
    out.push(seg);
  }
  const joined = out.join('/');
  if (/^[a-zA-Z]:/.test(joined)) return joined;
  return `${unc ? '//' : '/'}${joined}`;
}

/**
 * A path the file system can be asked about without guessing: a drive path, or on a system
 * without drives an absolute one. (On Windows `/usr/x` is Git Bash's own folder, not E:/usr/x.)
 */
const resolvable = (p) => /^[a-zA-Z]:(\/|$)/.test(p) || (process.platform !== 'win32' && p.startsWith('/') && !p.startsWith('//'));

/**
 * Where a path really lands: the real path of the deepest folder on it that exists (links,
 * junctions and 8.3 short names resolved by the file system), then the rest as written. This
 * machine has a junction on C: that points at the project, so the same repository file has two
 * spellings; a junction made under E:/FMIP/ops/ would be a third. Network paths are not asked.
 */
function realCase(canon) {
  if (canon.startsWith('//')) return canon;
  const parts = canon.split('/');
  for (let keep = parts.length; keep >= 1; keep--) {
    const head = parts.slice(0, keep).join('/');
    const real = realOf(/^[a-zA-Z]:$/.test(head) || head === '' ? `${head}/` : head);
    if (real !== null) return canonPath([real.replace(/\\/g, '/').replace(/\/+$/, ''), ...parts.slice(keep)].join('/'), null) ?? canon;
    // not there (yet): its parent decides
  }
  return canon;
}

/**
 * The file system's answer for one folder, asked once per call (T-1980: a loop's words, each
 * judged in up to four spellings, share their folders), or null where nothing is there.
 */
const REAL = new Map();
function realOf(p) {
  if (!REAL.has(p)) {
    try {
      REAL.set(p, realpathSync.native(p));
    } catch {
      REAL.set(p, null);
    }
  }
  return REAL.get(p);
}
const realPath = (canon) => realCase(canon).toLowerCase();

/** Where the shell's process stands for a relative path: Git Bash may stand in a junction's target. */
const pcwdOf = (ctx) => (ctx.pcwd === undefined ? ctx.cwd : ctx.pcwd);

/**
 * The folders the shell may stand in at this point of a line (T-1981): the one it stands in if
 * every `cd` so far worked (`cwd`, `pcwd`), and `alts`, the others it may still be in (a `cd`
 * that failed, a block that may or may not have run). Each is `{ cwd, pcwd }`; null is a folder
 * the guard cannot know (after `cd "$X"`, `cd -`, `popd`), where a relative write is refused.
 */
const statesOf = (ctx) => [{ cwd: ctx.cwd ?? null, pcwd: pcwdOf(ctx) ?? null }, ...(ctx.alts ?? [])];
const MAX_STATES = 8;
function setStates(ctx, list) {
  const seen = new Map();
  for (const s of list) seen.set(`${s.cwd}\0${s.pcwd}`, s);
  let u = [...seen.values()];
  if (u.length > MAX_STATES) u = [...u.slice(0, MAX_STATES - 1), { cwd: null, pcwd: null }]; // too many to follow: unknown
  ctx.cwd = u[0].cwd;
  ctx.pcwd = u[0].pcwd;
  ctx.alts = u.slice(1);
}
const unionStates = (...lists) => {
  const holder = {};
  setStates(holder, lists.flat());
  return statesOf(holder);
};

/**
 * Every place a shell path may land, lower-case: as written, and where it really lands; for Git
 * Bash also with each `..` applied physically, from the folder `cd` named and from the one it
 * may have reached (bash's `cd` is logical, but falls back to the physical folder); from every
 * folder the shell may stand in. Empty when the path cannot be placed.
 */
function shellPlaces(raw, ctx) {
  work();
  const out = new Set();
  for (const st of statesOf(ctx)) {
    for (const base of new Set([st.cwd, st.pcwd])) {
      for (const physical of ctx.ps ? [false] : [false, true]) {
        const c = canonPath(raw, base, true, physical);
        if (c === null) continue;
        out.add(c.toLowerCase());
        out.add(resolvable(c) ? realPath(c) : c.toLowerCase());
      }
    }
  }
  for (const p of [...out]) for (const q of globReach(p)) out.add(q);
  return [...out];
}

/**
 * A path with a wildcard in a folder of its own (`/e/FMIP/fmi?/docs/a.md`, `E:/FMIP/fm*`) may be one
 * of the places the guard closes (review rev-2026-11-29-09): for each such place whose folders the
 * glob's folders match, the path as it lands there (or, shorter, the folder it names, which holds it).
 */
function globReach(p) {
  if (!/[*?[]/.test(p)) return [];
  const segs = p.split('/');
  const roots = [S.repo, OPS_REPO, ...S.writeRoots, ...S.findings, ...S.anchors, ...S.homes.map((h) => `${h}/.claude`), ...S.homes.map((h) => `${h}/.claude.json`), S.memoryAny].filter(Boolean);
  const out = [];
  for (const root of new Set(roots)) {
    const rs = root.split('/');
    const k = Math.min(segs.length, rs.length);
    let matches = true;
    for (let i = 0; i < k && matches; i++) {
      if (!/[*?[]/.test(segs[i])) matches = segs[i] === rs[i];
      else {
        const toks = globTokens(segs[i]);
        matches = toks === null || globMatch(toks, rs[i]);
      }
    }
    if (matches) out.push(segs.length >= rs.length ? [...rs, ...segs.slice(rs.length)].join('/') : rs.slice(0, segs.length).join('/'));
  }
  return out;
}

/** A path every folder the shell may stand in can place, with none of `bad` in it (`$`, a wildcard). */
const placedEverywhere = (raw, ctx, bad = /[$`]/) =>
  raw !== undefined && statesOf(ctx).every((s) => {
    const p = normPath(raw, s.cwd, true);
    return p !== null && !bad.test(p);
  });

/**
 * A relative path (or a drive-relative one, `E:x`) where the folder it is relative to cannot be
 * known: after a `cd` the guard cannot place, `cd -`, `popd`, or a block that may have moved the
 * shell (T-1981). Written, copied, moved or removed, it is refused: the guard fails closed.
 */
function relativeUnknown(raw, ctx) {
  const t = String(raw ?? '').trim();
  if (t === '' || unexpanded(t) || canonPath(t, null, true) !== null) return false;
  return canonPath(t, 'c:/', true) === null || statesOf(ctx).some((s) => s.cwd === null || s.pcwd === null);
}

/** A `cd`: the folder as bash names it (logical) and the one Git Bash may really stand in. */
function moveTo(ctx, to) {
  const logical = to === undefined ? null : normPath(to, ctx.cwd, true);
  const physical = to === undefined || ctx.ps ? logical : (canonPath(to, pcwdOf(ctx), true, true)?.toLowerCase() ?? null);
  const clean = (p) => (p !== null && /[$`*?]/.test(p) ? null : p);
  return { cwd: clean(logical), pcwd: clean(physical) };
}

/**
 * A `cd` (T-1981): every folder the shell may stand in moves to the target, `-P` or not, each
 * spelling of it once a loop or an assignment fills it (`D=<scratch>/x; cd "$D"`), and
 * `$(mktemp -d)` where mktemp makes it. `cd` alone goes home, `cd -` to `$OLDPWD`; `popd`, a bare
 * `pushd` and a target the guard cannot place leave a folder it cannot know. `$OLDPWD` is bound to
 * where the shell stood.
 */
function cdTo(name, args, c, ctx) {
  const before = statesOf(ctx);
  const target = cdTarget(name, args, ctx);
  if (target === undefined) return; // `pushd -n`, `Set-Location -StackName x`: the folder stays
  let tos;
  if (target === null) tos = [null];
  else if (target === '-') tos = (ctx.loops?.get('OLDPWD') ?? [{ words: [null] }]).flatMap((b) => (b.fed ? [null] : b.words));
  else {
    const { forms, feeds } = expandWord(target, c, ctx);
    tos = forms.length + feeds.length === 0 ? [target] : [...forms, ...(feeds.length > 0 ? [null] : [])];
    // CDPATH set on the line or in the environment sends a bare relative name elsewhere first.
    const bare = (to) => to !== null && !/^([/\\~$%]|[a-zA-Z]:|\.\.?([/\\]|$))/.test(to);
    if (!ctx.ps && (ctx.loops?.has('CDPATH') || process.env.CDPATH) && tos.some(bare)) tos = [null];
  }
  if (ctx.cmdExe && name !== 'pushd' && !cdTarget.drive) {
    // cmd's cd without /d to another drive leaves the shell where it is but sets that drive's folder,
    // which a later `X:` goes to (review rev-2026-11-29-06): both stay possible.
    const drive = (p) => (/^[a-zA-Z]:/.test(p ?? '') ? p.slice(0, 2).toLowerCase() : null);
    setStates(ctx, before.flatMap((s) => tos.flatMap((to) => {
      const moved = movedTo({ ps: true, cwd: s.cwd, pcwd: s.pcwd, alts: [] }, [to])[0];
      return to !== null && drive(to) !== null && drive(to) !== drive(s.cwd) ? [s, moved] : [moved];
    })));
  } else setStates(ctx, movedTo(ctx, tos));
  ctx.loops?.set('OLDPWD', [{ words: before.map((s) => s.cwd ?? '$()'), subs: [] }]);
}

/**
 * Where a cd-like command sends the shell, read only in the forms the guard models exactly
 * (T-1981, review rev-2026-11-29-04); anything else is null, a folder it cannot know, so a
 * relative write after it is refused. Undefined: the folder stays (`pushd -n`, `-StackName`).
 * '-' is `$OLDPWD`. `cdTarget.drive` says whether cmd's `/d` was given.
 *   - bash cd: `-L`, `-P`, `-e`, `-@`, `--`; one operand (none: home); pushd: `-n` stays, `+N`/`-N`
 *     and none are unknown; popd is unknown.
 *   - cmd: cd and chdir with `/d`; pushd moves drives too; popd is unknown.
 *   - PowerShell: -Path, -LiteralPath (also as `-Path:x`), one positional; -StackName alone stays;
 *     -PassThru; any other parameter, a splat, no path, `-` or `+`, and Pop-Location are unknown.
 */
function cdTarget(name, args, ctx) {
  cdTarget.drive = false;
  if (name === 'popd' || name === 'pop-location') return args.includes('-n') && !ctx.ps ? undefined : null;
  const operands = [];
  if (ctx.ps && !ctx.cmdExe) {
    let stack = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const m = /^-([a-z]+)(?::([\s\S]*))?$/i.exec(a);
      if (a.startsWith('@')) return null;
      if (m === null) operands.push(a);
      else if (/^(p|pa|pat|path|l|li|lit|lite|liter|litera|literal|literalp|literalpa|literalpat|literalpath|lp|pspath)$/i.test(m[1])) operands.push(m[2] ?? args[++i] ?? '');
      else if (/^(s|st|sta|stac|stack|stackn|stackna|stacknam|stackname)$/i.test(m[1])) {
        stack = true;
        if (m[2] === undefined) i++;
      } else if (!/^(passthru|pas|pass|passt|passth|passthr)$/i.test(m[1])) return null;
    }
    if (operands.length === 0) return stack ? undefined : null;
    return operands.length === 1 && !/^[-+]$/.test(operands[0]) ? operands[0] : null;
  }
  if (ctx.cmdExe) {
    for (const a of args) {
      if (/^\/d$/i.test(a)) cdTarget.drive = true;
      else if (a.startsWith('/') && /^\/[a-z?]$/i.test(a)) return null;
      else operands.push(a);
    }
    if (operands.length === 0) return undefined; // cmd's bare cd prints the folder
    return operands.length === 1 ? operands[0] : null;
  }
  let stay = false;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      i++;
      break;
    }
    if (a === '-' || !a.startsWith('-')) break;
    if ((name === 'pushd' || name === 'push-location') && a === '-n') stay = true;
    else if (!/^-[LPe@]+$/.test(a)) return null;
  }
  operands.push(...args.slice(i));
  if (operands.length > 1) return null;
  if (name === 'pushd' || name === 'push-location') {
    if (operands.length === 0 || /^[+-]\d+$/.test(operands[0])) return null;
    return stay ? undefined : operands[0];
  }
  return operands.length === 0 ? '~' : operands[0];
}

/** Every folder the shell may stand in, moved by `cd <each of tos>` (a target null: unknown). */
const movedTo = (ctx, tos) => statesOf(ctx).flatMap((s) => tos.map((to) => (to === null ? { cwd: null, pcwd: null } : moveTo({ ps: ctx.ps, cwd: s.cwd, pcwd: s.pcwd }, to))));

const inside = (root, p) => Boolean(root) && p.startsWith(`${root}/`);
const within = (root, p) => p === root || inside(root, p);
/** The findings folder, as written or where it really lands (E:/FMIP/ops is a junction; T-1949). */
const inFindings = (p) => S.findings.some((root) => within(root, p));
/** The scratchpad and <temp>/claude/ for the file tools; the whole temp folder for the shell. */
const inTemp = (p, roots = S.temps) => roots.some((root) => inside(root, p));

/** Inside `.claude/agent-memory/<agent>/` of the main checkout or of one of its worktrees: whose. */
function memoryOwner(p, memory = S.memory) {
  if (inside(memory, p)) return p.slice(memory.length + 1).match(/^([^/]+)\/./)?.[1] ?? null;
  if (!inside(S.repo, p)) return null;
  const rel = p.slice(S.repo.length + 1).replace(/^\.claude\/worktrees\/[^/]+\//, '');
  const m = rel.match(/^\.claude\/agent-memory\/([^/]+)\/./);
  return m ? m[1] : null;
}

function checkFilePath(value, cwd) {
  const shown = String(value ?? '');
  if (shown.trim() === '') deny('names no file to write');
  const written = canonPath(shown, cwd);
  if (written === null) deny(`writes to a path the guard cannot place (${shown})`);
  if (written.split('/').some((seg, i) => /~\d/.test(seg) || /[*?"<>|]/.test(seg) || (i > 0 && seg.includes(':')))) {
    deny(`writes to a path with a short name, a stream or a wildcard in it (${shown})`);
  }
  const p = realPath(written);
  const lands = p === written.toLowerCase() ? shown : `${shown}, which lands in ${p}`;
  if (maintainerFile(written.toLowerCase()) || maintainerFile(p)) deny(MAINTAINER_WHY(lands));
  if (inFindings(p)) deny('writes a findings file directly (finding.mjs validates and appends; it is the only door)');
  // The repository first: a checkout that itself lives under the temp folder is still the repository.
  const allowed = within(S.repo, p) || within(S.memory, p) ? memoryOwner(p) === S.agent : S.writeRoots.some((root) => inside(root, p)) || inTemp(p);
  if (!allowed) deny(`writes outside its folders (${lands}); a team agent writes only under E:/FMIP/ops/, E:/FMIP/data-audit/, its scratchpad and its own memory`);
}

const CONTROLS = /(^|\/)\.claude(\/(settings(\.local)?\.json|hooks|agents|skills)(\/.*)?)?$/;
const MEMORY_TEXT = /(^|\/)\.claude\/agent-memory(\/([^/]+))?(\/|$)/;

/** A copy of the repository in the scratchpad (a pull request's tree) is nobody's control or memory. */
const scratchCopyAt = (p) => !within(S.repo, p) && inTemp(p, S.shellTemps);

/**
 * The maintainer's own instructions, settings and memory, named outright rather than reached
 * through whatever junction a folder happens to be (T-1951): everything under <home>/.claude/
 * (CLAUDE.md, settings*.json, projects/<key>/memory/, commands, agents, transcripts),
 * <home>/.claude.json, any CLAUDE.md or CLAUDE.local.md outside the temp folder (E:/FMIP/CLAUDE.md
 * is loaded by every session under it), and the private ops repository's memory/ folder.
 */
function maintainerFile(p, read = false) {
  if (S.homes.some((h) => within(`${h}/.claude`, p) || p === `${h}/.claude.json` || p.startsWith(`${h}/.claude.json.`))) return true;
  if (within(`${OPS_REPO}/memory`, p)) return true;
  // `read`: a program handed the path may only read it; the checkout's own CLAUDE.md is read by many.
  return INSTRUCTIONS.test(p) && !scratchCopyAt(p) && !(read && within(S.repo, p));
}
const MAINTAINER_WHY = (what) =>
  `writes the maintainer's own instructions, settings or memory (${what}: ~/.claude/, ~/.claude.json, a CLAUDE.md, the ops repository's memory/), which a team agent never changes`;

/** A placed path in another agent's memory (or the memory folder itself), by its text or where it lands. */
function otherMemory(p) {
  const owner = scratchCopyAt(p) ? null : p.match(MEMORY_TEXT);
  if (owner && owner[3] !== S.agent) return true;
  return within(S.memoryAny, p) && memoryOwner(`${p}/x`, S.memoryAny) !== S.agent;
}

/** A path that starts with a variable or a command's output the guard does not expand (`"$OUT"`, `$(ls)`, `"$@"`). */
function unexpanded(raw) {
  const t = String(raw ?? '').trim();
  return /^[$%]/.test(t) && !/^\$\{?PWD\}?([\\/]|$)/i.test(t) && normPath(t, null, true) === null;
}

/**
 * A path the shell is about to change (a redirect, tee, Set-Content, cp's destination, mv, rm,
 * sed -i, tar -x). Closed: the .claude controls, another agent's memory, the findings files
 * (appending too: finding.mjs is the only door), the whole repository, the agent's own memory
 * apart (T-1951: a shell write is judged like a file tool's), and the private ops repository the
 * roots land in, outside them (its .git/hooks), and the maintainer's own files (maintainerFile).
 * Each place the path may land is judged (shellPlaces). `mode`:
 *   'write'  a redirect, tee, Set-Content, sed -i: all of the above; a target that starts with a
 *            variable the guard does not expand (`> "$OUT"`) is judged by its text and the old rules;
 *   'copy'   cp's and mv's paths, install, rsync's destination, tar -x: as 'write', and a variable
 *            path is placed in the current folder (`mv "$f" /tmp/` in the checkout), as before T-1951;
 *   'remove' as 'write', but a build file (tsconfig.tsbuildinfo) may be removed from the checkout;
 *   'maybe'  a word that is only perhaps a path (sed's script, Set-Content's value): the old rules.
 */
function checkShellTarget(value, ctx, mode = 'write') {
  const raw = String(value ?? '');
  if (ctx.ps && NULL_DEVICE.test(raw.trim())) mode = 'maybe';
  if (mode !== 'maybe' && relativeUnknown(raw, ctx)) {
    deny(`writes, copies, moves or removes a relative path (${raw}) where the folder it is relative to cannot be known (after a cd the guard cannot place, cd -, popd, or a block that may have moved the shell): give its full path`);
  }
  const places = shellPlaces(raw, ctx);
  if (places.length === 0) {
    const text = raw.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (CONTROLS.test(text)) deny('changes the team\'s own controls through the shell (.claude, its settings, hooks, agents or skills)');
    const owner = text.match(MEMORY_TEXT);
    if (owner && owner[3] !== S.agent) deny('changes another agent\'s memory');
    if (/(^|\/)ops\/+findings(\/|$)/.test(text)) {
      deny('writes, moves or removes a findings file from the shell (the only door is `node .claude/skills/team-charter/bin/finding.mjs`)');
    }
    if (mode !== 'maybe' && (/(^|\/)\.claude\/projects\/[^/]+\/memory(\/|$)|(^|\/)\.claude\.json$/.test(text) || INSTRUCTIONS.test(text))) deny(MAINTAINER_WHY(raw));
    return;
  }
  // `> "$OUT"`: a variable the guard does not expand may well hold an absolute path.
  const variable = unexpanded(raw);
  const unplaced = mode === 'maybe' || (variable && mode !== 'copy');
  const closeRepo = !unplaced;
  for (const p of places) {
    const lands = p === places[0] ? '' : `, which lands in ${p}`;
    if (!unplaced && maintainerFile(p)) deny(MAINTAINER_WHY(`${raw}${lands}`));
    if (!unplaced && within(OPS_REPO, p) && !S.writeRoots.some((root) => within(root, p)) && !within(S.memoryAny, p)) {
      deny(`writes, copies, moves, removes or unpacks into the private ops repository outside the team's folders from the shell (${raw}${lands})`);
    }
    if (!scratchCopyAt(p) && CONTROLS.test(p)) deny('changes the team\'s own controls through the shell (.claude, its settings, hooks, agents or skills)');
    if (otherMemory(p)) deny(`changes another agent's memory (${raw}${lands})`);
    if (inFindings(p)) {
      deny(`writes, moves or removes a findings file from the shell (${raw}${lands}; the only door is \`node .claude/skills/team-charter/bin/finding.mjs\`)`);
    }
    if (closeRepo && within(S.repo, p) && memoryOwner(`${p}/x`) !== S.agent && !(mode === 'remove' && BUILD_FILES.test(p))) {
      const many =
        statesOf(ctx).length <= 1
          ? ''
          : ctx.ps
            ? "; the shell may still stand in more than one folder here (a Set-Location that failed): give the full path, or set $ErrorActionPreference = 'Stop' first"
            : '; the shell may still stand in more than one folder here (a cd joined with ; or || may have failed): join it with &&, add `|| exit 1`, or `set -e` first';
      deny(`writes, copies, moves, removes or unpacks into the repository from the shell (${raw}${lands}); a team agent never changes it, only its own memory there (and a build file such as tsconfig.tsbuildinfo may be removed)${many}`);
    }
  }
}

/**
 * A root of the team's folders, its known target, the memory folder, or a folder that holds one
 * (`strict`: only a folder that holds one): never removed, moved, re-linked or unpacked over, so
 * the junctions the guard trusts stay where they are (T-1951).
 */
function checkAnchor(value, ctx, strict = false) {
  for (const p of shellPlaces(String(value ?? ''), ctx)) {
    const hit = S.anchors.find((a) => (strict ? inside(p, a) : within(p, a)));
    if (hit) {
      deny(`removes, moves, links or unpacks over a root of the team's folders, its target or a folder that holds one (${value}, ${hit}); the junctions E:/FMIP/ops and .claude/agent-memory are the maintainer's`);
    }
  }
}

/** A place a team agent may put a pull request's code or an archive: the scratchpad or the temp folder. */
function checkTempTarget(value, ctx, what) {
  if (!placedEverywhere(value, ctx, /[$`*?]/)) deny(`${what} at a path the guard cannot place (${value ?? 'none given'})`);
  for (const q of shellPlaces(value, ctx)) if (within(S.repo, q) || !inTemp(q, S.shellTemps)) deny(`${what} outside the scratchpad and temp folders (${value})`);
}

// ---------------------------------------------------------------------------------------------
// The lexer: a command line as simple commands (words with their quotes removed), the texts of
// `$(...)` and backticks, heredoc bodies and redirect targets. Bash rules, or PowerShell's.

/**
 * `subs`: the texts of the command substitutions in its words and redirects, for a remover they
 * fill (T-1980). `before`: the separators and brackets between the previous command and this one
 * (`;`, `&&`, `||`, `|`, `&`, newline, `(`, `)` and in PowerShell `{`, `}`), from which the folder
 * the shell stands in is followed (T-1981); `sep`: the one that ends it.
 */
const newCommand = () => ({ words: [], redirects: [], heredocs: [], subs: [], pipedIn: false, before: [], sep: '' });

/** `text[from]` is just past `$(`: the text up to its closing bracket, and the index after it. */
function readBalanced(text, from, ps) {
  let depth = 1;
  for (let j = from; j < text.length; j++) {
    const ch = text[j];
    if ((ch === '\\' && !ps) || (ch === '`' && ps)) j++;
    else if (ch === "'") {
      const k = text.indexOf("'", j + 1);
      j = k < 0 ? text.length : k;
    } else if (ch === '"') {
      for (j++; j < text.length && text[j] !== '"'; j++) if ((text[j] === '\\' && !ps) || (text[j] === '`' && ps)) j++;
    } else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return [text.slice(from, j), j + 1];
  }
  return [text.slice(from), text.length];
}

function lex(text, ps) {
  const cmds = [];
  const subs = [];
  const pending = [];
  const n = text.length;
  let cur = newCommand();
  let word = null;
  let redir = null;
  let i = 0;

  const add = (s) => {
    word = (word ?? '') + s;
  };
  // A word in which the shell puts something in (`$x`, `${x}`, `$(...)` outside single quotes),
  // for an interpreter's code: there a `$` may be the shell's, not the program's (T-1984).
  let expands = false;
  const endWord = () => {
    if (word === null) return;
    if (redir) cur.redirects.push({ op: redir, target: word });
    else cur.words.push(word);
    if (expands) (cur.expands ??= new Set()).add(word);
    expands = false;
    redir = null;
    word = null;
  };
  const endCommand = (sep) => {
    endWord();
    redir = null;
    const kept = cur.words.length > 0 || cur.redirects.length > 0 || pending.some((p) => p.cmd === cur);
    const before = kept ? [] : cur.before; // `(:); rm y`: the brackets of an empty command still count
    if (kept) {
      cur.sep = sep;
      cmds.push(cur);
    }
    const from = kept && sep === '|' ? cur : null;
    cur = newCommand();
    cur.pipedIn = sep === '|';
    if (from) cur.from = from; // what feeds it: `echo "<code>" | python` (T-1984)
    cur.before = [...before, sep];
  };
  const closeTick = (j) => {
    while (j < n && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
    return Math.min(j, n);
  };
  const readDouble = (j) => {
    add('');
    for (; j < n; j++) {
      const c = text[j];
      if (c === '"') {
        if (ps && text[j + 1] === '"') {
          add('"');
          j++;
          continue;
        }
        return j + 1;
      }
      if (!ps && c === '\\' && j + 1 < n && '$`"\\\n'.includes(text[j + 1])) {
        if (text[j + 1] !== '\n') add(text[j + 1]);
        j++;
      } else if (ps && c === '`' && j + 1 < n) {
        add(text[j + 1]);
        j++;
      } else if (c === '$' && text[j + 1] === '(') {
        const [inner, k] = readBalanced(text, j + 2, ps);
        subs.push(inner);
        cur.subs.push(inner);
        add('$()');
        expands = true;
        j = k - 1;
      } else if (!ps && c === '`') {
        const k = closeTick(j + 1);
        cur.subs.push(text.slice(j + 1, k));
        subs.push(cur.subs.at(-1));
        add('$()');
        expands = true;
        j = k;
      } else {
        if (c === '$' && /[\w{@*#?!$-]/.test(text[j + 1] ?? '')) expands = true;
        add(c);
      }
    }
    return n;
  };
  const readHeredocs = (from) => {
    let pos = from;
    for (const p of pending) {
      let body = '';
      while (pos < n) {
        const eol = text.indexOf('\n', pos);
        const end = eol < 0 ? n : eol;
        const line = text.slice(pos, end).replace(/\r$/, '');
        pos = end + 1;
        if ((p.strip ? line.replace(/^\t+/, '') : line) === p.delim) break;
        body += `${line}\n`;
      }
      p.cmd.heredocs.push(body);
      if (!p.quoted && /\$|`/.test(body)) (p.cmd.expands ??= new Set()).add(body);
    }
    pending.length = 0;
    return Math.min(pos, n);
  };

  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '\n' || ch === '\r') {
      const bodies = ch === '\n' && pending.length > 0;
      endCommand('\n');
      i = bodies ? readHeredocs(i + 1) : i + 1;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      endWord();
      i++;
      continue;
    }
    if (ps && ch === '<' && next === '#') {
      const k = text.indexOf('#>', i + 2);
      i = k < 0 ? n : k + 2;
      continue;
    }
    if (ch === '#' && word === null) {
      const k = text.indexOf('\n', i);
      i = k < 0 ? n : k;
      continue;
    }
    if (!ps) {
      if (ch === '\\') {
        if (next === '\n') i += 2;
        else if (next === '\r' && text[i + 2] === '\n') i += 3;
        else {
          add(next ?? '');
          i += 2;
        }
        continue;
      }
      if (ch === "'") {
        const k = text.indexOf("'", i + 1);
        const end = k < 0 ? n : k;
        add(text.slice(i + 1, end));
        i = end + 1;
        continue;
      }
      if (ch === '$' && next === "'") {
        let s = '';
        let j = i + 2;
        for (; j < n && text[j] !== "'"; j++) {
          if (text[j] !== '\\' || j + 1 >= n) {
            s += text[j];
            continue;
          }
          const e = text[++j];
          const hex = e === 'x' ? /^[0-9a-fA-F]{1,2}/.exec(text.slice(j + 1)) : null;
          const oct = /^[0-7]{1,3}/.exec(text.slice(j));
          if (hex) {
            s += String.fromCharCode(parseInt(hex[0], 16));
            j += hex[0].length;
          } else if (oct) {
            s += String.fromCharCode(parseInt(oct[0], 8));
            j += oct[0].length - 1;
          } else s += { n: '\n', t: '\t', r: '\r' }[e] ?? e;
        }
        add(s);
        i = j + 1;
        continue;
      }
      if (ch === '`') {
        const k = closeTick(i + 1);
        cur.subs.push(text.slice(i + 1, k));
        subs.push(cur.subs.at(-1));
        add('$()');
        expands = true;
        i = k + 1;
        continue;
      }
      if (ch === '<' && next === '<') {
        endWord();
        if (text[i + 2] === '<') {
          redir = '<<<';
          i += 3;
          continue;
        }
        let j = i + 2;
        const strip = text[j] === '-';
        if (strip) j++;
        while (text[j] === ' ' || text[j] === '\t') j++;
        let delim = '';
        let quoted = false; // `<<'EOF'`, `<<\EOF`: the shell puts nothing in the body
        while (j < n && !/[\s;&|<>()]/.test(text[j])) {
          if (text[j] === '\\') {
            quoted = true;
            delim += text[j + 1] ?? '';
            j += 2;
          } else if (text[j] === "'" || text[j] === '"') {
            quoted = true;
            const k = text.indexOf(text[j], j + 1);
            const end = k < 0 ? n : k;
            delim += text.slice(j + 1, end);
            j = end + 1;
          } else delim += text[j++];
        }
        pending.push({ delim, strip, quoted, cmd: cur });
        i = j;
        continue;
      }
    } else {
      if (ch === '`') {
        if (next === '\n') i += 2;
        else if (next === '\r' && text[i + 2] === '\n') i += 3;
        else {
          add(next ?? '');
          i += 2;
        }
        continue;
      }
      if (ch === '@' && (next === "'" || next === '"') && /^[ \t]*\r?\n/.test(text.slice(i + 2))) {
        const start = text.indexOf('\n', i) + 1;
        const close = text.indexOf(`\n${next}@`, start - 1);
        add(text.slice(start, close < 0 ? n : close).replace(/\r$/, ''));
        i = close < 0 ? n : close + 3;
        continue;
      }
      if (ch === "'") {
        let s = '';
        let j = i + 1;
        for (; j < n; j++) {
          if (text[j] !== "'") s += text[j];
          else if (text[j + 1] === "'") {
            s += "'";
            j++;
          } else break;
        }
        add(s);
        i = j + 1;
        continue;
      }
      if (ch === '{' && word !== null && word.endsWith('$')) {
        const k = text.indexOf('}', i);
        const end = k < 0 ? n : k + 1;
        add(text.slice(i, end));
        i = end;
        continue;
      }
      if (ch === '{' || ch === '}') {
        endCommand(ch);
        i++;
        continue;
      }
    }
    if (ch === '"') {
      i = readDouble(i + 1);
      continue;
    }
    if (ch === '$' && next === '(') {
      const [inner, j] = readBalanced(text, i + 2, ps);
      subs.push(inner);
      cur.subs.push(inner);
      add('$()');
      expands = true;
      i = j;
      continue;
    }
    if (ch === ';') {
      endCommand(';');
      i++;
      continue;
    }
    if (ch === '|') {
      if (next === '|') {
        endCommand('||');
        i += 2;
      } else {
        endCommand('|');
        i += next === '&' ? 2 : 1;
      }
      continue;
    }
    if (ch === '&') {
      if (next === '&') {
        endCommand('&&');
        i += 2;
      } else if (next === '>') {
        endWord();
        const twice = text[i + 2] === '>';
        redir = twice ? '>>' : '>';
        i += twice ? 3 : 2;
      } else {
        endCommand('&');
        i++;
      }
      continue;
    }
    if (ch === '(' || ch === ')') {
      endCommand(ch);
      i++;
      continue;
    }
    if (ch === '>' || ch === '<') {
      if (word !== null && /^(\d+|\*)$/.test(word)) word = null; // a file descriptor: 2>
      else endWord();
      const twice = ch === '>' && next === '>';
      i += twice ? 2 : 1;
      if (text[i] === '&') {
        for (i++; i < n && /[\d-]/.test(text[i]); i++);
        continue;
      }
      if (text[i] === '(') continue; // <( ... ): the bracket separates it
      if (ch === '>' && text[i] === '|') i++;
      redir = ch === '<' ? '<' : twice ? '>>' : '>';
      continue;
    }
    if (ch === '$' && /[\w{@*#?!$-]/.test(next ?? '')) expands = true;
    add(ch);
    i++;
  }
  endCommand('');
  return { cmds, subs };
}

// ---------------------------------------------------------------------------------------------
// Commands.

/** A command word as its program's bare name: `"/c/Program Files/GitHub CLI/gh.exe"` -> `gh`. */
function baseName(word) {
  const s = String(word).replace(/\\/g, '/');
  return s.slice(s.lastIndexOf('/') + 1).toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
}

/** env's long options as GNU reads them, any unambiguous prefix (`--ch` is --chdir). */
const ENV_CHDIR = /^--ch(d(ir?)?)?$/;
const ENV_SPLIT = /^--sp(l(i(t(-(s(t(r(i(ng?)?)?)?)?)?)?)?)?)?$/;
const ENV_UNSET = /^--un(s(et?)?)?$/;

/**
 * The folder `env` runs its command in (`-C dir`, `-Cdir`, a cluster `-vC dir` / `-iCdir`, `--chdir
 * dir`, `--ch=dir`), or null (review notes of #988: every spelling GNU env takes).
 */
function envChdir(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const m = /^-([a-zA-Z]*)C(.*)$/.exec(a);
    if (m && !a.startsWith('--') && !/[uS]/.test(m[1])) return m[2] !== '' ? m[2] : (args[i + 1] ?? '');
    if (ENV_CHDIR.test(a)) return args[i + 1] ?? '';
    const eq = /^(--[a-z-]+)=([\s\S]*)$/.exec(a);
    if (eq && ENV_CHDIR.test(eq[1])) return eq[2];
    if (/^-[a-zA-Z]*u$/.test(a) || ENV_UNSET.test(a)) i++;
    else if (!a.startsWith('-') && !/^[A-Za-z_]\w*=/.test(a)) return null;
  }
  return null;
}

/** Wrappers that run the command after their own options: what is left once those are gone. */
const WRAPPERS = {
  env(args, ctx) {
    let i = 0;
    for (; i < args.length; i++) {
      const a = args[i];
      // `-S 'cmd'`, `-S'cmd'`, `--split-string=cmd` (and its prefixes): the text is a command line (rev-2026-11-29-10).
      const split = /^-[a-zA-Z]*S(.*)$/.exec(a.startsWith('--') ? '' : a);
      const longSplit = /^(--[a-z-]+)(?:=([\s\S]*))?$/.exec(a);
      if (split || (longSplit && ENV_SPLIT.test(longSplit[1]))) {
        const first = split ? split[1] : (longSplit[2] ?? '');
        checkText([first, ...args.slice(i + 1)].filter((x) => x !== '').join(' '), ctx.ps, ctx);
        return [];
      }
      if (/^-[a-zA-Z]*[uC]$/.test(a) || ENV_UNSET.test(a) || ENV_CHDIR.test(a)) i++;
      else if (!a.startsWith('-') && !/^[A-Za-z_]\w*=/.test(a)) break;
    }
    return args.slice(i);
  },
  timeout(args) {
    let i = 0;
    for (; i < args.length && args[i].startsWith('-'); i++) if (/^(-k|-s|--kill-after|--signal)$/.test(args[i])) i++;
    return args.slice(i + 1);
  },
  nice: (args) => skipOptions(args, ['-n', '--adjustment']),
  ionice: (args) => skipOptions(args, ['-c', '-n', '-p']),
  sudo: (args) => skipOptions(args, ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-T', '-U']),
  doas: (args) => skipOptions(args, ['-u', '-C']),
  xargs(args) {
    // xargs adds arguments this file never sees: `echo push | xargs git` is a push. Its words are
    // judged as written; with `-I R` they are judged once more by xargsReplaced (checkSimple).
    const rest = skipOptions(args, XARGS_VALUES);
    const program = baseName(rest[0] ?? '');
    if (SENSITIVE.has(program)) deny(`runs ${program} through xargs, which hands it arguments the guard cannot see`);
    if (rest.some((a) => FINDING_DOOR.test(a.replace(/\\/g, '/')))) deny('runs finding.mjs through xargs, which hands it arguments the guard cannot see');
    if (REMOVERS.has(program) && rest.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || /^-r/i.test(a) || a === '--recursive')) {
      deny('removes folder trees named by xargs, which the guard cannot place');
    }
    return rest;
  },
  watch: (args) => skipOptions(args, ['-n', '--interval']),
  exec: (args) => skipOptions(args, ['-a']),
  wsl: (args) => skipOptions(args, ['-d', '-u', '--distribution', '--user', '--cd']),
  command: (args) => (args.some((a) => a === '-v' || a === '-V') ? [] : skipOptions(args, [])),
  nohup: (args) => args,
  setsid: (args) => skipOptions(args, []),
  stdbuf: (args) => skipOptions(args, []),
  winpty: (args) => skipOptions(args, []),
  builtin: (args) => args,
  unbuffer: (args) => args,
  busybox: (args) => args, // `busybox rm x` is `rm x` (T-1981)
  // `corepack pnpm exec node -e ...` is `pnpm exec node -e ...`, `corepack pnpm@9 node ...` too (T-1993,
  // rev-2026-12-01-11); its own commands run nothing; any other program after it is refused.
  corepack(args) {
    const rest = skipOptions(args, []);
    const pm = /^(pnpm|pnpx|yarn|yarnpkg|npm|npx)(?:@[^\s/]*)?$/i.exec(rest[0] ?? '');
    if (pm) return [pm[1].toLowerCase() === 'yarnpkg' ? 'yarn' : pm[1].toLowerCase(), ...rest.slice(1)];
    if (rest.length === 0 || /^(enable|disable|prepare|install|use|up|pack|cache|hydrate|help)$/.test(rest[0])) return [];
    deny(`runs ${rest[0]} through corepack, which the guard does not read (T-1993)`);
  },
  coproc: (args) => (args[1] === '{' ? args.slice(1) : args), // `coproc rm x`, `coproc NAME { rm x; }`
  // `conhost [--headless] [--width n] cmd /c ...` runs the rest (T-2006, rev-2026-12-01-22).
  conhost(args) {
    let i = 0;
    for (; i < args.length && /^--?[a-z]/i.test(args[i]); i++) if (/^--(width|height|signal|server|feature|vtmode)$/i.test(args[i])) i++;
    return args.slice(i);
  },
  // `npx shx rm -rf docs`: shelljs' commands under their own names (T-2006, rev-2026-12-01-21).
  shx: (args) => skipOptions(args, []),
  toybox: (args) => args,
  call: (args) => args,
};

/** xargs' options that take a value (`-J` is BSD's `-I`). */
const XARGS_VALUES = ['-n', '-I', '-J', '-P', '-d', '-L', '-s', '-a', '-E', '--max-procs', '--arg-file', '--delimiter', '--max-args', '--max-lines', '--max-chars', '--eof', '--process-slot-var'];

/**
 * A command line with xargs' replace string (`-I R`, `-IR`, `-i[R]`, `--replace[=R]`, BSD `-J R`)
 * put in as xargs puts each input line (T-1980; review rev-2026-11-29-01): only in the program's
 * arguments, never in its name, and as `./$1`, a fed operand that is still a path in the current
 * folder. Null when there is no xargs with a replace string. checkSimple judges this form after
 * the words as written, so it can only add refusals.
 */
function xargsReplaced(words) {
  const k = words.findIndex((x) => baseName(x) === 'xargs');
  if (k < 0) return null;
  const opts = words.slice(k + 1);
  let replace = null;
  for (let i = 0; i < opts.length && opts[i].startsWith('-') && opts[i] !== '--'; i++) {
    const a = opts[i];
    if (a === '-I' || a === '-J') replace = opts[++i] ?? null;
    else if (/^-[IJ]./.test(a)) replace = a.slice(2);
    else if (a === '-i' || a === '--replace') replace = '{}';
    else if (/^-i./.test(a)) replace = a.slice(2);
    else if (/^--replace=./.test(a)) replace = a.slice(10);
    else if (XARGS_VALUES.includes(a)) i++;
  }
  if (!replace) return null;
  const program = k + 1 + opts.length - skipOptions(opts, XARGS_VALUES).length;
  if (program >= words.length) return null;
  return [...words.slice(0, program + 1), ...words.slice(program + 1).map((x) => x.split(replace).join('./$1'))];
}

function skipOptions(args, withValue) {
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    if (args[i] === '--') {
      i++;
      break;
    }
    if (withValue.includes(args[i])) i++;
  }
  return args.slice(i);
}

/** One command line, and every command line nested in it. `ctx.full` stays the outermost text. */
function checkText(text, ps, ctx) {
  const depth = (ctx.depth ?? 0) + 1;
  if (depth > 8) deny('nests commands deeper than the guard reads');
  if (ps && !ctx.cmdExe) checkPsDynamic(text, ctx);
  const { cmds, subs } = lex(String(text), ps);
  // A .NET call that writes, removes, moves or links (`(Get-Item x).Delete()`): every path on the line.
  const net = ps && (ctx.net === true || NET_CHANGE.test(String(text)));
  // A loop's or an assignment's variable (T-1980, T-1981): a command sees the bindings made before it.
  const inner = { ...ctx, ps, depth, net, loops: new Map(ctx.loops ?? []), movers: new Set(ctx.movers ?? []) };
  // A substitution no command holds (none should) is judged where the line starts.
  if (cmds.reduce((n, c) => n + c.subs.length, 0) !== subs.length) for (const sub of subs) checkText(sub, ps, { ...inner });
  // The folders the shell may stand in (T-1981). A `cd` holds for the rest of its `&&` chain; at
  // any other separator the chain may have stopped short, so every folder it passed stays
  // possible. A bash `( ... )` is a subshell: the folder from before it comes back after it. A
  // PowerShell (or cmd) bracket or block runs in the same process, maybe not at all: after it, the
  // folders from before it and from inside it.
  // A bash (or cmd) pipeline binds tighter than `&&` and runs each part in a subshell: every part
  // starts where the pipeline started, and a `cd` in one is gone after it.
  const frames = [];
  let seen = statesOf(inner);
  let pipeStart = statesOf(inner);
  let inPipe = false;
  // `set -e` (bash) or `$ErrorActionPreference = 'Stop'` (PowerShell): a lone command that fails
  // ends the line, so after `cd x;` only x is left (T-1981, review note on `set -e; cd x; ...`).
  // Only for a plain cd, and only as bash or PowerShell really behave (review rev-2026-11-29-11):
  // `set -e` at the top of the line (not inside a block, a subshell or a function, not after `--`),
  // and `cd x || exit [n]` exactly, ended by `;` or a newline, on a line that does not define `exit`.
  let errexit = false;
  let chainLen = 0;
  let chainCd = false; // the chain so far is a single plain cd
  let orStash = null; // the folders before a `||` that follows a plain cd
  const unknownToo = () => setStates(inner, unionStates(statesOf(inner), [{ cwd: null, pcwd: null }]));
  const chainEnd = (ev) => {
    if (errexit && chainLen <= 1 && chainCd && (ev === ';' || ev === '\n')) seen = statesOf(inner);
    else seen = unionStates(seen, statesOf(inner));
    setStates(inner, seen);
    chainLen = 0;
    chainCd = false;
  };
  const ownExit = /(^|[\s;&|({])(function\s+exit\b|exit\s*\(\s*\)|alias\s+exit=)/.test(String(ctx.full ?? text));
  const event = (ev, at) => {
    if (ev === '|' && (!ps || inner.cmdExe)) {
      inPipe = true;
      setStates(inner, pipeStart);
      return;
    }
    if (inPipe) setStates(inner, pipeStart);
    inPipe = false;
    if (ev === '||') orStash = chainLen === 1 && chainCd ? statesOf(inner) : null;
    step(ev, at);
    pipeStart = statesOf(inner);
  };
  // A bash compound command (`for`/`while`/`until`/`select`/`if`/`case` ... `done`/`fi`/`esac`, `{
  // ...; }`) is one link of its chain: inside it a fresh chain starts where it starts, and after it
  // the folders from before it and from inside it (its body may run any number of times).
  const open = (kind) => {
    frames.push({ kind, states: statesOf(inner), seen });
    seen = statesOf(inner);
  };
  const close = (kind) => {
    if (frames.at(-1)?.kind !== kind) return chainEnd(';'); // unmatched: every folder seen stays possible
    const frame = frames.pop();
    if (frame.fn) {
      if (frame.args === undefined) inner.loops.delete(ARGS);
      else inner.loops.set(ARGS, frame.args);
    }
    if (kind === 'sub' || frame.fn) {
      // A subshell gives back the folder it started in; a function's definition runs nothing.
      setStates(inner, frame.states);
      seen = frame.seen;
    } else {
      setStates(inner, unionStates(frame.states, seen, statesOf(inner)));
      seen = unionStates(frame.seen, statesOf(inner));
    }
    return undefined;
  };
  /** A plain cd: cd and its kin, first or after keywords (`do cd x`, `! cd x`). */
  const plainCd = (cmd) => cmd.words.some((w, i) => CD_NAMES.has(baseName(w)) && (i === 0 || KEYWORDS.has(cmd.words[i - 1]) || /^(builtin|command)$/.test(cmd.words[i - 1])));
  /**
   * A command that may move the shell (T-1981, reviews rev-2026-11-29-05 and -07): a plain cd; a
   * program the guard reads from a variable or an expansion (`$c x`, `${h:-g}`, `$(echo g)`);
   * eval, Invoke-Expression, source; a trap whose action may (a DEBUG trap runs before each
   * command); in PowerShell and cmd a drive (`C:`); a function the line defines that moves it.
   */
  const cdLike = (cmd) => {
    if (plainCd(cmd)) return true;
    const w = cmd.words.slice(cmd.words.findIndex((x) => !KEYWORDS.has(x) && !/^(builtin|command)$/.test(x)));
    const h = w[0] ?? '';
    if (/^\$/.test(h) || /^(eval|source|\.|invoke-expression|iex)$/i.test(baseName(h))) return true;
    if (ps && w.length === 1 && /^[a-zA-Z]:$/.test(h)) return true;
    if (h === 'trap' && w.slice(1).some((x) => CD_NAMES.has(baseName(x)) || /\b(cd|pushd|popd|eval|source)\b/.test(x) || inner.movers?.has(x))) return true;
    return inner.movers?.has(h) === true;
  };
  /** Whether a command at or after `from` may move the shell (`lineMoves`: anywhere on the line). */
  const movesFrom = (from) => cmds.slice(from).some(cdLike);
  const lineMoves = movesFrom(0);
  /**
   * A loop's body runs again where its last pass left the shell (review rev-2026-11-29-05): when
   * the body moves it, its whole body is judged with a folder the guard cannot know. `at` is the
   * loop's first command; a PowerShell block is followed through its `{` `}`.
   */
  const bodyMoves = (at, braces) => {
    let depth = 0;
    let sub = 0; // a cd inside a bash `( ... )` in the body moves only that subshell
    for (let j = at; j < cmds.length; j++) {
      work();
      if (braces) {
        for (const ev of j === at ? [] : cmds[j].before) {
          if (ev === '{') depth++;
          else if (ev === '}' && --depth < 0) return false;
        }
      } else {
        for (const ev of j === at ? [] : cmds[j].before) {
          if (ev === '(') sub++;
          else if (ev === ')' && sub > 0) sub--;
        }
        const { opens, closes } = compound(cmds[j]);
        depth += opens - closes;
      }
      if (sub === 0 && cdLike(cmds[j])) return true;
      if (!braces && j > at && depth <= 0) return false;
    }
    return false;
  };
  const step = (ev, at) => {
    if (ev === '&&') return;
    if (ev === '(') open(ps ? 'block' : 'sub');
    else if (ps && ev === '{') {
      open('block');
      if (bodyMoves(at, true)) unknownToo();
    } else if (ev === ')') close(ps ? 'block' : 'sub');
    else if (ps && ev === '}') close('block');
    else chainEnd(ev); // `;`, newline, `||`, `|`, `&`
  };
  /**
   * A bash command's leading keywords: the compounds it opens and closes, whether one is a loop,
   * and whether it opens a function's body (`function d {`, or the `{` after `d()`), whose
   * positional parameters are the call's, so fed (T-1981, review rev-2026-11-29-02).
   */
  const compound = (cmd) => {
    let opens = 0;
    let closes = 0;
    let fn = false;
    let loop = false;
    const w = cmd.words;
    for (let k = 0; k < w.length; k++) {
      if (/^(done|fi|esac|\})$/.test(w[k])) closes++;
      else if (w[k] === 'function') {
        fn = true;
        k++; // the name
      } else if (/^(if|while|until|\{)$/.test(w[k])) {
        opens++;
        loop ||= w[k] === 'while' || w[k] === 'until';
      } else if (/^(for|select|case)$/.test(w[k])) {
        opens++;
        loop ||= w[k] !== 'case';
        break;
      } else if (!KEYWORDS.has(w[k])) break;
    }
    if (w[0] === '{' && /\( \)/.test(cmd.before.join(' '))) fn = true;
    return { opens, closes, fn: fn && opens > 0, loop };
  };
  /** The first word that is not a keyword: what the command runs. */
  const head = (cmd) => cmd.words.find((w) => !KEYWORDS.has(w)) ?? '';
  let moverAt = Infinity; // after a function that moves the shell is defined, any later command may run it
  for (const [at, cmd] of cmds.entries()) {
    for (const ev of cmd.before) event(ev, at);
    if (!ps) {
      const { opens, closes, fn, loop } = compound(cmd);
      for (let k = 0; k < closes; k++) close('compound');
      for (let k = 0; k < opens; k++) open('compound');
      if (fn) {
        Object.assign(frames.at(-1), { fn: true, args: inner.loops.get(ARGS) });
        inner.loops.set(ARGS, [{ fed: true }]);
        const fname = cmd.words[0] === 'function' ? cmd.words[1] : cmds[at - 1]?.words.at(-1);
        if (fname !== undefined && bodyMoves(at, false)) {
          (inner.movers ??= new Set()).add(fname);
          moverAt = Math.min(moverAt, at);
        }
        // A function runs where it is called: when the line moves the shell, its body's folder is not known.
        if (lineMoves || moverAt <= at) unknownToo();
      } else if (loop && bodyMoves(at, false)) unknownToo();
      // `f() ( rm -f a.md )`: a body in a subshell, run where it is called as well.
      if (!fn && /\( \) \($/.test(cmd.before.join(' ')) && lineMoves) unknownToo();
      if (opens + closes > 0) pipeStart = statesOf(inner);
    }
    // `eval g`, `trap g DEBUG`, `${h:-g}`, `$(echo g)` may run a function that moves the shell (rev-2026-11-29-07).
    if (at > moverAt && frames.every((f) => !f.fn)) unknownToo();
    work();
    chainLen++;
    chainCd = chainLen === 1 && plainCd(cmd);
    if (!ps && cmd.words[0] === 'do') bindBody(cmds, at, ps, inner.loops, inner);
    bindLoops(cmd, ps, inner.loops, inner, cmds[at + 1] ?? null);
    const run = head(cmd);
    if (!ps && run === 'set' && frames.length === 0) {
      for (let k = cmd.words.indexOf('set') + 1; k < cmd.words.length && cmd.words[k] !== '--'; k++) {
        const a = cmd.words[k];
        if (/^-[a-zA-Z]*e/.test(a) || (a === '-o' && cmd.words[k + 1] === 'errexit')) errexit = true;
        else if (/^\+[a-zA-Z]*e/.test(a) || (a === '+o' && cmd.words[k + 1] === 'errexit')) errexit = false;
        else if (!/^[-+]/.test(a) && cmd.words[k - 1] !== '-o' && cmd.words[k - 1] !== '+o') break;
      }
    }
    if (ps && frames.length === 0 && /^\$erroractionpreference$/i.test(cmd.words[0] ?? '') && cmd.words[1] === '=') errexit = /^stop$/i.test(cmd.words[2] ?? '');
    // `! cd x && rm y`: `!` turns a cd that failed into success, so what follows `&&` runs where the shell was.
    const negated = !ps && cmd.words.slice(0, Math.max(0, cmd.words.indexOf(run))).includes('!');
    const pre = statesOf(inner);
    // A trap's action runs later: where the line ends if nothing after it moves the shell, else where the guard cannot know.
    inner.trapUnknown = movesFrom(at + 1) || moverAt < Infinity;
    // Its substitutions run where it stands, in a subshell of their own (T-1981).
    for (const sub of cmd.subs) checkText(sub, ps, { ...inner });
    cmd.line = cmds; // a remover fed by xargs or a pipe is judged by the paths elsewhere on its line
    if (net) checkNetWords(cmd.words, inner);
    checkSimple(cmd.words, cmd, inner);
    seen = unionStates(seen, statesOf(inner)); // where a `cd` in it led, if the chain stops after it
    if (negated) setStates(inner, pre);
    // `trap 'cd x' DEBUG`: a trap whose action may move the shell runs before any later command.
    if (!ps && run === 'trap' && cdLike(cmd)) moverAt = Math.min(moverAt, at);
    // `cd x || exit [n];`: past it the shell is only where the cd led.
    const exitWords = cmd.words.slice(cmd.words.indexOf(run));
    if (!ps && !ownExit && cmd.before.at(-1) === '||' && orStash !== null && run === 'exit' && (exitWords.length === 1 || (exitWords.length === 2 && /^\d+$/.test(exitWords[1]))) && /^(;|\n|)$/.test(cmd.sep)) {
      setStates(inner, orStash);
      seen = statesOf(inner);
    }
  }
}

/** A word that names a path: a separator, a drive, `~`, a home or temp variable, `.` or `..`. */
const PATH_WORD = /^(?!-)(?!.*:\/\/)(.*[\\/]|[a-zA-Z]:|~|\$(env:|home\b|pwd\b)|%\w+%|\.\.?$)/i;

/**
 * The words of some commands that name paths (each command's name left out), and the input they
 * read (`< list`, `<<< x`, a heredoc's body). `inputOnly`: the input alone.
 */
function pathWords(cmds, inputOnly = false) {
  return cmds
    .flatMap((o) => [
      ...(inputOnly ? [] : o.words.length === 1 ? o.words : o.words.slice(1)),
      ...o.redirects.filter((r) => r.op === '<' || r.op === '<<<').flatMap((r) => r.target.split(/\s+/)),
      ...o.heredocs.flatMap((body) => body.split(/\s+/)),
    ])
    .map((x) => x.replace(/[,;]+$/, ''))
    .filter((x) => PATH_WORD.test(x));
}

/** The paths written in command substitutions' texts (`$(ls docs/)`), theirs nested in them included. */
function substitutionPaths(texts, ps, depth = 0) {
  return texts.flatMap((text) => {
    const { cmds, subs } = lex(String(text), ps);
    return [...pathWords(cmds), ...(depth < 4 ? substitutionPaths(subs, ps, depth + 1) : [])];
  });
}

/**
 * A remover whose paths come from elsewhere: `ls E:/FMIP/ops/findings/*.jsonl | xargs rm`,
 * `Get-Item E:\FMIP\ops | Remove-Item -Recurse`, `echo E:/FMIP/ops | xargs rmdir`. Every path
 * written elsewhere on the line, in the input it reads, and (`more`) in the command substitutions
 * that fill it, is a tree it may empty (the current folder when none is), judged like `rm -r`
 * (T-1951, T-1980). A list read from a file (`cat list | xargs rm`) is judged by the file's folder only.
 */
function checkFedRemove(c, ctx, more = []) {
  const words = [...linePaths(c), ...more];
  // The same paths from the same folders are judged once a call (T-1981: 200 removers fed by one pipe).
  const key = `${statesOf(ctx).map((s) => `${s.cwd}\0${s.pcwd}`).join('\u0001')}\u0002${words.join('\0')}`;
  if (FED_DONE.has(key)) return;
  checkRemove('rm', ['-r', ...(words.length > 0 ? words : ['.'])], ctx);
  FED_DONE.add(key);
}
const FED_DONE = new Set();

/** The paths written on a command's line outside it, and the input it reads: what a pipe, xargs or a loop can hand it. */
const linePaths = (c) => [...pathWords((c.line ?? []).filter((o) => o !== c)), ...pathWords([c], true)];

/**
 * The key under which a shell's positional parameters are bound (T-1980): `$0`, `$1`.., `$@`,
 * `$*`. A `-c` script's are the words after it (`bash -c 'rm "$@"' _ docs/*.md`), and, when xargs
 * runs the shell, also the line's input (`fed`, with the paths of the outer line); `set -- a b`
 * binds them on its line. Where nothing binds them (the top of a line, a function's body) they
 * are a fed source: judged by the paths on the line.
 */
const ARGS = ' args';
/** Set once an `eval` or `source` ran on the line: any variable may hold anything since (T-1981, rev-2026-11-29-08). */
const EVALED = ' evaled';
/** After `eval` or `source`: every binding may have been changed, and an unbound name set. */
function evalSeen(ctx) {
  if (ctx.loops === undefined) return;
  for (const [name, binds] of ctx.loops) if (name !== EVALED) ctx.loops.set(name, [...binds, { fed: true }]);
  ctx.loops.set(EVALED, [{ fed: true }]);
}

/** A context whose shell's positional parameters are `words` (`[$0, $1, ...]`), and fed by the line of `c` when `fed`. */
function withArgs(ctx, words, c, fed) {
  const binds = [...(words.length > 0 ? [{ words, subs: c.subs }] : []), ...(fed ? [{ fed: true, paths: linePaths(c) }] : [])];
  return { ...ctx, cmdExe: false, loops: new Map(ctx.loops ?? []).set(ARGS, binds) };
}

/** `$N` may be any later word once `shift` has run, so it stands for words N and after; `$0` for the first. */
function positionalBinds(name, ctx) {
  const list = ctx.loops?.get(ARGS);
  if (list === undefined) return [{ fed: true }];
  return list.flatMap((b) => {
    if (b.fed) return [b];
    const words = name === '0' ? b.words.slice(0, 1) : b.words.slice(/^\d+$/.test(name) ? Math.max(Number(name), 1) : 1);
    return words.length > 0 ? [{ words, subs: b.subs }] : [];
  });
}

/** A plain assignment word: `NAME=value`, `NAME+=value`. */
const ASSIGN = /^([A-Za-z_]\w*)(\+?)=([\s\S]*)$/;
/** A PowerShell value that is a command's output, not a literal: a cmdlet or one of its common aliases. */
const PS_COMMAND = /^([A-Za-z]+-[A-Za-z]+|gci|ls|dir|gi|gc|cat|type|rvpa|gl|pwd)$/i;

/**
 * A word as the shell fills it when a loop or an assignment binds it (T-1981): `$PWD` is the
 * folder the shell stands in then (each it may stand in; an unknown one is `$()`), not the one
 * where the word is used later (`for f in "$PWD"/docs/*.md; do cd /tmp; rm "$f"; done`).
 */
function atBind(word, ctx) {
  if (ctx === null || !/\$\{PWD\}|\$PWD\b/i.test(word)) return [word];
  return [...new Set(statesOf(ctx).map((s) => word.replace(/\$\{PWD\}|\$PWD\b/gi, s.cwd ?? '$()')))];
}

/**
 * The variables a command binds, read just before it is judged (T-1980, T-1981); the last
 * binding of a name wins.
 *   - `for f in docs/*.md` and `select f in ...` bind `f` to their words, with the texts of the
 *     command substitutions among them; `for f` with no `in` binds it to "$@".
 *   - A plain assignment (`f=docs/a.md`, `D=$(pwd)/x`, a prefix `F=x cmd`, after `export`,
 *     `declare`, `local`, `readonly` or `typeset`; PowerShell's `$f = 'x'`) binds its value.
 *     `+=`, an array (`a=(...)`) and PowerShell's `$f = Get-ChildItem ...` bind the line's input.
 *   - `read f`, `mapfile a` and PowerShell's `foreach ($f in ...)` bind the line's input
 *     (`fed`), as `$_`, `$PSItem` and `$args` always are.
 *   - `set -- a b`: the positional parameters.
 *   - cmd's `for %f in (a b) do ...` binds `%f` to the words in its brackets (`next`, the
 *     command they make); `for /r <root>` adds the root, `for /f` reads a command or a file (fed).
 */
function bindLoops(cmd, ps, loops, ctx = null, next = null) {
  const bind = (name, value) => loops.set(name, [value]);
  const now = (words) => words.flatMap((w) => atBind(w, ctx));
  const assign = (word, last) => {
    const m = ASSIGN.exec(word);
    if (m[2] === '+' || (m[3] === '' && last && cmd.sep === '(')) bind(m[1], { fed: true });
    else bind(m[1], { words: now([m[3]]), subs: cmd.subs });
  };
  let k = 0;
  for (; k < cmd.words.length; k++) {
    if (KEYWORDS.has(cmd.words[k])) continue;
    if (ps || !ASSIGN.test(cmd.words[k])) break;
    assign(cmd.words[k], k === cmd.words.length - 1);
  }
  const w = cmd.words.slice(k);
  if (ctx?.cmdExe) {
    // `set F=docs\a.md`: `%F%` (cmd's variables, by name in any case); `set /a` and `set /p` are not paths.
    const sv = /^set$/i.test(w[0] ?? '') ? /^([A-Za-z_][\w.-]*)=([\s\S]*)$/.exec(w[1] ?? '') : null;
    if (sv !== null) bind(`%${sv[1].toLowerCase()}%`, { words: [sv[2]], subs: cmd.subs });
    if (!/^for$/i.test(w[0] ?? '')) return loops;
    let i = 1;
    let root = null;
    let reads = false;
    for (; i < w.length && /^\//.test(w[i]); i++) {
      if (/^\/r$/i.test(w[i]) && w[i + 1] !== undefined && !/^%/.test(w[i + 1])) root = w[++i];
      if (/^\/f$/i.test(w[i])) reads = true;
      if (/^\/f$/i.test(w[i]) && w[i + 1] !== undefined && !/^%/.test(w[i + 1])) i++; // its "tokens=..." options
    }
    const v = /^%%?([A-Za-z])$/.exec(w[i] ?? '');
    if (v === null || !/^in$/i.test(w[i + 1] ?? '')) return loops;
    const list = cmd.sep === '(' && next !== null ? next.words : [];
    bind(`%${v[1]}`, reads ? { fed: true } : { words: [...(root === null ? [] : [root]), ...list.map((x) => (root === null ? x : `${root}\\${x}`))], subs: next?.subs ?? [] });
  } else if (ps) {
    if (/^\$[A-Za-z_]\w*$/.test(w[0] ?? '') && /^in$/i.test(w[1] ?? '')) bind(w[0].slice(1).toLowerCase(), { fed: true });
    const m = /^\$([A-Za-z_]\w*)(?:=([\s\S]+))?$/.exec(w[0] ?? '');
    if (m && m[2] !== undefined && w.length === 1) bind(m[1].toLowerCase(), { words: now([m[2]]), subs: cmd.subs });
    else if (m && w[1] === '=') {
      const joined = /^join-path$/i.test(w[2] ?? '') ? joinPathOf(w.slice(3)) : null; // `$p = Join-Path $env:TEMP 'x'`
      if (joined !== null) bind(m[1].toLowerCase(), { words: now([joined]), subs: cmd.subs });
      else bind(m[1].toLowerCase(), w.length === 3 && !PS_COMMAND.test(w[2]) ? { words: now([w[2]]), subs: cmd.subs } : { fed: true });
    }
  } else if ((w[0] === 'for' || w[0] === 'select') && /^[A-Za-z_]\w*$/.test(w[1] ?? '')) {
    bind(w[1], w[2] === 'in' ? { words: now(w.slice(3)), subs: cmd.subs } : { words: ['$@'], subs: [] });
  } else if (w[0] === 'read' || w[0] === 'mapfile' || w[0] === 'readarray') {
    // An option's value is no name: read's -d -i -n -N -p -t -u, mapfile's -d -n -O -s -u -C -c.
    const valued = w[0] === 'read' ? /^-[a-zA-Z]*[dinNptu]$/ : /^-[a-zA-Z]*[dnOsuCc]$/;
    for (let i = 1; i < w.length; i++) {
      if (valued.test(w[i])) i++;
      else if (/^[A-Za-z_]\w*$/.test(w[i])) bind(w[i], { fed: true });
    }
    if (w[0] !== 'read') bind('MAPFILE', { fed: true });
  } else if (w[0] === 'set' && w.length > 1) {
    // `set -- a b` (or `set a b`): the positional parameters; `set -e`, `set -o x` leave them.
    const at = w.indexOf('--');
    const words = at >= 0 ? w.slice(at + 1) : /^[-+]/.test(w[1]) ? null : w.slice(1);
    if (words !== null) loops.set(ARGS, [{ words: ['$0', ...words], subs: cmd.subs }]);
  } else if (/^(export|declare|typeset|local|readonly)$/.test(w[0] ?? '')) {
    // `declare -n c=x` makes c a name for x; a name with no value keeps one the guard does not know (rev-2026-11-29-08).
    const nameref = w.slice(1).some((x) => /^-[a-zA-Z]*n/.test(x));
    for (let i = 1; i < w.length; i++) {
      if (ASSIGN.test(w[i]) && !nameref) assign(w[i], i === w.length - 1);
      else if (/^[A-Za-z_]\w*(=|$)/.test(w[i]) && w[0] !== 'export') bind(w[i].replace(/=.*$/, ''), { fed: true });
    }
  } else if (w[0] === 'printf') {
    // `printf -v c tee`: c is set by printf (rev-2026-11-29-08).
    for (let i = 1; i < w.length - 1; i++) if (w[i] === '-v' && /^[A-Za-z_]\w*/.test(w[i + 1])) bind(w[i + 1].replace(/\[.*$/, ''), { fed: true });
  }
  return loops;
}

/** `Join-Path <a> <b>` (or -Path / -ChildPath) as the path it makes, `a\b`; null for any other form. */
function joinPathOf(args) {
  const pos = [];
  let path = null;
  let child = null;
  for (let i = 0; i < args.length; i++) {
    if (/^-p(a(th?)?)?$/i.test(args[i])) path = args[++i] ?? null;
    else if (/^-c(h(i(l(d(p(a(th?)?)?)?)?)?)?)?$/i.test(args[i])) child = args[++i] ?? null;
    else if (args[i].startsWith('-')) return null;
    else pos.push(args[i]);
  }
  path ??= pos.shift() ?? null;
  child ??= pos.shift() ?? null;
  return path === null || child === null || pos.length > 0 ? null : `${path}\\${child}`;
}

/**
 * A bash loop's body runs again after its last command, so each of its commands also sees what
 * the body binds later (T-1981: `for i in 1 2; do rm "$f"; for f in docs/*.md; do :; done; done`).
 * `at` is the body's `do`: every binding up to the matching `done` is added to the ones in force.
 */
function bindBody(cmds, at, ps, loops, ctx) {
  const found = new Map();
  for (let j = at, depth = 0; j < cmds.length; j++) {
    work();
    const first = cmds[j].words[0];
    if (first === 'do') depth++;
    else if (first === 'done' && --depth === 0) break;
    bindLoops(cmds[j], ps, found, ctx, cmds[j + 1] ?? null);
  }
  for (const [name, binds] of found) loops.set(name, [...(loops.get(name) ?? []), ...binds]);
}

/**
 * The variables put into a word, in order: `$f`, `${f}`, `${f<op>...}` with bash's operator
 * (T-1981), the positional and special parameters (`$1`, `${2}`, `$@`, `$*`, `$0`, `$_`), an
 * indirect `${!f}`; in PowerShell `$f` (`$f.FullName`) and `${f}`; in cmd a bound `%f` (`%~nxf`).
 * A length (`${#f}`) names no path.
 */
function* refsIn(word, ctx) {
  for (let i = 0; i < word.length; i++) {
    const at = i;
    if (ctx.cmdExe && word[i] === '%') {
      const named = /^%([A-Za-z_][\w.-]*)%/.exec(word.slice(i));
      if (named && ctx.loops?.has(`%${named[1].toLowerCase()}%`)) {
        i += named[0].length - 1;
        yield { at, text: named[0], name: `%${named[1].toLowerCase()}%`, op: '' };
        continue;
      }
      const m = /^%%?(?:~[a-zA-Z$:]*)?([A-Za-z])/.exec(word.slice(i));
      if (m && ctx.loops?.has(`%${m[1]}`)) {
        i += m[0].length - 1;
        yield { at, text: m[0], name: `%${m[1]}`, op: '' };
      }
      continue;
    }
    if (word[i] !== '$') continue;
    if (word[i + 1] === '{') {
      let depth = 1;
      let j = i + 2;
      for (; j < word.length && depth > 0; j++) {
        if (word[j] === '{') depth++;
        else if (word[j] === '}') depth--;
      }
      if (depth > 0) return;
      const body = word.slice(i + 2, j - 1);
      const text = word.slice(i, j);
      i = j - 1;
      if (ctx.ps) {
        yield { at, text, name: body.toLowerCase(), op: '' };
        continue;
      }
      if (/^#/.test(body)) continue; // a length or the count
      if (body.startsWith('!')) {
        yield { at, text, name: '', op: body, indirect: true }; // `${!x}`, `${!#}` (the last parameter): what it names is not known
        continue;
      }
      const m = /^(!?)([A-Za-z_]\w*|[@*?$!-]|\d+)(\[[^\]]*\])?([\s\S]*)$/.exec(body);
      yield m === null ? { at, text, name: '', op: body, unknown: true } : { at, text, name: m[2], op: m[4], indirect: m[1] === '!' };
    } else {
      const m = /^\$([A-Za-z_]\w*|[@*\d])/.exec(word.slice(i));
      if (m === null) continue;
      i += m[0].length - 1;
      yield { at, text: m[0], name: ctx.ps ? m[1].toLowerCase() : m[1], op: '' };
    }
  }
}

/** What fills a variable: its bindings, or null when nothing on the line binds it. */
function refBinds(ref, ctx) {
  if (ref.unknown || ref.indirect) return [{ fed: true }];
  const n = ref.name;
  if (ctx.ps) return n === '_' || n === 'psitem' || n === 'args' ? [{ fed: true }] : (ctx.loops?.get(n) ?? (ctx.loops?.has(EVALED) ? [{ fed: true }] : null));
  if (n.startsWith('%')) return ctx.loops?.get(n) ?? null;
  if (/^([@*]|\d+)$/.test(n)) return positionalBinds(n, ctx);
  if (n === '_') return ctx.loops?.get('_') ?? [{ fed: true }];
  if (/^[?$!-]$/.test(n)) return null; // a status, a process id, the shell's flags: no path
  return ctx.loops?.get(n) ?? (ctx.loops?.has(EVALED) ? [{ fed: true }] : null);
}

/**
 * A bash glob pattern (`*.md`, `/tmp/`, `[ab]?`) as tokens for globMatch, or null when it is too
 * long or has too many `*` to match cheaply (T-1981, review rev-2026-11-29-03: a regular
 * expression built from the agent's own pattern can backtrack for longer than the hook may run).
 */
function globTokens(p) {
  const out = [];
  let stars = 0;
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '\\' && i + 1 < p.length) out.push({ lit: p[++i] });
    else if (ch === '*') {
      if (out.at(-1)?.star) continue;
      stars++;
      out.push({ star: true });
    } else if (ch === '?') out.push({ one: true });
    else if (ch === '[' && p.indexOf(']', i + 2) > 0) {
      const k = p.indexOf(']', i + 2);
      const body = p.slice(i + 1, k);
      const neg = /^[!^]/.test(body);
      out.push({ cls: neg ? body.slice(1) : body, neg });
      i = k;
    } else out.push({ lit: ch });
  }
  // Capped by characters, a bracket's included (round 2: one long `[...]` was a single token of 64).
  return p.length > 128 || out.length > 64 || stars > 4 ? null : out;
}

/** A character in a bracket expression's set (`a-z`, `abc`). */
function inClass(cls, ch) {
  for (let i = 0; i < cls.length; i++) {
    if (cls[i + 1] === '-' && i + 2 < cls.length) {
      if (ch >= cls[i] && ch <= cls[i + 2]) return true;
      i += 2;
    } else if (cls[i] === ch) return true;
  }
  return false;
}
const tokenTakes = (t, ch) => t.one === true || (t.lit !== undefined ? t.lit === ch : inClass(t.cls, ch) !== t.neg);

/**
 * Whether all of `s` matches the tokens: the two-pointer wildcard match, which goes back only to
 * the last `*`, so it is linear in the product of the lengths and never exponential. Each call
 * counts as work toward the call's budget.
 */
function globMatch(toks, s) {
  work();
  let i = 0;
  let j = 0;
  let starJ = -1;
  let starI = 0;
  let steps = 0;
  while (i < s.length) {
    // Each test counts, a bracket's set by its length, so a long match spends the call's budget (round 2).
    steps += 1 + (toks[j]?.cls?.length ?? 0);
    if (steps >= 256) {
      steps = 0;
      work();
    }
    if (j < toks.length && !toks[j].star && tokenTakes(toks[j], s[i])) {
      i++;
      j++;
    } else if (j < toks.length && toks[j].star) {
      starJ = j++;
      starI = i;
    } else if (starJ >= 0) {
      j = starJ + 1;
      i = ++starI;
    } else return false;
  }
  while (j < toks.length && toks[j].star) j++;
  return j === toks.length;
}

/** A pattern with no `*`, `?` or bracket: its text, matched with plain string calls. */
const literalOf = (toks) => (toks.every((t) => t.lit !== undefined) ? toks.map((t) => t.lit).join('') : null);

/**
 * A bound value through a bash operator (T-1981): `#`/`##` and `%`/`%%` take off a prefix or a
 * suffix, `/`, `//`, `/#`, `/%` replace, `^`, `,`, `~` change the case. Null where what it gives
 * cannot be known: a pattern with a variable or a command in it, one too long or with too many
 * `*` (globTokens), a value over 512 characters, a substring (`:1:3`), `@E`.
 */
function applyOp(v, op) {
  if (op === '') return v;
  if (v.length > 512) return null;
  let m = /^(##?|%%?)([\s\S]*)$/.exec(op);
  if (m) {
    if (/[$`(]/.test(m[2])) return null;
    const toks = globTokens(m[2]);
    if (toks === null) return null;
    const lit = literalOf(toks);
    const front = m[1][0] === '#';
    if (lit !== null) {
      if (front) return v.startsWith(lit) ? v.slice(lit.length) : v;
      return v.endsWith(lit) ? v.slice(0, v.length - lit.length) : v;
    }
    const ks = [...Array(v.length + 1).keys()];
    const order = m[1].length === 1 ? ks : ks.reverse(); // shortest first, or longest
    for (const k of order) {
      if (front ? globMatch(toks, v.slice(0, k)) : globMatch(toks, v.slice(v.length - k))) return front ? v.slice(k) : v.slice(0, v.length - k);
    }
    return v;
  }
  m = /^\/([/#%]?)((?:\\[\s\S]|[^/])*)(?:\/([\s\S]*))?$/.exec(op);
  if (m) {
    const [, kind, p, r = ''] = m;
    if (/[$`(]/.test(p)) return null;
    const toks = globTokens(p);
    if (toks === null) return null;
    const lit = literalOf(toks);
    if (lit !== null && lit !== '') {
      if (kind === '#') return v.startsWith(lit) ? `${r}${v.slice(lit.length)}` : v;
      if (kind === '%') return v.endsWith(lit) ? `${v.slice(0, v.length - lit.length)}${r}` : v;
      if (kind === '/') return v.split(lit).join(r);
      const at = v.indexOf(lit);
      return at < 0 ? v : `${v.slice(0, at)}${r}${v.slice(at + lit.length)}`;
    }
    const longestFrom = (s) => {
      for (let e = v.length; e > s; e--) if (globMatch(toks, v.slice(s, e))) return e;
      return -1;
    };
    if (kind === '#') {
      const e = longestFrom(0);
      return e < 0 ? v : `${r}${v.slice(e)}`;
    }
    if (kind === '%') {
      for (let s = 0; s < v.length; s++) if (globMatch(toks, v.slice(s))) return `${v.slice(0, s)}${r}`;
      return v;
    }
    let out = '';
    let once = false;
    for (let s = 0; s < v.length; ) {
      const e = once ? -1 : longestFrom(s);
      if (e > s) {
        out += r;
        s = e;
        once = kind !== '/';
      } else out += v[s++];
    }
    return out;
  }
  if (/^(\^\^?|,,?|~~?)/.test(op)) return v;
  return null;
}

/**
 * The strings a variable may stand for in a word: each bound value through its operator, and an
 * operator's own word (`${f:-docs/a.md}`, `${f:+...}`, also for a variable nothing binds); and the
 * fed sources (a loop's input, a value whose operator gives what cannot be known). Null when the
 * variable plays no part (nothing binds it and no operator supplies a word).
 */
function refValues(ref, ctx, subs) {
  const binds = refBinds(ref, ctx);
  const dflt = /^:?[-=]/.exec(ref.op);
  const alt = /^:?\+/.exec(ref.op);
  const check = /^:?\?/.exec(ref.op);
  if (binds === null) return dflt ? { values: [{ word: ref.op.slice(dflt[0].length), subs }], feeds: [] } : null;
  const out = { values: [], feeds: [] };
  for (const b of binds) {
    if (b.fed) {
      out.feeds.push({ subs: [], paths: b.paths ?? [] });
      continue;
    }
    for (const v of b.words) {
      if (dflt) out.values.push({ word: v, subs: b.subs }, { word: ref.op.slice(dflt[0].length), subs });
      else if (alt) out.values.push({ word: ref.op.slice(alt[0].length), subs });
      else {
        const r = applyOp(v, check ? '' : ref.op);
        if (r === null) out.feeds.push({ subs: b.subs, paths: [] });
        else out.values.push({ word: r, subs: b.subs });
      }
    }
  }
  return out;
}

/**
 * Where `$(mktemp ...)` puts its file (T-1981): `$TMPDIR/tmp.XXXXXXXXXX`, or under `-p DIR` /
 * `--tmpdir=DIR` / `-t`, or a template as written (relative to the current folder). Null for any
 * other command, or a form the guard does not know.
 */
function mktempPlace(text, ps) {
  if (ps) return null;
  const { cmds } = lex(String(text), false);
  const w = cmds.length === 1 ? cmds[0].words : [];
  if (baseName(w[0] ?? '') !== 'mktemp') return null;
  let dir = null;
  let template = null;
  for (let i = 1; i < w.length; i++) {
    const a = w[i];
    if (a === '-p') dir = w[++i] ?? '';
    else if (a.startsWith('--tmpdir=')) dir = a.slice(9);
    else if (a === '-t' || a === '--tmpdir') dir ??= '$TMPDIR';
    else if (/^-[dqu]+$/.test(a) || /^--(directory|dry-run|quiet|suffix=.*)$/.test(a)) continue;
    else if (a.startsWith('-')) return null;
    else template = a;
  }
  if (template === null) return `${dir ?? '$TMPDIR'}/tmp.XXXXXXXXXX`;
  return dir === null ? template : `${dir}/${template.slice(template.lastIndexOf('/') + 1)}`;
}

/**
 * What the shell puts in an operand from a loop, an assignment or a command's output (T-1980,
 * T-1981): `forms`, the spellings with each value put in (`for f in docs/*.md; do rm "$f"` is
 * `rm docs/*.md`), to be judged as the operand itself is; `feeds`, the sources the guard cannot
 * place (a command's output `$(ls)`, a `$(...)` among a loop's words or in an assignment, "$@", a
 * `while read` or PowerShell loop's variable, an operator whose result is not known), each judged
 * by checkFedRemove. `$(mktemp)` is placed where mktemp makes its file.
 */
function expandWord(t, c, ctx) {
  const forms = [];
  const feeds = [];
  const fill = (word, subs, derived, depth) => {
    work();
    // A line that defines its own mktemp (a function, an alias) loses the exception (review note).
    const ownMktemp = /(^|[\s;&|({])(function\s+mktemp\b|mktemp\s*\(\s*\)|alias\s+mktemp=)/.test(String(ctx.full ?? ''));
    const temp = word.startsWith('$()') && subs.length === 1 && !ownMktemp ? mktempPlace(subs[0], ctx.ps) : null;
    if (temp !== null) return fill(`${temp}${word.slice(3)}`, [], true, depth + 1);
    if (depth < 8) {
      for (const ref of refsIn(word, ctx)) {
        const vals = refValues(ref, ctx, subs);
        if (vals === null) continue;
        feeds.push(...vals.feeds);
        for (const v of vals.values) fill(`${word.slice(0, ref.at)}${v.word}${word.slice(ref.at + ref.text.length)}`, v.subs, true, depth + 1);
        return undefined;
      }
    }
    if (unexpanded(word) && (derived || word.startsWith('$()'))) feeds.push({ subs, paths: [] });
    else if (derived) forms.push(word);
    return undefined;
  };
  fill(String(t), c?.subs ?? [], false, 0);
  return { forms, feeds };
}

/**
 * Judges an operand as written (`one`), then each spelling the shell may give it and each source
 * of it the guard cannot place (expandWord): a remover's, a move's, a write's (a redirect, tee,
 * touch, truncate, sed -i, cp's destination) alike (T-1980, T-1981). `c`: the command it is in.
 */
function judgeFilled(value, c, ctx, one) {
  one(value);
  if (c === null) return;
  const { forms, feeds } = expandWord(value, c, ctx);
  const fed = new Set();
  for (const f of feeds) {
    const words = [...substitutionPaths(f.subs, ctx.ps), ...f.paths];
    const key = words.join('\0');
    if (fed.has(key)) continue;
    fed.add(key);
    try {
      checkFedRemove(c, ctx, words);
    } catch (error) {
      if (error instanceof Deny) deny(`${error.message}; ${value} is filled by a loop, an assignment or a command's output the guard cannot place, so it is judged by the paths on its line, as rm -r of each (the current folder when none is): name the files outright, or cd into the scratchpad first`);
      throw error;
    }
  }
  for (const form of forms) {
    try {
      one(form);
    } catch (error) {
      if (error instanceof Deny) deny(`${error.message}; the shell puts ${form} in ${value}`);
      throw error;
    }
  }
}

/** awk's program, without its file arguments (reading another agent's memory with awk is free). */
function awkProgram(args) {
  for (let i = 0; i < args.length; i++) {
    if (/^(-f|--file)$/.test(args[i])) return '';
    if (/^(-[vF]|--assign|--field-separator)$/.test(args[i])) i++;
    else if (args[i] === '--') return args[i + 1] ?? '';
    else if (!args[i].startsWith('-')) return args[i];
  }
  return '';
}

/** The words of a PowerShell line that calls .NET to change files: each path a target, each word a possible root. */
function checkNetWords(words, ctx) {
  if (CD_NAMES.has(baseName(words[0] ?? ''))) return;
  for (const w of words) {
    const word = w.replace(/[,;]+$/, '');
    if (word === '' || word.startsWith('-') || word.includes('://')) continue; // (DownloadFile's URL is read, not written)
    checkAnchor(word, ctx);
    if (/[\\/]|^[a-zA-Z]:|^\.\.?$|^~|^\$(env:|home\b|pwd\b)/i.test(word)) checkShellTarget(word, ctx);
  }
}

/** Text naming the maintainer's memory or Claude Code's own settings file. */
const MAINTAINER_TEXT = /\.claude[\\/]+projects[\\/]+[^\\/\s'"`]+[\\/]+memory\b|\.claude\.json\b/i;

/** `own`: the part that is the program's own code (awk's program, not the files it reads). */
function rawScan(text, what, own = text) {
  for (const [re, why] of OPAQUE) if (re.test(String(text))) deny(`${what} whose text ${why}; the guard cannot read further into it`);
  if (namesOtherMemory(String(own))) {
    deny(`${what} whose text names another agent's memory or the memory folder itself (its own, .claude/agent-memory/${S.agent}/, it may name); the guard cannot read further into it`);
  }
  if (MAINTAINER_TEXT.test(String(own))) deny(`${what} whose text names the maintainer's memory or ~/.claude.json; the guard cannot read further into it`);
}

/** Text that names `agent-memory` followed by anything but this agent's own folder, or with a `..` after it. */
function namesOtherMemory(text) {
  for (const m of text.matchAll(/agent-memory((?:[\\/]+[^\\/\s'"`,;:()<>|&{}[\]]*)*)/gi)) {
    const segs = m[1].split(/[\\/]+/).filter(Boolean);
    if ((segs[0] ?? '').toLowerCase() !== S.agent || segs.includes('..')) return true;
  }
  return false;
}

function checkScriptFile(file) {
  const p = String(file ?? '').replace(/\\/g, '/');
  if (ROLLOUT.test(p)) deny('runs the deploy (deploy/rollout.sh)');
  if (SERVER_SCRIPT.test(p) && NO_SERVER.has(S.agent)) deny(`has no reason to reach the server (${p})`);
}

/** One simple command: as written, and once more as xargs fills it when it has a replace string. */
function checkSimple(allWords, cmd, ctx) {
  checkSimpleWords(allWords, cmd, ctx);
  const replaced = xargsReplaced(allWords);
  if (replaced !== null) checkSimpleWords(replaced, cmd, ctx);
}

/**
 * Environment variables that carry code into what runs under them (review rev-2026-11-30-02,
 * T-1993): NODE_OPTIONS (`--import=data:...`), PERL5OPT (`-MPOSIX;unlink ...`), PERL5DB, LUA_INIT;
 * and those whose value a program runs as a command line (COMMAND_ENV: `GIT_PAGER='rm -rf docs'
 * git log`, BROWSER for python's webbrowser), which is judged as that command line. Only setting
 * one is judged (rev-2026-12-01-14: `printenv NODE_OPTIONS`, `sed -n '/NODE_OPTIONS/p'` only read):
 * a `NAME=value` word (a prefix, `env`, `export`, `declare`, cmd's `set`) and `$env:NAME = value`
 * have the value read: NODE_OPTIONS without a data: URL or a value the shell fills in, PERL5OPT
 * with plain module names, LUA_INIT naming a file (`@x.lua`). One set where the guard cannot read
 * the name or the value (a name the shell builds, `declare -x "${N}IONS=..."`, SetEnvironmentVariable,
 * Set-Item or New-Item on env:, `read`, `printf -v`, a nameref) is refused (rev-2026-12-01-13).
 */
const CODE_ENV = /^(NODE_OPTIONS|PERL5OPT|PERL5DB|LUA_INIT(?:_5_\d)?)$/i;
const COMMAND_ENV = /^(BROWSER|PAGER|GIT_PAGER|MANPAGER|EDITOR|VISUAL|GIT_EDITOR|GIT_SEQUENCE_EDITOR|GIT_EXTERNAL_DIFF|LESSOPEN|LESSCLOSE|GIT_ASKPASS|SSH_ASKPASS|GIT_SSH|GIT_SSH_COMMAND|GIT_PROXY_COMMAND|PROMPT_COMMAND)$/i;
/**
 * git's configuration from the environment (T-2006, rev-2026-12-01-20): `GIT_CONFIG_KEY_n` naming a
 * key that runs a command is judged with its `GIT_CONFIG_VALUE_n` on the same command (refused
 * without it), `GIT_CONFIG_PARAMETERS` pair by pair, and a configuration file or git's programs
 * from elsewhere (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`, `GIT_CONFIG`, `GIT_EXEC_PATH`) refused
 * but for the null device. A prompt the shell expands (`PS4`, `PS0`, `PS1`) may not run a command.
 */
const GIT_ENV = /^(GIT_CONFIG_KEY_\d+|GIT_CONFIG_PARAMETERS|GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG|GIT_EXEC_PATH|GIT_ALLOW_PROTOCOL|GIT_TRACE\w*|PS0|PS1|PS4)$/i;
const WATCHED_ENV = (n) => CODE_ENV.test(n) || COMMAND_ENV.test(n) || GIT_ENV.test(n);
const ENV_TEXT = /(?:NODE_OPTIONS|PERL5OPT|PERL5DB|LUA_INIT|BROWSER|PAGER|EDITOR|VISUAL|GIT_|ASKPASS|PROMPT_COMMAND|PS[014]|LESSOPEN|LESSCLOSE|env:|setenvironmentvariable|\$|`)/i;
function codeEnvValue(name, value, ctx, words = []) {
  const n = name.toUpperCase();
  const bad = (why) => deny(`sets ${n} to ${why}, which runs code in what is started under it that the guard does not read (T-1993)`);
  const v = String(value ?? '').replace(/^(['"])([\s\S]*)\1$/, '$2');
  if (GIT_ENV.test(n)) {
    if (/^PS[014]$/.test(n)) {
      if (/[`]|\$\(/.test(v)) bad(`a prompt that runs a command (${v.slice(0, 80)})`);
      return;
    }
    const key = /^GIT_CONFIG_KEY_(\d+)$/.exec(n);
    if (key) {
      if (!gitKeyRuns(v)) return;
      const re = new RegExp(`^(?:\\$?env:)?GIT_CONFIG_VALUE_${key[1]}\\s*=([\\s\\S]*)$`, 'i');
      // Every value set for it is judged: the shell exports the last one (review of #1011, blocker 1).
      const sets = words.map((x) => re.exec(x)).filter(Boolean);
      if (sets.length === 0) bad(`git's ${v} (GIT_CONFIG_KEY_${key[1]}) with its value set where the guard does not read it; set both on the command (T-2006)`);
      for (const set of sets) checkGitConfig(v, set[1], ctx, `GIT_CONFIG_KEY_${key[1]}`);
      return undefined;
    }
    // `GIT_ALLOW_PROTOCOL=ext`: git's ext:: transport runs a command line (review of #1011, blocker 2).
    if (n === 'GIT_ALLOW_PROTOCOL') {
      if (/(^|:)\s*ext\s*(:|$)|[$`]/i.test(v)) bad(`a list of protocols that allows ext::, whose URL is a command line (${v.slice(0, 80)}) (T-2006)`);
      return;
    }
    // `GIT_TRACE=<file>`, GIT_TRACE_PACKET, GIT_TRACE2_EVENT...: a path is a file git writes, as `> p` (review N3).
    if (/^GIT_TRACE/.test(n)) {
      if (/^(?:[a-zA-Z]:)?[\\/~.]|[$`]/.test(v.trim())) checkShellTarget(v.trim(), ctx);
      return;
    }
    if (n === 'GIT_CONFIG_PARAMETERS') {
      const pairs = gitConfigParameters(value);
      if (pairs === null) bad(`a configuration the guard cannot read (${v.slice(0, 80)}) (T-2006)`);
      for (const [k, x] of pairs) checkGitConfig(k, x, ctx, 'GIT_CONFIG_PARAMETERS');
      return;
    }
    if (!/^(?:\/dev\/null|nul|)$/i.test(v.trim())) bad(`a file or folder of git's configuration or programs (${v.slice(0, 80)}), which the guard does not read (T-2006)`);
    return;
  }
  if (COMMAND_ENV.test(n)) {
    if (/[`]|\$\(/.test(v)) bad(`a value the shell fills in (${v.slice(0, 80)})`);
    try {
      checkText(v.replace(/%s/g, 'x'), false, ctx);
    } catch (error) {
      if (error instanceof Deny) deny(`${error.message}; ${n} is run as a command line by what is started under it (T-1993)`);
      throw error;
    }
    return;
  }
  if (/[$`%]/.test(v)) bad(`a value the shell fills in (${v.slice(0, 80)})`);
  if (n === 'NODE_OPTIONS') {
    if (/data:|blob:/i.test(v)) bad('a data: URL');
    if (/--env-file/i.test(v)) bad('an --env-file, whose variables the guard does not read (T-2006)');
    return;
  }
  if (n === 'PERL5OPT') {
    for (const t of v.split(/\s+/).filter(Boolean)) {
      if (/^-[Mm]/.test(t) && !PERL_MODULE_ARG.test(t.slice(2))) bad(`code after -M (${t.slice(0, 80)})`);
      if (/^-d/.test(t) && !/^-dt?(?::[\w:]+(?:=[\s\S]*)?)?$/.test(t)) bad(`code after -d (${t.slice(0, 80)})`);
    }
    return;
  }
  if (/^LUA_INIT/.test(n) && v !== '' && !v.startsWith('@')) bad('Lua code');
  if (n === 'PERL5DB' && v !== '') bad('debugger code');
}
function checkCodeEnv(words, ctx) {
  const program = baseName(words.find((x) => !/^[A-Za-z_]\w*\+?=/.test(x) && !/^\$/.test(x)) ?? '');
  const unread = (what) => deny(`sets an environment variable in a way the guard cannot read (${String(what).slice(0, 80)}): NODE_OPTIONS, PERL5OPT, LUA_INIT, BROWSER and the pagers and editors run code; set it as NAME=value with the name written out (T-1993)`);
  // (Set-Item's path may be built where its words do not show it: `-Path ('Env:' + ...)`, T-2006.)
  if (ctx.ps && ENV_ITEMS.test(program)) checkEnvItems(program, words, ctx, unread);
  // `Set-Variable -Name env:NODE_OPTIONS`: a name on the env drive, or one the guard cannot read (review of #1011).
  if (ctx.ps && /^(set-variable|sv|new-variable|nv|set)$/.test(program)) {
    const ws = words.flatMap(colonBound);
    const at = ws.findIndex((x) => /^-n(a(me?)?)?$/i.test(x));
    const nm = at >= 0 ? ws[at + 1] : ws.slice(ws.findIndex((x) => baseName(x) === program) + 1).find((x) => !x.startsWith('-'));
    if (nm === undefined || /^['"]?env:/i.test(nm) || /[$(+`]/.test(nm)) unread(words.join(' '));
  }
  if (!words.some((x) => ENV_TEXT.test(x))) return;
  const assigns = /^(export|declare|typeset|local|readonly|env)$/.test(program);
  for (let i = 0; i < words.length; i++) {
    const x = words[i];
    const set = /^(?:\$?env:|\$\{env:)?([A-Za-z_]\w*)\}?\s*\+?=([\s\S]*)$/i.exec(x);
    if (set) {
      if (WATCHED_ENV(set[1])) codeEnvValue(set[1], set[2], ctx, words);
      if (/^(declare|typeset|local)$/.test(program) && words.some((y) => /^-[a-zA-Z]*n/.test(y)) && WATCHED_ENV(set[2].replace(/^(['"])([\s\S]*)\1$/, '$2'))) unread(x); // a nameref
      continue;
    }
    // `declare -x "${N}IONS=..."`, `export "$n=..."`, `env "$n=..." node`: a name the shell builds.
    // (Only a word whose part before `=` is a name with an expansion in it: a URL's `?x=$id` is no name.)
    if (!ctx.ps && assigns && /^[\w${}`"'()]*[$`][\w${}`"'()]*\+?=/.test(x) && !x.startsWith('-')) unread(x);
    const ps = /^\$(?:env:([A-Za-z_]\w*)|\{env:([A-Za-z_]\w*)\})$/i.exec(x);
    if (ps) {
      const name = ps[1] ?? ps[2];
      if (WATCHED_ENV(name) && /^\+?=$/.test(words[i + 1] ?? '')) {
        codeEnvValue(name, words[i + 2] ?? '', ctx, words);
        i += 2;
      }
      continue; // `$env:NODE_OPTIONS` read
    }
    if (/^\$\{?env:/i.test(x) && /^\+?=$/.test(words[i + 1] ?? '')) unread(x); // `${env:$n} = ...`
    // `read NODE_OPTIONS`, `printf -v NODE_OPTIONS ...`, `mapfile`: set from input the guard does not see.
    if (/^(read|mapfile|readarray|getopts)$/.test(program) && (WATCHED_ENV(x) || (i > 0 && /[$`]/.test(x) && !x.startsWith('-')))) unread(x);
    if (program === 'printf' && /^-v/.test(words[i - 1] ?? '') && (WATCHED_ENV(x) || /[$`]/.test(x))) unread(x);
    if (program === 'printf' && /^-v.+/.test(x) && (WATCHED_ENV(x.slice(2)) || /[$`]/.test(x))) unread(x);
  }
  // PowerShell: SetEnvironmentVariable with a name written out that is not one of them.
  const line = words.join(' ');
  if (/setenvironmentvariable/i.test(line)) {
    const named = [...line.matchAll(/setenvironmentvariable\s*\(?\s*(['"])([A-Za-z_]\w*)\1\s*,/gi)];
    const calls = line.match(/setenvironmentvariable/gi).length;
    if (named.length < calls || named.some((m) => WATCHED_ENV(m[2]))) unread(line);
  }
  // Set-Item env:X, New-Item -Path Env: -Name X, and the like.
  if (ctx.ps && /^(set-item|si|new-item|ni|set-content|sc|add-content|ac|copy-item|copy|cpi|move-item|mi|move|rename-item|ren|rni|clear-item|cli)$/.test(program) && /\benv:/i.test(line)) {
    for (const x of words) {
      const e = /^(?:-\w+:)?env:[\\/]?(.*)$/i.exec(x.replace(/^(['"])([\s\S]*)\1$/, '$2'));
      if (!e) continue;
      const name = e[1].replace(/['"]$/, '');
      if (name === '') {
        const at = words.findIndex((y) => /^-n(a(me?)?)?$/i.test(y));
        const value = at >= 0 ? String(words[at + 1] ?? '').replace(/^(['"])([\s\S]*)\1$/, '$2') : '';
        if (!/^[A-Za-z_]\w*$/.test(value) || WATCHED_ENV(value)) unread(line);
      } else if (!/^[A-Za-z_]\w*$/.test(name) || WATCHED_ENV(name)) unread(x);
    }
  }
}

const PS_LOST =
  /(?:^|[;&|{(\n]|\s)(?:set-location|sl|cd|chdir|pushd|push-location)\s+(?:-(?:literal)?path\s*:?\s*|-lp\s*:?\s*)?(?:\(|\$(?!pwd\b|home\b|env:(?:temp|tmp|userprofile|localappdata|appdata)\b)|@)|-(?:p|pa|pat|path|literalpath|lp|pspath)\s*:?\s*(?:\(|\$\()|-(?:root|psprovider)\s*:?\s*[($@]/i;
/** What a whole line says, read once a line (a 256 KB line of many writers is not read again for each). */
const LINE_FACTS = new Map();
function lineFacts(full) {
  let f = LINE_FACTS.get(full);
  if (f === undefined) {
    f = {
      envish: /env/i.test(full.replace(/\$\{?env:\w+\}?/gi, '')),
      moved: /(?:^|[;&|{(\s])(?:set-location|sl|cd|chdir|push-location|pushd)\s/i.test(full),
      // (Only a move into the registry counts for the line: `Get-ItemProperty HKCU:\Environment; Remove-Item <scratchpad>/x` reads it.)
      registry: /(?:set-location|\bsl|\bcd|chdir|pushd|push-location)\s+(?:-(?:literal)?path:?\s*)?['"(]*(?:hk(?:cu|lm|cr|u|cc)\s*:|hkey_|registry::)/i.test(full),
      doors: /win32_|\bwmi|\bcim|comobject|\bnew-object\b|wscript|shell\.application|activator|gettypefrom|getactiveobject|marshal/i.test(full),
      // A location the guard cannot read (T-2119, rev-2026-12-01-22 part 3 and -13): `Set-Location ('HK'+'CU:\')`,
      // `Set-Location $l`, `-Path ([char]72+...)`, `New-PSDrive -PSProvider ('Regi'+'stry') -Root $r`; the provider
      // the line then writes in may be the registry or env:, as after bash's `cd "$X"`.
      lost: PS_LOST.test(full),
    };
    LINE_FACTS.set(full, f);
  }
  return f;
}
const ENV_ITEMS = /^(set-item|si|new-item|ni|set-content|sc|add-content|ac|copy-item|copy|cpi|move-item|mi|move|rename-item|ren|rni|clear-item|cli)$/;
/**
 * The env: drive reached by a path the line builds (T-2006, review rev-2026-12-01-13): a variable
 * the line sets (`$e = 'env:NODE_OPTIONS'; Set-Item $e ...`), a bracket of joined strings
 * (`-Path ('Env:' + 'NODE_OPTIONS')`), a name after `Set-Location Env:`, a rename or copy out of
 * env: (`Rename-Item env:FOO NODE_OPTIONS`) are read as the variable they set. A path the guard
 * cannot read is refused for Set-Item and Clear-Item (whose other uses a team agent has no need
 * of), and for the others where the line names the env drive.
 */
function checkEnvItems(program, rawWords, ctx, unread) {
  const words = rawWords.flatMap(colonBound);
  const args = words.slice(words.findIndex((x) => baseName(x) === program) + 1);
  const full = String(ctx.full ?? '');
  const { envish, moved } = lineFacts(full);
  const strong = /^(set-item|si|clear-item|cli)$/.test(program);
  const unq = (x) => String(x).replace(/^(['"])([\s\S]*)\1$/, '$2');
  const values = (x, depth = 0) => {
    const t = String(x ?? '').trim();
    if (t === '' || t.startsWith('-') || depth > 4) return null;
    if (/^'[^']*'$/.test(t) || /^"[^"$`]*"$/.test(t)) return [t.slice(1, -1)];
    const ref = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(t);
    if (ref) {
      const b = ctx.loops?.get(ref[1].toLowerCase());
      if (!b || b.some((y) => y.fed)) return null;
      return b.flatMap((y) => y.words).map(unq);
    }
    if (/^\([\s\S]*\)$/.test(t)) {
      const parts = t.slice(1, -1).split('+').map((p) => values(p, depth + 1));
      if (parts.some((p) => p === null || p.length !== 1)) return null;
      return [parts.map((p) => p[0]).join('')];
    }
    if (/[$`()+@{}]/.test(t)) return null;
    return [unq(t)];
  };
  const ENV = /^(?:env:|(?:microsoft\.powershell\.core\\)?environment::)[\\/]?/i;
  const judgeName = (n, raw) => {
    if (!/^[A-Za-z_]\w*$/.test(n) || WATCHED_ENV(n)) unread(raw);
  };
  const paths = [];
  const positional = [];
  let second;
  let nameParam;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-(p(a(th?)?)?|literalpath|lp|pspath)$/i.test(a)) paths.push(args[++i]);
    else if (/^-(destination|newname)$/i.test(a)) second = args[++i];
    else if (/^-n(a(me?)?)?$/i.test(a)) nameParam = args[++i] ?? '';
    else if (/^-(v(a(l(ue?)?)?)?|itemtype|type|encoding|filter|include|exclude|credential|stream|delimiter)$/i.test(a)) i++;
    else if (!a.startsWith('-')) positional.push(a);
  }
  if (paths.length === 0 && positional.length > 0) paths.push(positional.shift());
  else if (paths.length === 0 && strong) unread(words.join(' '));
  second ??= /^(copy-item|copy|cpi|move-item|mi|move|rename-item|ren|rni)$/.test(program) ? positional[0] : undefined;
  let fromEnv = false;
  for (const p of paths) {
    const vs = values(p);
    if (vs === null) {
      if (strong || envish || /['"]\s*\+/.test(full)) unread(p ?? words.join(' ')); // (`('En' + 'v:')`: a path joined from strings)
      continue;
    }
    for (const v of vs) {
      if (ENV.test(v)) {
        fromEnv = true;
        const n = v.replace(ENV, '');
        if (n !== '') judgeName(n, p);
      } else if (!/^[A-Za-z][\w.]*:|^[\\/~.]/.test(v) && moved && envish && WATCHED_ENV(v)) unread(p);
    }
  }
  // `Set-Location Env:; New-Item -Name NODE_OPTIONS ...`: the name is a variable's where the line stands in env: (review of #1011, blocker 5).
  const relative = (x) => {
    const vs = values(x);
    return vs !== null && vs.every((v) => !/^[A-Za-z][\w.]*:/.test(v) || ENV.test(v));
  };
  if (nameParam !== undefined && /^(new-item|ni)$/.test(program) && (fromEnv || (moved && envish && paths.every(relative)))) {
    const vs = values(nameParam);
    if (vs === null) unread(nameParam);
    for (const v of vs) judgeName(v, nameParam);
  }
  if (fromEnv && second !== undefined) {
    const vs = values(second);
    if (vs === null) unread(second);
    for (const v of vs) judgeName(v.replace(ENV, ''), second);
  }
}

/** A program named by what the command is handed (`$1`, `"$@"`, xargs' `./$1`): what it runs cannot be read. */
const PROGRAM_FROM_INPUT = /\$(\{?[@*0-9]|\{\d)/; // `$0` too: `bash -c '"$0" push' git` (rev-2026-11-29-10)

function checkSimpleWords(allWords, cmd, ctx) {
  for (const r of cmd?.redirects ?? []) if (r.op === '>' || r.op === '>>') judgeFilled(r.target, cmd ?? null, ctx, (x) => checkShellTarget(x, ctx));
  let w = allWords.slice();
  let viaXargs = false;
  for (let turns = 0; ; turns++) {
    // `NODE_OPTIONS=...` alone (an exported variable keeps it; `env -S'NODE_OPTIONS=...;...'`) is judged too (T-2006).
    if (w.length === 0) return checkCodeEnv(allWords, ctx);
    if (turns > 24) deny('wraps a command deeper than the guard reads');
    // A package named with its version (`npx shx@0.3.4 rm`, `trash-cli@5`, `pnpm@9`) is that package (review of #1011, blocker 7).
    if (/^[^@\s=$]+@[^/@\\\s]*$/.test(baseName(w[0]))) w = [String(w[0]).replace(/@[^/@\\\s]*$/, ''), ...w.slice(1)];
    if (!ctx.ps && /^[A-Za-z_]\w*\+?=/.test(w[0])) {
      if (/\bfmip-prod\b|\bssh:\/\//i.test(w[0])) deny('points a command at the server through its environment');
      w = w.slice(1);
    } else if (ctx.ps && /^\$[\w:{}.]+$/.test(w[0]) && /^[+-]?=$/.test(w[1] ?? '')) w = w.slice(2); // $x = <a command or a value>
    else if (!ctx.ps && w[0] === 'function') w = w.slice(2); // `function d { rm x; }`: the body after the name (T-1981)
    else if (!ctx.ps && (w[0] === 'for' || w[0] === 'select') && /^[A-Za-z_]\w*$/.test(w[1] ?? '') && w[2] === 'do') w = w.slice(3); // `for f do rm x; done`
    else if (KEYWORDS.has(w[0])) w = w.slice(1);
    else if (Object.hasOwn(WRAPPERS, baseName(w[0]))) {
      viaXargs ||= baseName(w[0]) === 'xargs';
      // `env -C dir cmd`: cmd runs in dir (review note); judged there, the line's folder unchanged.
      const dir = baseName(w[0]) === 'env' ? envChdir(w.slice(1)) : null;
      if (dir !== null) {
        ctx = { ...ctx };
        setStates(ctx, movedTo(ctx, [dir]));
      }
      // `env CDPATH=<repo> bash -c 'cd docs ...'`: the command it runs sees that CDPATH.
      if (baseName(w[0]) === 'env' && w.slice(1).some((x) => /^CDPATH=/.test(x))) ctx = { ...ctx, loops: new Map(ctx.loops ?? []).set('CDPATH', [{ fed: true }]) };
      w = WRAPPERS[baseName(w[0])](w.slice(1), ctx);
    } else break;
  }
  // `xargs -I X env Xt push`, `xargs -I{} sh -c '{}'`, `bash -c '"$@"' _ git push`: the program itself comes from the input.
  if (PROGRAM_FROM_INPUT.test(w[0])) deny(`runs a program named by its input (${w[0]}: xargs' replace string or a positional parameter), so what runs cannot be read`);
  // `c=cd; $c x`, `g=git; $g push`: a program the line names through a variable is judged as each value (T-1981).
  // Each value is judged, and then the words as written still are, with every check main makes
  // (review rev-2026-11-29-08). A variable the guard cannot read there (set by `eval`, `printf -v`,
  // `read`, a command's output; or any after an `eval` or `source` on the line) is refused.
  const progRef = ctx.ps ? null : /^\$\{?([A-Za-z_]\w*)\}?$/.exec(w[0]);
  const progBinds = progRef === null ? undefined : (ctx.loops?.get(progRef[1]) ?? (ctx.loops?.has(EVALED) ? [{ fed: true }] : undefined));
  if (progBinds !== undefined) {
    if (progBinds.some((b) => b.fed)) deny(`runs a program named by a variable the guard cannot read (${w[0]}: set by eval, printf -v, read or a command's output), so what runs cannot be read`);
    for (const v of progBinds.flatMap((b) => b.words)) checkSimpleWords([...String(v).split(/\s+/).filter(Boolean), ...w.slice(1)], cmd, ctx);
  }
  // A function whose body moves the shell (`g() { cd x; }; g && rm y`) leaves it where the guard cannot follow.
  if (ctx.movers?.has(w[0])) setStates(ctx, unionStates(statesOf(ctx), [{ cwd: null, pcwd: null }]));
  // cmd's and PowerShell's `X:` goes to that drive's own folder, which the guard does not follow (rev-2026-11-29-06).
  if (ctx.ps && w.length === 1 && /^[a-zA-Z]:$/.test(w[0])) {
    setStates(ctx, unionStates(statesOf(ctx), [{ cwd: null, pcwd: null }]));
    return undefined;
  }
  // A cmdlet's `-Name:value` is `-Name value`, a switch's `-Recurse:$false` its absence (T-2006, rev-2026-12-01-10).
  if (ctx.ps && w.length > 1 && PS_CMDLET.test(baseName(w[0]))) w = [w[0], ...w.slice(1).flatMap(colonBound)];
  // `pnpm@9 node -e ...`, `npx pnpm@latest exec ...`: a package manager named with its version is that manager (rev-2026-12-01-11).
  const name = baseName(w[0]).replace(/^(pnpm|pnpx|yarn|npm|npx|bunx|corepack)@[^/]*$/, '$1');
  const args = w.slice(1);
  const c = cmd ?? newCommand();

  // The findings door: its arguments are a finding's words (evidence often quotes a command).
  if (name === 'node') {
    // The verifier anywhere on the line (`-r`, `--import=`, the script itself), before the door.
    if (args.some((a) => VERIFIER.test((a.startsWith('-') && a.includes('=') ? a.slice(a.indexOf('=') + 1) : a).replace(/\\/g, '/')))) {
      deny('runs the post-deploy verifier (verify.mjs, T-1896): the coordinator runs it after a deploy; read its output in the deploy record, and its tests are test-verify.mjs');
    }
    const file = args.find((a) => !a.startsWith('-')) ?? '';
    const placed = normPath(file, ctx.cwd, true);
    if (FINDING_DOOR.test(placed ?? file.replace(/\\/g, '/')) && (placed === null || inside(S.repo, placed))) {
      // Who a line is by is read from the words as typed, so a word the shell would still change
      // (a variable, a brace list, a command's output, a PowerShell splat) is refused here: text
      // that needs one goes in a --*-file.
      const door = args.slice(args.indexOf(file) + 1);
      const shaped = door.find((a) => /[{$`]/.test(a) || (ctx.ps && a.startsWith('@')));
      if (shaped !== undefined) {
        deny(`hands finding.mjs a word the shell would still change (${shaped}): put such text in a --title-file, --evidence-file or the like`);
      }
      const value = (name) => {
        const at = door.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
        if (at < 0) return undefined;
        const v = door[at].startsWith(`--${name}=`) ? door[at].slice(name.length + 3) : door[at + 1];
        if (v === undefined) deny(`gives finding.mjs --${name} with no value after it`);
        return v.replace(/["']/g, '');
      };
      // `--by` and `--public` are a person's word (planned, rejected, snoozed, a security finding
      // shown on the console): only the engineering session and the console's triage set them.
      for (const name of ['by', 'public']) {
        if (value(name) !== undefined) deny(`gives finding.mjs --${name}, which is a person's decision; propose it in your report`);
      }
      // `--as` names who writes the line and `add --agent` who files it (D-463): an agent writes
      // as itself only, so a security line `--as security` and a check's `verify_by` can be trusted.
      const as = value('as');
      if (as !== undefined && as !== S.agent) deny(`writes a finding line as ${as} (--as); an agent writes as itself only`);
      const agent = door[0] === 'add' ? value('agent') : undefined;
      if (agent !== undefined && agent !== S.agent) deny(`files a finding as ${agent} (--agent); an agent files its own only`);
      return;
    }
  }
  // The launch measure's settings (T-1968) are the engineering session's: a team agent sets none.
  if (allWords.some((x, i) => MEASURE_SET.test(x) || (MEASURE_PS.test(x) && (ctx.ps || /^[+-]?=$/.test(allWords[i + 1] ?? ''))))) {
    deny('sets a MEASURE_ variable, which only the engineering session uses (launch-measure.sh runs as it is)');
  }
  if (allWords.some((x) => /setenvironmentvariable/i.test(x)) && allWords.some((x) => /MEASURE_/i.test(x))) {
    deny('sets a MEASURE_ variable, which only the engineering session uses (launch-measure.sh runs as it is)');
  }
  checkCodeEnv(allWords, ctx);
  // For the two that never reach the server, its name on any command line is refused, a grep's
  // included; only a heredoc's body (a report's text) and the findings door may carry it.
  if (NO_SERVER.has(S.agent) && [...w, ...c.redirects.map((r) => r.target)].some((x) => /fmip-prod/i.test(x))) {
    deny('has no reason to reach the server (the command names it)');
  }

  if (CD_NAMES.has(name)) return cdTo(name, args, c, ctx);
  if (name === 'git') return checkGit(args, ctx);
  if (name === 'gh') return checkGh(args);
  if (name === 'ssh') return checkSsh(args);
  if (REMOTE_TOOLS.has(name)) deny(`reaches another machine with ${name} (the server is read only through the six read-only scripts)`);
  if (name === 'rsync' && args.some((a) => a === '-e' || /^[\w.-]+@|^[\w.-]{2,}:/.test(a))) deny('copies to or from another machine with rsync');
  if (name === 'rsync') {
    // Its destination is copied into like cp's; --delete removes what the source lacks (or, with
    // --remove-source-files, the sources themselves): a removal of a tree.
    const plain = args.filter((a) => !a.startsWith('-'));
    if (plain.length > 1) {
      checkAnchor(plain.at(-1), ctx, true);
      judgeFilled(plain.at(-1), c, ctx, (x) => checkShellTarget(x, ctx, 'copy'));
    }
    if (args.some((a) => /^--(delete|remove-source-files)/.test(a))) {
      for (const t of args.some((a) => a.startsWith('--remove-source-files')) ? plain : plain.slice(-1)) checkRemove('rm', ['-r', t], ctx);
    }
  }
  if (name === 'psql') return checkPsql(args, c, ctx);
  if (DB_WRITERS.has(name)) deny(`changes a database (${name})`);
  if (SHELLS.has(name)) return checkShell(args, c, ctx, viaXargs);
  if (name === 'eval' || name === 'invoke-expression' || name === 'iex') {
    // `$s = @'...'@; iex $s`: a variable the line binds is read as its text; one it cannot read is refused.
    const text = args
      .map((a) => {
        const ref = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(a);
        const binds = ref === null ? undefined : ctx.loops?.get(ctx.ps ? ref[1].toLowerCase() : ref[1]);
        if (binds === undefined) return a;
        if (binds.some((b) => b.fed)) deny(`runs text through ${name} that the guard cannot read (${a} is filled by a command's output)`);
        return binds.flatMap((b) => b.words).join(' ');
      })
      .join(' ');
    checkText(text, ctx.ps, ctx);
    // `eval c=tee`, `eval 'set -- x'`: it may set any variable, the positional parameters included (T-1981).
    evalSeen(ctx);
    // It runs in this shell: a cd in it moves the line (`eval cd x && rm y`), to a folder the guard does not follow.
    if (lex(text, ctx.ps).cmds.some((o) => o.words.some((w) => CD_NAMES.has(baseName(w))))) setStates(ctx, unionStates(statesOf(ctx), [{ cwd: null, pcwd: null }]));
    return undefined;
  }
  if (name === 'trap' && !ctx.ps) {
    // Its action runs later: where the line leaves the shell when nothing after it moves it, else where
    // the guard cannot know (review notes); it may also be a function that moves the shell (rev-07).
    const action = args.find((a) => !a.startsWith('-'));
    if (action !== undefined) checkText(action, false, ctx.trapUnknown ? { ...ctx, cwd: null, pcwd: null, alts: [] } : { ...ctx });
    return undefined;
  }
  if (name === 'alias' || name === 'set-alias' || name === 'sal' || name === 'new-alias') {
    for (const a of args) checkText(a.includes('=') ? a.slice(a.indexOf('=') + 1) : a, ctx.ps, ctx);
    return;
  }
  if (name === 'source' || name === '.') {
    evalSeen(ctx);
    // A sourced file runs in this shell and may cd anywhere: after it the folder is not known.
    setStates(ctx, unionStates(statesOf(ctx), [{ cwd: null, pcwd: null }]));
    return checkScriptFile(args[0]);
  }
  if (name === 'powershell' || name === 'pwsh') return checkPowerShell(args, c, ctx);
  if (name === 'cmd') {
    // cmd keeps backslashes, as PowerShell does: its line is read by those rules. In Git Bash the
    // switch that runs is `//c` (MSYS would turn `/c` into the drive C:/), so both are read.
    const at = args.findIndex((a) => /^\/{1,2}[ck]$/i.test(a));
    if (at >= 0) checkText(args.slice(at + 1).join(' '), true, { ...ctx, cmdExe: true });
    return;
  }
  if (name === 'start-process' || name === 'saps' || (ctx.ps && name === 'start')) return checkStartProcess(w, args, c, ctx);
  checkWindowsRunners(name, w, args, c, ctx);
  if (name === 'forfiles') return undefined;
  if (name === 'find') return checkFind(args, ctx);
  // `rimraf docs`, `yarn rimraf docs`: a recursive removal, as rm -r (review note on #1008).
  // `npx trash-cli docs`, `trash docs`, `rm-cli`: to the recycle bin, still gone from the checkout (T-2006).
  if (/^(rimraf|del-cli|trash|trash-cli|trash-put|rm-cli|trashy)$/.test(name)) return checkRemove('rm', ['-r', ...args.filter((a) => !a.startsWith('-'))], ctx, c);
  if (REMOVERS.has(name)) {
    // Fed by xargs, or in PowerShell when it names no path of its own: by the pipeline (`Get-Item x
    // | Remove-Item`) or a bracket's output (`Remove-Item (Get-ChildItem docs)`, T-1980).
    const own = args.filter((a) => !a.startsWith('-') && !SWITCH.test(a) && a !== '{}');
    try {
      if (viaXargs || (ctx.ps && own.length === 0)) checkFedRemove(c, ctx);
    } catch (error) {
      if (error instanceof Deny && !viaXargs) {
        deny(`${error.message}; this remover names no path of its own, so it is judged by the paths on its line (a pipeline's or a bracket's), as rm -r of each: give it -LiteralPath with the full path, or bind the path first ($p = Join-Path ...)`);
      }
      throw error;
    }
    return checkRemove(name, args, ctx, c);
  }
  if (AWKS.has(name)) return rawScan(args.join(' '), 'runs an awk program', awkProgram(args));
  if (name === 'sed' || name === 'perl') {
    if (args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) {
      // The script (`s/a/b/`) is no file in the repository; the files after it are changed in place.
      const { script, files } = inPlaceOperands(name, args);
      for (const a of script) checkShellTarget(a, ctx, 'maybe');
      for (const a of files) judgeFilled(a, c, ctx, (x) => checkShellTarget(x, ctx));
    }
    if (name === 'sed') return;
  }
  if (name === 'sort') {
    const at = args.findIndex((a) => a === '-o' || a === '--output');
    if (at >= 0) judgeFilled(args[at + 1], c, ctx, (x) => checkShellTarget(x, ctx));
    return;
  }
  if (name === 'dd') {
    for (const a of args) if (a.startsWith('of=')) judgeFilled(a.slice(3), c, ctx, (x) => checkShellTarget(x, ctx));
    return;
  }
  if (name === 'ln' || name === 'mklink' || name === 'junction' || name === 'junction64') {
    return checkLink(args.filter((a) => !a.startsWith('-') && !SWITCH.test(a)), ctx);
  }
  if (name === 'fsutil' && /^(hardlink|reparsepoint)$/i.test(args[0] ?? '')) return checkLink(args.slice(2), ctx);
  if (name === 'tar' || name === 'bsdtar') return checkTar(args, ctx);
  // A move fed by xargs (`xargs mv -t <scratch>`) takes away the paths the line names, like `xargs rm` (T-1981).
  if (viaXargs && WRITERS[name] === 'move') checkFedRemove(c, ctx);
  if (Object.hasOwn(WRITERS, name)) return checkWriter(name, args, ctx, c);
  if (READERS.has(name)) return;
  if (INTERPRETERS.has(name)) return checkInterpreter(name, w, c, ctx);
  if (/^(?:python|pythonw|pypy)\d*(?:\.\d+)*w?$|^pyw$/.test(name)) return checkInterpreter('python', w, c, ctx); // python3.12, pypy3, pythonw (T-1984)
  const runner = runnerWords(name, args);
  if (runner?.text !== undefined) return checkText(runner.text, ctx.ps, ctx);
  if (runner) {
    checkSimpleWords(runner.words, c, runner.moves ? { ...ctx, cwd: null, pcwd: null, alts: [] } : ctx);
    if (!runner.alsoGeneric) return undefined;
  }
  if (name === 'make' || name === 'gmake' || name === 'mingw32-make') checkMake(args, ctx, allWords);
  return checkGeneric(w, c, ctx);
}

/** PowerShell's cmdlets (an approved verb, a dash, a noun) and the aliases the guard reads. */
const PS_CMDLET = /^(?:(?:add|clear|close|copy|enter|exit|find|format|get|hide|join|lock|move|new|open|pop|push|redo|remove|rename|reset|resize|search|select|set|show|skip|split|step|switch|undo|unlock|watch|compare|convert|convertfrom|convertto|expand|export|group|import|initialize|limit|merge|mount|out|publish|restore|save|sync|update|approve|assert|build|complete|confirm|deny|deploy|disable|enable|install|invoke|register|request|restart|resume|start|stop|submit|suspend|uninstall|unregister|wait|debug|measure|ping|repair|resolve|test|trace|connect|disconnect|read|receive|send|write|block|grant|protect|revoke|unblock|unprotect|use|tee|where|foreach|sort)-[a-z]+|saps|start|ri|rm|del|erase|rd|rmdir|sc|ac|ni|si|sp|rp|rnp|cpp|mp|cpi|copy|cp|mi|move|mv|ren|rni|cli|clc|clp|iex|icim|iwmi|gc|cat|type|gci|ls|dir|sl|cd|tee|iwr|irm|curl|wget|epcsv|epcli|md|mkdir|icm|ii|sv|nv|set|gwmi|ndr|spps|kill)$/;
/** `-Name:value` as PowerShell binds it: `-Name value`; a switch's `:$true` is the switch, `:$false` none. */
function colonBound(a) {
  const m = /^(-[A-Za-z][\w]*):([\s\S]*)$/.exec(a);
  if (!m) return [a];
  if (/^\$true$/i.test(m[2]) || m[2] === '') return [m[1]];
  if (/^\$false$/i.test(m[2])) return [];
  return [m[1], m[2]];
}

/** The registry as PowerShell names it: a write there (HKCU:\Environment, a Run key, cmd's AutoRun) runs code later. */
const REGISTRY_TEXT = /\bhk(?:cu|lm|cr|u|cc)\s*:|\bhkey_[a-z_]+\b|registry::|-psprovider\s+['"]?registry\b/i;
const PS_ITEM_WRITERS = /^(?:set-itemproperty|sp|new-itemproperty|remove-itemproperty|rp|rename-itemproperty|rnp|copy-itemproperty|cpp|move-itemproperty|mp|clear-itemproperty|clp|new-item|ni|set-item|si|remove-item|ri|rm|del|erase|rd|rmdir|copy-item|cpi|copy|cp|move-item|mi|move|mv|rename-item|ren|rni|clear-item|cli|new-psdrive|ndr)$/;
/** Windows programs that run code or a command line they are handed, which the guard does not read. */
const WINDOWS_RUNNERS = /^(?:add-type|bitsadmin|mshta|rundll32|regsvr32|pcalua|syncappvpublishingserver|cmstp|installutil|regasm|regsvcs|msxsl|presentationhost|infdefaultinstall|odbcconf|scriptrunner|regedit|regini|setx|invoke-cimmethod|icim|invoke-wmimethod|iwmi|set-ciminstance|new-ciminstance|set-wmiinstance|swmi|register-wmievent|register-cimindicationevent|register-scheduledtask|set-scheduledtask|start-scheduledtask|new-scheduledtaskaction|register-scheduledjob|register-objectevent|register-engineevent)$/;
/**
 * .NET, COM and WMI doors to a new process or the registry, in a PowerShell command that is not a
 * reader (a pattern given to Select-String or rg is data: review of #1011, N1). A type or a COM
 * name built from strings is refused with them (blockers 3 and 4).
 */
const PS_DOOR_TEXT = /\[wmi(?:class|searcher)?\]|\bstdregprov\b|\bgettypefrom(?:progid|clsid)\b|\bactivator\b|\[type\]|\btype\s*\]\s*::\s*gettype\b|\bmicrosoft\s*\.\s*win32\b|\bregistrykey\b|\bmanagementclass\b|\bsystem\s*\.\s*management\b(?!\s*\.\s*automation)/i;
/** A method that starts something, called where the line reaches WMI, CIM or COM (`$c = Get-WmiObject -List Win32_Process; $c.Create(...)`). */
const PS_START_METHOD = /\.\s*(?:create|exec|run|shellexecute|invokemethod|start|createinstance|invoke)\b\s*(?:\(|$)/im;
/**
 * PowerShell code the line builds at run time (T-2119, reviews rev-2026-12-01-26 and -22): a script
 * block made from a string and invoked, the engine's own InvokeCommand, a type looked up by a name
 * (`-as 'Type'`, `.GetType('..'+'..')`), an assembly loaded by reflection (Microsoft.VisualBasic's
 * Interaction.Shell), a [powershell] instance given a script. Read in the line with its strings
 * blanked, so a pattern handed to Select-String is data.
 */
const PS_DYNAMIC = [
  [/scriptblock\s*\]\s*::\s*create\b|\bnewscriptblock\b/i, 'makes a script block from a string ([scriptblock]::Create)'],
  [/\.\s*invoke(?:returnasis|withcontext)?\s*\(/i, 'invokes a script block or a method by .Invoke()'],
  [/\binvokecommand\b/i, "calls the engine's InvokeCommand ($ExecutionContext.InvokeCommand)"],
  [/(?:^|[\s(,=])-as\b\s*(?!\[\s*(?!(?:system\s*\.\s*)?type\s*\])[\w.`]+\s*\])\S/i, 'converts a value to a type the guard cannot read (-as with a string, a variable or [type])'],
  [/\.\s*gettype\s*\(\s*(?!\))/i, 'looks a type up by its name (.GetType(<name>))'],
  [/\breflection\s*\.\s*(?:assembly|emit)\b|::\s*load(?:from|file|withpartialname)?\s*\(|\bgetassemblies\b|\bappdomain\b/i, 'loads or walks .NET assemblies by reflection'],
  [/\bmicrosoft\s*\.\s*visualbasic\b/i, "uses Microsoft.VisualBasic, whose Interaction.Shell runs a command line"],
  [/\[\s*(?:system\s*\.\s*management\s*\.\s*automation\s*\.\s*)?powershell\s*\]|\.\s*addscript\s*\(|\brunspace(?:factory)?\b/i, 'runs a script in a new PowerShell instance ([powershell]::Create().AddScript)'],
];
/**
 * A PowerShell line with its quoted strings, here-strings and comments blanked, the same length (an
 * index in it is one in the line). `$(...)` in a double-quoted string is judged by the lexer's subs.
 */
function psBlanked(text) {
  const out = text.split('');
  const n = text.length;
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  for (let i = 0; i < n; ) {
    const ch = text[i];
    if (ch === '@' && (text[i + 1] === "'" || text[i + 1] === '"') && /^[ \t]*\r?\n/.test(text.slice(i + 2, i + 4))) {
      const close = text.indexOf(`\n${text[i + 1]}@`, i + 2);
      const end = close < 0 ? n : close + 1;
      blank(i + 2, end);
      i = end + 2;
    } else if (ch === "'") {
      let j = i + 1;
      for (; j < n; j++) if (text[j] === "'") { if (text[j + 1] === "'") j++; else break; }
      blank(i + 1, j);
      i = j + 1;
    } else if (ch === '"') {
      let j = i + 1;
      for (; j < n; j++) {
        if (text[j] === '`') j++;
        else if (text[j] === '"') { if (text[j + 1] === '"') j++; else break; }
      }
      blank(i + 1, j);
      i = j + 1;
    } else if (ch === '<' && text[i + 1] === '#') {
      const k = text.indexOf('#>', i + 2);
      const end = k < 0 ? n : k + 2;
      blank(i, end);
      i = end;
    } else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      const k = text.indexOf('\n', i);
      const end = k < 0 ? n : k;
      blank(i, end);
      i = end;
    } else if (ch === '`') i += 2;
    else i++;
  }
  return out.join('');
}
/**
 * The call operator `&` and dot-sourcing `.` run what follows them: for a team agent only a plain
 * word (`& node`, `. .\x.ps1`), a quoted literal (`& 'C:/Program Files/GitHub CLI/gh.exe'`), such a
 * path under `$env:NAME\` (`& "$env:ProgramFiles\GitHub CLI\gh.exe"`) or a block `{ ... }` (whose
 * commands are read) (T-2119, rev-2026-12-01-26): `& ('c'+'md')`, `& $c`, `& $env:ComSpec`,
 * `& (Get-Command x)` are refused, as what runs cannot be read.
 */
const PS_CALL_AT = /(?:^|[;|{(\n=&])[ \t]*([&.])(?=\s*\S)/g;
const PS_CALL_OK = /^(?:\{|[^\s$('"`@{}[\];|&,+]+(?=\s|$|[;|)}])|'[^']*'|"(?:\$\{?env:\w+\}?[\\/])?[^"$`]*"|\$\{?env:\w+\}?[\\/][^\s$('"`;|&,+]+)/i;
function checkPsDynamic(text, ctx) {
  const blanked = psBlanked(String(text));
  for (const [re, what] of PS_DYNAMIC) {
    const m = re.exec(blanked);
    if (m) deny(`${what}, so what runs cannot be read (${String(text).slice(m.index, m.index + 60).trim()}) (T-2119)`);
  }
  for (const m of blanked.matchAll(PS_CALL_AT)) {
    const op = m[1];
    const at = m.index + m[0].length;
    // `&&` and a `.` that starts a path (`.\x.ps1`, `..\x`, `.5`) are no call.
    if (op === '&' && blanked[at] === '&') continue;
    if (op === '.' && !/^[\s$('"]/.test(blanked[at] ?? '')) continue;
    const rest = String(text).slice(at).replace(/^\s+/, '');
    if (!PS_CALL_OK.test(rest)) deny(`runs what follows ${op === '&' ? 'the call operator &' : 'dot-sourcing .'} (${rest.slice(0, 60)}), which is not a plain word or a quoted literal, so what runs cannot be read: name the program or script outright (T-2119)`);
  }
}
/** PowerShell's aliases the guard reads by the cmdlet's name. */
const PS_ALIAS = { start: 'start-process', saps: 'start-process', tee: 'tee-object', iwr: 'invoke-webrequest', irm: 'invoke-restmethod', curl: 'invoke-webrequest', wget: 'invoke-webrequest', epcsv: 'export-csv', epcli: 'export-clixml', sp: 'set-itemproperty', rp: 'remove-itemproperty', rnp: 'rename-itemproperty', cpp: 'copy-itemproperty', mp: 'move-itemproperty', clp: 'clear-itemproperty', sv: 'set-variable', nv: 'new-variable', set: 'set-variable', gwmi: 'get-wmiobject' };
/**
 * PowerShell cmdlets that write a file their parameters name: [parameters, the positional index of
 * the target or -1, the parameters that fill the positions before it]. A named one of the last
 * moves the target forward, as PowerShell binds it: `Expand-Archive -Path a.zip docs` writes docs
 * (rev-2026-12-01-25).
 */
const PS_OUT = {
  'tee-object': [['filepath', 'literalpath', 'pspath', 'lp'], 0],
  'invoke-webrequest': [['outfile'], -1],
  'invoke-restmethod': [['outfile'], -1],
  'export-csv': [['path', 'literalpath', 'pspath', 'lp'], 0],
  'export-clixml': [['path', 'literalpath', 'pspath', 'lp'], 0],
  'expand-archive': [['destinationpath'], 1, ['path', 'literalpath', 'lp', 'pspath']],
  'compress-archive': [['destinationpath'], 1, ['path', 'literalpath', 'lp', 'pspath']],
  'start-transcript': [['path', 'literalpath', 'outputdirectory'], 0],
};
const PS_SWITCHES = /^-(append|force|noclobber|notypeinformation|includetypeinformation|usebasicparsing|passthru|confirm|whatif|update|noprofile|useculture|includeinvocationheader|disablekeepalive|skipcertificatecheck|resume)$/i;
/** `Tee-Object -FilePath docs/x`, `iwr -OutFile:docs/x`, `Expand-Archive a.zip docs`: the file written, judged as `> p` (review of #1011, N3). */
function checkPsOut(cmdlet, args, c, ctx) {
  const [names, at, before = []] = PS_OUT[cmdlet];
  let pos = at;
  const targets = [];
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('-') && a.length > 1) {
      const q = a.slice(1).toLowerCase();
      if (pos > 0 && before.some((n) => n === q || (q.length >= 2 && n.startsWith(q)))) pos--;
      if (names.some((n) => n === q || (q.length >= 2 && n.startsWith(q)))) {
        const v = args[i + 1];
        if (v === undefined || v.startsWith('-')) deny(`writes a file through ${cmdlet} at a path the guard cannot read (${a} with no plain word after it) (T-2006)`);
        targets.push(v);
        i++;
      } else if (!PS_SWITCHES.test(a)) i++;
    } else positional.push(a);
  }
  if (targets.length === 0 && pos >= 0 && positional[pos] !== undefined) targets.push(positional[pos]);
  for (const t of targets) judgeFilled(t, c, ctx, (x) => checkShellTarget(x, ctx));
}
/** .NET and COM doors to a new process (kept for the line-level check). */
const PS_PROCESS_TEXT = /\[wmi(?:class)?\]|\bwin32_process\b[^;|\n]{0,400}?\bcreate\b|\bstdregprov\b|\bdiagnostics\s*\.\s*process\b|\bprocessstartinfo\b|-comobject\s+['"]?(?:wscript\.shell|shell\.application|mmc20\.application|schedule\.service)|\bgettypefromprogid\b|\bgettypefromclsid\b/i;

/**
 * Windows' own ways to run a command line (T-2006, review rev-2026-12-01-22): mshta, rundll32 and
 * the like, a WMI or CIM method (`Invoke-CimMethod Win32_Process Create`, `wmic process call
 * create`), a scheduled task, a COM shell or .NET's Process are refused; so are `setx`, `reg`
 * other than query and compare, and a PowerShell write in the registry, which change the user's
 * environment or what runs at a start for every later process. `forfiles /c "<line>"` has its line
 * judged, as cmd would run it in each folder it visits; conhost is a wrapper (WRAPPERS).
 */
function checkWindowsRunners(name, w, args, c, ctx) {
  if (WINDOWS_RUNNERS.test(name)) deny(`runs ${name}, which runs code or a command line, or changes what later processes start with, in a way the guard does not read (T-2006)`);
  // (`/format:<file>.xsl` runs the stylesheet's script; only wmic's own formats are read.)
  if (name === 'wmic' && args.some((a) => /^[-/]format:/i.test(a) && !/^[-/]format:['"]?(list|table|csv|htable|hform|value|rawxml|xml|textvaluelist|mof)['"]?$/i.test(a))) deny('runs wmic with a stylesheet of its own (/format:<file>), whose script the guard does not read (T-2006)');
  if (name === 'wmic' && args.some((a) => /^(call|create|set|delete)$/i.test(a))) deny('changes or starts something through wmic (call, create, set or delete), which the guard does not read (T-2006)');
  if (name === 'reg' && !/^(query|compare)$/i.test(args[0] ?? '')) deny(`changes the registry with reg ${args[0] ?? ''} (only reg query and reg compare read) (T-2006)`);
  if (name === 'schtasks' && args.some((a) => /^[-/]{1,2}(create|change|run|delete|end)$/i.test(a))) deny('makes, changes or runs a scheduled task (schtasks), whose command the guard does not read (T-2006)');
  const reader = READERS.has(name) || /^(rg|findstr|git|gh)$/.test(name);
  if (ctx.ps && !reader) {
    const text = w.join(' ');
    if (PS_PROCESS_TEXT.test(text) || PS_DOOR_TEXT.test(text)) deny('starts a process or writes the registry through WMI, COM or .NET from PowerShell (or names a type the line builds), which the guard does not read (T-2006)');
    // New-Object -ComObject in any spelling (`-com`, `-C`), or a type the guard cannot read.
    if (name === 'new-object') {
      if (args.some((a) => /^-c/i.test(a))) deny('makes a COM object (New-Object -ComObject), whose methods run commands the guard does not read (T-2006)');
      const at = args.findIndex((a) => /^-t/i.test(a));
      const type = at >= 0 ? args[at + 1] : args.find((a) => !a.startsWith('-'));
      if (type === undefined || /[$(+`@[]/.test(type) || /diagnostics\s*\.\s*process|processstartinfo|win32|management/i.test(type)) deny(`makes an object of a type the guard cannot read or that starts processes (${type ?? 'none given'}) (T-2006)`);
    }
    if (PS_START_METHOD.test(text) && lineFacts(String(ctx.full ?? '')).doors) deny('calls a method that starts something on an object the line takes from WMI, CIM or COM, which the guard does not read (T-2006)');
    // *-ItemProperty writes: a path the guard cannot read, or the registry, is refused (blocker 4).
    const cmdlet = PS_ALIAS[name] ?? name;
    if (/^(set|new|remove|rename|copy|move|clear)-itemproperty$/.test(cmdlet)) {
      const at = args.findIndex((a) => /^-(p(a(th?)?)?|literalpath|lp|pspath)$/i.test(a));
      const path = at >= 0 ? args[at + 1] : args.find((a) => !a.startsWith('-'));
      if (path === undefined || path.startsWith('-') || /[$(+`@[]/.test(path) || REGISTRY_TEXT.test(path)) deny(`changes an item's properties at a path the guard cannot read or in the registry (${path ?? 'none given'}) (T-2006)`);
    }
  }
  if (ctx.ps && PS_ITEM_WRITERS.test(name) && (REGISTRY_TEXT.test(w.join(' ')) || lineFacts(String(ctx.full ?? '')).registry)) deny('writes in the registry from PowerShell, which changes what later processes start with (T-2006)');
  if (ctx.ps && (PS_ITEM_WRITERS.test(name) || ENV_ITEMS.test(name)) && lineFacts(String(ctx.full ?? '')).lost) {
    deny(`writes through a PowerShell provider (${name}) on a line that moves to, or names, a location the guard cannot read (a Set-Location, -Path, -Root or -PSProvider built from strings or a variable), which may be the registry or the env: drive: give the full path written out (T-2119)`);
  }
  if (ctx.ps && Object.hasOwn(PS_OUT, PS_ALIAS[name] ?? name)) checkPsOut(PS_ALIAS[name] ?? name, args, c, ctx);
  // certutil's -decode, -encode and -urlcache write their last word (review of #1011, N3).
  if (name === 'certutil' && args.some((a) => /^[-/](decode|encode|decodehex|encodehex|urlcache)$/i.test(a))) {
    const out = args.filter((a) => !/^[-/]/.test(a)).at(-1);
    if (out !== undefined) judgeFilled(out, c, ctx, (x) => checkShellTarget(x, ctx));
  }
  if (name === 'forfiles') {
    let line = 'cmd /c echo @file';
    let moves = false;
    for (let i = 0; i < args.length; i++) {
      if (/^[-/]{1,2}c$/i.test(args[i])) line = String(args[++i] ?? '');
      else if (/^[-/]{1,2}p$/i.test(args[i])) moves = true;
    }
    line = line.replace(/^(['"])([\s\S]*)\1$/, '$2');
    if (/0x[0-9a-f]{2}/i.test(line)) deny(`runs forfiles /c with a character written as a hex code (${line.slice(0, 80)}), which the guard does not read (T-2006)`);
    // Each @file, @path, @relpath is a file forfiles visits: a path in the folder it stands in.
    const at = moves ? { ...ctx, cwd: null, pcwd: null, alts: [] } : ctx;
    try {
      checkText(line.replace(/@(?:file|fname|ext|path|relpath|isdir|fsize|fdate|ftime)\b/gi, './$1'), true, { ...at, cmdExe: true });
    } catch (error) {
      if (error instanceof Deny) deny(`${error.message}; forfiles runs it (/c) for each file it visits (T-2006)`);
      throw error;
    }
  }
}

/**
 * PowerShell's Start-Process, its parameters bound as PowerShell binds them (T-1993, review
 * rev-2026-12-01-10): `-FilePath` (any prefix) or the first positional word is the program, the
 * next positional word or `-ArgumentList`/`-Args` (in any order, a comma list running on) its
 * arguments. A program the guard cannot read (a variable, an expression, a splat `@a`) is refused.
 * git, gh, ssh, scp, sftp and psql are refused, as their arguments are a list the shell builds. An
 * interpreter, a shell, a package runner, a remover or a writer has its arguments read only when
 * they are plain words (`Start-Process node -ArgumentList x.js`) and judged as that command; an
 * option, a quote or code in them (`-ArgumentList '-c', "..."`, `-ArgumentList '--version'`) is
 * refused: run the program directly.
 */
function checkStartProcess(w, args, c, ctx) {
  const FILE = /^-f(i(l(e(p(a(th?)?)?)?)?)?)?$|^-path$/i;
  const ARGS = /^-a(r(g(u(m(e(n(t(l(i(st?)?)?)?)?)?)?)?)?)?)?$|^-args$/i;
  const OWN = /^-(wait|nonewwindow|passthru|usenewenvironment|loaduserprofile|whatif|confirm)(:\$?\w+)?$/i;
  const VALUED = /^-(windowstyle|workingdirectory|redirectstandard(input|output|error)|verb|credential|environment)$/i;
  const param = (a) => FILE.test(a) || ARGS.test(a) || OWN.test(a) || VALUED.test(a);
  if (args.some((a) => a.startsWith('@'))) deny('starts a program through Start-Process with a splatted list (@...), whose program and arguments the guard does not read (T-1993)');
  let program = null;
  let hasArgs = false;
  let moves = false;
  let unknown = null;
  const carried = [];
  const takeList = (i) => {
    // A comma list runs on: `'-c', "code"`, `a,b`, `a , b`.
    let k = i;
    do {
      k++;
      if (k >= args.length) break;
      carried.push(args[k]);
    } while (/,$/.test(args[k]) || /^,/.test(args[k + 1] ?? ''));
    return k;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (FILE.test(a)) program = args[++i] ?? '';
    else if (ARGS.test(a)) {
      hasArgs = true;
      i = takeList(i);
    } else if (OWN.test(a)) continue;
    else if (VALUED.test(a)) {
      if (/^-workingdirectory$/i.test(a)) moves = true;
      i++;
    } else if (/^-/.test(a)) unknown ??= a;
    else if (program === null) program = a;
    else {
      hasArgs = true;
      i = takeList(i - 1);
    }
  }
  if (program === null) {
    if (hasArgs) deny('starts a program through Start-Process that the guard does not find among its words (T-1993)');
    return checkGeneric(w, c, ctx);
  }
  const literal = String(program).replace(/^(['"])([\s\S]*)\1$/, '$2');
  if (/[$@(`+]/.test(literal) || literal.trim() === '') deny(`starts a program through Start-Process that the guard cannot read (${String(program).slice(0, 80)}): name it as a plain word (T-1993)`);
  const prog = baseName(literal);
  if (SENSITIVE.has(prog)) deny(`starts ${prog} through Start-Process, whose arguments the guard does not resolve`);
  const risky = CARRIER.test(prog) || INTERPRETERS.has(prog) || SHELLS.has(prog) || REMOVERS.has(prog) || Object.hasOwn(WRITERS, prog) || REMOTE_TOOLS.has(prog) || WINDOWS_RUNNERS.test(prog) || /^(start-process|saps|start|invoke-expression|iex|invoke-item|ii|ln|mklink|tar|bsdtar|robocopy|rsync|git|ssh|conhost|forfiles|wmic|reg|schtasks)$/.test(prog);
  if (risky) {
    const words = carried.flatMap((x) => x.replace(/^(['"])([\s\S]*)\1$/, '$2').split(/[\s,]+/)).filter(Boolean);
    const odd = unknown ?? words.find((x) => /^[-/]|['"`$;&|(){}@]/.test(x));
    if (odd !== undefined) deny(`starts ${prog} through Start-Process with an argument the guard does not read there (${odd}); run it directly (T-1993)`);
    if (words.length > 0) checkSimpleWords([prog, ...words], newCommand(), moves ? { ...ctx, cwd: null, pcwd: null, alts: [] } : ctx);
  }
  return checkGeneric(w, c, ctx);
}

/**
 * `make -C <dir> -f <makefile>` (T-1984): a makefile from outside the checkout runs its recipes,
 * which the guard does not read, in the folder make moves to. Never in the checkout (nor in a
 * folder the guard cannot place); the checkout's own makefiles run there as before.
 */
function checkMake(args, ctx, allWords = []) {
  let dirs = statesOf(ctx).map((s) => s.cwd);
  const files = [];
  // `MAKEFILES=x make`, `MAKEFLAGS=-f...`: makefiles from the environment; `--eval`: a makefile's text (review note on #993).
  for (const w of allWords) {
    const env = /^(MAKEFILES|GNUMAKEFLAGS|MAKEFLAGS)=([\s\S]*)$/.exec(w);
    if (env) files.push(env[1] === 'MAKEFILES' ? env[2] || '-' : '-');
    if (w === baseName(w) && /^(g?make|mingw32-make)$/.test(w)) break;
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const dir = a === '-C' || a === '--directory' ? args[++i] : (/^-C(.+)$/.exec(a) ?? /^--directory=(.*)$/.exec(a))?.[1];
    const file = a === '-f' || a === '--file' || a === '--makefile' ? args[++i] : (/^-f(.+)$/.exec(a) ?? /^--(?:file|makefile)=(.*)$/.exec(a))?.[1];
    if (dir !== undefined) dirs = dirs.map((d) => normPath(dir ?? '', d, true));
    if (file !== undefined) files.push(file ?? '');
    if (/^(-E|--eval)(=|$)/.test(a)) files.push('-');
  }
  if (files.length === 0) return;
  for (const d of dirs) {
    if (d !== null && !within(S.repo, d)) continue;
    for (const f of files) {
      // `-f -` (the input), `/dev/stdin`, `--eval`: a makefile that is no file of the checkout.
      const p = d === null || f === '-' || /^\/dev\/(stdin|fd\/0)$/.test(f) ? null : normPath(f, d, true);
      if (p === null || !within(S.repo, p)) deny(`runs a makefile from outside the checkout (${f === '-' ? 'its input, the environment or --eval' : f}) in the checkout or a folder the guard cannot place; its recipes are not read (T-1984)`);
    }
  }
}

/**
 * `sed -i` / `perl -pi`: the script (the first operand, or the values of -e) and the files. A
 * script file (`sed -f x.sed`) is only read, so it is neither. A short option cluster ends at `i`
 * (its suffix follows) or at an option that takes a value.
 */
function inPlaceOperands(name, args) {
  const operands = [];
  const script = [];
  let scripted = false;
  const scriptOption = name === 'sed' ? 'ef' : 'eE';
  const valueOption = name === 'sed' ? 'l' : 'MmIxdDC0l';
  const keep = (option, value) => {
    scripted = true;
    if (option !== 'f' && option !== '--file') script.push(value);
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (/^--(expression|file)=/.test(a)) keep(a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1));
    else if (/^--(expression|file)$/.test(a)) keep(a, args[++i] ?? '');
    else if (a === '--line-length') i++;
    else if (/^-[^-]/.test(a)) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === 'i') break;
        if (scriptOption.includes(a[k])) {
          keep(name === 'sed' ? a[k] : 'e', k === a.length - 1 ? (args[++i] ?? '') : a.slice(k + 1));
          break;
        }
        if (valueOption.includes(a[k])) {
          if (name === 'sed' && k === a.length - 1) i++; // `-l 80`; perl's values are attached
          break;
        }
      }
    } else if (!a.startsWith('-')) operands.push(a);
  }
  return scripted ? { script, files: operands } : { script: operands.slice(0, 1), files: operands.slice(1) };
}

const PS_WRITERS = new Set(['set-content', 'sc', 'add-content', 'ac', 'out-file', 'clear-content', 'clc', 'new-item', 'ni']);
/** PowerShell parameters naming the file (-Path, -LiteralPath, -FilePath and their prefixes). */
const PS_PATH_PARAMETER = /^-(p(a(th?)?)?|pspath|lp|li(t(e(r(a(l(p(a(th?)?)?)?)?)?)?)?)?|f(i(l(e(p(a(th?)?)?)?)?)?)?)$/i;
/** Common PowerShell parameters with a value that is no path. */
const PS_COMMON_VALUES = /^-(inputobject|io|erroraction|ea|warningaction|wa|errorvariable|ev|outvariable|ov|informationaction|infa|informationvariable|iv|outbuffer|ob|pipelinevariable|pv)$/i;
/** Options of the shell's writers whose value is no file to change. */
const WRITE_VALUES = { touch: /^(-[dtr]|--date|--reference)$/, truncate: /^(-[sr]|--size|--reference)$/, mkdir: /^(-m|--mode|-itemtype|-name|-value)$/i, md: /^(-itemtype|-name|-value)$/i };

/**
 * The files a `write` command changes, and the words that are only perhaps paths: Set-Content's
 * value (`Set-Content <file> x`), Out-File's encoding, chmod's mode, touch -d's date, truncate -s's
 * size. The second are judged without the repository closures, as every word was before T-1951.
 */
function writeOperands(name, args, paths) {
  if (PS_WRITERS.has(name)) {
    const named = [];
    const positional = [];
    const common = [];
    for (let i = 0; i < args.length; i++) {
      if (PS_PATH_PARAMETER.test(args[i])) named.push(args[++i] ?? '');
      else if (PS_VALUE_PARAMETERS.test(args[i])) i++;
      else if (PS_COMMON_VALUES.test(args[i])) common.push(args[++i] ?? '');
      else if (!args[i].startsWith('-')) positional.push(args[i]);
    }
    // `-Path C:\x.txt,E:\FMIP\fmip\apps\x.ts`: a comma list names several files.
    const list = (words) => words.flatMap((w) => w.split(',')).filter((w) => w !== '');
    return named.length > 0
      ? { files: list(named), others: [...positional, ...common] }
      : { files: list(positional.slice(0, 1)), others: [...positional.slice(1), ...common] };
  }
  if (name === 'chmod' || name === 'chown') {
    return args.some((a) => a.startsWith('--reference')) ? { files: paths, others: [] } : { files: paths.slice(1), others: paths.slice(0, 1) };
  }
  const values = WRITE_VALUES[name];
  if (values === undefined) return { files: paths, others: [] };
  const files = [];
  const others = [];
  for (let i = 0; i < args.length; i++) {
    if (values.test(args[i])) others.push(args[++i] ?? '');
    else if (!args[i].startsWith('-')) files.push(args[i]);
  }
  return { files, others };
}

/** The path arguments of a command, with the values of PowerShell's non-path parameters left out. */
function pathArguments(args) {
  const paths = [];
  let destination = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (PS_VALUE_PARAMETERS.test(a)) i++;
    else if (/^(-t|--target-directory|-dest\w*)$/i.test(a)) destination = args[++i] ?? null;
    else if (/^--target-directory=/.test(a)) destination = a.slice(a.indexOf('=') + 1);
    else if (!a.startsWith('-') && !SWITCH.test(a)) paths.push(a);
  }
  return { paths, destination };
}

function checkWriter(name, args, ctx, c = null) {
  const kind = WRITERS[name];
  // `-ItemType Junction`, `-It SymbolicLink`, `-Type:HardLink`: any word naming a link type makes it a link.
  if ((name === 'new-item' || name === 'ni') && args.some((a) => LINK_TYPES.test(a.replace(/^-\w*:/, '')))) {
    return checkLink(args.filter((a) => !a.startsWith('-') && !LINK_TYPES.test(a)), ctx);
  }
  const { paths, destination } = pathArguments(args);
  if (kind === 'write') {
    const { files, others } = writeOperands(name, args, paths);
    for (const t of files) judgeFilled(t, c, ctx, (x) => checkShellTarget(x, ctx));
    for (const t of others) checkShellTarget(t, ctx, 'maybe');
  }
  if (kind === 'move') {
    for (const t of [...paths, ...(destination === null ? [] : [destination])]) {
      // A move takes its source away: a loop's word in it is judged as the path itself (T-1980).
      judgeFilled(t, c, ctx, (x) => {
        checkAnchor(x, ctx);
        checkShellTarget(x, ctx, 'copy');
      });
    }
  }
  if (kind === 'copy') {
    // The sources are only read; with one path and no -t there is no destination to judge.
    // Copying into a root (`cp raid.md E:/FMIP/ops/`) leaves it where it is; over a folder that holds one, never.
    // robocopy names its destination second, and /MIR or /PURGE removes what the source lacks: a removal.
    const robocopy = name === 'robocopy';
    const to = destination ?? (robocopy ? (paths.filter((a) => !/^\/[a-z]+(:[^/\\]*)?$/i.test(a))[1] ?? null) : paths.length > 1 ? paths.at(-1) : null);
    if (robocopy && to !== null && args.some((a) => /^\/(mir|purge)$/i.test(a))) checkRemove('rmdir', ['/s', to], ctx);
    if (to !== null) {
      judgeFilled(to, c, ctx, (x) => {
        checkAnchor(x, ctx, true);
        checkShellTarget(x, ctx, 'copy');
      });
    }
  }
}

/**
 * A new link, junction or hard link (`ln`, `mklink`, `New-Item -ItemType Junction`): through one
 * a later Write under E:/FMIP/ops/ could land in the repository. Neither end may be the
 * repository, the memory folder or the findings folder, a root, its target or a folder that holds
 * one (`ln -s E:/FMIP/fmip-ops <ops>/j`, `mklink /J E:/FMIP/ops E:/`; T-1951), and both must be
 * paths the guard can place.
 */
function checkLink(paths, ctx) {
  for (const raw of paths) {
    if (!placedEverywhere(raw, ctx, /[$`*?]/)) deny(`makes a link with an end the guard cannot place (${raw})`);
    for (const q of shellPlaces(raw, ctx)) {
      if (within(S.repo, q) || within(S.memoryAny, q) || inFindings(q)) deny(`makes a link or junction that touches the repository or the findings folder (${raw})`);
    }
    checkAnchor(raw, ctx);
    checkShellTarget(raw, ctx);
  }
}

/** Unpacking (`git archive <ref> | tar -x -C <scratchpad>`): never into the repository. */
function checkTar(args, ctx) {
  const first = args[0] ?? '';
  const extracts = args.some((a) => a === '--extract' || a === '--get' || /^-[a-zA-Z]*x/.test(a)) || /^[a-zA-Z]*x[a-zA-Z]*$/.test(first);
  if (!extracts) return;
  let into = '.';
  for (let i = 0; i < args.length; i++) {
    if (/^(-[a-zA-Z]*C|--directory|--cd)$/.test(args[i])) into = args[i + 1] ?? '';
    else if (/^--directory=/.test(args[i])) into = args[i].slice(12);
  }
  if (!placedEverywhere(into, ctx, /[$`*?]/)) deny(`unpacks an archive at a path the guard cannot place (${into})`);
  checkAnchor(into, ctx); // an entry named like a root could replace its junction
  checkShellTarget(into, ctx, 'copy');
}

/** A program this file has no rule for: look for what it could be carrying. */
function checkGeneric(w, c, ctx) {
  checkScriptFile(w[0]);
  // Handed a findings path, or another agent's memory, it may write there: only the readers and
  // finding.mjs may name one (T-1951 for the memory, as node -e).
  for (const x of w.slice(1)) {
    const value = x.includes('=') && x.startsWith('-') ? x.slice(x.indexOf('=') + 1) : x;
    const places = shellPlaces(value, ctx);
    if (places.length > 0 ? places.some(inFindings) : /(^|[\\/])ops[\\/]+findings([\\/]|$)/i.test(value)) {
      deny(`hands ${baseName(w[0])} a findings path (${value}); the only door for writing is finding.mjs, and cat, grep, jq read`);
    }
    const text = value.replace(/\\/g, '/').toLowerCase().match(MEMORY_TEXT);
    if (places.length > 0 ? places.some(otherMemory) : Boolean(text && text[3] !== S.agent)) {
      deny(`hands ${baseName(w[0])} another agent's memory (${value}); cat, grep and jq read it`);
    }
    if (places.some((p) => maintainerFile(p, true))) deny(`hands ${baseName(w[0])} one of the maintainer's own files (${value}); cat, grep and jq read them`);
  }
  const at = w.findIndex((x) => /(^|[\\/])publish\.ts$/i.test(x));
  if (at >= 0 && !PUBLISHER_READ.has(w[at + 1] ?? '')) {
    deny(`writes to or syncs the agents console (publish.ts ${w[at + 1] ?? ''}; only lab-check and providers-check are read-only)`);
  }
  if (w.some((x) => /(^|[\\/])catalog\.(mjs|cjs|js|ts)$/i.test(x)) && w.some((x) => /^--(merge-[\w-]+|unmerge[\w-]*|not-duplicate)(=|$)/.test(x)) && !w.includes('--dry-run')) {
    deny('merges, unmerges or marks catalogue entities without --dry-run');
  }
  for (const a of w.slice(1)) if (/\s|[;&|`]|\$\(/.test(a)) checkText(a, ctx.ps, ctx);
  for (let i = 1; i < w.length; i++) {
    if (w[i].includes('://') || !SENSITIVE.has(baseName(w[i]))) continue;
    // What follows is that program's command line, however the wrapper was handed it (one quoted
    // string, a comma list); what the wrapper reads on its input, the program reads too.
    const carried = w.slice(i + 1).flatMap((x) => x.split(/[\s,]+/)).filter(Boolean);
    const input = { ...newCommand(), heredocs: c.heredocs, pipedIn: c.pipedIn, redirects: c.redirects.filter((r) => r.op === '<' || r.op === '<<<') };
    checkSimple([w[i], ...carried], input, { ...ctx, embedded: true });
    break;
  }
  if (w.some((x) => /\bfmip-prod\b|\bssh:\/\//i.test(x))) deny('names the server in a command that is not one of the read-only scripts');
}

/**
 * git configuration that runs a command (T-2006, review rev-2026-12-01-20): a value git runs as a
 * command line (`core.fsmonitor`, `core.pager`, `core.sshCommand`, `diff.external`, a textconv, a
 * credential helper, `gpg.program`, an alias or a submodule's update with `!`, ...), set by `-c`,
 * `GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` or `GIT_CONFIG_PARAMETERS`, is judged as that command
 * line (a "read-only" `git status` runs core.fsmonitor); a value the shell fills in, one taken from
 * the environment (`--config-env`) or a key that loads code by a path (`core.hooksPath`, an
 * include, a remote helper, `protocol.*.allow`) is refused.
 */
const GIT_COMMAND_KEYS = /^(?:core\.(?:fsmonitor|sshcommand|pager|editor|askpass|gitproxy|alternaterefscommand)|pager\..+|sequence\.editor|diff\.external|diff\..+\.(?:textconv|command)|(?:diff|merge)tool\..+\.cmd|merge\..+\.driver|filter\..+\.(?:clean|smudge|process)|credential\.(?:.+\.)?helper|gpg\.(?:.+\.)?program|gpg\.ssh\.defaultkeycommand|interactive\.difffilter|alias\..+|tar\..+\.command|uploadpack\.packobjectshook|submodule\..+\.update|man\..+\.(?:cmd|path)|man\.viewer|browser\..+\.(?:cmd|path)|web\.browser|help\.browser|instaweb\..+|sendemail\..*(?:cmd|smtpserver)|trailer\..+\.(?:command|cmd))$/;
const GIT_CODE_PATH_KEYS = /^(?:core\.hookspath|include\.path|includeif\..+\.path|remote\..+\.(?:uploadpack|receivepack|vcs)|protocol\.(?:.+\.)?allow)$/;
const gitKeyRuns = (key) => GIT_COMMAND_KEYS.test(String(key).toLowerCase()) || GIT_CODE_PATH_KEYS.test(String(key).toLowerCase());
function checkGitConfig(key, value, ctx, how) {
  const k = String(key).toLowerCase();
  const v = value === null ? 'true' : String(value).replace(/^(['"])([\s\S]*)\1$/, '$2');
  const no = (why) => deny(`sets git's ${key} (${how}) to ${why}, and git runs it even in a read-only command such as status or log (T-2006)`);
  if (/ext::/i.test(`${key}=${v}`)) no('an ext:: URL, which git runs as a command line');
  if (GIT_CODE_PATH_KEYS.test(k)) {
    if (/^protocol\./.test(k) && /^never$/i.test(v.trim())) return;
    no(`a value that loads hooks, configuration or a program by a path (${v.slice(0, 80)})`);
  }
  if (!GIT_COMMAND_KEYS.test(k)) return;
  if (/^(?:alias|submodule)\./.test(k) && !v.trim().startsWith('!')) return; // a git command, not a shell line
  if (/^(?:core\.fsmonitor|core\.pager|pager\.)/.test(k) && /^(?:true|false|yes|no|on|off|0|1|)$/i.test(v.trim())) return;
  if (/[$`]/.test(v)) no(`a value the shell fills in (${v.slice(0, 80)})`);
  // `cat`, `less -R`: a reader with options only, known without reading the line again.
  const plain = /^([\w./:\\-]+)(?:\s+-[\w-]+)*$/.exec(v.trim());
  if (plain && READERS.has(baseName(plain[1]))) return;
  try {
    checkText(v.trim().replace(/^!/, ''), false, ctx);
  } catch (error) {
    if (error instanceof Deny) deny(`${error.message}; git runs ${key} (${how}) as a command line (T-2006)`);
    throw error;
  }
}
/** `GIT_CONFIG_PARAMETERS`' text (`'core.pager'='less' 'a.b=c'`): [key, value] pairs, or null when the guard cannot read it. */
function gitConfigParameters(text) {
  const t = String(text ?? '').replace(/^(["])([\s\S]*)\1$/, '$2');
  if (/[$`\\]/.test(t)) return null;
  const pairs = [];
  const rest = t.replace(/'([^']*)'(?:='([^']*)')?/g, (all, a, b) => {
    if (b !== undefined) pairs.push([a, b]);
    else pairs.push(a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, null]);
    return ' ';
  });
  return rest.trim() === '' ? pairs : null;
}

function checkGit(args, outer) {
  let ctx = outer;
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    if (/^(--version|--help|-h|-v)$/.test(args[i])) return;
    if (args[i] === '-C') {
      ctx = { ...ctx }; // relative paths start there
      setStates(ctx, movedTo(ctx, [args[i + 1] ?? '']));
    }
    // `-c core.fsmonitor=<cmd>`, `--config-env=core.pager=VAR`, `--exec-path=<dir>` (T-2006).
    if (args[i] === '-c') {
      const kv = args[i + 1] ?? '';
      const eq = kv.indexOf('=');
      checkGitConfig(eq < 0 ? kv : kv.slice(0, eq), eq < 0 ? null : kv.slice(eq + 1), outer, '-c');
    }
    const env = args[i] === '--config-env' ? (args[i + 1] ?? '') : /^--config-env=([\s\S]*)$/.exec(args[i])?.[1];
    if (env !== undefined && gitKeyRuns(env.slice(0, env.indexOf('=') < 0 ? env.length : env.indexOf('=')))) {
      deny(`sets git's ${env.split('=')[0]} from an environment variable (--config-env), a command line the guard does not read (T-2006)`);
    }
    if (/^--exec-path=/.test(args[i])) deny('runs git with its programs taken from another folder (--exec-path=), which the guard does not read (T-2006)');
    if (GIT_VALUE_OPTIONS.has(args[i])) i++;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (sub === undefined) return;
  if (ctx.embedded && !/^[a-z][a-z-]*$/.test(sub)) return; // a word that only looks like git among another program's arguments
  if (args.some((a) => /\bfmip-prod\b|\bssh:\/\//i.test(a))) deny('reaches the server through git');
  // git's ext:: transport runs its URL as a command line (review of #1011, blocker 2), also through url.*.insteadOf.
  if (args.some((a) => /ext::/i.test(a))) deny('names a git ext:: URL or rewrite, which git runs as a command line (T-2006)');
  const flags = rest.filter((a) => a.startsWith('-'));
  const plain = rest.filter((a) => !a.startsWith('-'));
  const no = (what) => deny(`runs "git ${sub}" in a form that ${what}`);
  // A pull request's code on disk, read-only: only into the scratchpad or the temp folder.
  if (sub === 'clone') {
    const odd = flags.find((a) => !/^(-l|--local|--no-hardlinks|-q|--quiet|-n|--no-checkout|--single-branch|--no-single-branch|--no-tags|--depth(=\d+)?|-b|--branch(=.+)?)$/.test(a));
    if (odd) no(`passes an option outside the plain ones (${odd})`);
    const paths = rest.filter((a, k) => !a.startsWith('-') && !/^(--depth|-b|--branch)$/.test(rest[k - 1] ?? ''));
    const source = String(paths[0] ?? '').replace(/^file:\/\//i, '');
    const elsewhere = /^[a-z][a-z0-9+.-]*:\/\/|^[\w.-]+@|^[\w.-]{2,}:/i.test(source); // a URL, or host:path
    const froms = elsewhere ? [null] : statesOf(ctx).map((st) => normPath(source, st.cwd, true));
    if (paths.length !== 2 || froms.some((from) => from === null || !within(S.repo, from))) no('clones anything but this repository, or names no place for the copy');
    return checkTempTarget(paths[1], ctx, 'clones the repository');
  }
  if (sub === 'worktree' && plain[0] === 'add') {
    const odd = flags.find((a) => !/^(--detach|-d|-q|--quiet|--no-checkout|--checkout)$/.test(a));
    if (odd) no(`makes or forces a branch, or passes an option outside the plain ones (${odd})`);
    // Without --detach a bare name takes that branch for the new worktree (nobody else can then
    // check it out) or makes one from the remote's; a remote ref, FETCH_HEAD or a commit detaches.
    const detached = flags.some((a) => a === '--detach' || a === '-d') || /^(origin\/.+|refs\/(remotes|tags|pull)\/.+|FETCH_HEAD|HEAD|[0-9a-f]{7,40})$/.test(plain[2] ?? '');
    if (!detached) no('would take or make a branch (say --detach, or give origin/<branch>, FETCH_HEAD or a commit)');
    return checkTempTarget(plain[1], ctx, 'adds a worktree');
  }
  if (sub === 'worktree' && plain[0] === 'remove') return checkTempTarget(plain[1], ctx, 'removes a worktree');
  if (sub === 'worktree' && plain[0] === 'prune') return undefined;
  if (sub === 'archive') {
    const remote = flags.find((a) => /^(--remote|--exec)(=|$)/.test(a));
    if (remote) no(`reaches another repository (${remote})`);
    for (let k = 0; k < rest.length; k++) {
      const out = /^(-o|--output)$/.test(rest[k]) ? rest[k + 1] : (/^(?:--output=|-o)(.+)$/.exec(rest[k])?.[1] ?? null);
      if (out !== null) checkTempTarget(out, ctx, 'writes an archive');
    }
    return undefined;
  }
  if (!GIT_READ.has(sub)) deny(`runs "git ${sub}", which is not one of the read-only git commands (a team agent never changes the repository or its working tree)`);
  const listing = flags.some((a) => GIT_LISTING.test(a));
  if (sub === 'branch' && (flags.some((a) => GIT_BRANCH_WRITE.test(a)) || (plain.length > 0 && !listing))) no('creates, moves or deletes a branch');
  if (sub === 'tag' && (flags.some((a) => GIT_TAG_WRITE.test(a)) || (plain.length > 0 && !listing))) no('creates or deletes a tag');
  if (sub === 'stash' && plain[0] !== 'list' && plain[0] !== 'show') no('changes the working tree or the stash');
  if (sub === 'worktree' && plain[0] !== 'list') no('adds or removes a worktree');
  if (sub === 'remote' && plain.length > 0 && plain[0] !== 'show' && plain[0] !== 'get-url') no('changes the remotes');
  if (sub === 'reflog' && /^(expire|delete|drop|write)$/.test(plain[0] ?? '')) no('rewrites the reflog');
  if (sub === 'symbolic-ref' && (plain.length > 1 || flags.some((a) => /^(-d|--delete|-m)$/.test(a)))) no('moves a ref');
  if (sub === 'fetch' && plain.slice(1).some((a) => a.includes(':') && !/^\+?[^:]*:refs\/remotes\//.test(a))) no('writes a local branch');
  // A program git runs for the other side (`--upload-pack=<cmd>`, run here for a local remote), grep's
  // `-O<pager>` that opens the files in a program, and a diff written to a file (`--output=`) (T-2006).
  if (/^(fetch|ls-remote|pull)$/.test(sub) && rest.some((a) => /^(--upload-pack|--exec)(=|$)/.test(a))) no('runs a program for the other side (--upload-pack), which the guard does not read');
  if (sub === 'grep') {
    for (const a of rest) {
      const pager = /^(?:-O|--open-files-in-pager=)([\s\S]+)$/.exec(a)?.[1];
      if (pager !== undefined) {
        try {
          checkText(`${pager} ${plain.join(' ')} ./x`, false, ctx); // the files it found are its words
        } catch (error) {
          if (error instanceof Deny) deny(`${error.message}; git grep opens its files in it (-O) (T-2006)`);
          throw error;
        }
      }
    }
  }
  for (let k = 0; k < rest.length; k++) {
    const out = rest[k] === '--output' ? rest[k + 1] : /^--output=([\s\S]*)$/.exec(rest[k])?.[1];
    if (out !== undefined && sub !== 'archive') checkShellTarget(out ?? '', ctx);
  }
  if (sub === 'config') {
    const reads = flags.some((a) => /^(--get|--get-all|--get-regexp|--get-urlmatch|-l|--list)$/.test(a)) || plain[0] === 'get' || plain[0] === 'list';
    const writes = flags.some((a) => /^(--add|--unset|--unset-all|--replace-all|--rename-section|--remove-section|-e|--edit)$/.test(a)) || /^(set|unset|edit|rename-section|remove-section)$/.test(plain[0] ?? '');
    if (writes || (!reads && plain.length > 1)) no('changes git configuration');
  }
}

function checkGh(args) {
  const plain = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-R' || args[i] === '--repo') i++;
    else if (!args[i].startsWith('-')) plain.push(args[i]);
  }
  const [group, verb] = plain;
  if (group === undefined) return;
  if (group === 'api') {
    const writes = args.some((a, i) => {
      if (/^(-f|-F|--field|--raw-field|--input)(=|$)/.test(a)) return true;
      const method = /^(-X|--method)$/.test(a) ? args[i + 1] : (/^(?:-X|--method=)(.+)$/.exec(a)?.[1] ?? null);
      return method !== null && String(method).toUpperCase() !== 'GET';
    });
    if (writes) deny('writes to GitHub through gh api (a method other than GET, or a field)');
    return;
  }
  if (!Object.hasOwn(GH_READ, group)) deny(`runs "gh ${group}", which is not one of the read-only gh commands`);
  const verbs = GH_READ[group];
  if (verbs !== null && verb !== undefined && !verbs.includes(verb)) deny(`runs "gh ${group} ${verb}", which writes to GitHub or changes the working tree`);
}

function checkSsh(args) {
  if (NO_SERVER.has(S.agent)) deny('has no reason to reach the server');
  const options = [];
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    if (SSH_VALUE_OPTIONS.has(args[i])) options.push([args[i], args[++i] ?? '']);
    else if (/^-o./.test(args[i])) options.push(['-o', args[i].slice(2)]);
    else options.push([args[i]]);
  }
  const host = args[i];
  const remote = args.slice(i + 1).join(' ').trim();
  if (host === undefined) return; // `ssh -V`: no connection
  for (const [flag, value] of options) {
    const fine = flag === '-o' ? SSH_O_VALUES.test(value) : SSH_PLAIN_OPTIONS.has(flag);
    if (!fine) deny(`passes ssh an option outside the few plain ones (${flag}${value ? ` ${value}` : ''})`);
  }
  if (host !== SERVER) deny(`opens ssh to ${host}; the only machine is ${SERVER}, and only in its read-only shapes`);
  if (!(RAW_SSH[S.agent] ?? []).some((re) => re.test(remote))) {
    deny('reaches the server outside the six read-only scripts and the raw read shapes its own file allows');
  }
}

function checkPsql(args, c, ctx) {
  const sqlGiven = args.some((a) => /^(-c|--command)/.test(a)) || c.heredocs.length > 0 || c.pipedIn || c.redirects.some((r) => r.op === '<<<');
  if (!sqlGiven && args.some((a) => /^(-l|--list|-V|--version|--help|-\?)$/.test(a))) return;
  if (args.some((a) => /^(-[a-eg-zA-Z]*f|--file)/.test(a)) || c.redirects.some((r) => r.op === '<')) {
    deny('runs SQL from a file the guard cannot read (SQL goes through data-audit/run.sh, whose session is read-only)');
  }
  // Its own SQL where that can be read; SQL that arrives on a pipe, or psql run inside another
  // program (docker exec ... psql), is somewhere on the line, so the whole line is read.
  const own = [...c.heredocs, ...c.redirects.filter((r) => r.op === '<<<').map((r) => r.target)];
  for (let i = 0; i < args.length; i++) {
    if (/^(-c|--command)$/.test(args[i])) own.push(args[i + 1] ?? '');
    else if (/^(--command=|-c)./.test(args[i])) own.push(args[i].replace(/^(--command=|-c)/, ''));
  }
  const m = SQL_WRITE.exec(c.pipedIn || ctx.embedded ? ctx.full : own.join('\n'));
  if (m) deny(`runs psql in a command that names "${m[0].trim()}", so it may write (SQL goes through data-audit/run.sh, whose session is read-only)`);
}

/**
 * A shell's own script: `-c '<script>' <$0> <$1>...`, a heredoc or `<<<` (with `-s`, the words
 * after the options are `$1`...). Its positional parameters are those words, and the line's input
 * as well when xargs runs it (`fed`; T-1980).
 */
function checkShell(args, c, ctx, fed = false) {
  // As bash reads them (T-1981, review rev-2026-11-29-02): every option first, wherever `-c` stands
  // among them (`bash -c -e '...'`, `bash -c -o pipefail '...'`, `sh -c +x '...'`, `bash -lc`,
  // `--noprofile -c`), `--` or `-` ends them, and the first other word is the script (with `-c`) or
  // the script file; `-o`/`+o`/`-O`/`+O` and `--rcfile`/`--init-file` take a value.
  let i = 0;
  let fromStdin = false;
  let command = false;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--' || a === '-') {
      i++;
      break;
    }
    if (a.startsWith('--')) {
      if (a === '--rcfile' || a === '--init-file') i++;
      continue;
    }
    if (!/^[-+][a-zA-Z]+$/.test(a)) break;
    if (a[0] === '-' && a.includes('c')) command = true;
    if (a[0] === '-' && a.includes('s')) fromStdin = true;
    i += (a.match(/[oO]/g) ?? []).length; // `-o pipefail`, `-eo pipefail`, `+O extglob`
  }
  if (command) return checkText(args[i] ?? '', false, withArgs(ctx, args.slice(i + 1), c, fed));
  if (!fromStdin && args[i] !== undefined) return checkScriptFile(args[i]);
  const script = withArgs(ctx, ['$0', ...args.slice(i)], c, fed);
  for (const body of c.heredocs) checkText(body, false, script);
  for (const r of c.redirects) if (r.op === '<<<') checkText(r.target, false, script);
  // `echo 'rm x' | bash`: what echo or printf hands it is its script (T-1981); from PowerShell also
  // Write-Output and a bare string or here-string (`'rm x' | bash`, review note).
  if (c.pipedIn) {
    for (const o of c.line ?? []) {
      if (o === c) continue;
      const said = /^(echo|printf|write-output|write|write-host)$/.test(baseName(o.words[0] ?? '')) ? o.words.slice(1).filter((x) => !/^-[neE]+$/.test(x)).join(' ') : ctx.ps && o.words.length === 1 ? o.words[0] : null;
      if (said !== null) checkText(said, false, script);
    }
  }
  if (c.pipedIn || c.redirects.some((r) => r.op === '<')) rawScan(ctx.full, 'feeds a shell a script');
}

function checkPowerShell(args, c, ctx) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i].toLowerCase();
    if (/^[-/]e(c|n|nc|nco|ncod|ncode|ncoded|ncodedc\w*)?$/.test(a)) deny('passes PowerShell an encoded command, which the guard cannot read');
    if (/^[-/]c(o|om|omm|omma|omman|ommand)?$/.test(a)) {
      const text = args.slice(i + 1).join(' ');
      if (text.trim() === '-') break;
      return checkText(text, true, { ...ctx, cmdExe: false });
    }
    if (/^[-/]f(i|il|ile)?$/.test(a)) return checkScriptFile(args[i + 1]);
    if (/^[-/](executionpolicy|ex|ep|windowstyle|w|workingdirectory|wd|configurationname|outputformat|of|inputformat|if|version|settingsfile)$/.test(a)) i++;
    else if (!/^[-/]/.test(a)) return checkText(args.slice(i).join(' '), true, { ...ctx, cmdExe: false });
  }
  for (const body of c.heredocs) checkText(body, true, ctx);
  if (c.pipedIn || c.redirects.some((r) => r.op === '<' || r.op === '<<<')) rawScan(ctx.full, 'feeds PowerShell a script');
}

function checkInterpreter(name, w, c, ctx) {
  const args = w.slice(1);
  const lang = INLINE_LANGS[name];
  // `node --import data:text/javascript,...`, `node data:...`: code in a URL (review rev-2026-11-30-02).
  if (lang === 'js' && args.some((a) => /(?:^|=)data:/i.test(a))) deny(`runs ${name} code written in a data: URL, which the guard does not read (T-1984)`);
  const p = interpreterArgs(name, lang, args);
  // `node --env-file=<file>` sets the process' variables from a file (NODE_OPTIONS among them), which
  // the guard does not read: only a file in the scratchpad or the temp folder (T-2006).
  if (lang === 'js') {
    // (deno's and bun's options follow their own command: `deno run --env-file=x a.ts`.)
    const last = p.script >= 0 && name !== 'deno' && name !== 'bun' ? p.script : args.length - p.trailing.length;
    for (let i = 0; i < last; i++) {
      const m = /^(--env-file(?:-if-exists)?)(?:=([\s\S]*))?$/.exec(args[i]);
      if (!m) continue;
      const file = m[2] ?? args[++i];
      // The checkout's own `.env*` files (`--env-file=../../.env` in a test run): a team agent cannot
      // write them (its memory folder aside), so they hold what the maintainer put there.
      const places = placedEverywhere(file, ctx, /[$`*?]/) ? shellPlaces(file, ctx) : [];
      const own = places.length > 0 && places.every((q) => inside(S.repo, q) && !within(`${S.repo}/.claude/agent-memory`, q) && /^\.env[^/]*$/i.test(q.slice(q.lastIndexOf('/') + 1)));
      if (!own) checkTempTarget(file, ctx, `loads environment variables from a file (${m[1]}), which may set NODE_OPTIONS, other than the checkout's own .env files,`);
    }
  }
  const elsewhere = (k) => (p.moves ? { ...k, cwd: null, pcwd: null, alts: [] } : k);
  const at = elsewhere(ctx);
  // Perl's `-M`/`-d:` text that is code (T-1993), judged as inline code before the rest.
  for (const pre of p.preCode) {
    rawScan(pre, `runs ${name} code`);
    later((k) => judgeCode(name, pre, [], elsewhere(k), c), ctx);
  }
  // `python -m timeit "<code>"`, `-m cProfile -m timeit`, `-m pdb -c ...` (T-1993).
  if (p.module !== null) checkPyModule(name, p.module, p.moduleArgs, c, ctx, elsewhere);
  // A program fed on the input to an interactive python (`echo '<code>' | python -m code`, `-m asyncio`,
  // `python -i x.py`) is inline code; pdb's input is debugger commands, refused (rev-2026-12-01-12).
  const fed = c.pipedIn || c.heredocs.length > 0 || c.redirects.some((r) => r.op === '<<<');
  if (fed && lang === 'py' && (p.interactive || /^(code|asyncio|pdb|IPython|ipython|idlelib|runpy)$/.test(p.module ?? ''))) {
    if (p.module === 'pdb' || (p.module === 'runpy' && p.moduleArgs[0] === 'pdb')) deny(`feeds python's pdb commands on its input, which the guard does not read (T-1993)`);
    checkFedCode(name, c, [], at, ctx);
  }
  if (p.code.length > 0) {
    const code = p.code.join('\n');
    rawScan(code, `runs ${name} code`);
    return later((k) => judgeCode(name, code, p.trailing, elsewhere(k), c), ctx);
  }
  if (p.stdin >= 0) {
    // `python - a b <<'EOF'`: the program comes on the input, the words after `-` are its arguments.
    checkFedCode(name, c, args.slice(p.stdin + 1), at, ctx);
    return checkGeneric(w.filter((_, k) => k !== p.stdin + 1), c, ctx); // `-` is the input, no path
  }
  if (p.script >= 0) return checkGeneric(w, c, ctx);
  checkFedCode(name, c, [], at, ctx);
}

/** A program an interpreter reads on its input: a heredoc's body or a `<<<` string is judged as inline code (T-1984); a pipe's, by its text. */
function checkFedCode(name, c, trailing, at, ctx) {
  for (const body of c.heredocs) {
    rawScan(body, `runs ${name} code`);
    later((k) => judgeCode(name, body, trailing, k, c), at);
  }
  for (const r of c.redirects) {
    if (r.op !== '<<<') continue;
    rawScan(r.target, `runs ${name} code`);
    later((k) => judgeCode(name, r.target, trailing, k, c), at);
  }
  if (c.pipedIn) rawScan(ctx.full, `feeds ${name} a script`);
  // `echo "<code>" | node`, `printf '%s' "<code>" | python`, `cat <<'EOF' | perl`: the program is on the line.
  const from = c.pipedIn ? c.from : null;
  const feeder = from ? baseName(from.words[0] ?? '') : '';
  if (/^(echo|printf|write-output|write-host)$/.test(feeder)) {
    const words = from.words.slice(1).filter((x, k) => !(k === 0 && /^-[neE]+$/.test(x)));
    const code = feeder === 'printf' && words.length > 1 ? words.slice(1).join(' ') : words.join(' ');
    later((k) => judgeCode(name, code, trailing, k, from), at);
  } else if (feeder === 'cat' && from.words.length === 1) {
    for (const body of from.heredocs) later((k) => judgeCode(name, body, trailing, k, from), at);
  } else if (ctx.ps && from && from.words.length === 1 && !/^[\w.-]+$/.test(from.words[0])) {
    // PowerShell writes a lone string out: `@'<code>'@ | python -`, `"<code>" | node`.
    later((k) => judgeCode(name, from.words[0], trailing, k, from), at);
  }
}

/** A Perl `-M`/`-m` value that is only a module's name, with `=` and its list (`-MList::Util=sum,max`). */
const PERL_MODULE_ARG = /^-?[A-Za-z_][\w:]*(?:=[\s\S]*)?$/;

/**
 * A Python module run with `-m` whose words carry code (T-1993, review rev-2026-11-30-02): timeit's
 * statements and `-s` setup are inline code; cProfile, profile and pdb run a script by its path or
 * a module (`-m`, read again), write `-o` where `> p` would, and pdb's `-c` commands and `-p` are
 * refused; IPython's and idlelib's `-c` is inline code.
 */
function checkPyModule(name, module, args, c, ctx, elsewhere) {
  const code = (text) => {
    rawScan(text, `runs ${name} code`);
    later((k) => judgeCode(name, text, [], elsewhere(k), c), ctx);
  };
  // `python -m runpy <module> ...` runs that module as `-m` would (rev-2026-12-01-12).
  if (module === 'runpy') return args[0] !== undefined && !args[0].startsWith('-') ? checkPyModule(name, args[0], args.slice(1), c, ctx, elsewhere) : undefined;
  if (module === 'timeit') {
    const statements = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--') {
        statements.push(...args.slice(i + 1));
        break;
      }
      const glued = /^-(?:s|-setup=)([\s\S]+)$/.exec(a);
      if (glued) statements.push(glued[1]);
      else if (a === '-s' || a === '--setup') statements.push(args[++i] ?? '');
      else if (/^-[nru]$|^--(?:number|repeat|unit)$/.test(a)) i++;
      else if (!a.startsWith('-')) statements.push(a);
    }
    if (statements.length > 0) code(statements.join('\n'));
    return;
  }
  if (/^(cProfile|profile|pdb|trace)$/.test(module)) {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (module === 'pdb' && /^(-c|--command|-p|--pid)(=|$)/.test(a)) deny(`runs python's pdb with ${a}, whose commands (or the process it attaches to) the guard does not read (T-1993)`);
      // cProfile's and profile's `-o`, trace's `-C`/`--coverdir` and `-f`/`--file`: a file or folder written.
      const out = (module === 'trace' ? /^(?:-C|--coverdir|-f|--file)(?:=([\s\S]*))?$/ : /^(?:-o|--outfile)(?:=([\s\S]*))?$/).exec(a);
      if (out) {
        const file = out[1] ?? args[++i] ?? '';
        judgeFilled(file, c, ctx, (x) => checkShellTarget(x, ctx));
        continue;
      }
      if (a === '-m' || a === '--module') return checkPyModule(name, args[i + 1] ?? '', args.slice(i + 2), c, ctx, elsewhere);
      if ((/^-s$|^--sort$/.test(a) && module !== 'trace') || (module === 'trace' && /^--(ignore-module|ignore-dir)$/.test(a))) i++;
      else if (!a.startsWith('-')) return;
    }
    return;
  }
  if (/^(IPython|idlelib|ipython)$/.test(module)) {
    const at = args.findIndex((a) => a === '-c');
    if (at >= 0) code(args[at + 1] ?? '');
  }
  checkPyModuleWrites(module, args, c, ctx);
}

/**
 * Python modules whose command line writes files (T-2006, review rev-2026-12-01-21), judged by what
 * they write as `> p` would be: json.tool's outfile, zipfile's and tarfile's archive (`-c`) or the
 * folder they unpack into (`-e`, tarfile's default the current one), venv's and virtualenv's folders,
 * sqlite3's database (an ATTACH or VACUUM INTO in its SQL, or on its input, refused), gzip's output,
 * compileall's and py_compile's `__pycache__`, pydoc's `-w` page, zipapp's archive, pickletools' and
 * 2to3's output.
 */
function checkPyModuleWrites(module, args, c, ctx) {
  const out = (p) => judgeFilled(String(p ?? ''), c, ctx, (x) => checkShellTarget(x, ctx));
  const VALUED = {
    'json.tool': /^--indent$/,
    zipfile: /^--metadata-encoding$/,
    tarfile: /^--filter$/,
    venv: /^--prompt$/,
    virtualenv: /^(--prompt|-p|--python|--activators|--seeder|--creator|--app-data|--extra-search-dir)$/,
    compileall: /^(-[dsprxeoj]|-i|--invalidation-mode)$/,
    zipapp: /^(-[opm]|--output|--python|--main)$/,
    pickletools: /^(-[ol]|--output|--indentlevel|--memo)$/,
    lib2to3: /^(-[fxjo]|--fix|--nofix|--processes|--output-dir|--add-suffix)$/,
    ensurepip: /^--root$/,
  };
  const words = [];
  const opts = new Map();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const eq = /^(--[\w-]+)=([\s\S]*)$/.exec(a);
    if (eq) opts.set(eq[1], eq[2]);
    else if (VALUED[module]?.test(a)) opts.set(a, args[++i] ?? '');
    else if (a.startsWith('-') && a !== '-') opts.set(a, true);
    else words.push(a);
  }
  const has = (...names) => names.some((n) => opts.has(n));
  const val = (...names) => names.map((n) => opts.get(n)).find((v) => typeof v === 'string');
  switch (module) {
    case 'json.tool':
      if (words[1] !== undefined && words[1] !== '-') out(words[1]);
      return;
    case 'zipfile':
    case 'tarfile': {
      // `-e <archive> <folder>`, `-c <archive> <files...>`, the long forms, and `-e` written as `--extract`.
      const extract = has('-e', '--extract');
      const create = has('-c', '--create');
      if (create) out(words[0]);
      if (extract) out(words[1] ?? '.');
      return;
    }
    case 'venv':
    case 'virtualenv':
      for (const w of words) out(w);
      return;
    case 'sqlite3': {
      if (words[0] !== undefined && words[0] !== ':memory:') out(words[0]);
      const sql = words.slice(1).join(' ');
      const fed = c.pipedIn || c.heredocs.length > 0 || c.redirects.some((r) => r.op === '<' || r.op === '<<<');
      if (/\battach\b|\bvacuum\b/i.test(sql) || (fed && /\battach\b|\bvacuum\b/i.test(String(ctx.full ?? '')))) deny('runs SQL through python -m sqlite3 that writes another database file (ATTACH or VACUUM INTO) (T-2006)');
      return;
    }
    case 'gzip':
      for (const w of words) out(has('-d', '--decompress') ? w.replace(/\.gz$/i, '') : `${w}.gz`);
      return;
    case 'compileall':
      if (has('-i')) deny('compiles a list of files python -m compileall reads from a file (-i), whose folders the guard does not read (T-2006)');
      for (const w of words.length > 0 ? words : ['.']) out(w);
      return;
    case 'py_compile':
      for (const w of words) if (w !== '-') out(w);
      return;
    case 'pydoc':
      if (has('-w')) for (const w of words) out(`${w.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '').replace(/\.py$/, '')}.html`);
      return;
    case 'zipapp':
      if (!has('--info')) out(val('-o', '--output') ?? `${String(words[0] ?? '').replace(/[\\/]+$/, '')}.pyz`);
      return;
    case 'pickletools':
      if (val('-o', '--output') !== undefined) out(val('-o', '--output'));
      return;
    case 'lib2to3':
      if (val('-o', '--output-dir') !== undefined) out(val('-o', '--output-dir'));
      if (has('-w', '--write')) for (const w of words) out(w);
      return;
    case 'ensurepip':
      if (val('--root') !== undefined) out(val('--root'));
      return;
    default:
      return undefined;
  }
}

/**
 * Inline code is judged after the rest of the call (review rev-2026-11-30-01): a refusal the plain
 * shell words give (`node -e "..."; rm -rf docs`) never waits on reading a program. The folders and
 * the loops of the moment are kept for it.
 */
const LATER = [];
function later(fn, ctx) {
  const keep = { ...ctx, alts: [...(ctx.alts ?? [])], loops: new Map(ctx.loops ?? []), movers: new Set(ctx.movers ?? []) };
  LATER.push(() => fn(keep));
}

/**
 * The options of an interpreter's command line as it reads them (review rev-2026-11-30-02): `code`,
 * every inline program (`-e`, `-c`, `-r`, `--eval=`, the next word or glued to the flag, `-le'...'`);
 * `trailing`, the words after it; `script`, the index of the script's word; `stdin`, the index of `-`;
 * `moves`, an option that runs it in another folder (`ruby -C`, `bun --cwd`). An option the guard
 * does not know may take the next word, so that word is not taken for the script (the next
 * program flag is still found).
 */
function interpreterArgs(name, lang, args) {
  const out = { code: [], trailing: [], script: -1, stdin: -1, moves: false, preCode: [], module: null, moduleArgs: [] };
  const spec = INLINE_FLAGS[lang];
  let maybeValue = false; // the word before was an option the guard does not know
  let skipped = -1;
  let end = -1;
  const take = (text, k) => {
    out.code.push(text);
    end = k;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((name === 'deno' || name === 'bun') && a === 'eval' && out.code.length === 0) {
      take(args.slice(i + 1).join(' '), args.length - 1);
      break;
    }
    if (a === '--') {
      if (out.code.length === 0 && i + 1 < args.length) out.script = i + 1;
      break;
    }
    if (a === '-') {
      if (out.code.length === 0) out.stdin = i;
      break;
    }
    if (!a.startsWith('-')) {
      if (out.code.length > 0) break; // the program's own words
      if (maybeValue) {
        maybeValue = false;
        skipped = i;
        continue;
      }
      out.script = i;
      break;
    }
    maybeValue = false;
    if (lang === 'js' && /^-(?:e|p|pe|ep)$/.test(a)) {
      take(args[++i] ?? '', i); // node's `-pe` is -p and -e
      continue;
    }
    if (a.startsWith('--')) {
      const [opt, value] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, null];
      if (spec.codeLong?.test(opt)) {
        if (value !== null) take(value, i);
        else take(args[++i] ?? '', i);
      } else if (spec.valueLong?.test(opt)) {
        if (/^--(cwd|directory|chdir)$/.test(opt)) out.moves = true;
        if (value === null) i++;
      } else if (value === null && !spec.flagLong?.test(opt)) maybeValue = true;
      continue;
    }
    // A cluster of short options, as getopt reads it: `-le'...'`, `-Ic'...'`, `-pi.bak`.
    for (let k = 1; k < a.length; k++) {
      const ch = a[k];
      const rest = a.slice(k + 1);
      if (spec.code.includes(ch)) {
        if (rest !== '') take(rest, i);
        else take(args[++i] ?? '', i);
        if (lang === 'py') {
          out.trailing = args.slice(i + 1); // python reads no option after its program
          return out;
        }
        break;
      }
      if (spec.script?.includes(ch)) {
        out.script = i; // `python -m module`
        if (lang === 'py') {
          out.module = rest !== '' ? rest : (args[i + 1] ?? '');
          out.moduleArgs = args.slice(rest !== '' ? i + 1 : i + 2);
        }
        return out;
      }
      if (spec.value.includes(ch)) {
        if (ch === 'C' && lang === 'rb') out.moves = true;
        // Perl's `-MPOSIX;unlink ...` is `use POSIX;unlink ...;`: anything but a module's name (and
        // `=` and its list) is code (review rev-2026-11-30-02, T-1993).
        const value = rest !== '' ? rest : args[i + 1];
        if (lang === 'pl' && /[Mm]/.test(ch) && value !== undefined && !PERL_MODULE_ARG.test(value)) out.preCode.push(`use ${value.replace(/^-/, '')};`);
        if (rest === '') i++;
        break;
      }
      // `-d:Foo;code` is `use Devel::Foo;code;` too.
      if (lang === 'pl' && ch === 'd' && !/^t?(?::[\w:]+(?:=[\s\S]*)?)?$/.test(rest)) {
        out.preCode.push(`use Devel::${rest.replace(/^t?:?/, '')};`);
        break;
      }
      if (lang === 'py' && ch === 'i') out.interactive = true; // reads its input as a program after the script
      if (spec.attached?.includes(ch)) break; // its value is the rest of the word, if any
      const digits = spec.digits?.[ch];
      if (digits) {
        k += (digits.exec(rest)?.[0] ?? '').length; // `-l`, `-0777`: digits of its own, then more options
        continue;
      }
      if (!spec.flag.includes(ch)) {
        maybeValue = true; // an option the guard does not know
        break;
      }
    }
  }
  if (out.code.length > 0) out.trailing = args.slice(end + 1);
  else if (out.script < 0 && out.stdin < 0 && skipped >= 0) out.script = skipped;
  return out;
}

/**
 * Each interpreter's options: `code`, the letters that take a program; `value`, those that take a
 * value (glued or the next word); `attached`, those whose value can only be glued; `digits`, those
 * with an optional number of their own; `flag`, those with none; `script`, `python -m`.
 */
const INLINE_FLAGS = {
  js: {
    code: 'ep',
    value: 'rC',
    flag: 'chiv',
    codeLong: /^--(eval|print)$/,
    valueLong: /^--(require|import|loader|experimental-loader|conditions|input-type|env-file|env-file-if-exists|title|inspect-port|redirect-warnings|heap-prof-dir|heap-prof-name|cpu-prof-dir|cpu-prof-name|diagnostic-dir|report-dir|report-directory|report-filename|icu-data-dir|openssl-config|tls-cipher-list|unhandled-rejections|watch-path|disable-warning|experimental-policy|experimental-config-file|experimental-sea-config|experimental-default-type|experimental-specifier-resolution|secure-heap|secure-heap-min|stack-trace-limit|max-http-header-size|cwd|tsconfig|compiler|project)$/,
    // (Only the `--experimental-*` options known to take no value: any other is an option the guard
    // does not know, whose next word may be its value, never the script: T-1993.)
    flagLong: /^--(no-warnings|no-deprecation|trace-warnings|trace-deprecation|throw-deprecation|enable-source-maps|experimental-(?:vm-modules|strip-types|transform-types|require-module|detect-module|default-config-file|sqlite|websocket|fetch|global-webcrypto|global-customevent|import-meta-resolve|json-modules|wasm-modules|network-imports|permission|print-required-tla|shadow-realm|test-coverage|test-module-mocks|test-snapshots|eventsource|addon-modules|async-context-frame|webstorage|top-level-await|repl-await|report|abortcontroller|worker|modules|watch)|no-experimental-[\w-]+|harmony[\w-]*|abort-on-uncaught-exception|preserve-symlinks|preserve-symlinks-main|pending-deprecation|frozen-intrinsics|check|interactive|help|version|watch|test|transpile-only|swc|esm|inspect|inspect-brk|expose-gc|trace-uncaught|zero-fill-buffers|bun|smol|silent|hot)$/,
  },
  py: { code: 'c', script: 'm', value: 'WX', flag: 'bBdEhiIOPqRsSuvVx', valueLong: /^--check-hash-based-pycs$/, flagLong: /^--(help|help-env|help-xoptions|help-all|version)$/ },
  pl: { code: 'eE', value: 'IMm', attached: 'Fixd', digits: { 0: /^(?:x[0-9a-fA-F]*|[0-7]*)/, l: /^[0-7]*/, C: /^\d*/, D: /^[\w]*/ }, flag: 'acfnpsStTuUvwWXh', flagLong: /^--$/ },
  rb: { code: 'e', value: 'rICEF', attached: 'xi', digits: { W: /^\d?/, T: /^\d*/, 0: /^[0-7]*/, K: /^[a-zA-Z]?/ }, flag: 'acdlnpsSvwyh', flagLong: /^--(yjit|verbose|version|copyright|help|jit|disable-gems|disable-did_you_mean)$/, valueLong: /^--(encoding|external-encoding|internal-encoding)$/ },
  php: { code: 'rBRE', script: 'fF', value: 'dcztS', flag: 'aehHilmnqsvw', valueLong: /^--(rf|rc|re|rz|ri)$/, flagLong: /^--(ini|help|version)$/ },
  lua: { code: 'e', value: 'l', flag: 'ivEW' },
};

/**
 * A package runner's command (`npx node -e ...`, `pnpm exec`, `pnpm dlx`, `yarn node`, `bunx`,
 * `uv run`, `uvx`, `pipx run`, `poetry run`, `conda run`): the words of the program it runs, `text`
 * for a command line (`npx -c '...'`), `moves` when it runs in another folder; null when it runs
 * none (`pnpm install`).
 */
/** pnpm's and yarn's own commands; any other word is run as `exec` would run it (or as a script of package.json). */
const PNPM_OWN = new Set('add approve-builds audit bin c cat-file cat-index config create dedupe deploy dlx doctor env exec fetch find-hash get help i ignored-builds import init install install-test it licenses link list ln ls outdated pack patch patch-commit patch-remove prune publish rb rebuild recursive remove rm root run run-script self-update server set setup start store t test uninstall unlink up update upgrade why x catalog'.split(' '));
const YARN_OWN = new Set('add audit autoclean bin cache check config constraints create dedupe dlx exec explain generate-lock-entry global help import info init install licenses link list login logout node npm outdated owner pack patch patch-commit plugin policies publish rebuild remove run set stage tag team test unlink unplug up upgrade upgrade-interactive version versions why workspace workspaces'.split(' '));

function runnerWords(name, args) {
  const skip = (from, values) => {
    let i = from;
    let moves = false;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === '--') return { i: i + 1, moves };
      if (!a.startsWith('-')) break;
      const opt = a.includes('=') ? a.slice(0, a.indexOf('=')) : a;
      if (/^(-C|--dir|--directory|--cwd)$/.test(opt)) moves = true;
      if (values.includes(opt) && !a.includes('=')) i++;
    }
    return { i, moves };
  };
  const from = (k, values) => {
    const s = skip(k, values);
    return { words: args.slice(s.i), moves: s.moves };
  };
  if (name === 'npx' || name === 'bunx' || name === 'pnpx' || (name === 'npm' && /^(exec|x)$/.test(args[0] ?? ''))) {
    const k0 = name === 'npm' ? 1 : 0;
    const call = args.findIndex((a, k) => k >= k0 && (a === '-c' || a === '--call'));
    if (call >= 0) return { text: args[call + 1] ?? '' };
    return from(k0, ['-p', '--package', '--node-options', '-w', '--workspace', '--cache', '--registry', '--userconfig']);
  }
  if (name === 'pnpm' || name === 'yarn' || name === 'uv' || /^(poetry|pdm|hatch|rye|pixi|pipx|pipenv|conda|mamba|micromamba)$/.test(name)) {
    const head = skip(0, ['-C', '--dir', '--filter', '-F', '--workspace-dir', '--reporter', '--loglevel', '--cwd', '--directory', '--project', '--cache-dir', '--python', '-p', '-P', '-e', '--env', '-n', '--name', '--prefix']);
    const sub = args[head.i] ?? '';
    const values = ['-C', '--dir', '--filter', '-F', '--package', '-p', '--with', '-w', '--python', '--project', '--directory', '--extra', '--group', '--env-file', '--index', '--from', '--spec', '-e', '--environment', '--env', '-n', '--name', '--prefix', '--cwd'];
    let r = null;
    if (name === 'yarn' && sub === 'node') r = { words: ['node', ...args.slice(head.i + 1)], moves: false };
    else if (name === 'pnpm' && /^(exec|dlx|x)$/.test(sub)) r = from(head.i + 1, values);
    else if (name === 'yarn' && /^(exec|dlx)$/.test(sub)) r = from(head.i + 1, values);
    else if (name === 'uv' && sub === 'tool' && args[head.i + 1] === 'run') r = from(head.i + 2, values);
    else if (name !== 'pnpm' && name !== 'yarn' && sub === 'run') r = from(head.i + 1, values);
    else if (name === 'yarn' && /^workspace$/.test(sub)) r = { words: args.slice(head.i + 2), moves: true };
    // pnpm and yarn run a command they do not know as `exec` (`pnpm node -e ...`, `yarn python -c
    // ...`; review rev-2026-11-30-02, T-1993); a script of package.json by that name runs instead,
    // which is the checkout's own and judged as before.
    else if ((name === 'pnpm' && sub !== '' && !PNPM_OWN.has(sub)) || (name === 'yarn' && sub !== '' && !YARN_OWN.has(sub))) {
      // (An option of pnpm's the guard does not know may take a value, `--workspace-concurrency 1 node -e ...`:
      // the command is read from the first interpreter, shell or runner among the words, if there is one: rev-2026-12-01-11.)
      const at = args.findIndex((a, k) => k >= head.i && (INTERPRETERS.has(baseName(a)) || SHELLS.has(baseName(a)) || CARRIER.test(baseName(a))));
      r = { words: args.slice(at >= 0 ? at : head.i), moves: head.moves, alsoGeneric: true };
    }
    if (r) r.moves ||= head.moves;
    return r;
  }
  if (name === 'uvx') return from(0, ['--from', '--with', '--python', '-p']);
  return null;
}

// ---------------------------------------------------------------------------------------------
// Inline programs (T-1984).
//
// An interpreter's inline code (`node -e`, `python -c`, `perl -e`, `ruby -e`, `php -r`, `lua -e`,
// `deno eval`, `bun -e`, or the same fed by a heredoc or `<<<`) that writes, removes, renames,
// copies or links a file, or runs a command, is judged like the shell command it amounts to:
//   - a path a call changes (a write's or removal's path, a copy's or link's destination, both ends
//     of a rename or move, a pathlib method's `Path(...)`, Perl's `open(FH, '>', p)`, an open whose
//     mode writes) is a write or removal target, as `> p` or `rm p` is (`rmtree`, `rm_rf`,
//     fs-extra's `remove`: as `rm -r`);
//   - a path is read as the code builds it: a string, a name set once to one, `+` joins (Perl's and
//     PHP's `.`, Lua's `..`), path.join, os.path.join, Path('a') / 'b', File.join, catfile; the
//     current folder (`__dirname`, `os.getcwd()`), the temp folder (`os.tmpdir()`), the home folder
//     and $TEMP, $HOME and $CLAUDE_PROJECT_DIR are known; `process.argv[n]`, `sys.argv[n]`,
//     `ARGV[n]`, `@ARGV` are the words after the code;
//   - a command it runs (child_process, os.system, subprocess, system, exec) is judged as that
//     command line when it is a string or a list of strings, and refused otherwise (backticks too);
//   - after a `chdir` anywhere in the code, its relative paths are in a folder the guard cannot know;
//   - a changed path it cannot read (any other name, an f-string, a function's result, a glob) may
//     be anywhere, the repository too: refused; so is code that reaches these calls by another name
//     (eval of a built string, getattr, send, `fs['rmSync']`, a call handed on without calling it).
// Code that only reads is judged as before (rawScan).

const INLINE_LANGS = { node: 'js', nodejs: 'js', deno: 'js', bun: 'js', tsx: 'js', 'ts-node': 'js', python: 'py', python3: 'py', py: 'py', perl: 'pl', ruby: 'rb', php: 'php', lua: 'lua' };

/**
 * What a call does: `[kind, which, extra]`. kind: 'write', 'remove', 'rtree' (a recursive
 * removal), 'move' (its first path goes, its second is written), 'open' (a write when its mode
 * writes; `which` is the mode's place), 'extract' (an archive unpacked into `which`, else the
 * current folder), 'shell' (runs its string as a command line), 'run' (runs a program and its
 * words), 'cd' (moves the program). which: 'first', 'dest' (the second), 'all', a number (the
 * paths from there on: chmod's after the mode), 'self' (the receiver: `Path('x').unlink()`).
 */
const W1 = ['write', 'first'];
const WD = ['write', 'dest'];
const R1 = ['remove', 'first'];
const RA = ['remove', 'all'];
const RT = ['rtree', 'first'];
const MV = ['move'];
const RUN = ['run'];
const SH = ['shell'];
const CD = ['cd'];
const LN = ['link', 'both'];
const calls = (names, what) => Object.fromEntries(names.split(' ').map((n) => [n, what]));
const JS_CALLS = {
  ...calls('writeFile writeFileSync appendFile appendFileSync truncate truncateSync chmod chmodSync lchmod lchmodSync chown chownSync lchown lchownSync utimes utimesSync lutimes lutimesSync createWriteStream outputFile outputFileSync outputJson outputJsonSync writeJson writeJsonSync writeJSON writeJSONSync ensureFile ensureFileSync createFile createFileSync writeTextFile writeTextFileSync mkfifo', W1),
  ...calls('unlink unlinkSync rmdir rmdirSync rmSync', R1),
  ...calls('removeSync emptyDir emptyDirSync emptydir emptydirSync rimraf rimrafSync', RT),
  ...calls('rename renameSync moveSync', MV),
  ...calls('copyFile copyFileSync cpSync copySync', WD),
  ...calls('symlink symlinkSync linkSync ensureLink ensureLinkSync ensureSymlink ensureSymlinkSync createLink createLinkSync createSymlink createSymlinkSync', LN),
  execSync: SH,
  ...calls('execFile execFileSync spawnSync fork', RUN),
};
/** Names that are a file call only on fs (or Deno, Bun, shelljs, child_process): `el.remove()`, `a.copy(b)`, `re.exec(s)` are not. */
const JS_FS_ONLY = { rm: R1, remove: RT, move: MV, mv: MV, cp: WD, copy: WD, link: LN, open: ['open', 1], openSync: ['open', 1], exec: SH, spawn: RUN };
const JS_RECEIVER_ONLY = { 'Bun.write': W1, 'Deno.create': W1, 'Deno.createSync': W1, 'Deno.Command': RUN, 'Deno.run': RUN, 'Bun.spawn': RUN, 'Bun.spawnSync': RUN, 'Deno.chdir': CD, 'process.chdir': CD };
const JS_FS = /\bfs\b|fs\/promises|fs-extra|shelljs|child_process|spawn_sync|\bDeno\s*\.|\bBun\s*\.|getBuiltinModule|process\s*\.\s*binding/;
const JS_FS_RECEIVER = /(^|\.)(fs|fsp|fse|fsx|fsExtra|fsPromises|promises|Deno|Bun|shell|sh|child_process|childProcess|cp)$/;

const OPEN1 = ['open', 1];
const PY_MODULES = {
  os: {
    ...calls('remove unlink rmdir removedirs', R1),
    ...calls('rename renames replace', MV),
    ...calls('symlink link', LN),
    ...calls('truncate chmod lchmod chown lchown utime mkfifo mknod', W1),
    open: OPEN1,
    ...calls('system popen', SH),
    ...calls('execl execle execlp execlpe execv execve execvp execvpe spawnl spawnle spawnlp spawnlpe spawnv spawnve spawnvp spawnvpe posix_spawn posix_spawnp startfile', RUN),
    ...calls('chdir fchdir', CD),
  },
  shutil: { rmtree: RT, move: MV, ...calls('copy copy2 copyfile copytree copymode copystat', WD), chown: W1, make_archive: W1, unpack_archive: ['extract', 1] },
  subprocess: { ...calls('run call check_call check_output Popen', RUN), ...calls('getoutput getstatusoutput', SH) },
  asyncio: { create_subprocess_exec: RUN, create_subprocess_shell: SH },
  pty: { spawn: RUN },
  ...Object.fromEntries('io codecs gzip bz2 lzma tarfile'.split(' ').map((m) => [m, { open: OPEN1 }])),
  io: { open: OPEN1, FileIO: OPEN1 },
  zipfile: { ZipFile: OPEN1 },
  builtins: { open: OPEN1 },
  sqlite3: { connect: W1 },
  numpy: calls('save savez savez_compressed savetxt', W1),
  np: calls('save savez savez_compressed savetxt', W1),
};
PY_MODULES.posix = PY_MODULES.os; // os's own functions, under the platform's name (T-1993)
PY_MODULES.nt = PY_MODULES.os;
/** The names of the module functions that change files or run programs (not pathlib's methods): for a receiver handed on (T-1993). */
const PY_MODULE_FNS = new Set(Object.entries(PY_MODULES).flatMap(([k, o]) => (k === 'numpy' || k === 'np' ? [] : Object.keys(o))));
/** pathlib's methods, on a receiver that is a path, where the code uses pathlib. */
const PY_PATH_METHODS = { ...calls('unlink rmdir', ['remove', 'self']), ...calls('write_text write_bytes touch chmod lchmod', ['write', 'self']), ...calls('symlink_to hardlink_to', ['link', 'self']), ...calls('rename replace', ['move', 'self']), open: ['open', 0, 'self'] };
/** Methods that write on any receiver: an archive's extractall, pandas' and numpy's writers. */
const PY_ANY_METHODS = { extractall: ['extract', 0], ...calls('to_csv to_json to_excel to_parquet to_pickle to_feather to_hdf to_stata to_html to_latex to_markdown to_xml savefig tofile', W1) };
const PY_BUILTINS = { open: OPEN1 };

const RB_MODULES = {
  File: {
    ...calls('delete unlink', RA),
    rename: MV,
    ...calls('write binwrite truncate mkfifo', W1),
    ...calls('chmod lchmod', ['write', 1]),
    ...calls('chown lchown utime', ['write', 2]),
    ...calls('symlink link', LN),
    ...calls('open new', OPEN1),
  },
  FileUtils: {
    ...calls('rm rm_f remove remove_file safe_unlink rmdir', RA),
    ...calls('rm_r rm_rf rmtree remove_dir remove_entry remove_entry_secure', ['rtree', 'all']),
    ...calls('cp cp_r copy copy_file copy_entry install cp_lr', WD),
    ...calls('ln ln_s ln_sf ln_sr symlink link', LN),
    ...calls('mv move', MV),
    touch: ['write', 'all'],
    ...calls('chmod chmod_R', ['write', 1]),
    ...calls('chown chown_R', ['write', 2]),
  },
  Dir: { ...calls('rmdir delete unlink', R1), chdir: CD },
  IO: { ...calls('write binwrite', W1), popen: RUN, sysopen: OPEN1, ...calls('read readlines foreach binread', ['open', 99]) },
  Open3: calls('popen3 popen2 popen2e capture2 capture2e capture3 pipeline pipeline_r pipeline_w pipeline_rw pipeline_start', RUN),
  Process: calls('spawn exec', RUN),
  Kernel: { ...calls('system exec spawn', RUN), open: OPEN1 },
};
const RB_PATH_METHODS = { ...calls('delete unlink', ['remove', 'self']), rmtree: ['rtree', 'self'], ...calls('write binwrite truncate chmod', ['write', 'self']), ...calls('make_link make_symlink', ['link', 'self']), rename: ['move', 'self'] };
const RB_BUILTINS = { ...calls('system exec spawn syscall', RUN), open: OPEN1 };

const PL_BUILTINS = {
  ...calls('unlink rmdir', RA),
  rename: MV,
  ...calls('symlink link', LN),
  truncate: W1,
  chmod: ['write', 1],
  ...calls('chown utime', ['write', 2]),
  open: ['perlopen'],
  sysopen: WD,
  ...calls('system exec', RUN),
  readpipe: SH, // backticks by another name (T-1993)
  chdir: CD,
};
/** File::Copy's and File::Path's, where the line loads them. */
const PL_COPY = { copy: WD, cp: WD, move: MV, mv: MV };
const PL_PATH = { rmtree: ['rtree', 'all'], remove_tree: ['rtree', 'all'] };
/** POSIX's, where the line loads it. */
const PL_POSIX = { remove: RA, unlink: RA, rmdir: RA, rename: MV, link: LN, symlink: LN, open: ['write', 'first'], creat: W1, mkfifo: W1 };

const PHP_BUILTINS = {
  ...calls('unlink rmdir', R1),
  rename: MV,
  copy: WD,
  ...calls('symlink link', LN),
  ...calls('file_put_contents touch chmod chown chgrp lchown lchgrp', W1),
  fopen: ['open', 1, 'required'],
  ...calls('system exec shell_exec passthru proc_open popen pcntl_exec', SH),
  chdir: CD,
};
const LUA_MODULES = { os: { remove: R1, rename: MV, execute: SH }, io: { open: OPEN1, output: W1, popen: SH }, lfs: { rmdir: R1, chdir: CD, touch: W1, link: LN } };

const keysOf = (...tables) => tables.flatMap((t) => Object.keys(t));
const INLINE_PY_NAMES = new Set([...Object.values(PY_MODULES).flatMap((o) => Object.keys(o)), ...keysOf(PY_PATH_METHODS, PY_ANY_METHODS, PY_BUILTINS)]);
const RB_MODULE_FNS = new Set(Object.values(RB_MODULES).flatMap((o) => Object.keys(o))); // (T-1993)
const INLINE_RB_NAMES = new Set([...Object.values(RB_MODULES).flatMap((o) => Object.keys(o)), ...keysOf(RB_PATH_METHODS, RB_BUILTINS)]);
/** The names worth a closer look, per language (a cheap first test on every name in the code). */
const INLINE_NAMES = {
  js: new Set([...keysOf(JS_CALLS, JS_FS_ONLY), ...Object.keys(JS_RECEIVER_ONLY).map((k) => k.split('.')[1])]),
  py: INLINE_PY_NAMES,
  pl: new Set(keysOf(PL_BUILTINS, PL_COPY, PL_PATH, PL_POSIX, { new: 1 })),
  rb: INLINE_RB_NAMES,
  php: new Set(keysOf(PHP_BUILTINS)),
  lua: new Set(Object.values(LUA_MODULES).flatMap((o) => Object.keys(o))),
};
/** Any file or command call at all, for code the guard cannot parse. */
const wordsRe = (names, more = '') => new RegExp(`\\b(?:${[...names].join('|')})\\b${more}`);
const INLINE_ANY = {
  js: wordsRe(INLINE_NAMES.js, '|child_process|\\bBun\\s*\\.\\s*\\$'),
  py: wordsRe(INLINE_NAMES.py),
  pl: wordsRe(INLINE_NAMES.pl, '|`|\\bqx\\b'),
  rb: wordsRe(INLINE_NAMES.rb, '|`|%x'),
  php: wordsRe(INLINE_NAMES.php, '|`'),
  lua: wordsRe(INLINE_NAMES.lua),
};

/** Code that reaches the calls by another name, or runs a string as code. */
const INLINE_DYNAMIC = {
  js: /(?<![\w$.])eval\s*\(|(?<![\w$.])Function\s*\(|\bnew\s+Function\b|\bvm\s*\.\s*\w+|runIn(?:New|This)?Context|compileFunction|\bReflect\s*\.\s*(?:apply|get|construct)\b|(?<![\w$.])with\s*\(|process\s*\.\s*binding|internalBinding|\b_compile\b|\beval\s*:\s*true/g,
  py: /(?<![\w.])(?:exec|eval|compile|getattr|setattr|delattr|globals|locals|vars|breakpoint)\s*\(|\b(?:methodcaller|attrgetter)\b|__builtins__|__dict__|__getattribute__|__getattr__|\bbuiltins\s*\.\s*(?:exec|eval|compile|__import__|getattr|setattr|vars|globals|locals)\b|\.\s*exec\s*\(|\b(?:pickle|cPickle|_pickle|marshal|dill|cloudpickle|jsonpickle|shelve)\s*\.\s*(?:loads?|Unpickler|open)\b|\bUnpickler\b|\bfrom[\s\\]+(?:builtins|__builtin__)[\s\\]+import\b[\s\S]{0,300}?\b(?:exec|eval|compile|__import__|getattr|setattr|delattr|vars|globals|locals|breakpoint)\b/g,
  pl: /\beval\b\s*(?!\{)\S|\bdo\s+['"$]|\brequire\s+\$|(?<!&)&(?!&)\s*[{$]|\bCORE::GLOBAL\b|->\s*can\b|\*\s*\{/g,
  rb: /(?<![\w.:])(?:eval|instance_eval|class_eval|module_eval|instance_exec|class_exec|send|public_send|__send__|define_method|const_get|binding)\b|(?<![\w:])(?:method|instance_method)\s*\(?\s*:|\.\s*(?:send|public_send|__send__|const_get|eval|instance_eval|class_eval|module_eval|instance_exec|class_exec)\b|%x|`|\b(?:ERB|Erubis|Erubi|TOPLEVEL_BINDING|ObjectSpace)\b/g,
  php: /\b(?:eval|assert|create_function|call_user_func|call_user_func_array|forward_static_call)\s*\(|\$\w+\s*\(|`|\bnew\s+\$/g,
  lua: /\b(?:load|loadstring|dofile|loadfile|setfenv|getfenv|rawget)\s*\(|\brequire\s*\(?\s*[^\s'"(]|\b_G\b|\b_ENV\b|\b(?:os|io)\s*\[|\bpackage\s*\.\s*(?:loaded|preload|searchers|loaders|loadlib)\b/g,
};
/** A string the code runs as code, which is judged in its turn: `eval('...')`, `exec("...")`. */
const INLINE_EVAL = { js: /^eval$/, py: /^(exec|eval)$/, pl: /^eval$/, rb: /^(eval|instance_eval)$/, php: /^eval$/, lua: /^(load|loadstring)$/ };
/** The words after the code: `[pattern, offset]` (`process.argv[1]` is the first word: offset 1). Group 1 the index; none, all the words. */
const ARGV_WORD = {
  js: [/^process\s*\.\s*argv\s*\[\s*(\d+)\s*\]$|^(?:\.\.\.)?process\s*\.\s*argv\b/, 1],
  py: [/^sys\s*\.\s*argv\s*\[\s*(\d+)\s*\]$|^\*?sys\s*\.\s*argv\b/, 1],
  pl: [/^\$ARGV\s*\[\s*(\d+)\s*\]$|^@ARGV$|^shift(?:\s*\(\s*(?:@ARGV)?\s*\))?$|^\$ARGV$/, 0],
  rb: [/^ARGV\s*\[\s*(\d+)\s*\]$|^\*?ARGV(?:\s*\.\s*(?:first|last))?$/, 0],
  php: [/^\$argv\s*\[\s*(\d+)\s*\]$/, 1],
  lua: [/^arg\s*\[\s*(\d+)\s*\]$/, 1],
};
/** A file descriptor, not a path: `fs.writeFileSync(1, ...)`, `open(sys.stdout.fileno(), 'w')`. */
const FD_WORD = /^(?:\d+|process\s*\.\s*(?:stdout|stderr)\s*\.\s*fd|[\w.]+\s*\.\s*fileno\s*\(\s*\)|STDOUT|STDERR|\$stdout|\$stderr|['"]:memory:['"])$/;
const CWD_WORD = /^(?:__dirname|process\s*\.\s*cwd\s*\(\s*\)|Deno\s*\.\s*cwd\s*\(\s*\)|os\s*\.\s*getcwd\s*\(\s*\)|(?:pathlib\s*\.\s*)?Path\s*\.\s*cwd\s*\(\s*\)|Dir\s*\.\s*pwd|getcwd\s*\(\s*\)|__DIR__)$/;
const TMP_WORD = /^(?:os\s*\.\s*tmpdir\s*\(\s*\)|tempfile\s*\.\s*gettempdir\s*\(\s*\)|Dir\s*\.\s*tmpdir|sys_get_temp_dir\s*\(\s*\)|File::Spec->tmpdir(?:\s*\(\s*\))?)$/;
const HOME_WORD = /^(?:os\s*\.\s*homedir\s*\(\s*\)|(?:pathlib\s*\.\s*)?Path\s*\.\s*home\s*\(\s*\)|Dir\s*\.\s*home)$/;
const ENV_WORD = /^(?:process\s*\.\s*env\s*(?:\.\s*(\w+)|\[\s*['"](\w+)['"]\s*\])|os\s*\.\s*environ\s*(?:\[\s*['"](\w+)['"]\s*\]|\.\s*get\s*\(\s*['"](\w+)['"]\s*\))|os\s*\.\s*getenv\s*\(\s*['"](\w+)['"]\s*\)|ENV\s*(?:\[\s*['"](\w+)['"]\s*\]|\.\s*fetch\s*\(\s*['"](\w+)['"]\s*\))|\$ENV\s*\{\s*['"]?(\w+)['"]?\s*\}|getenv\s*\(\s*['"](\w+)['"]\s*\)|Deno\s*\.\s*env\s*\.\s*get\s*\(\s*['"](\w+)['"]\s*\))$/;
/** Calls that build a path from their arguments: [pattern, how]. 'join' joins; 'restart' joins, a later absolute part starting over; 'keep' passes its one argument on. */
const JOINERS = [
  [/^(?:path|nodePath)(?:\s*\.\s*(?:posix|win32))?\s*\.\s*join$/, 'join'],
  [/^(?:path|nodePath)(?:\s*\.\s*(?:posix|win32))?\s*\.\s*resolve$/, 'restart'],
  [/^(?:path|nodePath)(?:\s*\.\s*(?:posix|win32))?\s*\.\s*normalize$|^(?:String|str|os\s*\.\s*fspath|os\s*\.\s*path\s*\.\s*(?:abspath|normpath|realpath)|File\s*\.\s*realpath|Pathname(?:\s*\.\s*new)?|(?:Cwd::)?(?:abs_path|realpath)|(?:File::Spec(?:::Functions)?(?:->|::))?rel2abs)$/, 'keep'],
  [/^os\s*\.\s*path\s*\.\s*join$|^(?:pathlib\s*\.\s*)?(?:Pure)?(?:Posix|Windows)?Path$/, 'restart'],
  [/^os\s*\.\s*path\s*\.\s*expanduser$/, 'home'],
  [/^File\s*\.\s*join$|^(?:File::Spec(?:::Functions)?(?:->|::))?(?:catfile|catdir)$/, 'join'],
  [/^File\s*\.\s*(?:expand_path|absolute_path)$/, 'expand'],
];
const MODULE_LOAD = /\b(?:require|__import__)\s*\(\s*['"](?:node:)?(\w+)['"]\s*\)/g;
/** A module loaded by a name the guard does not read (`require(p)`, `import(x)`). */
const JS_LOADS = /\b(?:require|import)\s*\(\s*[^\s'"`)]/;
/** Foreign-function interfaces: a program that calls the system's functions directly (review note on #993). */
const INLINE_NATIVE = {
  py: /\b(?:ctypes|cffi|_winapi|win32api|win32file|win32con|_ctypes)\b/,
  js: /\b(?:ffi-napi|ffi-rs|koffi|node-ffi)\b|\bprocess\s*\.\s*dlopen\b/,
  pl: /\bWin32::API\b|\bWin32API::File\b|\bsyscall\b|\bFFI::Platypus\b/,
  rb: /\bFiddle\b|\bWin32API\b|\bFFI::Library\b/,
  php: /\bFFI\s*::/,
  lua: /\bffi\s*\.\s*(?:load|C)\b/,
};
/** Module loaders and string runners, for code the guard does not read (rev-2026-11-30-06). */
const INLINE_LOADERS = {
  py: /__import__|\bimport_module\b|\bimportlib\b|\bsys\s*\.\s*modules\b|\b(?:timeit|cProfile|profile|pdb|runpy|code)\b/,
  js: /\brequire\b|\bimport\s*\(|getBuiltinModule|\bprocess\s*\.\s*binding\b|\bdata:/,
  pl: /\breadpipe\b|\brequire\b|\bdo\s+\S|\bsystem\b|\bexec\b|\bqx\b|`/,
  rb: /\brequire\b|\bload\b|\bERB\b|\bKernel\b|%x|`/,
  php: /\b(?:include|require)(?:_once)?\b|\bcall_user_func/,
  lua: /\b(?:load|loadstring|dofile|loadfile|require)\b/,
};

/**
 * Whether code the guard does not read (over INLINE_MAX_BYTES, or with a quote it sees left open)
 * may change a file or run something (rev-2026-11-30-06): a file or command call's name, a string
 * run as code or a call by another name (INLINE_DYNAMIC), a foreign-function call, a module loader.
 */
function unreadRisk(lang, text) {
  return INLINE_ANY[lang].test(text) || new RegExp(INLINE_DYNAMIC[lang].source).test(text) || (INLINE_NATIVE[lang]?.test(text) ?? false) || (INLINE_LOADERS[lang]?.test(text) ?? false);
}

/** The most inline code the guard reads in one program (rev-2026-11-30-01). */
const INLINE_MAX_BYTES = 64 * 1024;
/** Code that moves the words after it (`sys.argv.pop(0)`, `shift @ARGV`, `ARGV.shift`): an index names any of them. */
const ARGV_MOVES = {
  js: /\bargv\s*\.\s*(?:shift|splice|pop|unshift|reverse|sort)\b|\bargv\s*=(?!=)/,
  py: /\bargv\s*\.\s*(?:pop|remove|insert|reverse|sort|clear)\b|\bdel\s+sys\s*\.\s*argv|\bargv\s*\[[^\]]*\]\s*=(?!=)|\bargv\s*=(?!=)/,
  pl: /\b(?:shift|unshift|splice|pop)\b|@ARGV\s*=(?!=)/,
  rb: /\bARGV\s*\.\s*(?:shift|unshift|pop|delete\w*|insert|reverse!?|sort!?|replace|clear)\b|\bARGV\s*=(?!=)/,
  php: /\b(?:array_shift|array_splice|array_unshift|array_pop)\s*\(\s*\$argv|\$argv\s*=(?!=)/,
  lua: /\btable\s*\.\s*(?:remove|insert)\s*\(\s*arg\b|\barg\s*=(?!=)/,
};

/**
 * A module or a program reached by a name the guard cannot read (review rev-2026-11-30-05): a
 * module loader with anything but one string (`__import__('o' + 's')`, `import_module(x)`,
 * `require('child_' + 'process')`, `import(x)`), an alias of the loader, Python's `sys.modules`,
 * Ruby's `include FileUtils`, Perl's `system { ... } LIST`. What it is, or null.
 */
function indirectModule(lang, text, m) {
  const single = (at) => {
    const open = m.indexOf('(', at);
    if (open < 0 || open - at > 40) return false;
    const args = callArgs(text, m, open + 1, true, false, false, lang, 4096);
    return args.length === 1 && literalValue(args[0], lang) !== null;
  };
  if (lang === 'py') {
    if (/\bsys\s*\.\s*modules\b/.test(m)) return 'sys.modules';
    for (const x of m.matchAll(/\b(?:__import__|import_module)\b/g)) if (!/^\s*\(/.test(m.slice(x.index + x[0].length, x.index + x[0].length + 8)) || !single(x.index)) return x[0];
  }
  if (lang === 'js') {
    for (const x of m.matchAll(/\b(?:require|import)\s*\(/g)) if (!single(x.index)) return `${x[0].replace(/\s*\($/, '')}(...)`;
    if (/(?<![\w$.])(?:require|createRequire)(?!\s*\(|\s*\.\s*(?:resolve|main|cache)\b|[\w$])|\bmodule\s*\.\s*constructor\b/.test(m)) return 'require handed on';
  }
  if (lang === 'pl' && /\b(?:system|exec)\s*\{/.test(m)) return 'system { ... } LIST';
  if (lang === 'rb' && /\b(?:include|extend|prepend)\s+(?:::)?(?:Object::)?(?:FileUtils|File|Dir|IO|Open3|Process|Kernel|Shell|Pathname)\b/.test(m)) return 'include of a file module';
  return null;
}
/** The program itself, run again: `process.execPath` is node, `sys.executable` python. */
const SELF_PROGRAM = { js: [/^process\s*\.\s*(?:execPath|argv\s*\[\s*0\s*\])$/, 'node'], py: [/^sys\s*\.\s*executable$/, 'python'], pl: [/^\$\^X$/, 'perl'], rb: [/^RbConfig\s*\.\s*ruby$/, 'ruby'] };

/** Text read from files and strings only: `fs.readFileSync('x.js', 'utf8') + ';'`, `open('x.py').read()`. */
function fromFiles(text, lang) {
  const t = String(text ?? '').trim();
  const m = maskStrings(t, lang);
  if (m === null || t === '') return false;
  const read = lang === 'js' ? /^(?:fs|require\s*\(\s*['"](?:node:)?fs['"]\s*\))\s*\.\s*readFileSync\s*\(/ : lang === 'py' ? /^(?:open|io\s*\.\s*open|codecs\s*\.\s*open)\s*\(|^(?:pathlib\s*\.\s*)?Path\s*\(/ : null;
  if (read === null) return false;
  return splitTop(t, m, ['+']).every((p) => {
    const s = p.text.trim();
    if (literalValue(s, lang) !== null) return true;
    if (!read.test(s)) return false;
    return lang === 'js' ? s.endsWith(')') : /\.\s*(?:read|read_text)\s*\(\s*\)$/.test(s);
  });
}
/** Methods that keep a path what it was (`p.resolve()`, `x.toString()`, `p.to_s`). */
const KEEP_METHODS = /^(toString|resolve|absolute|as_posix|expanduser|to_s|to_path|normalize|realpath|expand_path|cleanpath|__fspath__)$/;
const CONCAT_OPS = { js: ['+'], py: ['+', '/'], rb: ['+'], pl: ['.'], php: ['.'], lua: ['..'] };
const sticky = (re) => new RegExp(re.source, 'y');
const testAt = (re, s, i) => {
  re.lastIndex = i;
  return re.test(s);
};

/**
 * The string literals and comments of a program, in order: `{ v, at, open, close, end, interp,
 * dynamic }` or `{ comment, at, end }` (`open`..`close`: the text between the quotes). `interp`: a
 * string with code inside it (`${}`, an f-string's `{}`, Ruby's `#{}`, Perl's `@{[ ]}`), left
 * readable; `dynamic`: one whose value the text alone does not give. The list's `open` is true
 * when a quote is left open: the code cannot be told from its text.
 */
function codeStrings(code, lang) {
  const out = [];
  out.open = false;
  const lineStart = (i) => i === 0 || /[\s;{}(),]/.test(code[i - 1]);
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const lineComment =
      (lang === 'py' && ch === '#') ||
      ((lang === 'rb' || lang === 'pl' || lang === 'php') && ch === '#' && lineStart(i) && code[i + 1] !== '{') ||
      ((lang === 'js' || lang === 'php') && ch === '/' && code[i + 1] === '/' && lineStart(i)) ||
      (lang === 'lua' && ch === '-' && code[i + 1] === '-' && lineStart(i));
    if (lineComment) {
      const nl = code.indexOf('\n', i);
      const end = nl < 0 ? code.length : nl;
      out.push({ comment: true, at: i, end });
      i = end;
      continue;
    }
    if ((lang === 'js' || lang === 'php') && ch === '/' && code[i + 1] === '*' && lineStart(i)) {
      const close = code.indexOf('*/', i + 2);
      const end = close < 0 ? code.length : close + 2;
      out.push({ comment: true, at: i, end });
      i = end - 1;
      continue;
    }
    // A JavaScript regular expression (`/"\} \}$/gm`, `/[,\[]x/`): its quotes and brackets are no code.
    if (lang === 'js' && ch === '/' && code[i + 1] !== '/' && code[i + 1] !== '*') {
      let k = i - 1;
      while (k >= 0 && /\s/.test(code[k])) k--;
      const starts = k < 0 || /[(,=:[!&|?{};+\-*%~^<>]/.test(code[k]) || /(?:^|[^\w$])(?:return|typeof|case|in|of|void|delete|throw|new|yield|await)$/.test(code.slice(Math.max(0, k - 7), k + 1));
      if (starts) {
        let j = i + 1;
        let cls = false;
        for (; j < code.length && code[j] !== '\n'; j++) {
          if (code[j] === '\\') j++;
          else if (code[j] === '[') cls = true;
          else if (code[j] === ']') cls = false;
          else if (code[j] === '/' && !cls) break;
        }
        if (j < code.length && code[j] === '/') {
          let end = j + 1;
          while (end < code.length && /[a-z]/.test(code[end])) end++;
          out.push({ v: '', at: i, open: i + 1, close: j, end, interp: false, dynamic: true });
          i = end - 1;
          continue;
        }
      }
    }
    if (ch !== '"' && ch !== "'" && !(ch === '`' && lang === 'js')) continue;
    if (lang === 'rb' && code[i - 1] === '?' && !/\w/.test(code[i - 2] ?? '')) continue; // `?'`, a character
    const prefix = lang === 'py' ? (/(?<![\w])([rRbBuUfF]{1,2})$/.exec(code.slice(Math.max(0, i - 3), i))?.[1] ?? '') : '';
    const raw = /r/i.test(prefix);
    const single = (lang === 'pl' || lang === 'php' || lang === 'rb') && ch === "'";
    const q = lang === 'py' && code.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
    let j = i + q.length;
    let v = '';
    // An escape that names a character by its code (`\x45`, `E`, `\105`, `\N{...}`) or one the
    // guard does not decode: the value is not the text (review rev-2026-11-30-03).
    let coded = false;
    for (; j < code.length && !code.startsWith(q, j); j++) {
      if (code[j] === '\\' && j + 1 < code.length) {
        const e = code[++j];
        if (raw || (single && e !== ch && e !== '\\')) v += `\\${e}`;
        else if (e === '\n') continue; // a line continued
        else {
          if (!/["'`\\ntr/$@#{}]/.test(e) && !(e === '0' && !/\d/.test(code[j + 1] ?? ''))) coded = true;
          v += { n: '\n', t: '\t', r: '\r', 0: '\0' }[e] ?? e;
        }
      } else v += code[j];
    }
    if (j >= code.length) {
      out.open = true;
      return out;
    }
    const interp =
      (lang === 'js' && ch === '`' && v.includes('${')) ||
      (lang === 'py' && /f/i.test(prefix) && v.includes('{')) ||
      (lang === 'rb' && ch === '"' && v.includes('#{')) ||
      (lang === 'pl' && ch === '"' && /[$@]\{/.test(v)) ||
      (lang === 'php' && ch === '"' && /\{\$|\$\{/.test(v));
    const dynamic = interp || coded || ((lang === 'pl' || lang === 'php') && ch === '"' && /[$@][\w{]/.test(v));
    out.push({ v, at: i - prefix.length, open: i + q.length, close: j, end: j + q.length, interp, dynamic, coded });
    i = j + q.length - 1;
  }
  return out;
}

/** The code with every string's text and every comment blanked, the same length; null when a quote is left open. */
function maskStrings(code, lang, strs = codeStrings(code, lang)) {
  if (strs.open) return null;
  let out = '';
  let last = 0;
  for (const s of strs) {
    if (s.comment) {
      out += code.slice(last, s.at) + ' '.repeat(s.end - s.at);
      last = s.end;
    } else if (!s.interp) {
      out += code.slice(last, s.open) + ' '.repeat(s.close - s.open);
      last = s.close;
    }
  }
  return out + code.slice(last);
}

function closingOf(m, at) {
  let depth = 0;
  for (let j = at; j < m.length; j++) {
    if ('([{'.includes(m[j])) depth++;
    else if (')]}'.includes(m[j]) && --depth === 0) return j;
  }
  return -1;
}
function openingOf(m, at) {
  let depth = 0;
  for (let j = at; j >= 0 && at - j < 8192; j--) {
    if (')]}'.includes(m[j])) depth++;
    else if ('([{'.includes(m[j]) && --depth === 0) return j;
  }
  return -1;
}

const ARG_STOP = /\s+(?:or|and|if|unless|while|until|for|foreach|xor|do)\b|\s*(?:\|\||&&|=>)/y;
/**
 * The top-level arguments from `from`: inside a call's brackets, or (`bracket` false) to the end of
 * the statement (`stops`: Perl's and Ruby's `or`, `if`, `unless` end it too). `first`: stop at the
 * first top-level comma (an assignment's value).
 */
function callArgs(code, m, from, bracket = true, stops = false, first = false, lang = null, limit = Infinity) {
  const args = [];
  let depth = 0;
  let start = from;
  let j = from;
  for (; j < m.length; j++) {
    if (j - from > limit) return [...args, null, null]; // longer than the guard reads: no one value
    const ch = m[j];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && ch === ',') {
      args.push(code.slice(start, j).trim());
      start = j + 1;
      if (first) return [...args, null];
    } else if (!bracket && depth === 0 && (ch === ';' || (ch === '\n' && statementEnds(m, j, lang)) || (stops && !/\s/.test(m[j - 1] ?? '') && testAt(ARG_STOP, m, j)))) break; // (once a run of spaces: rev-2026-11-30-01)
  }
  args.push(code.slice(start, j).trim());
  return args.length === 1 && args[0] === '' ? [] : args;
}

/**
 * Whether a line's end ends the statement (review rev-2026-11-30-03): never in Perl and PHP (a `;`
 * does); in Python unless the line ends with `\`; in JavaScript, Ruby and Lua unless the line ends
 * with an operator or the next starts with one (`.slice(...)`, `+ 'x'`, `(...)`), which go on with it.
 */
function statementEnds(m, at, lang) {
  if (lang === 'pl' || lang === 'php') return false;
  let b = at - 1;
  while (b >= 0 && (m[b] === ' ' || m[b] === '\t' || m[b] === '\r')) b--;
  if (lang === 'py') return m[b] !== '\\';
  let f = at + 1;
  while (f < m.length && f - at < 256 && /\s/.test(m[f])) f++; // (a bounded look: rev-2026-11-30-01)
  // Still in white space at the end of the look: the statement may go on past it, so it has not ended
  // (its value is then unreadable, never a shorter one: rev-2026-11-30-03, round 3).
  if (f < m.length && /\s/.test(m[f])) return false;
  return !(/[-+*/%=&|^<>?:,.([{!~]/.test(m[b] ?? '') || /[.)\]}([+\-*/%?:,=&|^<>`]/.test(m[f] ?? ''));
}

/** The expression a `.method` is called on: `Path('a')`, `fs.promises`, `(p / 'b')`, `require('fs')`. */
function receiverBefore(code, m, dot) {
  let k = dot;
  while (k > 0 && /\s/.test(m[k - 1])) k--;
  const end = k;
  for (let turns = 0; turns < 64 && k > 0; turns++) {
    const ch = m[k - 1];
    if (ch === ')' || ch === ']') {
      const open = openingOf(m, k - 1);
      if (open < 0) break;
      k = open;
      continue; // a call's or an index's head comes before it: `Path('a')`, `x[0]`
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = m.lastIndexOf(ch, k - 2);
      if (q < 0) break;
      k = q;
      while (k > 0 && /[rRbBfFuU]/.test(m[k - 1]) && !/[\w$]/.test(m[k - 2] ?? '')) k--;
      break;
    }
    if (!/[\w$@]/.test(ch)) break;
    while (k > 0 && /[\w$@]/.test(m[k - 1])) k--;
    let j = k;
    while (j > 0 && /\s/.test(m[j - 1])) j--;
    if (m[j - 1] === '.' && m[j - 2] !== '.') k = j - 1;
    else if (['::', '->', '?.'].includes(m.slice(j - 2, j))) k = j - 2;
    else break;
    while (k > 0 && /\s/.test(m[k - 1])) k--;
  }
  return code.slice(k, end).trim();
}

const INLINE_ASSIGN = {
  js: /(?<![\w$.])([A-Za-z_$][\w$]*)\s*(=(?![=>])|[-+*/%&|^]=|\*\*=|<<=|>>>?=|\|\|=|&&=|\?\?=|\+\+|--)/g,
  py: /(?<![\w.])([A-Za-z_]\w*)\s*(=(?!=)|[-+*/%&|^@]=|\/\/=|\*\*=|<<=|>>=|:=)/g,
  pl: /([$@%][A-Za-z_]\w*)\s*(=(?![=~>])|\.=|[-+*/%x|&^]=|\/\/=|\|\|=|&&=|\+\+|--)/g,
  rb: /(?<![\w.:@$])([A-Za-z_]\w*)\s*(=(?![=~>])|[-+*/%|&^]=|<<(?!\s*[~-]?[A-Z'"])|\|\|=|&&=)/g,
  php: /(\$[A-Za-z_]\w*)\s*(=(?![=>])|\.=|[-+*/%|&^]=|\?\?=|\+\+|--)/g,
  lua: /(?<![\w.])([A-Za-z_]\w*)\s*(=(?!=))/g,
};
/** Names set some other way: a loop's, a parameter, `with ... as`, a destructuring, an import, a mutation. (Every class bounded: rev-2026-11-30-01.) */
const INLINE_REBINDS = {
  js: [/\bfor\s*\(\s*(?:const|let|var)?\s*([^;]{1,200}?)\s+(?:of|in)\b/g, /\bfunction\b[^(]{0,200}\(([^)]{0,300})\)/g, /\(([^()]{0,300})\)\s*=>/g, /(?<![\w$])([A-Za-z_$][\w$]{0,200})\s*=>/g, /\bcatch\s*\(\s*([^)]{0,300})\)/g, /[{[]([^}\]]{0,300})[}\]]\s*=(?![=>])/g, /(?:const|let|var)\s*[{[]([^}\]]{0,300})[}\]]/g, /\b(?:function|class)\s+([\w$]+)/g, /\bimport\s+([^'"]{1,200}?)\s+from\b/g],
  py: [/\bfor\s+([^\n:]{1,200}?)\s+in\b/g, /\bas\s+(\w+)/g, /\blambda\b([^:\n]{0,300}):/g, /\bdef\s+(\w+)\s*\(([^)]{0,300})\)/g, /\bclass\s+(\w+)/g, /\b(?:global|nonlocal)\s+([\w, ]{1,300})/g, /\bimport\s+([\w, .]{1,300})/g, /\bfrom\s+[\w.]+\s+import\s+(?:\(([^)]{0,300})\)|([\w, *]{1,300}))/g, /\bdel\s+([\w, ]{1,300})/g],
  pl: [/\bfor(?:each)?\s+(?:my\s+|our\s+)?(\$\w+)/g, /\b(?:my|our|local)\s*\(([^)]{0,300})\)/g, /\(([^()]{0,300})\)\s*=(?![=~>])/g, /\bsub\s+(\w+)/g, /\b(?:chomp|chop|s|tr|y|undef)\b\s*\(?\s*(\$\w+)/g, /(\$\w+)\s*=~/g],
  rb: [/\|([^|]{0,300})\|/g, /\bfor\s+([\w, ]{1,300}?)\s+in\b/g, /\bdef\s+(?:self\.)?\w+[!?]?\s*\(?([^)\n]{0,300})/g, /\b([a-z_]\w*)\s*\.\s*(?:concat|replace|insert|prepend|clear|\w+!)/g, /\b([a-z_]\w*)\s*\[[^\]]{0,200}\]\s*=/g],
  php: [/\bforeach\s*\([^)]{0,300}\bas\s+([^)]{0,300})\)/g, /\bfunction\s*\w*\s*\(([^)]{0,300})\)/g, /\blist\s*\(([^)]{0,300})\)\s*=/g, /\[([^\]]{0,300})\]\s*=(?!=)/g, /&\s*(\$\w+)/g, /\b(?:global|static)\s+([^;]{1,300})/g],
  lua: [/\bfor\s+([\w, ]{1,300}?)\s+(?:in|=)/g, /\bfunction\s*[\w.:]*\s*\(([^)]{0,300})\)/g, /,\s*([A-Za-z_]\w*)\s*(?:,|=)/g],
};
/** A list changed in place after it is set (`L.push(x)`, `L.append(x)`, `L[0] = x`, `push @L, x`): its name is not bound (rev-2026-11-30-04). */
const INLINE_MUTATIONS = {
  js: [/(?<![\w$.])([A-Za-z_$][\w$]*)\s*(?:\.\s*(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear)\b|\[[^\]]{0,200}\]\s*(?:=(?![=>])|[-+*/%&|^]=))/g, /\bObject\s*\.\s*(?:assign|defineProperty)\s*\(\s*([A-Za-z_$][\w$]*)/g],
  py: [/(?<![\w.])([A-Za-z_]\w*)\s*(?:\.\s*(?:append|extend|insert|remove|pop|clear|sort|reverse|update|add|discard|setdefault|__setitem__|__iadd__)\b|\[[^\]]{0,200}\]\s*(?:=(?!=)|[-+*/%&|^@]=))/g, /\bdel\s+([A-Za-z_]\w*)\s*\[/g],
  pl: [/\b(?:push|unshift|splice)\s*\(?\s*(@[A-Za-z_]\w*)/g, /\$([A-Za-z_]\w*)\s*\[[^\]]{0,200}\]\s*=(?![=~>])/g],
  rb: [/(?<![\w.:@$])([A-Za-z_]\w*)\s*(?:<<|\.\s*(?:push|append|prepend|unshift|insert|concat|replace|clear|fill|shift|pop|delete\w*|store|update|\w+!))/g],
  php: [/\barray_(?:push|unshift|splice)\s*\(\s*(\$[A-Za-z_]\w*)/g, /(\$[A-Za-z_]\w*)\s*\[[^\]]{0,200}\]\s*=(?![=>])/g],
  lua: [/\btable\s*\.\s*(?:insert|remove)\s*\(\s*([A-Za-z_]\w*)/g, /(?<![\w.])([A-Za-z_]\w*)\s*\[[^\]]{0,200}\]\s*=(?!=)/g],
};
const INLINE_MAX_ASSIGNMENTS = 4096;

/**
 * The names the code sets only plainly (`p = 'x'`, `const p = path.join(...)`, `p = 'y'` again):
 * name → the texts of the values it is given. A name may hold any of them where it is used; one
 * also set some other way (`+=`, a loop, a parameter, a destructuring `a, b = ...`, a list changed
 * in place) is not bound. Past INLINE_MAX_ASSIGNMENTS assignments nothing is bound.
 */
function inlineBindings(code, m, lang) {
  const rhs = new Map();
  const add = (name, values) => {
    const list = rhs.get(name);
    if (list) list.push(...values);
    else rhs.set(name, [...values]);
  };
  const unbound = new Set(lang === 'pl' ? ['$_', '@_'] : []);
  const depthAt = new Int32Array(m.length + 1);
  for (let j = 0, d = 0; j < m.length; j++) {
    depthAt[j] = d;
    if (m[j] === '(' || m[j] === '[') d++;
    else if ((m[j] === ')' || m[j] === ']') && d > 0) d--;
  }
  let count = 0;
  const sites = new Map(); // name → how many times it is assigned
  const unpacked = new Set(); // names set by a pattern (`m, = (os,)`, `[a, b] = ...`)
  for (const a of m.matchAll(INLINE_ASSIGN[lang])) {
    work();
    if (++count > INLINE_MAX_ASSIGNMENTS) return new Map();
    const name = a[1];
    sites.set(name, (sites.get(name) ?? 0) + 1);
    let b = a.index;
    while (b > 0 && /\s/.test(m[b - 1])) b--;
    // (A name over 200 characters is past what the rebinding patterns read: never bound.)
    if (a[2] !== '=' || name.length > 200 || depthAt[a.index] > 0 || m[b - 1] === ',' || m[b - 1] === '*') {
      unbound.add(name);
      continue;
    }
    // `x = y = 'a'`: the value is another assignment; not read (and a chain of 30000 is not read 30000 times).
    if (/^\s*[$@]?[A-Za-z_][\w$]{0,200}\s*=(?![=~>])/.test(m.slice(a.index + a[0].length, a.index + a[0].length + 256))) {
      unbound.add(name);
      continue;
    }
    const value = callArgs(code, m, a.index + a[0].length, false, lang === 'pl' || lang === 'rb', true, lang, 4096);
    if (value.length !== 1) unbound.add(name);
    else add(name, value);
  }
  // `a, b = 'x', 1`, `[p] = [...]`, `(a, b) = ...`: every name on the left is set some other way.
  if (lang === 'py' || lang === 'rb' || lang === 'lua' || lang === 'js') {
    let seen = 0;
    for (const e of m.matchAll(/(?<![=!<>+\-*/%&|^~:.?])=(?![=>~])/g)) {
      if ((++seen & 63) === 0) work();
      if (depthAt[e.index] > 0) continue;
      // The left side: back to the statement's start or the `=` before (`x = y = 1`), 300 characters at most.
      let k = e.index;
      while (k > 0 && e.index - k < 300 && !/[;\n{}=]/.test(m[k - 1])) k--;
      const left = m.slice(k, e.index);
      let top = 0;
      let comma = false;
      for (const ch of left) {
        if ('([{'.includes(ch)) top++;
        else if (')]}'.includes(ch)) top--;
        else if (ch === ',' && top <= 0) comma = true;
      }
      if (comma || /^\s*[([{*]/.test(left)) {
        for (const n of left.matchAll(/[$@]?[A-Za-z_][\w$]*/g)) {
          unbound.add(n[0]);
          unpacked.add(n[0]);
        }
      }
    }
  }
  // A list changed in place (`L.push(x)`, `L[0] = x`, `push @L, x`), and every name that is the same
  // list (`M = L; M.append(x)`, a parameter it is handed to): not bound (rev-2026-11-30-04).
  const changed = new Set();
  for (const re of INLINE_MUTATIONS[lang]) {
    for (const x of m.matchAll(re)) {
      work();
      changed.add(lang === 'pl' && !x[1].startsWith('@') ? `@${x[1]}` : x[1]);
    }
  }
  // Only what is known safe (T-1993, review rev-2026-11-30-04): a list is bound only where its name
  // appears in nothing but its assignments and one use (its loop, or the call it is handed to), so a
  // call it is handed to that changes it (`list.append(L, x)`, `Array.prototype.push.call(L, x)`,
  // `[].push.apply(L, ...)`, `operator.setitem(L, 0, x)`, `[L].forEach(...)`) leaves it unbound.
  // In Ruby, whose strings change in place through any other name (a block's `|s|`, `tap`), the
  // same holds for every name.
  const watch = new Set();
  for (const [name, values] of rhs) if (lang === 'rb' || (lang === 'pl' && name.startsWith('@')) || values.some((v) => LISTISH.test(v))) watch.add(name);
  if (watch.size > 0) {
    const counts = new Map();
    let seen = 0;
    for (const t of m.matchAll(NAME_TOKENS[lang])) {
      if ((++seen & 255) === 0) work();
      let k = t[0];
      if (lang === 'pl') k = /^\$#|\[$/.test(k) ? `@${k.replace(/^\$#?/, '').replace(/\s*\[$/, '')}` : k.replace(/\s*\[$/, '');
      if (!watch.has(k)) continue;
      // (Handed alone to a call that only reads it, `print(files)`, `len(L)`, `console.log(L)`, `puts s`, it is no use that may change it.)
      if (READ_ONLY_CALL.test(m.slice(Math.max(0, t.index - 40), t.index)) && /^\s*\)/.test(m.slice(t.index + t[0].length, t.index + t[0].length + 8))) continue;
      if (/^\s*\.\s*(?:length|size)\b(?!\s*[(=])/.test(m.slice(t.index + t[0].length, t.index + t[0].length + 16))) continue; // `L.length`
      if (lang === 'rb' && /(?:^|[;\n{]\s*)(?:puts|p|print)\s+$/.test(m.slice(Math.max(0, t.index - 20), t.index)) && /^\s*(?:$|[;\n}])/.test(m.slice(t.index + t[0].length, t.index + t[0].length + 4))) continue;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const name of watch) if ((counts.get(name) ?? 0) > (sites.get(name) ?? 0) + 1) changed.add(name);
  }
  // Perl's `$_`, `@_` and a loop's variable are other names of what they run over (`$_ = ... for
  // @L`, `for my $x (@L) { $x = ... }`, `map { s/a/b/ } $p`, `sub f { $_[0] = ... }`): where the code
  // changes one, or takes a reference (`\$p`), no name is bound (T-1993).
  if (lang === 'pl' && perlAliasWrite(m)) return Object.assign(new Map(), { modules: new Map(), assigned: null });
  const closeOver = () => {
    for (let turn = 0; turn < 8 && changed.size > 0; turn++) {
      let more = false;
      for (const [name, values] of rhs) {
        const names = values.map((v) => v.trim()).filter((v) => /^[$@]?[A-Za-z_][\w$]*$/.test(v));
        if (changed.has(name)) {
          for (const v of names) if (!changed.has(v)) changed.add(v), (more = true);
        } else if (names.some((v) => changed.has(v))) {
          changed.add(name);
          more = true;
        }
      }
      if (!more) break;
    }
  };
  closeOver();
  // A loop over a list written out (or a name set once to one): its name takes each item.
  // (A name bound anywhere else as well, a parameter of the same name say, is not bound.)
  const loops = inlineLoops(code, m, lang);
  const others = new Map();
  const rebound = new Set(); // names set some way other than an import (for a module name set again: T-1993)
  for (const re of INLINE_REBINDS[lang]) {
    const imports = /import/.test(re.source);
    for (const o of m.matchAll(re)) {
      work();
      for (const n of o.slice(1).join(',').matchAll(/[$@%]?[A-Za-z_][\w$]*/g)) {
        others.set(n[0], (others.get(n[0]) ?? 0) + 1);
        if (!imports) rebound.add(n[0]);
      }
    }
  }
  // A function's parameter takes each argument its direct calls give it (`def sub(p, a, b)` ... `sub('docs/x.md', ...)`).
  const params = inlineParams(code, m, lang);
  for (const [name, p] of params) add(name, p.values);
  for (const [name, n] of others) if (n > (loops.get(name)?.length ?? 0) + (params.get(name)?.sites ?? 0)) unbound.add(name);
  const [argvWord] = ARGV_WORD[lang];
  for (const [name, iters] of loops) {
    const items = (text) => {
      const lm = maskStrings(text, lang);
      return lm !== null && (text[0] === '[' || text[0] === '(') && closingOf(lm, 0) === text.length - 1 ? callArgs(text, lm, 1).filter((x, i, all) => x !== '' || i < all.length - 1) : null;
    };
    for (const { iter, k, n } of iters) {
      work();
      if (k === null && argvWord.test(iter)) {
        add(name, [iter]); // `for f in sys.argv[1:]`: each word after the code
        continue;
      }
      const listed = /^[$@]?[A-Za-z_][\w$]*$/.test(iter) && rhs.get(iter)?.length === 1 && !unbound.has(iter) && !changed.has(iter) ? rhs.get(iter)[0] : iter;
      let got = items(listed);
      if (got !== null && k !== null) {
        const parts = got.map((item) => items(item));
        got = parts.every((p) => p !== null && p.length === n) ? parts.map((p) => p[k]) : null;
      }
      if (got === null) {
        unbound.add(name);
        break;
      }
      add(name, got);
    }
  }
  closeOver();
  const binds = new Map();
  const modules = new Map(); // a list changed in place is still the module it was set to (`m = os; m.remove(...)`)
  for (const [name, values] of rhs) {
    if (unbound.has(name) || values.length > 64) continue;
    modules.set(name, values);
    if (!changed.has(name)) binds.set(name, values);
  }
  binds.modules = modules;
  binds.assigned = new Set([...sites.keys(), ...unpacked, ...rebound, ...loops.keys(), ...params.keys()]);
  return binds;
}

/** Calls that only read what they are handed (a list used there is not a use that may change it). */
const READ_ONLY_CALL = /(?:(?<![\w.$])(?:print|len|str|repr|sorted|puts|p|say|count|scalar|json\s*\.\s*dumps|console\s*\.\s*(?:log|error|info)|JSON\s*\.\s*stringify|String))\s*\(\s*$/;
/** A value that is a list, a tuple, a dict or an object: one that a call can change in place. */
const LISTISH = /^\s*(?:[[({]|(?:list|tuple|set|dict|bytearray|deque|Array(?:\s*\.\s*(?:from|of))?|new\s+(?:Array|Set|Map)|array)\s*\()/;
/** Every name as the code writes it (Perl: `$L[`, `$#L` are @L). */
const NAME_TOKENS = {
  js: /(?<![\w$.])[A-Za-z_$][\w$]*/g,
  py: /(?<![\w.])[A-Za-z_]\w*/g,
  rb: /(?<![\w.:@$])[A-Za-z_]\w*/g,
  pl: /[$@%]#?[A-Za-z_]\w*(?:\s*\[)?/g,
  php: /\$[A-Za-z_]\w*/g,
  lua: /(?<![\w.:])[A-Za-z_]\w*/g,
};
/** Does Perl code change `$_`, `@_`'s items or a loop's variable, or take a reference to a name (T-1993)? */
function perlAliasWrite(m) {
  const op = String.raw`\s*(?:\*\*|\/\/|\|\||&&|<<|>>|[.x+\-*\/|&^%])?=(?![=~>])|\s*=~\s*(?:s|tr|y)\b`;
  if (new RegExp(String.raw`\$_(?:\s*\[[^\]]{0,200}\])?(?:${op})|\blocal\s+\$_\b|\$\$\w+(?:${op})|\$\{\s*\$\w+\s*\}(?:${op})|\\\s*[$@%]\w|\b(?:chomp|chop|lc|uc)\s*(?:;|\)|$)|\b(?:substr|vec|pos)\s*\(\s*\$_\b`).test(m)) return true;
  // `s/a/b/`, `tr/a/b/`, `y/a/b/` that is not bound to a name by `=~` acts on `$_`.
  for (const x of m.matchAll(/(?<![\w$@%&>-])(?:s|tr|y)\s*[{\/|#!,(]/g)) {
    if (!/[=!]~\s*$/.test(m.slice(Math.max(0, x.index - 40), x.index))) return true;
  }
  const vars = new Set();
  for (const f of m.matchAll(/\bfor(?:each)?\s+(?:my\s+|our\s+|state\s+)?\$(\w{1,200})\s*\(/g)) {
    vars.add(f[1]);
    if (vars.size > 256) return true; // more than the guard looks at: as if changed
  }
  return vars.size > 0 && new RegExp(String.raw`\$(?:${[...vars].join('|')})\b(?:${op})`).test(m);
}

/**
 * Python's and JavaScript's named functions called only directly (`def f(p):` ... `f('x')`,
 * `const f = (p) => ...` ... `f('x')`): parameter → `{ values, sites }`, the argument texts its
 * calls (and its default) give it, and the number of functions it is a parameter of. A function
 * named anywhere but in its calls (handed on, a decorator, a method's `.f`), or called with `*args`,
 * gives nothing, and its parameters stay unbound.
 */
function inlineParams(code, m, lang) {
  const params = new Map();
  if (lang !== 'py' && lang !== 'js') return params;
  const defs =
    lang === 'py'
      ? [...m.matchAll(/\bdef\s+([A-Za-z_]\w*)\s*\(/g)]
      : [...m.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g), ...m.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g)];
  const named = new Map();
  for (const d of defs) named.set(d[1], (named.get(d[1]) ?? 0) + 1);
  for (const d of defs) {
    work();
    const fn = d[1];
    const open = d.index + d[0].length - 1;
    const close = closingOf(m, open);
    if (close < 0 || named.get(fn) !== 1) continue;
    if (lang === 'js' && !/^\s*=>/.test(m.slice(close + 1, close + 8)) && !/\bfunction\b/.test(d[0])) continue;
    const list = callArgs(code, m, open + 1).map((p) => /^([A-Za-z_$][\w$]*)\s*(?::[^=]*)?(?:=([\s\S]*))?$/.exec(p));
    if (list.some((p) => p === null)) continue; // `*args`, `...rest`, a destructuring
    const values = list.map((p) => (p[2] !== undefined && p[2].trim() !== '' ? [p[2].trim()] : []));
    let open2 = true;
    const uses = new RegExp(`(?<![\\w$])${fn.replace(/\$/g, '\\$')}(?![\\w$])`, 'g');
    for (const u of m.matchAll(uses)) {
      if (u.index === d.index + d[0].indexOf(fn, d[0].search(/\s/))) continue; // the definition's own name
      let b = u.index;
      while (b > 0 && /\s/.test(m[b - 1])) b--;
      const after = u.index + fn.length;
      const paren = /^\s*\(/.exec(m.slice(after, after + 40));
      if (!paren || m[b - 1] === '.' || m[b - 1] === '@') {
        open2 = false;
        break;
      }
      const args = callArgs(code, m, after + paren[0].length);
      if (args.some((a) => /^\*|^\.\.\./.test(a))) {
        open2 = false;
        break;
      }
      let k = 0;
      for (const a of args) {
        const kw = lang === 'py' ? /^([A-Za-z_]\w*)\s*=(?!=)([\s\S]*)$/.exec(a) : null;
        const at = kw ? list.findIndex((p) => p[1] === kw[1]) : k++;
        if (at < 0 || at >= list.length) continue;
        values[at].push(kw ? kw[2].trim() : a);
      }
    }
    if (!open2) continue;
    list.forEach((p, k) => {
      const prev = params.get(p[1]) ?? { values: [], sites: 0 };
      params.set(p[1], { values: [...prev.values, ...values[k]], sites: prev.sites + 1 });
    });
  }
  return params;
}

/** The loops over a list: name → the texts of the lists it runs over (`for f in [...]:`, `for (const f of [...])`, `[...].forEach((f) => ...)`, `foreach my $f (...)`). */
function inlineLoops(code, m, lang) {
  const loops = new Map();
  // `k`, `n`: the name is the k-th of n unpacked from each item (`for p, a, b in [(...), ...]:`).
  const add = (name, iter, k = null, n = 0) => loops.set(name, [...(loops.get(name) ?? []), { iter: iter.trim(), k, n }]);
  // The iterable: to the loop's `:`, `)`, `]`, `if`, `{` or the end of the line, at the top level.
  // (A newline ends it only where it ends the statement: never inside JavaScript's `for (...)` or a
  // comprehension's brackets, and in Python not after a `\`; rev-2026-11-30-11, T-1993.)
  const until = (from, stops, lineEnds = true) => {
    let depth = 0;
    // (At most 4096 characters: a longer list is cut there, so it cannot be read and its name stays unbound.)
    for (let j = from; j < m.length; j++) {
      if (j - from >= 4096) return j;
      const ch = m[j];
      if ('([{'.includes(ch) && !(depth === 0 && stops.includes(ch))) depth++;
      else if (')]}'.includes(ch)) {
        if (depth === 0) return j;
        depth--;
      } else if (depth === 0 && (stops.includes(ch) || (ch === '\n' && lineEnds && statementEnds(m, j, lang)) || (/\s/.test(ch) && !/\s/.test(m[j - 1] ?? '') && testAt(/\s+if\b/y, m, j)))) return j;
    }
    return m.length;
  };
  if (lang === 'py') {
    let level = 0;
    let seen = 0;
    for (const f of m.matchAll(/\bfor\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s+in\s+/g)) {
      for (; seen < f.index; seen++) {
        if ('([{'.includes(m[seen])) level++;
        else if (')]}'.includes(m[seen]) && level > 0) level--;
      }
      const names = f[1].split(',').map((x) => x.trim());
      const iter = code.slice(f.index + f[0].length, until(f.index + f[0].length, ':', level === 0));
      names.forEach((x, k) => add(x, iter, names.length > 1 ? k : null, names.length));
    }
  }
  if (lang === 'js') {
    for (const f of m.matchAll(/\bfor\s*\(\s*(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s+of\s+/g)) add(f[1], code.slice(f.index + f[0].length, until(f.index + f[0].length, '', false)));
    for (const f of m.matchAll(/(?<![\w$])([A-Za-z_$][\w$]{0,200}|\])\s*\.\s*(?:forEach|map)\s*\(\s*(?:\(\s*([A-Za-z_$][\w$]{0,200})\s*\)|([A-Za-z_$][\w$]{0,200}))\s*=>/g)) {
      const end = f.index + f[1].length;
      const open = f[1] === ']' ? openingOf(m, f.index) : f.index;
      if (open >= 0) add(f[2] ?? f[3], code.slice(open, end));
    }
  }
  if (lang === 'pl') {
    for (const f of m.matchAll(/\bfor(?:each)?\s+(?:my\s+|our\s+)?(\$\w+)\s*\(/g)) {
      const open = f.index + f[0].length - 1;
      const close = closingOf(m, open);
      if (close > 0) add(f[1], code.slice(open, close + 1));
    }
  }
  return loops;
}

/** Split at the top level on the given operators: `[{ text, op }]`. */
function splitTop(code, m, ops) {
  const parts = [];
  let depth = 0;
  let start = 0;
  let op = '';
  for (let j = 0; j < m.length; j++) {
    const ch = m[j];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (depth === 0) {
      const hit = ops.find(
        (o) =>
          m.startsWith(o, j) &&
          !(o === '.' && (m[j + 1] === '.' || m[j - 1] === '.' || /\d/.test(m[j + 1] ?? '') || m[j + 1] === '=')) &&
          !(o === '+' && (m[j + 1] === '+' || m[j + 1] === '=' || m[j - 1] === '+')) &&
          !(o === '/' && (m[j + 1] === '/' || m[j + 1] === '=')),
      );
      if (hit) {
        parts.push({ text: code.slice(start, j), op });
        op = hit;
        start = j + hit.length;
        j += hit.length - 1;
      }
    }
  }
  parts.push({ text: code.slice(start), op });
  return parts;
}

const ABSOLUTE = /^(?:[a-zA-Z]:[\\/]?|[\\/])/;
function joinPaths(values, restart) {
  let out = '';
  for (const v of values) {
    if (out === '' || (restart && ABSOLUTE.test(v))) out = v;
    else if (v !== '') out = `${out.replace(/[\\/]+$/, '')}/${v.replace(/^[\\/]+/, '')}`;
  }
  return out;
}

/** A lone, plain string literal's value, else null. */
function literalValue(text, lang) {
  const t = String(text ?? '').trim();
  const s = codeStrings(t, lang);
  if (s.open || s.length !== 1 || s[0].comment || s[0].at !== 0 || s[0].end !== t.length || s[0].dynamic) return null;
  return s[0].v;
}

/**
 * The values an expression that builds a string or a path may have (a name set more than once
 * gives each; joins give every combination, at most 32), or null when the guard cannot read it.
 */
function inlineValues(text, env, depth = 0, seen = new Set()) {
  const t = String(text ?? '').trim();
  if (t === '' || depth > 8) return null;
  work();
  const { lang } = env;
  const lit = literalValue(t, lang);
  if (lit !== null) return [lit];
  const tpl = templateValues(t, env, depth, seen);
  if (tpl !== undefined) return tpl;
  const m = maskStrings(t, lang);
  if (m === null) return null;
  const all = (texts) => {
    const out = [];
    for (const x of texts) {
      const v = inlineValues(x, env, depth + 1, seen);
      if (v === null) return null;
      out.push(v);
    }
    return out;
  };
  const product = (lists, join) => {
    let out = [''];
    for (const [k, list] of lists.entries()) {
      out = out.flatMap((a) => list.map((b) => (k === 0 ? b : join(a, b, k))));
      if (out.length > 32) return null;
    }
    return out;
  };
  if (t[0] === '(' && closingOf(m, 0) === t.length - 1) return inlineValues(t.slice(1, -1), env, depth + 1, seen);
  const parts = splitTop(t, m, CONCAT_OPS[lang]);
  if (parts.length > 1) {
    const lists = all(parts.map((p) => p.text));
    return lists && product(lists, (a, b, k) => (parts[k].op === '/' ? joinPaths([a, b], true) : a + b));
  }
  if (/^[$@]?[A-Za-z_][\w$]*$/.test(t)) {
    const texts = env.binds.get(t);
    if (texts === undefined || texts.length === 0 || seen.has(t)) return null;
    const inner = new Set([...seen, t]);
    const out = [];
    for (const x of texts) {
      if (x.trim() === t) continue; // `sub(p, ...)` handing on the caller's own p: nothing new
      const v = inlineValues(x, env, depth + 1, inner);
      if (v === null) return null;
      out.push(...v);
    }
    return out.length === 0 || out.length > 32 ? null : [...new Set(out)];
  }
  // `require('os').tmpdir()` is `os.tmpdir()`, `__import__('os').getcwd()` is `os.getcwd()`.
  const plain = t.replace(MODULE_LOAD, '$1');
  if (CWD_WORD.test(plain)) return ['.'];
  if (TMP_WORD.test(plain)) return S.tmp ? [S.tmp] : null;
  if (HOME_WORD.test(plain)) return S.home ? [S.home] : null;
  const e = ENV_WORD.exec(plain);
  if (e) {
    const v = e.slice(1).find(Boolean).toUpperCase();
    const value = /^(TEMP|TMP|TMPDIR)$/.test(v) ? S.tmp : /^(HOME|USERPROFILE)$/.test(v) ? S.home : v === 'CLAUDE_PROJECT_DIR' ? S.repo : '';
    return value ? [value] : null;
  }
  // `x.resolve()`, `x.toString()`, `x.to_s`: a method that keeps the path.
  const tail = /\.\s*([A-Za-z_]\w*)\s*(\(\s*\))?$/.exec(m);
  if (tail && KEEP_METHODS.test(tail[1]) && (tail[2] || lang === 'rb')) {
    const v = inlineValues(t.slice(0, tail.index), env, depth + 1, seen);
    if (v !== null) return v;
  }
  const open = t.endsWith(')') ? openingOf(m, t.length - 1) : -1;
  if (open <= 0) return null;
  const fn = t.slice(0, open).trim().replace(MODULE_LOAD, '$1');
  const args = callArgs(t, m, open + 1).filter((a) => !(lang === 'py' && /^\w+\s*=(?!=)/.test(a)) && !(lang === 'js' && /^\{/.test(a)));
  const joinpath = /^([\s\S]+)\.\s*joinpath$/.exec(fn);
  const how = joinpath ? 'restart' : JOINERS.find(([re]) => re.test(fn))?.[1];
  if (how === undefined) return null;
  const lists = all([...(joinpath ? [joinpath[1]] : []), ...args]);
  if (lists === null) return null;
  if (lists.length === 0) return how === 'restart' ? ['.'] : null;
  const home = (v) => v.replace(/^~(?=[\\/]|$)/, S.home || '~');
  if (how === 'keep' || how === 'home') return lists.length === 1 ? (how === 'home' ? lists[0].map(home) : lists[0]) : null;
  const combos = product(lists.map((l) => l.map((v) => [v])), (a, b) => [...a, ...b]);
  if (combos === null) return null;
  if (how === 'expand') return combos.map((vs) => (vs[0].startsWith('~') ? home(vs[0]) : joinPaths(vs.length > 1 ? [vs[1], vs[0]] : vs, true)));
  return combos.map((vs) => joinPaths(vs, how === 'restart'));
}

/**
 * A JavaScript template or a Python f-string made of text and names the guard can read
 * (`${d}/x.json`, f'{d}/x.txt'): each value it may have; null when a part cannot be read;
 * undefined when the text is no such string (review note on #993).
 */
function templateValues(t, env, depth, seen) {
  const { lang } = env;
  if (lang !== 'js' && lang !== 'py') return undefined;
  const s = codeStrings(t, lang);
  if (s.open || s.length !== 1 || s[0].comment || s[0].at !== 0 || s[0].end !== t.length || !s[0].interp) return undefined;
  if (s[0].coded) return null;
  const body = s[0].v;
  const lists = [];
  let text = '';
  for (let i = 0; i < body.length; i++) {
    if (lang === 'py' && (body.startsWith('{{', i) || body.startsWith('}}', i))) {
      text += body[i];
      i++;
      continue;
    }
    const opens = lang === 'js' ? body.startsWith('${', i) : body[i] === '{';
    if (!opens) {
      text += body[i];
      continue;
    }
    let k = i + (lang === 'js' ? 2 : 1);
    let level = 1;
    for (; k < body.length && level > 0; k++) {
      if (body[k] === '{') level++;
      else if (body[k] === '}') level--;
    }
    if (level > 0) return null;
    const expr = body.slice(i + (lang === 'js' ? 2 : 1), k - 1);
    if (lang === 'py' && /[!:=]/.test(expr.replace(/(['"]).*?\1/g, ''))) return null; // a format or a conversion
    const v = inlineValues(expr, env, depth + 1, seen);
    if (v === null) return null;
    lists.push([text], v);
    text = '';
    i = k - 1;
  }
  lists.push([text]);
  let out = [''];
  for (const list of lists) {
    out = out.flatMap((a) => list.map((b) => a + b));
    if (out.length > 32) return null;
  }
  return out;
}

/** One value, or null when there is none the guard can read or more than one. */
function inlineValue(text, env) {
  const v = inlineValues(text, env);
  return v !== null && v.length === 1 ? v[0] : null;
}

/** The texts a name stands for (`f = sys.argv[1]` is the first word), through names set plainly. */
function resolveNames(text, env, seen = new Set()) {
  const t = String(text ?? '').trim();
  if (seen.has(t) || seen.size > 8 || !/^[$@]?[A-Za-z_][\w$]*$/.test(t) || !(env.binds.get(t)?.length > 0)) return [t];
  work();
  const inner = new Set([...seen, t]);
  const out = new Set();
  for (const x of env.binds.get(t)) {
    if (x.trim() === t) continue;
    for (const y of resolveNames(x, env, inner)) out.add(y);
    if (out.size > 64) break;
  }
  return out.size > 0 ? [...out] : [t];
}

/** The paths one argument names: `{ values, unknown, shell }`. A list (`['a', 'b']`, Perl's `('a', 'b')`) names each. */
function argPaths(arg, env) {
  const out = { values: [], unknown: false, shell: false };
  for (const t of resolveNames(arg, env).slice(0, 32)) {
    if (FD_WORD.test(t)) continue;
    const [re, offset] = ARGV_WORD[env.lang];
    const a = re.exec(t);
    if (a) {
      // Shell words: a loop or a command's output may fill them (judgeFilled).
      const words = env.trailing.filter((x) => x !== '--');
      out.shell = true;
      // node and perl take their own options after the code too (`node -e ... --no-warnings x`), and
      // code that shifts argv moves the words: then an index names any of them (rev-2026-11-30-04).
      const unsure = (env.lang !== 'py' && env.trailing.some((x) => x.startsWith('-'))) || env.argvMoves;
      if (a[1] === undefined || unsure) out.values.push(...words.filter((x) => !x.startsWith('-')));
      else {
        const k = Number(a[1]) - offset;
        out.values.push(...[words[k], env.trailing[0] === '--' ? words[k + 1] : undefined].filter((x) => x !== undefined));
      }
      continue;
    }
    const m = maskStrings(t, env.lang);
    if (m !== null && (t[0] === '[' || (t[0] === '(' && env.lang === 'pl')) && closingOf(m, 0) === t.length - 1) {
      for (const item of callArgs(t, m, 1).filter(Boolean)) {
        const r = argPaths(item, env);
        out.values.push(...r.values);
        out.unknown ||= r.unknown;
        out.shell ||= r.shell;
      }
      continue;
    }
    const vs = inlineValues(t, env);
    // `$()`: a command's output the shell put in the code.
    if (vs === null || vs.some((v) => v.includes('$()'))) {
      out.unknown = true;
      continue;
    }
    // A program does not expand `~` or `%X%` in a path: it is a name in the folder. (`$X` is left to
    // checkShellTarget: in double quotes the shell has put the variable's value in.)
    out.values.push(...vs.map((v) => (/^[~%]/.test(v) ? `./${v}` : v)));
  }
  return out;
}

/** Does an open mode write? A string as the language reads it, an options object, os flags; a name the guard cannot read does. */
function modeWrites(arg, env) {
  const t = String(arg ?? '').trim();
  if (t === '') return false;
  const lit = literalValue(t, env.lang);
  if (lit !== null) {
    const mode = lit.split(':')[0].trim();
    if (/^[<>+&=]{1,4}$/.test(mode)) return /[>+]/.test(mode); // Perl's `>`, `>>`, `+<`
    return /^[rwaxbtcesU+]{1,5}$/.test(mode) && /[waxc+]/.test(mode);
  }
  if (/\bO_(WRONLY|RDWR|CREAT|APPEND|TRUNC|EXCL)\b|File::(WRONLY|RDWR|CREAT|APPEND|TRUNC)/.test(t)) return true;
  if (/\bO_RDONLY\b|File::RDONLY/.test(t)) return false;
  if (/^\{/.test(t)) return /\b(write|append|create|createNew|truncate|flags?)\s*:/.test(t) && !/\bflags?\s*:\s*['"]r['"]/.test(t);
  if (/=>|\bfunction\b|\blambda\b/.test(t)) return false;
  return true;
}

/** Inline code as written, and as each spelling the shell gives it (a loop's or an assignment's value put in, T-1980). */
function judgeCode(name, code, trailing, ctx, c) {
  // Whether the shell put anything in the code (a `$x` outside single quotes, an unquoted heredoc).
  const expanded = c?.expands?.has(String(code ?? '')) ?? false;
  const { forms, feeds } = c !== null && expanded ? expandWord(String(code), c, ctx) : { forms: [], feeds: [] };
  // Where the line gives every `$x` in the code its values, the spellings are judged for them.
  judgeInline(name, code, trailing, ctx, 0, c, forms.length > 0 && feeds.length === 0, expanded);
  for (const form of forms) {
    try {
      judgeInline(name, form, trailing, ctx, 0, c, false, expanded);
    } catch (error) {
      if (error instanceof Deny) deny(`${error.message}; the shell puts its values in the code`);
      throw error;
    }
  }
}

/** Python modules that run a string as code (review rev-2026-11-30-05, T-1993). */
const PY_STRING_RUNNERS = /^(?:timeit|cProfile|profile|pdb|bdb|runpy|doctest|code|codeop|trace|idlelib|IPython)$/;
/**
 * Python code that loads a module running strings as code: timeit's `timeit.timeit(...)`,
 * `timeit.repeat(...)` and `timeit.Timer(...)` with written-out strings have them judged as inline
 * code (`timeit.default_timer` is a clock); runpy's `run_path`/`run_module` run a file or a module
 * by its name, as `python <file>` does; any other use of these modules, or one loaded by a string, is refused.
 */
function pyStringRunners(name, text, m, strs, trailing, ctx, depth, c) {
  const loaded = new Set();
  for (const x of m.matchAll(/\bimport\s+([\w., \t]{1,300})/g)) {
    if (/\bfrom\s+[\w.]+\s+$/.test(m.slice(Math.max(0, x.index - 200), x.index))) continue;
    for (const n of x[1].split(',')) {
      const mod = n.trim().split(/[.\s]/)[0];
      if (PY_STRING_RUNNERS.test(mod) && /\sas\s/.test(n)) deny(`runs ${name} code that loads ${mod} under another name, and ${mod} runs strings as code the guard does not read (T-1993)`);
      loaded.add(mod);
    }
  }
  for (const x of m.matchAll(/\bfrom\s+([\w.]+)\s+import\s+([\w, \t]{0,300})/g)) {
    const mod = x[1].split('.')[0];
    if (mod === 'timeit' && /^\s*default_timer(?:\s+as\s+\w+)?\s*$/.test(x[2])) continue; // a clock
    if (PY_STRING_RUNNERS.test(mod)) deny(`runs ${name} code that takes a name from ${mod}, which runs strings as code the guard does not read; call it as ${mod}.<name>(...) with the code written out (T-1993)`);
  }
  const byString = strs.find((s) => !s.comment && PY_STRING_RUNNERS.test(s.v));
  if (byString && /\b(?:__import__|import_module|modules)\b/.test(m)) deny(`runs ${name} code that loads ${byString.v} by a string, which runs strings as code the guard does not read (T-1993)`);
  for (const mod of loaded) {
    if (!PY_STRING_RUNNERS.test(mod)) continue;
    const uses = [...m.matchAll(new RegExp(`(?<![\\w.])${mod}\\b`, 'g'))].filter((u) => !/\bimport[ \t]+[\w., \t]*$/.test(m.slice(Math.max(0, u.index - 300), u.index)));
    for (const u of uses) {
      work();
      const after = m.slice(u.index + mod.length, u.index + mod.length + 40);
      if (mod === 'timeit' && /^\s*\.\s*default_timer\b/.test(after)) continue;
      if (mod === 'runpy' && /^\s*\.\s*run_(?:path|module)\s*\(/.test(after)) continue;
      // `cProfile.run('<code>', '<stats file>')`: the code is judged, the file written as `> p` would be.
      const prof = /^(?:cProfile|profile)$/.test(mod) ? /^\s*\.\s*(run|runctx|Profile)\s*\(/.exec(after) : null;
      if (prof && prof[1] === 'Profile') {
        if (/\.\s*run(?:ctx)?\s*\(/.test(m.replace(/\b(?:cProfile|profile)\s*\.\s*run(?:ctx)?\s*\(/g, ''))) deny(`runs ${name} code that runs a string through a profiler object (.run), which the guard does not read (T-1993)`);
        continue;
      }
      if (prof) {
        const args = callArgs(text, m, u.index + mod.length + prof[0].length, true, false, false, 'py', 16384);
        const kw = (k) => args.map((a) => new RegExp(`^${k}\\s*=(?!=)([\\s\\S]*)$`).exec(a)?.[1]).find((x) => x !== undefined);
        const positional = args.filter((a) => !/^\w+\s*=(?!=)/.test(a));
        const stmt = literalValue(kw('statement') ?? kw('cmd') ?? positional[0] ?? '', 'py');
        if (stmt === null) deny(`runs ${name} code that hands ${mod} code the guard cannot read (${String(positional[0] ?? '').slice(0, 80)}) (T-1993)`);
        judgeInline(name, stmt, trailing, ctx, depth + 1, c);
        const file = kw('filename') ?? positional[prof[1] === 'run' ? 1 : 3];
        if (file !== undefined && file.trim() !== 'None') {
          const path = literalValue(file, 'py');
          if (path === null) deny(`runs ${name} code that writes ${mod}'s statistics to a path the guard cannot read (${file.slice(0, 80)}) (T-1993)`);
          try {
            checkShellTarget(path, ctx, 'write');
          } catch (error) {
            if (error instanceof Deny) deny(`${error.message}; ${name}'s inline code writes ${path} through ${mod}.${prof[1]} (T-1993)`);
            throw error;
          }
        }
        continue;
      }
      const call = mod === 'timeit' ? /^\s*\.\s*(?:timeit|repeat|Timer)\s*\(/.exec(after) : null;
      if (call === null) deny(`runs ${name} code that uses ${mod} (${(mod + after).split('(')[0].replace(/\s+/g, '')}), which runs strings as code the guard does not read (T-1993)`);
      for (const a of callArgs(text, m, u.index + mod.length + call[0].length, true, false, false, 'py', 16384)) {
        const kw = /^(\w+)\s*=(?!=)([\s\S]*)$/.exec(a);
        if (kw && /^(?:number|repeat|globals|timer)$/.test(kw[1])) continue;
        const value = literalValue(kw ? kw[2] : a, 'py');
        if (value === null) deny(`runs ${name} code that hands timeit code the guard cannot read (${a.slice(0, 80)}) (T-1993)`);
        judgeInline(name, value, trailing, ctx, depth + 1, c);
      }
    }
  }
}

function judgeInline(name, code, trailing, ctx, depth = 0, c = null, filled = false, expanded = false) {
  const lang = INLINE_LANGS[name];
  // Python reads its names NFKC-normalised: `ｅｘｅｃ(...)` is exec, `os.ｒｅｍｏｖｅ` os.remove (review of #1011, N2).
  const raw = String(code ?? '');
  const text = lang === 'py' && /[^\x00-\x7f]/.test(raw) ? raw.normalize('NFKC') : raw;
  if (lang === undefined || text.trim() === '') return;
  if (depth > 3) deny(`runs ${name} code that runs code inside code deeper than the guard reads (T-1984)`);
  work();
  // Past the size the guard reads a program in, code with a file or command call in it is refused (rev-2026-11-30-01).
  if (text.length > INLINE_MAX_BYTES) {
    if (unreadRisk(lang, text)) deny(`runs ${name} code longer than the guard reads (${INLINE_MAX_BYTES / 1024} KB) that may change a file or run a command: write it to a script in the scratchpad and run that (T-1984)`);
    return;
  }
  const strs = codeStrings(text, lang);
  const m = maskStrings(text, lang, strs);
  if (m === null) {
    // A quote left open: the guard cannot tell the code from its text, so any file or command call in it counts.
    if (unreadRisk(lang, text)) deny(`runs ${name} code the guard cannot read (a quote left open) that may change a file or run a command (T-1984)`);
    return;
  }
  // Code the shell fills in: a command's output (`$()`), the whole code from a variable, or (JavaScript
  // and Python, which have no `$` names of their own here) a `$x` outside the code's strings.
  const bare = maskStrings(text, lang, strs.map((s) => ({ ...s, interp: false })));
  if (expanded && (bare.includes('$()') || (!filled && (/^\s*\$\{?\w+\}?\s*$/.test(text) || ((lang === 'js' || lang === 'py') && /\$[({A-Za-z_]/.test(bare)))))) {
    deny(`runs ${name} code that the shell fills in from a variable or a command's output, which the guard cannot read (T-1984)`);
  }
  // A module reached by a name the guard cannot read (`__import__('o' + 's')`, `require(x)`,
  // `sys.modules[...]`, `include FileUtils`, Perl's `system { ... } LIST`): refused where the code
  // has a file or command call in it (rev-2026-11-30-05).
  // The system's own functions, called directly (`ctypes.windll.kernel32.DeleteFileW`): the guard reads none of them.
  const native = INLINE_NATIVE[lang]?.exec(m);
  if (native) deny(`runs ${name} code that calls the system's functions directly (${native[0]}), which the guard does not read (T-1984)`);
  const indirect = indirectModule(lang, text, m);
  // (With an attribute picked by a value, `getattr(__import__(n), k)(...)`, no call's name need be written.)
  const picked = lang === 'py' && /\b(?:getattr|setattr|delattr)\s*\(\s*[^,()]+,\s*(?!['"])[^\s)]/.test(m);
  if (indirect && (picked || INLINE_ANY[lang].test(text))) deny(`runs ${name} code that reaches a module or a program by a name the guard cannot read (${indirect}) and has a file or command call in it, or picks an attribute by a value (T-1984)`);
  if (lang === 'js') {
    // A data: or blob: URL in the code is code the guard does not read (`import("data:...")`), and a
    // module imported by a name it does not read may be one (review rev-2026-11-30-05, T-1993).
    // (`'data: none'` or a picture's `data:image/png;...` in code that loads nothing stays allowed: rev-2026-12-01-15.)
    const loads = /\bimport\b|\brequire\b|\bWorker\b|\bURL\b|\bvm\b|\beval\b|\bFunction\b|\bfetch\b/.test(m);
    const url = strs.find((s) => !s.comment && (/^\s*data:\s*(?:text|application)\/(?:javascript|ecmascript|x-javascript|typescript|wasm)/i.test(s.v) || (loads && /^\s*(?:data|blob):/i.test(s.v))));
    if (url) deny(`runs ${name} code with a ${url.v.trim().slice(0, 5)} URL in it, which is code the guard does not read (T-1993)`);
    if (indirect === 'import(...)') deny(`runs ${name} code that imports a module by a name the guard cannot read (import(...)), which may be a data: URL (T-1993)`);
  }
  // Python: a module loaded by a name the guard does not read may be one that runs strings (`__import__('time'+'it')`: rev-2026-12-01-12).
  // (Each name is read as the code builds it: `for m in ['scipy', 'numpy']: import_module(m)` loads those two.)
  if (lang === 'py' && /^(?:__import__|import_module)$/.test(indirect ?? '')) {
    const env0 = { lang, binds: inlineBindings(text, m, lang) };
    for (const x of m.matchAll(/\b(?:__import__|import_module)\b/g)) {
      const open = /^\s*\(/.exec(m.slice(x.index + x[0].length, x.index + x[0].length + 8));
      const arg = open ? callArgs(text, m, x.index + x[0].length + open[0].length, true, false, false, lang, 4096)[0] : undefined;
      const names = arg === undefined ? null : inlineValues(arg, env0);
      if (names === null || names.some((v) => PY_STRING_RUNNERS.test(v.split('.')[0]) || !/^[\w.]+$/.test(v))) deny(`runs ${name} code that loads a module by a name the guard cannot read (${indirect}), which may run strings as code (T-1993)`);
    }
  }
  // Python's libraries that run a string as code (timeit, cProfile, code, pdb, runpy...): T-1993.
  if (lang === 'py') pyStringRunners(name, text, m, strs, trailing, ctx, depth, c);
  // No file, command or dynamic call at all: nothing more to read.
  if (!INLINE_ANY[lang].test(text) && !new RegExp(INLINE_DYNAMIC[lang].source).test(m) && !(lang === 'js' && /\]\s*\(/.test(m))) return;
  const env = { lang, trailing, c, full: String(ctx.full ?? ''), binds: inlineBindings(text, m, lang), argvMoves: ARGV_MOVES[lang].test(m) };
  // The calls by another name, and strings run as code.
  for (const d of m.matchAll(INLINE_DYNAMIC[lang])) {
    work();
    const word = /[A-Za-z_]\w*/.exec(d[0])?.[0] ?? '';
    const after = d.index + d[0].length;
    if (INLINE_EVAL[lang].test(word) || (lang === 'js' && /Function/.test(d[0]))) {
      const open = m.indexOf('(', d.index);
      const args = m[after - 1] === '(' ? callArgs(text, m, after) : open >= 0 && open - after < 4 ? callArgs(text, m, open + 1) : callArgs(text, m, after - 1, false, true, false, lang);
      const inner = args.length === 1 ? inlineValue(args[0], env) : null;
      if (inner !== null) {
        judgeInline(name, inner, trailing, ctx, depth + 1, c);
        continue;
      }
      // A file's text run as code (`eval(fs.readFileSync('x.js', 'utf8'))`, `exec(open('x.py').read())`)
      // is that file run by its path, which is judged as before.
      if (args.length >= 1 && fromFiles(args.at(-1), lang)) continue;
    }
    if (lang === 'py' && /^(getattr|setattr|delattr)$/.test(word)) {
      const args = callArgs(text, m, after);
      const key = literalValue(args[1] ?? '', lang);
      if (key !== null && !INLINE_PY_NAMES.has(key) && !pyModuleOf(args[0], env)) continue; // getattr(args, 'x', None)
      // `getattr(obj, name).__doc__`: an attribute picked by a value, of no module, in code that loads
      // no module by a built name and has no file or command call in it.
      if (key === null && !pyModuleOf(args[0], env) && !indirect && !INLINE_ANY[lang].test(text)) continue;
    }
    if (lang === 'py' && /^(globals|locals|vars)$/.test(word)) {
      const close = closingOf(m, after - 1);
      if (close > 0 && !testAt(/\s*\[/y, m, close + 1)) continue; // vars(args), not vars(os)['remove']
    }
    if (lang === 'rb' && /^(method|instance_method)$/.test(word)) {
      const sym = /\w+/y;
      sym.lastIndex = after;
      const hit = sym.exec(m);
      if (hit && !INLINE_RB_NAMES.has(hit[0])) continue;
    }
    const shown = d[0].trim() === '`' || d[0].trim() === '%x' ? 'backticks' : d[0].trim().replace(/\s*\($/, '');
    deny(`runs ${name} code that reaches its calls by another name or runs a string as code (${shown}), which the guard cannot read; write the call out (T-1984)`);
  }
  // A string naming a file call: `fs['rmSync']`, PHP's `array_map('unlink', ...)`.
  for (const s of strs) {
    if (s.comment || s.dynamic) continue;
    const indexed = lang === 'js' && /\[\s*$/.test(m.slice(Math.max(0, s.at - 4), s.at)) && (Object.hasOwn(JS_CALLS, s.v) || Object.hasOwn(JS_FS_ONLY, s.v));
    if (indexed || (lang === 'php' && Object.hasOwn(PHP_BUILTINS, s.v))) deny(`runs ${name} code that names a file or command call as a string (${s.v}), which the guard cannot follow (T-1984)`);
  }
  // `require('fs')[name](...)`: a call picked by a value, in code that loads fs or child_process.
  if (lang === 'js' && (JS_FS.test(text) || JS_LOADS.test(text))) {
    for (const b of m.matchAll(/\]\s*\(/g)) {
      const open = openingOf(m, b.index);
      if (open >= 0 && !/^\s*\d+\s*$/.test(m.slice(open + 1, b.index))) deny(`runs ${name} code that calls a function picked by a value (${text.slice(open, b.index + 1).slice(0, 80)}), which the guard cannot follow (T-1984)`);
    }
  }
  const found = inlineCalls(text, m, env);
  if (found.length === 0) return;
  // After a chdir, the code's relative paths are in a folder the guard cannot know.
  const at = found.some((f) => f.kind === 'cd') ? { ...ctx, cwd: null, pcwd: null, alts: [] } : ctx;
  for (const f of found) {
    work();
    if (f.kind === 'cd') continue;
    if (f.kind === 'indirect') deny(`runs ${name} code that calls ${f.call} on a receiver that may be a module the guard cannot follow (a name set to one, or a module handed on as a value) (T-1984, T-1993)`);
    if (f.kind === 'ref') deny(`runs ${name} code that hands a file or command call (${f.call}) on without calling it, which the guard cannot follow (T-1984)`);
    if (f.kind === 'pipeopen') deny(`runs ${name} code that runs a command through open (${f.call}) (T-1984)`);
    if (f.kind === 'shell' || f.kind === 'run') {
      inlineRun(name, f, env, f.args.some((a) => /\b(?:cwd|chdir)\s*[:=]/.test(a)) ? { ...at, cwd: null, pcwd: null, alts: [] } : at);
      continue;
    }
    let kind = f.kind;
    let picks;
    if (kind === 'open') {
      const writes = f.required && f.args[f.which] === undefined ? true : modeWrites(f.named.mode ?? f.named.flags ?? f.named.flag ?? f.args[f.which], env);
      if (!writes) continue;
      kind = 'write';
      picks = [f.self ?? f.args[0] ?? f.named.file];
    } else if (kind === 'extract') {
      kind = 'write';
      picks = [f.named.path ?? f.named.extract_dir ?? f.args[f.which] ?? "'.'"];
    } else if (f.self !== undefined) picks = kind === 'move' || kind === 'link' ? [f.self, f.args[0]] : [f.self];
    else if (kind === 'move' || kind === 'link') picks = [f.args[0], f.args[1]];
    else if (f.which === 'first') picks = [f.args[0]];
    else if (f.which === 'dest') picks = [f.args.length > 1 ? f.args[1] : f.args[0]];
    else if (f.which === 'all') picks = f.args.filter((a) => !/^:?\w+\s*(?::(?!:)|=>)/.test(a));
    else picks = f.args.slice(f.which);
    const recursive = kind === 'rtree' || (kind === 'remove' && f.args.some((a) => /\brecursive\s*[:=]\s*(?:true|True|1)\b/.test(a)));
    for (const [k, arg] of picks.entries()) {
      if (arg === undefined) continue;
      const { values, unknown, shell } = argPaths(arg, env);
      if (unknown) {
        deny(`runs ${name} code that changes a file at a path the guard cannot read (${String(arg).slice(0, 120)} in ${f.call}): a name set by a loop, a parameter or +=, a function's result, an f-string or a glob may be anywhere, the repository too; write the path out as a string (T-1984)`);
      }
      const removes = kind === 'remove' || kind === 'rtree' || (kind === 'move' && k === 0);
      const one = (p) => (kind === 'link' ? checkLink([p], at) : removes ? removeTarget(p, recursive, at) : checkShellTarget(p, at, 'write'));
      for (const p of values) {
        try {
          if (shell) judgeFilled(p, c, at, one);
          else one(p);
        } catch (error) {
          if (error instanceof Deny) deny(`${error.message}; ${name}'s inline code ${kind === 'link' ? 'links' : removes ? 'removes' : 'writes'} ${p} through ${f.call} (T-1984)`);
          throw error;
        }
      }
    }
  }
}

/** A command the code runs: a string is a shell line; a program and its words (or a list of them) is a command. */
function inlineRun(name, f, env, at) {
  const cannot = (what) => deny(`runs ${name} code that runs a command the guard cannot read (${String(what).slice(0, 120)} in ${f.call}) (T-1984)`);
  const args = f.args.filter((a) => !(env.lang === 'py' && /^\w+\s*=(?!=)/.test(a)) && !/^\{[\s\S]*\}$/.test(a) && !/^:?\w+\s*(?::(?!:)|=>)\s/.test(a));
  const shell = f.kind === 'shell' || f.args.some((a) => /\bshell\s*[:=]\s*(?:true|True)\b/.test(a));
  const words = [];
  // A word: the program must be read (`process.execPath` is the program itself); an argument the
  // guard cannot read is a variable to the command it is put in (`git show "$x"`), and refused in a shell line.
  const [self, selfName] = SELF_PROGRAM[env.lang] ?? [/(?!)/, ''];
  const word = (x) => {
    const v = self.test(String(x).trim()) ? selfName : inlineValue(x, env);
    if (v !== null) return v;
    if (words.length === 0 || shell) cannot(x);
    return '$INLINE_VALUE';
  };
  const list = (a) => {
    const names = resolveNames(a, env);
    const t = names.length === 1 ? names[0] : '';
    const m = maskStrings(t, env.lang);
    if (m === null || !(t[0] === '[' || (t[0] === '(' && env.lang === 'pl')) || closingOf(m, 0) !== t.length - 1) return null;
    return callArgs(t, m, 1).filter(Boolean);
  };
  for (const [k, a] of args.entries()) {
    const l = list(a);
    if (l !== null) {
      for (const x of l) words.push(word(x));
      continue;
    }
    if (words.length > 0 && !shell && /^\[|^\(/.test(String(a).trim())) cannot(a);
    words.push(word(a));
    // Deno.Command('rm', { args: [...] })
    const opts = /\bargs\s*:\s*(\[[\s\S]*\])/.exec(f.args[f.args.indexOf(a) + 1] ?? '');
    if (opts && k === 0) {
      const o = list(opts[1]);
      if (!o) cannot(opts[1]);
      for (const x of o) words.push(word(x));
    }
    if (f.kind === 'shell') break;
  }
  if (words.length === 0) cannot(f.call);
  if (words.some((x) => x.includes('$()'))) cannot(words.join(' '));
  // An argument the guard cannot read, handed to a program that changes files or runs code: refused.
  const prog = baseName(words[0]);
  if (words.includes('$INLINE_VALUE') && (REMOVERS.has(prog) || Object.hasOwn(WRITERS, prog) || INTERPRETERS.has(prog) || /^(sed|ln|mklink|tar|bsdtar|unzip|7z|robocopy|rsync|dd|sort|make|gmake|bash|sh|zsh|dash|pwsh|powershell|cmd|xargs|find|env|python\d.*)$/.test(prog))) {
    cannot(words.join(' '));
  }
  if (f.fork) words.unshift('node');
  try {
    if (shell || (words.length === 1 && /\s/.test(words[0]))) checkText(words.join(' '), false, at);
    else checkSimple(words, null, at);
  } catch (error) {
    if (error instanceof Deny) deny(`${error.message}; ${name}'s inline code runs it through ${f.call} (T-1984)`);
    throw error;
  }
}

/** Python's module a receiver names: `os`, an alias (`import os as o`), `__import__('os')`. */
function pyModuleOf(recv, env) {
  return moduleOf(recv, env, PY_MODULES);
}

/** Names of the modules that change files or run programs, per language: a name set to one of them is an alias (rev-2026-11-30-05). */
/** A module named as a value, not used (`os if x else shutil`, not `os.path.join(...)` or `io.open(...)`), with the strings blanked. */
const MODULE_WORDS = {
  py: /\b(?:os|posix|nt|shutil|subprocess|pathlib|io|builtins|sys|importlib|asyncio|pty|codecs|tarfile|zipfile|sqlite3)\b(?!\s*[.(])/,
  rb: /\b(?:FileUtils|File|Dir|IO|Open3|Process|Kernel|Pathname)\b(?!\s*(?:\.|::|\())/,
  lua: /\b(?:os|io|lfs)\b(?!\s*[.(:])/,
};

/**
 * Whether the code hands a module on as a value (T-1993, review rev-2026-11-30-05): `[os][0]`,
 * `(lambda: os)()`, `globals().get('os')`, `__import__`, `File.tap { |f| ... }`, `[File][0]`,
 * `({os})[1]`. Then a file or command call's name on a receiver that is not a plain name, or on a
 * name the code sets (a block's `|f|`, a lambda's parameter), may be that module's: refused.
 */
function handsModuleOn(m, lang) {
  if (lang === 'py') {
    const noImports = m.replace(/(^|[\n;])[ \t]*(?:from[ \t]+[\w.]+[ \t]+)?import[ \t]+[^\n;]*/g, '$1');
    // (A module's name as a string reaches it only through these: `globals().get('os')`.)
    return MODULE_WORDS.py.test(noImports) || /\b(?:__import__|import_module|globals|locals|vars|getattr|modules)\b/.test(m);
  }
  if (lang === 'rb') return MODULE_WORDS.rb.test(m) || /\b(?:FileUtils|File|Dir|IO|Open3|Process|Kernel|Pathname)\s*\.\s*(?:tap|then|yield_self|itself|freeze|dup|clone|method|public_method|singleton_class)\b|\bconst_get\b|\bObject\s*::/.test(m);
  if (lang === 'lua') return MODULE_WORDS.lua.test(m) || /\brequire\b/.test(m);
  return false;
}
/** A receiver that is a plain name or a chain of them (`os`, `os.path`, `table`). */
const PLAIN_RECEIVER = /^[A-Za-z_]\w*(?:\s*(?:\.|::)\s*[A-Za-z_]\w*)*$/;

/**
 * The module a receiver names (review rev-2026-11-30-05): itself, an import's alias (`import os as o`),
 * a name set to one (`m = os`, `F = FileUtils`, `local o = os`), `__import__('os')`. `'?'` for a
 * name set to something that names a module the guard cannot follow (`m = os if x else shutil`).
 */
function moduleOf(recv, env, table, depth = 0) {
  let t = String(recv ?? '').trim().replace(/^(?:::|Object::)+/, '');
  const dyn = /^(?:__import__|importlib\s*\.\s*import_module|require)\s*\(\s*['"](?:node:)?([\w.]+)['"]\s*\)$/.exec(t);
  if (dyn) t = dyn[1];
  const alias = env.aliases?.get(t);
  if (alias === undefined && Object.hasOwn(table, t) && env.binds.assigned?.has(t)) return '?'; // `os = __import__('shutil')` (T-1993)
  t = alias ?? t;
  if (Object.hasOwn(table, t)) return t;
  const last = /\.\s*([A-Za-z_]\w*)$/.exec(t); // `shutil.os`, `os.path.os`: the module itself
  if (last && /^[A-Za-z_][\w.\s]*$/.test(t) && Object.hasOwn(table, last[1])) return last[1];
  const values = (env.binds.modules ?? env.binds).get(t);
  if (depth > 4 || !values || values.length === 0) return null;
  const mods = new Set(values.map((v) => moduleOf(v, env, table, depth + 1)));
  if (mods.size === 1 && !mods.has(null) && !mods.has('?')) return [...mods][0];
  return values.some((v) => MODULE_WORDS[env.lang]?.test(maskStrings(v, env.lang) ?? v)) ? '?' : null;
}

const NAME_JS = /(?<![\w$])([A-Za-z_$][\w$]*)(\s*\()?/g;
const NAME_PLRB = /(?<![\w$@%&])([A-Za-z_]\w*[!?]?)(\s*\(|[ \t]+(?=['"$@:[%A-Za-z0-9_])(?!(?:or|and|if|unless|while|until|for|foreach|xor|do)\b))?/g;
const NAME_OTHER = /(?<![\w$])([A-Za-z_]\w*)(\s*\()?/g;
const NO_WORDS = /\s*(?:[;)}\n]|$|\b(?:or|and|if|unless|for|foreach)\b)/y;
const FAT_COMMA = /\s*(?:=>|\})/y;
const KEY_COLON = /\s*:\s*[A-Za-z_$]/y;

/** The file and command calls in the code: `{ kind, which, args, named, call, self?, required?, fork? }`. */
function inlineCalls(code, m, env) {
  const { lang } = env;
  const out = [];
  const usesPathlib = lang === 'py' && /\bPath\b|pathlib/.test(code);
  const usesPathname = lang === 'rb' && /\bPathname\b/.test(code);
  const usesArchive = lang === 'py' && /\b(?:zipfile|tarfile|shutil)\b/.test(code);
  // (A module loaded by a name, `require(p)`, may be fs or child_process too; loading it runs a file, as `node <file>` does.)
  const jsFs = lang === 'js' && (JS_FS.test(code) || JS_LOADS.test(code));
  // Python's imports: `import os as o`, `from shutil import rmtree as r`, `from os import *`.
  const aliases = new Map();
  const bare = new Map();
  if (lang === 'py') {
    for (const a of m.matchAll(/\bimport\s+([\w.]+)\s+as\s+(\w+)/g)) aliases.set(a[2], a[1]);
    for (const f of m.matchAll(/\bfrom\s+([\w.]+)\s+import\s+(?:\(([^)]*)\)|([\w, *]+))/g)) {
      if (!Object.hasOwn(PY_MODULES, f[1])) continue;
      const table = PY_MODULES[f[1]];
      for (const item of (f[2] ?? f[3]).split(',')) {
        const [orig, alias] = item.trim().split(/\s+as\s+/);
        if (orig === '*') for (const k of Object.keys(table)) bare.set(k, table[k]);
        else if (Object.hasOwn(table, orig)) bare.set(alias ?? orig, table[orig]);
      }
    }
  }
  env.aliases = aliases;
  // A module handed on (T-1993): a call's name on a receiver that is not a plain name, or on a name
  // the code sets some way, may be that module's.
  const handsOn = (lang === 'py' || lang === 'rb' || lang === 'lua') && handsModuleOn(m, lang);
  const handedOn = (recv) => {
    const r = recv.trim();
    if (!handsOn || r === '') return false;
    if (!PLAIN_RECEIVER.test(r)) return !/^\(?\s*(?:pathlib\s*\.\s*)?(?:Pure)?(?:Posix|Windows)?Path(?:name)?\s*[(.]|^['"]/.test(r);
    const head = /^[A-Za-z_]\w*/.exec(r)[0];
    return env.binds.assigned === null || env.binds.assigned === undefined || env.binds.assigned.has(head);
  };
  const re = lang === 'pl' || lang === 'rb' ? NAME_PLRB : lang === 'js' ? NAME_JS : NAME_OTHER;
  for (const c of m.matchAll(re)) {
    const fn = c[1];
    if (!INLINE_NAMES[lang].has(fn) && !bare.has(fn)) continue;
    work();
    const paren = c[2] !== undefined && c[2].includes('(');
    const called = c[2] !== undefined;
    const after = c.index + fn.length;
    let j = c.index;
    while (j > 0 && /\s/.test(m[j - 1])) j--;
    const two = m.slice(Math.max(0, j - 2), j);
    let dotted = m[j - 1] === '.' || two === '::' || two === '->' || two === '?.';
    if (lang === 'pl') {
      // A method (`$x->unlink`), a hash key (`{unlink}`, `unlink =>`), or Perl's `.` (it joins strings): not dotted.
      // `IO::File->new($p, 'w')`, `IO::File->open(...)`: an open.
      if (two === '->' && /^(new|open)$/.test(fn) && /\bIO::File\s*$/.test(m.slice(Math.max(0, j - 40), j - 2))) {
        const a = callArgs(code, m, c.index + c[0].length, true, false, false, lang, 16384);
        if (modeWrites(a[1] ?? '', env) || /^\s*['"]\s*\+?>/.test(a[0] ?? '')) out.push({ kind: 'write', which: 'first', args: [a[0] ?? '$_unknown'], named: {}, call: 'IO::File->open' });
        continue;
      }
      if (two === '->' || testAt(FAT_COMMA, m, after)) continue;
      dotted = false;
    }
    const recv = dotted ? receiverBefore(code, m, m[j - 1] === '.' ? j - 1 : j - 2) : '';
    const call = `${recv ? `${recv.slice(0, 60)}.` : ''}${fn}`;
    let what = null;
    const extra = {};
    if (lang === 'js') {
      const key = `${recv.replace(/\s+/g, '')}.${fn}`;
      if (Object.hasOwn(JS_RECEIVER_ONLY, key)) what = JS_RECEIVER_ONLY[key];
      else if (Object.hasOwn(JS_CALLS, fn) && !/\/$/.test(recv)) what = JS_CALLS[fn];
      else if (Object.hasOwn(JS_FS_ONLY, fn) && jsFs) {
        const bound = env.binds.get(recv) ?? [];
        const regex = /\/$/.test(recv) || bound.some((x) => /^\/|^new\s+RegExp\b/.test(x.trim()));
        const children = /child_process|spawn_sync/.test(code) || JS_LOADS.test(code);
        // Where the code loads fs or a module by a name, `rm`, `cp`, `open`... count on any receiver
        // (`const { promises: P } = require('fs'); P.rm(...)`); `exec` only where child_process may be loaded, never on a regex.
        if (fn === 'exec' || fn === 'spawn' ? !regex && (!dotted || children || JS_FS_RECEIVER.test(recv)) : !(dotted && recv === '')) what = JS_FS_ONLY[fn];
      }
      if (fn === 'fork') extra.fork = true;
      // `fs.rmSync.bind(fs)`, `const { rmSync: r } = fs`: the call handed on, or under another name.
      if (what && !paren) {
        if (what !== CD && (dotted || testAt(KEY_COLON, m, after))) out.push({ kind: 'ref', call });
        continue;
      }
    } else if (lang === 'py') {
      if (dotted) {
        const mod = pyModuleOf(recv, env);
        if (mod === '?') {
          out.push({ kind: 'indirect', call });
          continue;
        }
        if (mod && Object.hasOwn(PY_MODULES[mod], fn)) what = PY_MODULES[mod][fn];
        else if (!mod && PY_MODULE_FNS.has(fn) && handedOn(recv) && !resolveNames(recv, env).some((x) => /^\(?\s*(?:pathlib\s*\.\s*)?(?:Pure)?(?:Posix|Windows)?Path\s*\(/.test(x))) {
          out.push({ kind: 'indirect', call });
          continue;
        } else if (!mod && usesPathlib && Object.hasOwn(PY_PATH_METHODS, fn)) {
          if (paren && fn === 'replace' && callArgs(code, m, c.index + c[0].length).length >= 2) continue; // str.replace(old, new)
          // `.replace`, `.rename`, `.open`, `.chmod` are other things' methods too (a string's, a
          // DataFrame's): not on what is plainly something else; on a name the guard cannot read, they count.
          const pathish = (x) => /^\(?\s*(?:pathlib\s*\.\s*)?(?:Pure)?(?:Posix|Windows)?Path\s*[(.]/.test(x) || /^[\w.]+\s*\/|\/\s*['"]/.test(x);
          const seenAs = resolveNames(recv, env);
          const unread = seenAs.length === 1 && seenAs[0] === recv.trim() && /^[A-Za-z_]\w*$/.test(recv.trim());
          if (/^(replace|rename|open|chmod)$/.test(fn) && !unread && !seenAs.some(pathish)) continue;
          what = PY_PATH_METHODS[fn];
          extra.self = recv;
        } else if (!mod && Object.hasOwn(PY_ANY_METHODS, fn) && (fn !== 'extractall' || usesArchive)) what = PY_ANY_METHODS[fn];
      } else if (bare.has(fn)) what = bare.get(fn);
      else if (Object.hasOwn(PY_BUILTINS, fn)) what = PY_BUILTINS[fn];
      if (what && !paren) {
        if (what !== CD) out.push({ kind: 'ref', call });
        continue;
      }
    } else if (lang === 'rb') {
      const mod = dotted ? moduleOf(recv, env, RB_MODULES) : null;
      if (mod === '?') {
        out.push({ kind: 'indirect', call });
        continue;
      }
      if (mod && Object.hasOwn(RB_MODULES[mod], fn)) what = RB_MODULES[mod][fn];
      else if (dotted && !mod && RB_MODULE_FNS.has(fn) && handedOn(recv)) {
        out.push({ kind: 'indirect', call });
        continue;
      } else if (dotted && usesPathname && Object.hasOwn(RB_PATH_METHODS, fn)) {
        what = RB_PATH_METHODS[fn];
        extra.self = recv;
      } else if (!dotted && Object.hasOwn(RB_BUILTINS, fn)) what = RB_BUILTINS[fn];
      // open-uri's `URI.open(x)` hands a string that is no URI to Kernel's open (review of #1011).
      else if (dotted && fn === 'open' && /^URI$/.test(recv.trim())) {
        what = ['open', 99];
        extra.pipeable = true;
      }
      // Kernel's open and IO's readers and writers run a command for a path that starts with `|` (T-2006, rev-2026-12-01-15).
      if ((fn === 'open' && (!dotted || mod === 'Kernel')) || (mod === 'IO' && /^(read|readlines|foreach|binread|write|binwrite)$/.test(fn))) extra.pipeable = true;
    } else if (lang === 'pl') {
      if (Object.hasOwn(PL_BUILTINS, fn)) what = PL_BUILTINS[fn];
      else if (Object.hasOwn(PL_COPY, fn) && /File::Copy/.test(code + env.full)) what = PL_COPY[fn];
      else if (Object.hasOwn(PL_PATH, fn) && /File::Path/.test(code + env.full)) what = PL_PATH[fn];
      else if (Object.hasOwn(PL_POSIX, fn) && /POSIX/.test(code + env.full)) what = PL_POSIX[fn];
    } else if (lang === 'php') {
      if (!dotted && Object.hasOwn(PHP_BUILTINS, fn)) what = PHP_BUILTINS[fn];
    } else if (lang === 'lua') {
      const mod = dotted ? moduleOf(recv, env, LUA_MODULES) : null;
      if (mod === '?') {
        out.push({ kind: 'indirect', call });
        continue;
      }
      if (mod && Object.hasOwn(LUA_MODULES[mod], fn)) what = LUA_MODULES[mod][fn];
      else if (dotted && !mod && handedOn(recv)) {
        out.push({ kind: 'indirect', call });
        continue;
      }
      if (what && !paren) {
        if (what !== CD) out.push({ kind: 'ref', call });
        continue;
      }
    }
    if (!what) continue;
    const [kind, which, flag] = what;
    if (!called) {
      // Perl's `unlink;`, `system;`: they act on `$_`, which the guard cannot read.
      if (kind !== 'cd' && (lang === 'pl' || lang === 'rb') && testAt(NO_WORDS, m, after)) out.push({ kind: kind === 'perlopen' ? 'write' : kind, which: 'first', args: ['$_'], named: {}, call });
      else if (kind === 'cd') out.push({ kind, call });
      continue;
    }
    const from = c.index + c[0].length;
    const args = paren ? callArgs(code, m, from, true, false, false, lang, 16384) : callArgs(code, m, from, false, true, false, lang, 16384);
    if (kind === 'perlopen') {
      const mode = literalValue(args[1] ?? '', lang);
      if (args.length >= 3 && mode !== null) {
        if (/\|/.test(mode)) out.push({ kind: 'pipeopen', call });
        else if (/[>+]/.test(mode)) out.push({ kind: 'write', which: 'first', args: [args[2]], named: {}, call });
      } else if (args.length === 2 && mode !== null) {
        if (/^\s*\||\|\s*$/.test(mode)) out.push({ kind: 'pipeopen', call });
        else if (/^\s*\+?>|^\s*\+</.test(mode)) out.push({ kind: 'write', which: 'first', args: [JSON.stringify(mode.replace(/^\s*\+?[<>]+&?\s*/, ''))], named: {}, call });
      } else if (args.length >= 2) out.push({ kind: 'write', which: 'first', args: ['$_unknown'], named: {}, call });
      continue;
    }
    if (extra.pipeable && args[0] !== undefined) {
      // (A path the guard cannot read, `%q(|rm ...)` among them, may be a command: refused.)
      const vs = inlineValues(args[0], env);
      if (vs === null || vs.some((v) => /^\s*\|/.test(String(v)))) {
        out.push({ kind: 'pipeopen', call });
        continue;
      }
    }
    if (kind === 'open' && (lang === 'rb' || lang === 'pl') && /^\s*\|/.test(literalValue(args[0] ?? '', lang) ?? '')) {
      out.push({ kind: 'pipeopen', call });
      continue;
    }
    const named = {};
    if (lang === 'py') {
      for (const a of args) {
        const kw = /^(\w+)\s*=(?!=)([\s\S]*)$/.exec(a);
        if (kw) named[kw[1]] = kw[2].trim();
      }
    }
    const positional = lang === 'py' ? args.filter((a) => !/^\w+\s*=(?!=)/.test(a)) : args;
    out.push({ kind, which, args: kind === 'run' || kind === 'shell' ? args : positional, named, call, required: flag === 'required', ...extra });
  }
  // Backticks and Perl's qx: a shell the guard cannot read (Ruby's are refused above, with eval).
  if ((lang === 'pl' && /`|\bqx\s*[^\w\s=,;]/.test(m)) || (lang === 'js' && /\bBun\s*\.\s*\$/.test(m))) out.push({ kind: 'run', args: ['$_unknown'], named: {}, call: lang === 'js' ? 'Bun.$' : 'backticks' });
  return out;
}

function checkFind(args, ctx) {
  const starts = [];
  for (const a of args) {
    if (/^[-(!]/.test(a)) break;
    starts.push(a);
  }
  if (starts.length === 0) starts.push('.');
  for (let i = 0; i < args.length; i++) {
    if (/^-(exec|execdir|ok|okdir)$/.test(args[i])) {
      let j = i + 1;
      while (j < args.length && args[j] !== ';' && args[j] !== '+') j++;
      const run = args.slice(i + 1, j);
      // A remover run on what find finds empties the trees it starts from, as -delete does (T-1951).
      if (REMOVERS.has(baseName(run[0] ?? ''))) checkRemove('rm', ['-r', ...starts], ctx);
      // `{}` is a file found under a start: `-exec sed -i ... {} +` under apps/ changes the checkout.
      // -execdir and -okdir run it in each found file's folder, which the guard cannot know (review note).
      const at = /^-(execdir|okdir)$/.test(args[i]) ? { ...ctx, cwd: null, pcwd: null, alts: [] } : ctx;
      for (const s of starts) checkSimple(run.map((x) => x.replaceAll('{}', `${s.replace(/[\\/]+$/, '')}/{}`)), null, at);
      i = j;
    } else if (args[i] === '-delete') checkRemove('rm', ['-r', ...starts], ctx);
  }
}

/**
 * A remover's operands. `c`, the command they are written in: an operand a loop or a command's
 * output fills is also judged as each spelling it takes, or as a fed remover (judgeFilled).
 */
function checkRemove(name, args, ctx, c = null) {
  const windows = ctx.ps || name !== 'rm';
  const recursive = windows
    ? args.some((a) => /^-r(e(c(u(r(s(e)?)?)?)?)?)?$/i.test(a) || /^\/{1,2}s$/i.test(a))
    : args.some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(a) || a === '--recursive');
  const targets = args.filter((a) => !a.startsWith('-') && !SWITCH.test(a));
  for (const t of targets) judgeFilled(t, c, ctx, (x) => removeTarget(x, recursive, ctx));
}

/** One spelling of a remover operand: the anchors, the closed places and, for `-r`, the tree it empties. */
function removeTarget(t, recursive, ctx) {
  checkAnchor(t, ctx); // `rmdir E:/FMIP/ops` takes the junction away; the next `mklink /J` re-points it
  checkShellTarget(t, ctx, 'remove');
  if (!recursive) return;
  if (!placedEverywhere(t, ctx)) deny(`removes a folder tree the guard cannot place (${t})`);
  for (const q of shellPlaces(t, ctx)) {
    const fixed = q.split('/');
    const wild = fixed.findIndex((seg) => /[*?[\]{}]/.test(seg));
    const tree = (wild < 0 ? fixed : fixed.slice(0, wild)).join('/');
    // A wildcard may empty the agent's own scratchpad, never a whole temp folder.
    // (<temp>/claude holds every session's scratchpad: its children may go, never the folder itself.)
    // The repository first: a checkout that itself lives under the temp folder is still the repository.
    const own = wild >= 0 && S.scratch && tree === S.temps[0];
    if (within(S.repo, tree) || (!own && (!inTemp(tree, S.shellTemps) || S.pool.includes(tree)))) deny(`removes a folder tree outside the scratchpad and temp folders (${t})`);
  }
}

// ---------------------------------------------------------------------------------------------
// The browser.

function checkUrl(value) {
  const s = String(value ?? '').trim();
  if (s === '' || /^(back|forward)$/i.test(s)) return;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(about|data|javascript|file|blob|chrome|view-source):/i.test(s) ? s : `https://${s}`);
  } catch {
    deny(`opens an address the guard cannot read (${s})`);
  }
  if (url.href === 'about:blank') return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') deny(`opens an address that is not a web page (${url.protocol})`);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const ours = OUR_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  const local = LOCAL_HOSTS.has(host) || host.endsWith('.localhost');
  if (ours || local) {
    // The agents console on its own host (D-340; the only one since T-2196).
    if (host.split('.')[0] === 'agents') deny('opens the agents console');
    let path = url.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // keep the raw path
    }
    const first = path.toLowerCase().split(/[/\\]+/).filter(Boolean).slice(0, 3);
    if (first.some((seg) => CLOSED_SEGMENTS.has(seg))) deny('opens the agents console or an admin page');
    return;
  }
  if (OWN_SITE_ONLY.has(S.agent)) deny(`browses a site other than ours (${host})`);
}

// ---------------------------------------------------------------------------------------------

function judge(input) {
  const tool = String(input.tool_name ?? '');
  const a = input.tool_input !== null && typeof input.tool_input === 'object' ? input.tool_input : {};
  const cwd = typeof input.cwd === 'string' ? normPath(input.cwd, null) : null;

  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
    return checkFilePath(a.file_path ?? a.notebook_path ?? a.path, cwd);
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = String(a.command ?? '');
    if (Buffer.byteLength(command) > BUDGET.bytes) deny(`is a command line longer than the guard reads in one call (${BUDGET.bytes / 1024} KB): split it, or write the script to the scratchpad and say what it does`);
    checkText(command, tool === 'PowerShell', { cwd, full: command, depth: 0 });
    while (LATER.length > 0) LATER.shift()();
    return undefined;
  }
  if (/__(navigate|preview_start)$/.test(tool)) return checkUrl(a.url);
  if (/__browser_batch$/.test(tool) && Array.isArray(a.actions)) {
    for (const step of a.actions) if (/(^|__)(navigate|preview_start)$/.test(String(step?.name ?? ''))) checkUrl(step?.input?.url);
  }
  return undefined;
}

function refuse(agent, why) {
  // A reason quoting a huge operand is cut (T-1981): the agent needs the rule, not 200 KB of its own text.
  const said = why.length > 1500 ? `${why.slice(0, 1500)}…` : why;
  const text = `Blocked by .claude/hooks/team-guard.mjs: as ${agent}, this call ${said}. Do not work around it: write "blocked by guard" in your report and put the action there as a proposal.\n`;
  process.exitCode = 2;
  process.stderr.write(text, () => process.exit(2));
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    // Not JSON. Closed for a team agent whose name can still be read, open for everyone else.
    const named = /"agent_type"\s*:\s*"([^"\\]*)"/.exec(raw)?.[1].trim().toLowerCase() ?? '';
    if (TEAM.has(named)) return refuse(named, 'reached the guard as input it could not parse, and it fails closed for a team agent');
    return process.exit(0);
  }
  const agent = typeof input?.agent_type === 'string' ? input.agent_type.trim().toLowerCase() : '';
  if (!TEAM.has(agent)) return process.exit(0);
  try {
    const slash = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
    S.agent = agent;
    S.tmp = slash(tmpdir());
    S.home = slash(homedir());
    // This file is <repository>/.claude/hooks/team-guard.mjs; a worktree's copy answers for the main checkout.
    // Folders are known by their real path (what the file tools are judged by) and as written.
    const real = (p) => realPath(canonPath(p, null) ?? String(p));
    S.homes = [...new Set([normPath(S.home, null), real(S.home)].filter(Boolean))];
    S.repo = real(slash(fileURLToPath(import.meta.url)).replace(/\/\.claude\/hooks\/[^/]+$/, '')).replace(/\/\.claude\/worktrees\/[^/]+$/, '');
    // Since 2026-11-21 E:/FMIP/ops and the main checkout's .claude/agent-memory are junctions into the
    // private ops repository: a path is judged by where it lands, so the roots are known there too (T-1949).
    // A root's real path is trusted for writing only when it is the root itself or its known target:
    // a junction re-pointed elsewhere (E:/, the home folder) widens nothing (T-1951). What may not be
    // written is judged wherever it lands now.
    const memoryAt = `${S.repo}/.claude/agent-memory`;
    const memory = real(memoryAt);
    S.memoryAny = within(S.repo, memory) ? '' : memory;
    S.memory = S.memoryAny === KNOWN_TARGETS.memory ? S.memoryAny : '';
    S.writeRoots = [...new Set(WRITE_ROOTS.flatMap((p) => [p, real(p)].filter((r) => r === p || r === KNOWN_TARGETS[p])))];
    S.findings = [...new Set([FINDINGS, real(FINDINGS)])];
    S.anchors = [...new Set([...WRITE_ROOTS, memoryAt, KNOWN_TARGETS['e:/fmip/ops'], KNOWN_TARGETS.memory])];
    const tmp = normPath(S.tmp, null);
    const realTmp = real(tmp);
    const scratch = typeof input.scratchpad_dir === 'string' && input.scratchpad_dir.trim() !== '' ? normPath(input.scratchpad_dir, null) : null;
    S.scratch = scratch !== null;
    // The scratchpad's and <temp>/claude's real paths count only while they stay in the temp folder
    // (a short name spelled out): a scratchpad removed and made a junction to the home folder is not one.
    const trusted = (p, r) => r === p || within(tmp, r) || within(realTmp, r);
    const both = (list) => [...new Set(list.filter(Boolean).flatMap((p) => [p, real(p)].filter((r) => trusted(p, r))))];
    S.temps = [...(scratch === null ? [] : [scratch]), ...both([scratch, `${tmp}/claude`]).filter((p) => p !== scratch)];
    S.shellTemps = both([...S.temps, tmp]);
    S.pool = both([`${tmp}/claude`]);
    SPENT.since = Date.now(); // the budget's clock starts with the judging (T-1981)
    judge(input);
  } catch (error) {
    if (error instanceof Deny) return refuse(agent, error.message);
    return refuse(agent, `made the guard fail (${error?.message ?? error}), and it fails closed for a team agent`);
  }
  return process.exit(0);
});
