import { execFile, spawn } from 'node:child_process';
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
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { insertRobot } from './testing/robot';

/**
 * Deploys and incidents in the invitation weeks (T-1998, D-459).
 *
 * `deploy/rollout.sh` runs as it ships, from a copy of the checkout's `deploy/`
 * in a temporary folder, against a stand-in `docker` first on the PATH: every
 * call is recorded, and images, their names and the containers are files the
 * stand-in reads and writes. What is proved is the script's own logic (the
 * match guard's refusal and override, the release before kept and swapped, the
 * dry run), not Docker's: `docs/09-deploy.md` records the run on a real Docker.
 *
 * `deploy/match-guard.sql` and `deploy/end-sessions.sql` run on the migrated
 * schema inside a transaction that is rolled back, so a renamed column fails
 * here rather than on a match day or in an incident.
 */
const ROOT = join(__dirname, '..', '..', '..');
const DEPLOY = join(ROOT, 'deploy');
const run = promisify(execFile);

/** docker, as far as rollout.sh asks it. `$FAKE` is the state folder. */
const STAND_IN = `#!/usr/bin/env bash
set -u
S="$FAKE"
printf '%s\\n' "$*" >> "$S/calls"
key() { printf '%s' "$1" | tr '/:' '__'; }
resolve() {
  case "$1" in
    sha256:*) grep -qx "$1" "$S/removed" 2>/dev/null || printf '%s' "$1" ;;
    *) if [ -f "$S/tag.$(key "$1")" ]; then cat "$S/tag.$(key "$1")"; fi ;;
  esac
}
names_of() {
  local n=0 f
  for f in "$S"/tag.*; do
    if [ -f "$f" ] && [ "$(cat "$f")" = "$1" ]; then n=$((n + 1)); fi
  done
  echo "$n"
}
# The containerd image store drops an image when its last name goes, even
# while a container runs it; the classic store keeps it, nameless.
lost_name() {
  if [ -n "$1" ] && [ -f "$S/containerd" ] && [ "$(names_of "$1")" = 0 ]; then echo "$1" >> "$S/removed"; fi
}
name_to() {
  local file="$S/tag.$(key "$1")" old=''
  if [ -f "$file" ]; then old="$(cat "$file")"; fi
  printf '%s' "$2" > "$file"
  lost_name "$old"
}
last() { local a; for a in "$@"; do :; done; printf '%s' "$a"; }

if [ "$1" = compose ]; then
  shift
  while [ "\${1:-}" = --profile ]; do shift 2; done
  sub="$1"; shift
  case "$sub" in
    exec)
      while [ "\${1:-}" = -T ]; do shift; done
      svc="$1"; shift
      if [ "$svc" = postgres ]; then
        printf '%s\\n' "$*" > "$S/guard.argv"
        cat > "$S/guard.sql"
        if [ -f "$S/guard.err" ]; then cat "$S/guard.err" >&2; fi
        if [ -f "$S/guard.out" ]; then cat "$S/guard.out"; fi
        exit "$(cat "$S/guard.status" 2>/dev/null || echo 0)"
      fi
      if [ "$svc" = caddy ]; then cat "deploy/$(basename "$2")"; fi
      exit 0 ;;
    ps)
      if [ "\${1:-}" = -q ]; then cat "$S/ps.$2" 2>/dev/null; else echo 'NAME   STATUS'; fi
      exit 0 ;;
    build)
      for svc in "$@"; do
        if [ -f "$S/build.$svc" ]; then name_to "fmip-$svc:latest" "$(cat "$S/build.$svc")"; fi
      done
      exit 0 ;;
    up)
      svc="$(last "$@")"
      n=$(( $(cat "$S/seq" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$S/seq"
      id="new$n$svc"
      echo "$id" >> "$S/ps.$svc"
      cp "$S/tag.$(key "fmip-$svc:latest")" "$S/container.$id"
      exit 0 ;;
    run) exit "$(cat "$S/migrate.status" 2>/dev/null || echo 0)" ;;
    *) exit 0 ;;
  esac
fi

if [ "$1" = buildx ]; then
  while [ "$#" -gt 0 ]; do if [ "$1" = -t ]; then tag="$2"; fi; shift; done
  svc="\${tag#fmip-}"; svc="\${svc%:latest}"
  if [ -f "$S/buildfail.$svc" ]; then echo "ERROR: failed to solve: $svc" >&2; exit 1; fi
  if [ -f "$S/build.$svc" ]; then name_to "$tag" "$(cat "$S/build.$svc")"; fi
  exit 0
fi

case "$1" in
  inspect)
    c="$(last "$@")"
    case "$3" in
      # wobbly.<image>: healthy at first, its newest probe failed (T-2070).
      *Health.Log*) if [ -f "$S/wobbly.$(key "$(cat "$S/container.$c")")" ]; then echo '0 0 1 '; else echo '0 '; fi ;;
      *Health*) if [ -f "$S/broken.$(key "$(cat "$S/container.$c")")" ]; then echo exited; else echo healthy; fi ;;
      *) cat "$S/container.$c" ;;
    esac ;;
  image)
    if [ "$2" = inspect ]; then
      id="$(resolve "$5")"
      if [ -z "$id" ]; then echo "Error: No such image: $5" >&2; exit 1; fi
      case "$4" in *RepoTags*) names_of "$id" ;; *) echo "$id" ;; esac
    elif [ "$2" = rm ]; then
      shift 2
      for ref in "$@"; do
        case "$ref" in
          sha256:*) echo "$ref" >> "$S/removed" ;;
          *) id="$(resolve "$ref")"; rm -f "$S/tag.$(key "$ref")"; lost_name "$id" ;;
        esac
      done
    fi ;;
  tag)
    # failtag.<name>: the next tag onto that name fails, once.
    if [ -f "$S/failtag.$(key "$3")" ]; then
      rm -f "$S/failtag.$(key "$3")"
      echo "Error response from daemon: tag failed: $3" >&2; exit 1
    fi
    id="$(resolve "$2")"
    if [ -z "$id" ]; then echo "Error response from daemon: No such image: $2" >&2; exit 1; fi
    name_to "$3" "$id" ;;
  rm)
    c="$(last "$@")"
    for f in "$S"/ps.*; do grep -vx "$c" "$f" > "$f.next" || true; mv "$f.next" "$f"; done ;;
  builder) printf 'Total reclaimed space: 0B\\n' ;;
esac
exit 0
`;

const SERVICES = ['model', 'api', 'web'] as const;
const ID = (name: string): string => `sha256:${name}`;
/** A guard line as psql prints it: kick-off|status|teams|members|fixture id. */
const LIVE = '2026-12-01 19:45 UTC|live|Arsenal v Chelsea|4|5d1f0c6e-0000-4000-8000-000000000001\n';

interface World {
  root: string;
  bin: string;
  state: string;
}

interface Outcome {
  code: number;
  out: string;
  err: string;
}

const made: string[] = [];
const keyOf = (ref: string): string => ref.replace(/[/:]/g, '_');

function name(state: string, ref: string, id: string): void {
  writeFileSync(join(state, `tag.${keyOf(ref)}`), id);
}

/** The two image stores Docker Engine has: what happens to an image whose last name moves. */
type Store = 'classic' | 'containerd';

/**
 * A checkout with `.env`, the real `deploy/` files rollout.sh reads, and the
 * stand-in's state: each service serves `<service>1` (also its :latest) and
 * keeps `<service>0` as :previous. The containerd store (Docker Engine 29's
 * default for a new install, and Docker Desktop's) drops an image when its
 * last name moves; the T-1998 rehearsal found the first version of the
 * script tagging such an image by its id after the build, which that store
 * refuses.
 */
function world(store: Store = 'classic'): World {
  const root = mkdtempSync(join(tmpdir(), 'fmip-rollout-'));
  made.push(root);
  const bin = join(root, 'bin');
  const state = join(root, 'state');
  mkdirSync(join(root, 'deploy'));
  mkdirSync(bin);
  mkdirSync(state);
  for (const file of [
    'rollout.sh',
    'env-file.sh',
    'match-guard.sql',
    'docker-compose.prod.yml',
    'Caddyfile',
    'cloudflare-ranges.caddy',
  ]) {
    copyFileSync(join(DEPLOY, file), join(root, 'deploy', file));
  }
  // T-2110: a value bash would read as a redirection, as the production .env
  // had on 2026-12-12; rollout reads .env as Compose does and is not stopped.
  writeFileSync(
    join(root, '.env'),
    'COMPOSE_FILE=deploy/docker-compose.prod.yml\nDELIVERY_EMAIL_FROM=Stadiomind <site@example.test>\n',
  );
  writeFileSync(join(bin, 'docker'), STAND_IN);
  chmodSync(join(bin, 'docker'), 0o755);
  writeFileSync(join(state, 'calls'), '');
  writeFileSync(join(state, 'removed'), '');
  if (store === 'containerd') writeFileSync(join(state, 'containerd'), '');
  for (const s of SERVICES) {
    name(state, `fmip-${s}:latest`, ID(`${s}1`));
    name(state, `fmip-${s}:previous`, ID(`${s}0`));
    writeFileSync(join(state, `ps.${s}`), `old${s}\n`);
    writeFileSync(join(state, `container.old${s}`), ID(`${s}1`));
  }
  return { root, bin, state };
}

function named(w: World, ref: string): string | undefined {
  const file = join(w.state, `tag.${keyOf(ref)}`);
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}
const lines = (text: string): string[] => text.split('\n').filter((l) => l !== '');
const calls = (w: World): string[] => lines(readFileSync(join(w.state, 'calls'), 'utf8'));
const removed = (w: World): string[] => lines(readFileSync(join(w.state, 'removed'), 'utf8'));
/** The image each container of a service runs. */
const serving = (w: World, service: string): string[] =>
  lines(readFileSync(join(w.state, `ps.${service}`), 'utf8')).map((c) =>
    readFileSync(join(w.state, `container.${c}`), 'utf8'),
  );
/** The calls that change something; a refusal or a dry run makes none. */
const CHANGE =
  /^(compose (--profile tools )?build|buildx build|compose run|compose up|tag |stop |rm |image rm|builder )/;
const changes = (w: World): string[] => calls(w).filter((c) => CHANGE.test(c));
const BUILD_OR_MIGRATE = /^compose (--profile tools )?build|^buildx build|^compose run/;
const indexOf = (w: World, pattern: RegExp): number => calls(w).findIndex((c) => pattern.test(c));

function guard(w: World, out: string, status = 0, err = ''): void {
  writeFileSync(join(w.state, 'guard.out'), out);
  writeFileSync(join(w.state, 'guard.status'), String(status));
  writeFileSync(join(w.state, 'guard.err'), err);
}

async function rollout(
  w: World,
  args: string[],
  extra: Record<string, string> = {},
): Promise<Outcome> {
  const env = {
    PATH: `${w.bin}${delimiter}${process.env.PATH ?? ''}`,
    FAKE: w.state,
    HOME: w.root,
    // The settle (T-2070) is real seconds; its own tests ask for it.
    SETTLE_SECONDS: '0',
    ...extra,
  };
  try {
    const { stdout, stderr } = await run('bash', [join(w.root, 'deploy', 'rollout.sh'), ...args], {
      env,
    });
    return { code: 0, out: stdout, err: stderr };
  } catch (error) {
    const failed = error as { code?: unknown; stdout?: string; stderr?: string };
    if (typeof failed.code !== 'number') throw error;
    return { code: failed.code, out: failed.stdout ?? '', err: failed.stderr ?? '' };
  }
}

/**
 * Holds rollout.sh's lock the way a second run on the server would meet it: a
 * bash that took flock on `$HOME/.fmip-rollout.lock` and waits; on a host
 * without flock (a developer's Git Bash), the script's mkdir lock instead.
 * The returned function lets it go.
 */
async function holdLock(w: World): Promise<() => Promise<void>> {
  const file = join(w.root, '.fmip-rollout.lock');
  const flock = await run('bash', ['-c', 'command -v flock']).then(
    () => true,
    () => false,
  );
  if (!flock) {
    mkdirSync(`${file}.d`);
    return () => {
      rmSync(`${file}.d`, { recursive: true, force: true });
      return Promise.resolve();
    };
  }
  const holder = spawn('bash', ['-c', 'exec 9>>"$0"; flock 9 && echo held && read -r _', file], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    holder.stdout.once('data', () => {
      resolve();
    });
    holder.once('error', reject);
    holder.once('exit', (code) => {
      reject(new Error(`the lock holder exited with ${String(code)}`));
    });
  });
  return async () => {
    const gone = new Promise((resolve) => holder.once('exit', resolve));
    holder.stdin.end('\n');
    await gone;
  };
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('deploy/rollout.sh: the match guard (T-1998)', { timeout: 120_000 }, () => {
  it('refuses while a match members predicted is on, and changes nothing', async () => {
    const w = world();
    guard(w, LIVE);
    const r = await rollout(w, []);
    expect(r.code).toBe(3);
    expect(r.out).toContain(
      '2026-12-01 19:45 UTC  live  Arsenal v Chelsea  (4 member(s) predicted)  fixture 5d1f0c6e-',
    );
    expect(r.err).toContain('refusing to roll out during a match members predicted');
    expect(r.err).toContain('(exit 3: try again after the match)');
    expect(r.err).toContain('--during-match="<why it cannot wait>"');
    expect(changes(w)).toEqual([]);
    // The query is the file, sent in a read-only session with a time limit.
    expect(readFileSync(join(w.state, 'guard.sql'), 'utf8')).toBe(
      readFileSync(join(DEPLOY, 'match-guard.sql'), 'utf8'),
    );
    const argv = readFileSync(join(w.state, 'guard.argv'), 'utf8');
    expect(argv).toContain('default_transaction_read_only=on');
    expect(argv).toContain('statement_timeout=10s');
    expect(argv).toContain('ON_ERROR_STOP=1');
  });

  it('refuses a single service and a dry run alike', async () => {
    for (const args of [['api'], ['--dry-run'], ['--dry-run', 'web']]) {
      const w = world();
      guard(w, LIVE);
      const r = await rollout(w, args);
      expect(r.code, args.join(' ')).toBe(3);
      expect(changes(w), args.join(' ')).toEqual([]);
    }
  });

  it('goes ahead with --during-match, the reason and the matches in its log', async () => {
    const w = world();
    guard(w, LIVE);
    writeFileSync(join(w.state, 'build.api'), ID('api2'));
    const r = await rollout(w, ['--during-match', '  the score feed\nis down for every match ']);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('Arsenal v Chelsea  (4 member(s) predicted)');
    expect(r.out).toMatch(
      /MATCH GUARD OVERRIDDEN by \S+: the score feed is down for every match\n/,
    );
    expect(r.out).toContain('rollout complete in ');
    expect(indexOf(w, /^compose --profile tools build/)).toBeGreaterThan(-1);
    expect(serving(w, 'api')).toEqual([ID('api2')]);
    // A record the next deploy does not overwrite (~/rollout.log is rewritten every time).
    const record = readFileSync(join(w.root, 'rollout-overrides.log'), 'utf8');
    expect(record).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ rollout model api web of \S+ by \S+: the score feed is down for every match \| 1 match\(es\): 2026-12-01 19:45 UTC Arsenal v Chelsea 5d1f0c6e-0000-4000-8000-000000000001\n$/,
    );
  });

  it('never takes a service, an option or a word for the reason (rev-2026-12-01-07)', async () => {
    for (const args of [
      ['--during-match', 'api'],
      ['--during-match', 'web', 'api'],
      ['--during-match', '--dry-run'],
      ['--during-match', '--rollback'],
      ['--during-match=api'],
      ['--during-match=--dry-run'],
      ['--during-match', 'too short'],
    ]) {
      const w = world();
      guard(w, LIVE);
      const r = await rollout(w, args);
      expect(r.code, JSON.stringify(args)).toBe(2);
      expect(r.err, JSON.stringify(args)).toContain('Nothing was run');
      expect(r.err).toContain('--during-match="the live score is frozen for every match"');
      expect(calls(w), JSON.stringify(args)).toEqual([]);
      expect(existsSync(join(w.root, 'rollout-overrides.log'))).toBe(false);
    }
  });

  it('takes --during-match=<reason> too, and records a reason it did not need', async () => {
    const w = world();
    guard(w, '');
    const r = await rollout(w, ['--during-match=closing sign-ups (incident)', 'api']);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('no match members predicted is live or kicks off within 30 minutes');
    expect(r.out).toContain(
      '--during-match was not needed; its reason, for the record: closing sign-ups (incident)',
    );
  });

  it('wants a reason that is not blank: a wrong argument, before anything runs', async () => {
    for (const args of [['--during-match'], ['--during-match', ' \t '], ['--during-match=']]) {
      const w = world();
      guard(w, LIVE);
      const r = await rollout(w, args);
      expect(r.code, JSON.stringify(args)).toBe(2);
      expect(r.err).toContain('--during-match needs');
      expect(calls(w)).toEqual([]);
    }
  });

  it('refuses when it cannot read the database, unless overridden', async () => {
    const w = world();
    guard(w, '', 2, 'psql: error: connection to server on socket failed\n');
    const r = await rollout(w, []);
    expect(r.code).toBe(3);
    expect(r.err).toContain(
      'the match guard could not read the database: psql: error: connection to server on socket failed',
    );
    expect(changes(w)).toEqual([]);

    const again = await rollout(w, ['--during-match', 'Postgres restarting; web fix only', 'web']);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain('could not read the database (psql: error: connection');
    expect(again.out).toContain('MATCH GUARD OVERRIDDEN by ');
    expect(readFileSync(join(w.root, 'rollout-overrides.log'), 'utf8')).toContain(
      'rollout web of ',
    );
  });

  it('refuses a guard that does not answer within its outer time limit', async () => {
    const w = world();
    guard(w, '', 124); // what `timeout 30` returns
    const r = await rollout(w, []);
    expect(r.code).toBe(3);
    expect(r.err).toContain('the match guard could not read the database: no answer in 30 seconds');
    expect(calls(w)[0]).toMatch(/^compose exec -T postgres /);
    expect(changes(w)).toEqual([]);
  });

  it('knows no other option', async () => {
    const w = world();
    const r = await rollout(w, ['--force']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('unknown option --force');
    expect(calls(w)).toEqual([]);
  });
});

describe('deploy/rollout.sh: the build behind the site (T-2525)', { timeout: 120_000 }, () => {
  const IMAGES = { model: 'apps/model', api: 'apps/api', web: 'apps/web', migrate: 'packages/db' };

  /** A server where deploy/fmipbuild.slice is installed and started. */
  function withSlice(w: World): World {
    writeFileSync(
      join(w.bin, 'systemctl'),
      '#!/usr/bin/env bash\n[ "$*" = "is-active --quiet fmipbuild.slice" ]\n',
    );
    chmodSync(join(w.bin, 'systemctl'), 0o755);
    return w;
  }

  it('builds one image after another in the slice, each by its own file', async () => {
    const w = withSlice(world('containerd'));
    guard(w, '');
    for (const s of SERVICES) writeFileSync(join(w.state, `build.${s}`), ID(`${s}2`));
    const r = await rollout(w, []);
    expect(r.code, r.err).toBe(0);
    expect(calls(w).filter((c) => /\bbuild\b/.test(c))).toEqual(
      Object.entries(IMAGES).map(
        ([image, folder]) =>
          `buildx build --cgroup-parent=fmipbuild.slice --load -t fmip-${image}:latest -f ${folder}/Dockerfile .`,
      ),
    );
    for (const s of SERVICES) {
      expect(serving(w, s), s).toEqual([ID(`${s}2`)]);
      expect(named(w, `fmip-${s}:previous`), s).toBe(ID(`${s}1`));
    }
    expect(indexOf(w, /-t fmip-migrate:latest/)).toBeLessThan(indexOf(w, /^compose run/));
  });

  it('only says so in a dry run', async () => {
    const w = withSlice(world());
    guard(w, '');
    const r = await rollout(w, ['--dry-run']);
    expect(r.code, r.err).toBe(0);
    expect(r.out.match(/would run: docker buildx build .*fmipbuild\.slice/g)).toHaveLength(4);
    expect(changes(w)).toEqual([]);
  });

  it('goes no further when one image cannot be built', async () => {
    const w = withSlice(world());
    guard(w, '');
    writeFileSync(join(w.state, 'buildfail.api'), '');
    const r = await rollout(w, []);
    expect(r.code).toBe(1);
    expect(changes(w).filter((c) => /^compose (run|up)|fmip-web:latest -f/.test(c))).toEqual([]);
    for (const s of SERVICES) expect(serving(w, s), s).toEqual([ID(`${s}1`)]);
  });

  it('builds as Compose would: nothing but a folder and a file is said of an image', () => {
    const compose = readFileSync(join(DEPLOY, 'docker-compose.prod.yml'), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    for (const [image, folder] of Object.entries(IMAGES)) {
      const service = compose.split(new RegExp(`^  ${image}:\\n`, 'm'))[1]?.split(/^ {2}\w/m)[0];
      const build = /^ {4}build:\n((?: {6}.*\n)+)/m.exec(service ?? '')?.[1];
      // Said beside `build:`, they would change what Compose builds and not what the script does.
      expect(service, image).not.toMatch(/^ {4}(image|platform|pull_policy):/m);
      expect(build, image).toBe(`      context: ..\n      dockerfile: ${folder}/Dockerfile\n`);
    }
  });
});

describe('deploy/rollout.sh: the release before (T-1998)', { timeout: 120_000 }, () => {
  it.each(['classic', 'containerd'] as const)(
    'keeps what was serving as :previous, pinned before the build (%s image store)',
    async (store) => {
      const w = world(store);
      guard(w, '');
      writeFileSync(join(w.state, 'build.api'), ID('api2'));
      writeFileSync(join(w.state, 'build.web'), ID('web2'));
      writeFileSync(join(w.state, 'build.model'), ID('model1')); // the model did not change
      const r = await rollout(w, []);
      expect(r.code, r.err).toBe(0);

      for (const s of SERVICES) expect(named(w, `fmip-${s}:previous`), s).toBe(ID(`${s}1`));
      for (const s of SERVICES) expect(named(w, `fmip-${s}:serving`), s).toBeUndefined();
      expect(serving(w, 'api')).toEqual([ID('api2')]);
      expect(serving(w, 'web')).toEqual([ID('web2')]);
      expect(serving(w, 'model')).toEqual([ID('model1')]);
      // One set on disk: the images the names held before, nameless now, are gone.
      expect(removed(w).sort()).toEqual([ID('api0'), ID('model0'), ID('web0')]);
      expect(r.out).toContain('api: kept api1 (serving now) as fmip-api:previous');
      // Never an image by its id: the containerd store may have dropped it.
      expect(calls(w).filter((c) => c.startsWith('tag sha256:'))).toEqual([]);

      const order = [
        /^compose exec -T postgres /,
        /^tag fmip-api:latest fmip-api:serving$/,
        /^compose --profile tools build model api web migrate$/,
        /^tag fmip-api:serving fmip-api:previous$/,
        /^image rm fmip-api:serving$/,
        /^compose run --rm --no-deps migrate$/,
        /^compose up -d --no-deps --no-recreate --scale model=2 model$/,
        /^compose up -d --no-deps --no-recreate --scale web=2 web$/,
        /^builder prune -f --filter until=24h$/,
      ].map((p) => indexOf(w, p));
      expect(
        order.every((i) => i > -1),
        JSON.stringify(calls(w)),
      ).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    },
  );

  it('says so when an image rebuilt before the run left the serving one nameless', async () => {
    const w = world('containerd');
    guard(w, '');
    // `docker compose build api` by hand, then NO_BUILD=1: the store dropped api1.
    name(w.state, 'fmip-api:latest', ID('api2'));
    writeFileSync(join(w.state, 'removed'), `${ID('api1')}\n`);
    const r = await rollout(w, [], { NO_BUILD: '1' });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(
      'WARNING: api: the image it serves, api1, has no name left (it was rebuilt before this run)',
    );
    // api0 would be two releases back: gone, so a rollback of api refuses rather than overshoot.
    expect(r.out).toContain(
      'api: no serving image pinned, so fmip-api:previous is removed: a rollback of api takes the slow way this time',
    );
    expect(named(w, 'fmip-api:previous')).toBeUndefined();
    expect(named(w, 'fmip-web:previous')).toBe(ID('web1'));
    expect(serving(w, 'api')).toEqual([ID('api2')]);

    const back = await rollout(w, ['--rollback']);
    expect(back.code).toBe(1);
    expect(back.err).toContain('no previous image: fmip-api:previous');
    expect(changes(w).filter((c) => c.startsWith('compose up'))).toHaveLength(3); // the rollout's only
  });

  it('never removes an image another name still holds', async () => {
    const w = world();
    guard(w, '');
    name(w.state, 'fmip-api:t-1368', ID('api0'));
    writeFileSync(join(w.state, 'build.api'), ID('api2'));
    const r = await rollout(w, []);
    expect(r.code, r.err).toBe(0);
    expect(named(w, 'fmip-api:previous')).toBe(ID('api1'));
    expect(removed(w)).not.toContain(ID('api0'));
  });

  it('leaves the set alone on an identical redeploy and on a roll of one unchanged service', async () => {
    const same = world();
    guard(same, '');
    for (const s of SERVICES) writeFileSync(join(same.state, `build.${s}`), ID(`${s}1`));
    const r = await rollout(same, []);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('previous set: unchanged');
    for (const s of SERVICES) expect(named(same, `fmip-${s}:previous`)).toBe(ID(`${s}0`));
    expect(removed(same)).toEqual([]);

    const one = world();
    guard(one, '');
    const r1 = await rollout(one, ['api']);
    expect(r1.code, r1.err).toBe(0);
    expect(named(one, 'fmip-api:previous')).toBe(ID('api0'));
    expect(indexOf(one, BUILD_OR_MIGRATE)).toBe(-1);
    expect(serving(one, 'api')).toEqual([ID('api1')]);
  });

  it.each(['classic', 'containerd'] as const)(
    'rolls back without a build, web first, only what changed, even during a match (%s)',
    async (store) => {
      const w = world(store);
      guard(w, LIVE);
      name(w.state, 'fmip-model:previous', ID('model1')); // the last release left the model as it was
      const r = await rollout(w, ['--rollback']);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toContain('rolling back during 1 match(es) members predicted');
      expect(r.out).toContain('model: already serves model1, its previous image; not rolled');
      // Only what it rolled is named: the model was not.
      expect(r.out).toMatch(
        /rollback complete in \d+s: web api serve the images of the release before\n/,
      );
      expect(r.out).toContain('they run with the current compose file and .env; migrations stay');

      expect(serving(w, 'web')).toEqual([ID('web0')]);
      expect(serving(w, 'api')).toEqual([ID('api0')]);
      expect(serving(w, 'model')).toEqual([ID('model1')]);
      expect(named(w, 'fmip-api:latest')).toBe(ID('api0'));
      expect(named(w, 'fmip-api:previous')).toBe(ID('api1'));
      expect(indexOf(w, BUILD_OR_MIGRATE)).toBe(-1);
      expect(indexOf(w, /^builder /)).toBe(-1); // nothing was built, so nothing to prune
      expect(calls(w).filter((c) => c.startsWith('compose up'))).toEqual([
        'compose up -d --no-deps --no-build --no-recreate --scale web=2 web',
        'compose up -d --no-deps --no-build --no-recreate --scale api=2 api',
      ]);
      expect(removed(w)).toEqual([]);

      // A second rollback returns to the release just left.
      const back = await rollout(w, ['--rollback', 'api']);
      expect(back.code, back.err).toBe(0);
      expect(serving(w, 'api')).toEqual([ID('api1')]);
      expect(named(w, 'fmip-api:previous')).toBe(ID('api0'));
      expect(named(w, 'fmip-api:leaving')).toBeUndefined();
      expect(named(w, 'fmip-api:returning')).toBeUndefined();
      expect(removed(w)).toEqual([]);
      expect(calls(w).filter((c) => c.startsWith('tag sha256:'))).toEqual([]);
    },
  );

  it('says when there is nothing to roll back', async () => {
    const w = world();
    for (const s of SERVICES) name(w.state, `fmip-${s}:previous`, ID(`${s}1`));
    const r = await rollout(w, ['--rollback']);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(
      /rollback: nothing to roll in \d+s; web api model already serve their previous images\n/,
    );
    expect(r.out).not.toContain('rollback complete');
    expect(changes(w)).toEqual([]);
  });

  it('puts the names back when a rename fails half-way through the swap', async () => {
    const w = world('containerd');
    // :latest has moved to api0; moving :previous to api1 fails.
    writeFileSync(join(w.state, `failtag.${keyOf('fmip-api:previous')}`), '');
    const r = await rollout(w, ['--rollback', 'api']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('its image names are as they were');
    expect(named(w, 'fmip-api:latest')).toBe(ID('api1'));
    expect(named(w, 'fmip-api:previous')).toBe(ID('api0'));
    expect(named(w, 'fmip-api:leaving')).toBeUndefined();
    expect(named(w, 'fmip-api:returning')).toBeUndefined();
    expect(serving(w, 'api')).toEqual([ID('api1')]);
    expect(removed(w)).toEqual([]);
    expect(indexOf(w, /^compose up/)).toBe(-1);
  });

  it('stops before the build when the serving image cannot be pinned', async () => {
    const w = world();
    guard(w, '');
    writeFileSync(join(w.state, `failtag.${keyOf('fmip-web:serving')}`), '');
    writeFileSync(join(w.state, 'build.web'), ID('web2'));
    const r = await rollout(w, []);
    expect(r.code).toBe(1);
    expect(r.err).toContain('web: could not tag fmip-web:latest as fmip-web:serving');
    expect(indexOf(w, BUILD_OR_MIGRATE)).toBe(-1);
    expect(indexOf(w, /^compose up/)).toBe(-1);
  });

  it('exits 1, never a child code, when a step fails (3 means only the guard)', async () => {
    const w = world();
    guard(w, '');
    writeFileSync(join(w.state, 'migrate.status'), '3');
    const r = await rollout(w, []);
    expect(r.code).toBe(1);
    expect(indexOf(w, /^compose up/)).toBe(-1);
  });

  it('runs one rollout or rollback at a time (rev-2026-12-01-08), exit 4; a dry run takes no lock', async () => {
    const w = world();
    guard(w, '');
    const release = await holdLock(w);
    try {
      for (const args of [[], ['--rollback'], ['api']]) {
        const r = await rollout(w, args);
        expect(r.code, JSON.stringify(args)).toBe(4);
        expect(r.err).toContain('another rollout or rollback is running');
        expect(calls(w), JSON.stringify(args)).toEqual([]);
      }
      const dry = await rollout(w, ['--dry-run', 'api']);
      expect(dry.code, dry.err).toBe(0);
    } finally {
      await release();
    }
    const after = await rollout(w, ['api']);
    expect(after.code, after.err).toBe(0);
    // The lock is let go at the end of a run, so the next one starts.
    const again = await rollout(w, ['api']);
    expect(again.code, again.err).toBe(0);
  });

  it('refuses a rollback with no previous image, changing nothing', async () => {
    const w = world();
    rmSync(join(w.state, `tag.${keyOf('fmip-web:previous')}`));
    const r = await rollout(w, ['--rollback']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('no previous image: fmip-web:previous');
    expect(r.err).toContain('docs/19-launch-runbook.md §6');
    expect(changes(w)).toEqual([]);
  });

  it('puts the names back when the image rolled back to never turns healthy', async () => {
    const w = world('containerd');
    writeFileSync(join(w.state, `broken.${keyOf(ID('api0'))}`), '');
    const r = await rollout(w, ['--rollback', 'api', 'model']);
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'the rollback of api stopped; its old container keeps serving and its image names are as they were',
    );
    expect(serving(w, 'api')).toEqual([ID('api1')]);
    expect(named(w, 'fmip-api:latest')).toBe(ID('api1'));
    expect(named(w, 'fmip-api:previous')).toBe(ID('api0'));
    expect(named(w, 'fmip-api:restoring')).toBeUndefined();
    expect(removed(w)).toEqual([]);
    expect(serving(w, 'model')).toEqual([ID('model1')]); // it stopped before the model
  });

  it('lets both serve before the old one stops, and keeps the old one when the new does not hold up (T-2070)', async () => {
    const w = world();
    guard(w, '');
    writeFileSync(join(w.state, 'build.web'), ID('web2'));
    const ok = await rollout(w, [], { SETTLE_SECONDS: '1' });
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain('both serve for 1s before the old one stops');
    expect(ok.out).toMatch(/web: old oldweb stopped after \d+s/);
    expect(serving(w, 'web')).toEqual([ID('web2')]);
    // The newest probe is read after the settle and before the old one stops.
    const probe = indexOf(w, /^inspect --format \{\{range \.State\.Health\.Log\}\}/);
    const stop = indexOf(w, /^stop -t 30 oldweb$/);
    expect(probe, JSON.stringify(calls(w))).toBeGreaterThan(-1);
    expect(stop).toBeGreaterThan(probe);

    const v = world();
    guard(v, '');
    writeFileSync(join(v.state, 'build.web'), ID('web2'));
    writeFileSync(join(v.state, `wobbly.${keyOf(ID('web2'))}`), '');
    const failed = await rollout(v, [], { SETTLE_SECONDS: '1' });
    expect(failed.code).toBe(1);
    expect(failed.err).toContain('did not hold up beside the old one');
    expect(failed.out).toContain(
      'web: rolling back — removing the new container, old one untouched',
    );
    expect(serving(v, 'web')).toEqual([ID('web1')]);
    expect(calls(v)).not.toContain('stop -t 30 oldweb');
  });

  it('takes SETTLE_SECONDS only as whole seconds from 0 to 120: a wrong argument, before anything runs (T-2071)', async () => {
    for (const bad of ['15s', '-1', '121', '1.5', 'soon', '0120']) {
      const w = world();
      const r = await rollout(w, ['--dry-run'], { SETTLE_SECONDS: bad });
      expect(r.code, bad).toBe(2);
      expect(r.err).toContain('SETTLE_SECONDS must be a whole number of seconds from 0 to 120');
      expect(calls(w), bad).toEqual([]);
    }
    const w = world();
    guard(w, '');
    const r = await rollout(w, ['--dry-run', 'web'], { SETTLE_SECONDS: '120' });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('let both serve 120s');
  });

  it('stops the old one straight after the first healthy probe with SETTLE_SECONDS=0', async () => {
    const w = world();
    guard(w, '');
    writeFileSync(join(w.state, 'build.web'), ID('web2'));
    writeFileSync(join(w.state, `wobbly.${keyOf(ID('web2'))}`), '');
    const r = await rollout(w, []);
    expect(r.code, r.err).toBe(0);
    expect(r.out).not.toContain('both serve for');
    expect(serving(w, 'web')).toEqual([ID('web2')]);
  });

  it('names only model, api and web for a rollback', async () => {
    const w = world();
    const r = await rollout(w, ['--rollback', 'caddy']);
    expect(r.code).toBe(2);
    expect(calls(w)).toEqual([]);
  });

  it('says what a dry run would do and changes nothing', async () => {
    for (const args of [['--dry-run'], ['--dry-run', '--rollback'], ['--dry-run', 'api']]) {
      const w = world();
      guard(w, '');
      writeFileSync(join(w.state, 'build.api'), ID('api2'));
      const r = await rollout(w, args);
      expect(r.code, `${args.join(' ')}: ${r.err}`).toBe(0);
      expect(r.out, args.join(' ')).toContain('(dry run: nothing is changed)');
      expect(changes(w), args.join(' ')).toEqual([]);
      for (const s of SERVICES) expect(named(w, `fmip-${s}:previous`)).toBe(ID(`${s}0`));
    }
    const w = world();
    guard(w, '');
    const r = await rollout(w, ['--dry-run']);
    expect(r.out).toContain('dry run, would run: docker compose --profile tools build');
    expect(r.out).toContain("after the build, if it changes an image, api's serving image api1");
    expect(r.out).toContain('dry run, would start one new api container next to 1 running');
    expect(r.out).toContain('dry run, would run: docker compose run --rm --no-deps migrate');
  });
});

/** A psql variable as the file uses it (`:'name'`), replaced with a literal. */
const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the SQL of a deploy and of an incident (T-1998)',
  () => {
    const GUARD = readFileSync(join(DEPLOY, 'match-guard.sql'), 'utf8');
    const END = readFileSync(join(DEPLOY, 'end-sessions.sql'), 'utf8');
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });
    afterAll(async () => {
      await client.end();
    });

    async function member(tag: string, admin = false): Promise<string> {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO user_account (username, display_name, email, email_verified_at, country_id,
                                   preferred_language, timezone, accepted_rules_at, status)
         VALUES ($1, $1, $1 || '@example.test', now(), (SELECT id FROM country ORDER BY id LIMIT 1),
                 'en', 'UTC', now(), 'active')
         RETURNING id`,
        [`ds_${RUN}_${tag}`],
      );
      const id = rows[0]!.id;
      if (admin) {
        await client.query(
          `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'deploy-safety spec')`,
          [id],
        );
      }
      return id;
    }

    it('the match guard lists the matches members predicted that are on, and only those', async () => {
      expect(GUARD.replace(/--.*$/gm, '')).not.toMatch(
        /\b(insert|update|delete|alter|create|drop|truncate|grant)\b/i,
      );
      await client.query('BEGIN');
      try {
        const { rows: source } = await client.query<{ id: string; teams: string }>(
          `SELECT f.id,
                  coalesce((SELECT t.name FROM fixture_participant p JOIN team t ON t.id = p.team_id
                             WHERE p.fixture_id = f.id AND p.side = 'home'), '?') || ' v ' ||
                  coalesce((SELECT t.name FROM fixture_participant p JOIN team t ON t.id = p.team_id
                             WHERE p.fixture_id = f.id AND p.side = 'away'), '?') AS teams
             FROM fixture f ORDER BY f.id LIMIT 1`,
        );
        expect(source, 'a seeded fixture to copy').toHaveLength(1);
        const from = source[0]!;
        const fans = [await member('f1'), await member('f2')];

        // Two robots with a pick on every one of them: a match only they
        // called is not listed, and the count beside a listed one is people's
        // (T-2354, D-610).
        const robots = [
          await insertRobot(client, `ds-${RUN}-1`),
          await insertRobot(client, `ds-${RUN}-2`),
        ];

        // [minutes from now, status, members who predicted, listed]
        const cases: Record<string, [number, string, number, boolean]> = {
          live: [-50, 'live', 2, true],
          soon: [20, 'scheduled', 1, true],
          later: [40, 'scheduled', 1, false],
          unpicked: [20, 'scheduled', 0, false],
          finished: [-60, 'finished', 1, false],
          trailing: [-120, 'scheduled', 1, true],
          stuck: [-300, 'live', 1, false],
          postponed: [25, 'postponed', 1, false],
          suspended: [-30, 'suspended', 1, true],
        };
        const ids = new Map<string, string>();
        for (const [label, [minutes, status, picks]] of Object.entries(cases)) {
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO fixture
             SELECT (jsonb_populate_record(NULL::fixture, to_jsonb(f) || jsonb_build_object(
                       'id', gen_random_uuid(), 'kickoff_at', now() + make_interval(mins => $2::int),
                       'status', $3::text, 'minute', NULL))).*
               FROM fixture f WHERE f.id = $1
             RETURNING id`,
            [from.id, minutes, status],
          );
          const id = rows[0]!.id;
          ids.set(id, label);
          await client.query(
            `INSERT INTO fixture_participant (fixture_id, team_id, side)
             SELECT $1, team_id, side FROM fixture_participant WHERE fixture_id = $2`,
            [id, from.id],
          );
          for (const fan of [...fans.slice(0, picks), ...robots]) {
            await client.query(
              `INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2)`,
              [fan, id],
            );
          }
        }

        // As rollout.sh runs it: in a read-only transaction.
        await client.query('SET LOCAL transaction_read_only = on');
        const { rows } = await client.query<unknown[]>({ text: GUARD, rowMode: 'array' });
        const seen = rows.map((r) => r.map(String)).filter((r) => ids.has(r[4]!));
        expect(seen.map((r) => ids.get(r[4]!)).sort()).toEqual(
          Object.entries(cases)
            .filter(([, c]) => c[3])
            .map(([label]) => label)
            .sort(),
        );
        const live = seen.find((r) => ids.get(r[4]!) === 'live')!;
        expect(live[0]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
        expect(live.slice(1, 4)).toEqual(['live', from.teams, '2']);
      } finally {
        await client.query('ROLLBACK');
      }
    });

    it('the match guard also runs on the schema the live release left, without the kind (T-2354)', async () => {
      // A rollout runs the guard before the migration. The table a release
      // without T-2350 has is stood in for by a temporary one of that name,
      // which the search path finds first.
      await client.query('BEGIN');
      try {
        const fan = await member('f3');
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO fixture
           SELECT (jsonb_populate_record(NULL::fixture, to_jsonb(f) || jsonb_build_object(
                     'id', gen_random_uuid(), 'kickoff_at', now() + interval '10 minutes',
                     'status', 'scheduled', 'minute', NULL))).*
             FROM fixture f ORDER BY f.id LIMIT 1
           RETURNING id`,
        );
        await client.query(`INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2)`, [
          fan,
          rows[0]!.id,
        ]);
        await client.query(
          `CREATE TEMPORARY TABLE user_account ON COMMIT DROP AS
           SELECT id, username, status FROM public.user_account`,
        );
        const answer = await client.query<unknown[]>({ text: GUARD, rowMode: 'array' });
        const line = answer.rows.map((r) => r.map(String)).find((r) => r[4] === rows[0]!.id);
        expect(line?.[3]).toBe('1');
      } finally {
        await client.query('ROLLBACK');
      }
    });

    /** The file with its three psql variables given; the lines it printed. */
    async function end(by: string, who: string, reason: string): Promise<string[]> {
      const text = END.replaceAll(":'by'", literal(by))
        .replaceAll(":'member'", literal(who))
        .replaceAll(":'reason'", literal(reason));
      expect(text).not.toMatch(/:'[a-z]+'/);
      const { rows } = await client.query<unknown[]>({ text, rowMode: 'array' });
      return rows.map((r) => String(r[0]));
    }

    async function liveSessions(user: string): Promise<number> {
      const { rows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM session
          WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
        [user],
      );
      return rows[0]!.n;
    }

    /** Two open sessions, one expired, one revoked a day ago. */
    async function sessions(user: string, tag: string): Promise<void> {
      await client.query(
        `INSERT INTO session (user_id, token_hash, created_at, last_seen_at, expires_at, revoked_at)
         VALUES ($1, $2 || '-a', now() - interval '1 hour', now(), now() + interval '14 days', NULL),
                ($1, $2 || '-b', now() - interval '2 hours', now(), now() + interval '14 days', NULL),
                ($1, $2 || '-c', now() - interval '20 days', now() - interval '19 days',
                 now() - interval '6 days', NULL),
                ($1, $2 || '-d', now() - interval '3 days', now() - interval '2 days',
                 now() + interval '11 days', now() - interval '1 day')`,
        [user, `deploy-safety-${RUN}-${tag}`],
      );
    }

    // '*' locks every suite's sessions, so a suite writing at that moment can
    // deadlock with it: that error alone is tried again, nothing else.
    const onDeadlock = { retry: { count: 2, condition: /deadlock detected/ } };
    it(
      "ends one member's open sessions or everyone's, audited; nothing without an administrator",
      onDeadlock,
      async () => {
        await client.query('BEGIN');
        try {
          const admin = await member('adm', true);
          const plain = await member('usr');
          const other = await member('oth');
          await sessions(admin, 'adm');
          await sessions(plain, 'usr');
          await sessions(other, 'oth');
          const by = `ds_${RUN}_adm`;

          // Not an administrator, or a member who does not exist: nothing.
          expect(await end(`ds_${RUN}_usr`, '*', 'test')).toEqual([
            `NOTHING CHANGED: ds_${RUN}_usr is not an active administrator; no session was ended, nothing was written.`,
          ]);
          expect(await end(by, `ds_${RUN}_nobody`, 'test')).toEqual([
            `NOTHING CHANGED: no member is named ds_${RUN}_nobody; no session was ended, nothing was written.`,
          ]);
          // A blank reason is refused by the audit table, and nothing is ended.
          // One member, not '*': locking every suite's sessions here deadlocked
          // with a suite writing its own (CI, 2026-12-23).
          await client.query('SAVEPOINT blank');
          await expect(end(by, `ds_${RUN}_usr`, '  ')).rejects.toThrow(
            /audit_log_reason_not_blank/,
          );
          await client.query('ROLLBACK TO SAVEPOINT blank');
          expect(await liveSessions(plain)).toBe(2);

          // One member.
          const [one = ''] = await end(by, `ds_${RUN}_usr`, 'stolen cookie reported');
          expect(one).toMatch(/^ENDED 2 session\(s\) of 1 member\(s\); audit_log [0-9a-f-]{36}$/);
          expect(await liveSessions(plain)).toBe(0);
          expect(await liveSessions(other)).toBe(2);
          const { rows: oneRow } = await client.query(
            `SELECT actor_id, action, target_type, target_id, reason, previous, next
             FROM audit_log WHERE id = $1`,
            [one.slice(-36)],
          );
          expect(oneRow[0]).toEqual({
            actor_id: admin,
            action: 'session.revoked',
            target_type: 'user',
            target_id: plain,
            reason: 'stolen cookie reported',
            previous: { open_sessions: 2, members: 1 },
            next: { open_sessions: 0 },
          });

          // Everyone, the administrator too (other suites' sessions as well, until the rollback).
          const [all = ''] = await end(by, '*', 'server key may be out');
          const { rows: done } = await client.query<{ sessions: number; members: number }>(
            `SELECT count(*)::int AS sessions, count(DISTINCT user_id)::int AS members
             FROM session WHERE revoked_at = now() AND user_id <> $1`,
            [plain],
          );
          expect(all).toBe(
            `ENDED ${String(done[0]!.sessions)} session(s) of ${String(done[0]!.members)} member(s); audit_log ${all.slice(-36)}`,
          );
          expect(done[0]!.sessions).toBeGreaterThanOrEqual(4);
          expect(await liveSessions(admin)).toBe(0);
          expect(await liveSessions(other)).toBe(0);
          const { rows: allRow } = await client.query<{ target: string }>(
            `SELECT target_type || '/' || target_id AS target FROM audit_log WHERE id = $1`,
            [all.slice(-36)],
          );
          expect(allRow[0]!.target).toBe('session/all');

          // What had expired was not touched; what was revoked a day ago keeps its time.
          const { rows: kept } = await client.query<{ tag: string; revoked: string | null }>(
            `SELECT right(token_hash, 1) AS tag,
                  CASE WHEN revoked_at IS NULL THEN NULL
                       WHEN revoked_at = now() THEN 'now' ELSE 'before' END AS revoked
             FROM session WHERE token_hash LIKE $1 AND token_hash ~ '-[cd]$'`,
            [`deploy-safety-${RUN}-%`],
          );
          expect(kept).toHaveLength(6);
          for (const k of kept) expect(k.revoked).toBe(k.tag === 'c' ? null : 'before');
        } finally {
          await client.query('ROLLBACK');
        }
      },
    );
  },
);
