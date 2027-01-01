#!/usr/bin/env bash
# Zero-downtime redeploy of the production stack (T-074, D-048); refused while
# a match members predicted is on, and keeping the release before for a
# rollback without a build (T-1998).
#
#     bash deploy/rollout.sh              # build, migrate, roll model → api → web
#     bash deploy/rollout.sh web          # roll one service only (no build/migrate)
#     NO_BUILD=1 bash deploy/rollout.sh   # skip the image build (already built)
#     bash deploy/rollout.sh --during-match="why it cannot wait" [service ...]
#                                         # roll out although the match guard refuses
#     bash deploy/rollout.sh --rollback   # back to the release before: no build, no
#                                         # migration; rolls web → api → model
#     bash deploy/rollout.sh --dry-run [the same arguments]
#                                         # say what it would do; change nothing
#
# Exit status, and nothing else (on_exit folds any other code into 1):
#   0  done
#   1  failed; the old containers keep serving
#   2  a wrong argument; nothing was run
#   3  refused by the match guard; nothing was changed: roll out after the match
#   4  another rollout or rollback holds the lock; nothing was changed
#
# One at a time (D-478): a rollout and a rollback take the same lock,
# $HOME/.fmip-rollout.lock (flock where the host has it), for their whole run;
# a second one exits 4 at once. A dry run takes no lock.
#
# How a service is rolled: a second container is started from the new image
# next to the running one (`--scale 2 --no-recreate`); when its healthcheck
# reports healthy, both serve side by side for SETTLE_SECONDS (T-2070, D-507),
# and the new one must still pass its newest probe at the end of it, or it is
# removed and the old one keeps serving. Only then does the old container get
# SIGTERM and 30 s to finish (the API runs its shutdown hooks; the web stops
# listening at once and finishes the requests it holds), and it is removed.
# Caddy resolves `web` through Docker's DNS every second and retries a failed
# dial against the other upstream; open SSE streams reconnect and receive a
# fresh snapshot (D-034).
#
# Why the settle (T-2070): Docker's DNS names a container from the moment it
# starts, not from when it is healthy, and Caddy cannot health-check a
# `dynamic` upstream, so a new container takes its share of the traffic while
# still cold. Stopping the old one the instant the first probe passes handed
# the whole load to a container that had just managed one page; under the
# crawler load of 2026-12-09 that swap gave 253 502s in a minute. The settle
# lets the new one warm on half the traffic and proves it holds there first. The database is migrated first, before any
# new code runs, which is why migrations must stay compatible with the version
# still serving (expand first, contract in a later release).
#
# The match guard (T-1998, the launch weeks of D-459). Before anything is built
# or rolled, deploy/match-guard.sql asks the database, in a read-only session
# through the compose postgres service, for every match at least one member has
# a prediction on that is live, kicks off within 30 minutes, or kicked off less
# than four hours ago and is not marked ended. A build holds the server's two
# vCPUs for minutes and a roll restarts the jobs and the live streams, so while
# there is one the rollout refuses and changes nothing (exit 3); a database the
# guard cannot read, or that does not answer in 30 seconds, refuses too.
# `--during-match="<reason>"` goes ahead anyway and prints the reason, who ran
# it and the matches into the rollout's log and appends them to
# $HOME/rollout-overrides.log (and the system journal, tag fmip-rollout), which
# no later run overwrites. A reason must say something: at least 10 characters,
# not an option and not a service's name, so a forgotten reason never turns
# `--during-match api` into a full rollout. `--rollback` is never refused (it
# is the urgent case); the guard still reads, and the matches it rolls under
# are printed.
#
# The guard runs before the migration, on the schema the release before left.
# It reads only fixture(id, kickoff_at, status), fixture_participant(fixture_id,
# side, team_id), team(id, name) and user_prediction(fixture_id), all there
# since the first migrations; a release that renames one of them must keep the
# query working on both schemas, or every rollout of it is refused.
#
# The release before (T-1998). Before the build, the image each rolled service
# (model, api, web) is serving is pinned by name as <project>-<service>:serving:
# the containerd image store drops an image as soon as its last name moves,
# even while a container runs it. After the build, if it changed an image, the
# pinned set becomes <project>-<service>:previous (fmip-api:previous on the
# server) and the image that held that name before is removed once nothing
# names it, so the disk keeps one previous set. An identical redeploy, and a
# roll of one service whose image did not change (an .env edit), leave the set
# as it is.
# `--rollback` swaps the names: each service whose :previous differs from what
# it serves gets that image back under :latest and is rolled, and the image it
# leaves becomes :previous, so a second --rollback returns to it. The previous
# images run with the checkout's CURRENT compose file and .env. Migrations stay
# (never a down migration), Caddy is not rolled back, and the checkout stays
# where it is.
#
# Requires: COMPOSE_FILE=deploy/docker-compose.prod.yml in .env, a .env with
# the production values (docs/09-deploy.md), and the compose stack already up
# once (`docker compose up -d`). Run from anywhere; it cd's to the checkout.

set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: bash deploy/rollout.sh [--dry-run] [--during-match="<reason>"] [service ...]
       bash deploy/rollout.sh [--dry-run] --rollback [model|api|web ...]
  (no service)              build, migrate, roll model → api → web
  service ...               roll only these (no build, no migration)
  --during-match="<why>"    roll out although a match members predicted is on; the
                            reason (10 characters at least) goes into the logs
  --rollback                the previous release's images back, no build (web → api → model)
  --dry-run                 say what would be done; change nothing
  NO_BUILD=1                skip the build (the images are built already)
  SETTLE_SECONDS=15         both containers serve this long before the old one stops
Exit: 0 done, 1 failed, 2 wrong argument, 3 refused by the match guard (try after
the match), 4 another rollout or rollback is running.
USAGE
}

# A reason a person wrote, not an argument that slipped into its place:
# `--during-match api` or `--during-match --dry-run` must never become a full
# (or a real) rollout during a match (review rev-2026-12-01-07).
reason_problem() {
  case "$1" in
    '') echo 'it is empty' ;;
    -*) echo "'$1' is an option, not a reason" ;;
    model | api | web | caddy | postgres | redis | migrate) echo "'$1' is a service, not a reason" ;;
    *)
      if [ "${#1}" -lt 10 ]; then
        echo "'$1' is shorter than 10 characters"
      fi
      ;;
  esac
}

DRY_RUN=''
ROLLBACK=''
OVERRIDE=''
REASON=''
SERVICES=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --rollback) ROLLBACK=1 ;;
    --during-match)
      if [ "$#" -lt 2 ]; then
        echo 'ERROR: --during-match needs the reason: --during-match="why it cannot wait".' >&2
        exit 2
      fi
      OVERRIDE=1
      REASON="$2"
      shift
      ;;
    --during-match=*)
      OVERRIDE=1
      REASON="${1#--during-match=}"
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    -*)
      echo "ERROR: unknown option $1." >&2
      usage >&2
      exit 2
      ;;
    *) SERVICES+=("$1") ;;
  esac
  shift
done

if [ -n "$OVERRIDE" ]; then
  # One line in the log, whatever was typed.
  REASON="$(printf '%s' "$REASON" | tr '\r\n\t' '   ' | sed 's/^ *//; s/ *$//')"
  problem="$(reason_problem "$REASON")"
  if [ -n "$problem" ]; then
    echo "ERROR: --during-match needs a reason that says why the rollout cannot wait: $problem. Nothing was run." >&2
    echo '       Write it with an equals sign: --during-match="the live score is frozen for every match"' >&2
    exit 2
  fi
fi

if [ -n "$ROLLBACK" ]; then
  # The new web may call what only the new API has; the old web against the new
  # API is the pair every forward rollout already lives through. So web first.
  if [ "${#SERVICES[@]}" -eq 0 ]; then
    SERVICES=(web api model)
  fi
  for service in "${SERVICES[@]}"; do
    case "$service" in
      model | api | web) ;;
      *)
        echo "ERROR: --rollback keeps images for model, api and web only, not '$service'." >&2
        exit 2
        ;;
    esac
  done
fi

cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "ERROR: .env not found in $(pwd). See docs/09-deploy.md." >&2
  exit 1
fi

# Bring the compose project variables into this shell (COMPOSE_FILE among
# them); carriage returns stripped in case the file was edited on Windows.
# Read as Compose reads it, never run as shell code (T-2110).
# shellcheck source=deploy/env-file.sh
. ./deploy/env-file.sh
load_env_file ./.env

if [ "${COMPOSE_FILE:-}" != 'deploy/docker-compose.prod.yml' ]; then
  echo "ERROR: COMPOSE_FILE must be deploy/docker-compose.prod.yml in .env (it is '${COMPOSE_FILE:-unset}')." >&2
  echo "       Without it, a plain 'docker compose' would mean the development stack." >&2
  exit 1
fi

HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"   # seconds to wait for the new container
STOP_GRACE="${STOP_GRACE:-30}"            # seconds the old container gets after SIGTERM
SETTLE_SECONDS="${SETTLE_SECONDS:-15}"    # both serve this long before the old one stops (T-2070)
# A whole number of seconds from 0 to 120 (T-2071): `15s` or `-1` would make
# the settle's test fail or sleep something other than what was meant.
case "$SETTLE_SECONDS" in
  '' | *[!0-9]* | ????*) settle_ok='' ;;
  *) if [ "$((10#$SETTLE_SECONDS))" -le 120 ]; then settle_ok=1; else settle_ok=''; fi ;;
esac
if [ -z "$settle_ok" ]; then
  echo "ERROR: SETTLE_SECONDS must be a whole number of seconds from 0 to 120 (it is '$SETTLE_SECONDS')." >&2
  exit 2
fi
SETTLE_SECONDS="$((10#$SETTLE_SECONDS))"

log() { printf '[rollout %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# A command that changes something: run it, or under --dry-run only say it.
run() {
  if [ -n "$DRY_RUN" ]; then
    log "dry run, would run: $*"
    return 0
  fi
  "$@"
}

MODE='rollout'
if [ -n "$ROLLBACK" ]; then
  MODE='rollback'
fi
GUARD_ERR="$(mktemp)"
LOCK_FILE="$HOME/.fmip-rollout.lock"
LOCK_DIR=''          # the mkdir lock, on a host without flock
EXPLICIT_EXIT=''     # 2, 3 or 4, set just before such an exit; any other non-zero is 1
# Set while a rollback has moved one service's names and not finished rolling
# it. Both images are pinned by name first (:leaving, :returning), so if the
# script stops anywhere in between, on_exit puts :latest back on the image the
# old container still serves and :previous back where it was.
RESTORE_SERVICE=''
RESTORE_REPO=''
RESTORE_SWAPPED=''

stop_with() {
  EXPLICIT_EXIT="$1"
  exit "$1"
}

on_exit() {
  local status=$? repo
  rm -f "$GUARD_ERR"
  if [ -n "$RESTORE_REPO" ]; then
    repo="$RESTORE_REPO"
    if [ -z "$RESTORE_SWAPPED" ]; then
      echo "ERROR: the rollback of $RESTORE_SERVICE stopped; its old container keeps serving, but the image it serves has no name: a full rollout of the checkout names it again." >&2
    elif docker tag "$repo:leaving" "$repo:latest" &&
      docker tag "$repo:returning" "$repo:previous" &&
      docker image rm "$repo:leaving" "$repo:returning" >/dev/null; then
      echo "ERROR: the rollback of $RESTORE_SERVICE stopped; its old container keeps serving and its image names are as they were." >&2
    else
      echo "ERROR: the rollback of $RESTORE_SERVICE stopped and its image names could not all be put back: $repo:leaving is the image the old container serves, $repo:returning the one it was going back to (docker image ls '$repo')." >&2
    fi
  fi
  if [ -n "$LOCK_DIR" ]; then
    rm -rf "$LOCK_DIR"
  fi
  # The codes are a contract (ROLLOUT_EXIT=3 must mean "refused, nothing
  # changed"): a child's own code never leaks out.
  if [ "$status" -ne 0 ] && [ "$status" != "$EXPLICIT_EXIT" ]; then
    status=1
  fi
  exit "$status"
}
trap on_exit EXIT
# A signal ends the run through on_exit too, so names are put back.
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# One rollout or rollback at a time (D-478): they share the image names. A dry
# run changes nothing and takes no lock.
take_lock() {
  local holder
  [ -z "$DRY_RUN" ] || return 0
  if command -v flock >/dev/null 2>&1; then
    exec 9>>"$LOCK_FILE"
    if ! flock -n 9; then
      holder="$(tr -d '\r' < "$LOCK_FILE" 2>/dev/null | tail -n 1)"
      echo "ERROR: another rollout or rollback is running (${holder:-holder unknown}). Nothing was changed." >&2
      echo "       Let it finish (tmux ls; tail ~/rollout.log ~/rollback.log), then run this again." >&2
      stop_with 4
    fi
    printf '%s %s by %s, pid %s\n' "$(date -u +%FT%TZ)" "$MODE" "$(operator)" "$$" > "$LOCK_FILE"
  else
    # No flock (a developer's Git Bash): mkdir is atomic; a stale one after a
    # killed run is removed by hand.
    if ! mkdir "$LOCK_FILE.d" 2>/dev/null; then
      echo "ERROR: another rollout or rollback is running ($LOCK_FILE.d exists; remove it only if none is). Nothing was changed." >&2
      stop_with 4
    fi
    LOCK_DIR="$LOCK_FILE.d"
  fi
}

health_of() { docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$1" 2>/dev/null || echo 'gone'; }

wait_healthy() {
  local id="$1" waited=0 status
  while :; do
    status="$(health_of "$id")"
    case "$status" in
      healthy) return 0 ;;
      exited | dead | gone)
        echo "ERROR: new container $id is $status. Its log:" >&2
        docker logs --tail 50 "$id" >&2 || true
        return 1
        ;;
    esac
    if [ "$waited" -ge "$HEALTH_TIMEOUT" ]; then
      echo "ERROR: new container $id still '$status' after ${HEALTH_TIMEOUT}s." >&2
      docker logs --tail 50 "$id" >&2 || true
      return 1
    fi
    sleep 2
    waited=$((waited + 2))
  done
}

# The newest healthcheck probe's exit code, or nothing when there is none
# (no healthcheck, or the container is gone). The status alone moves to
# `unhealthy` only after `retries` failed probes in a row (a minute for the
# web), far longer than the settle.
last_probe() { docker inspect --format '{{range .State.Health.Log}}{{.ExitCode}} {{end}}' "$1" 2>/dev/null | awk '{print $NF}'; }

# After the first healthy probe, both containers serve for SETTLE_SECONDS; the
# new one must then still be healthy, and its newest probe (taken under its
# share of the traffic: the web's interval is 10 s, so a 15 s settle holds at
# least one) must have passed.
settle() {
  local id="$1" status probe
  if [ "$SETTLE_SECONDS" -le 0 ]; then return 0; fi
  sleep "$SETTLE_SECONDS"
  status="$(health_of "$id")"
  probe="$(last_probe "$id")"
  if [ "$status" != healthy ] || { [ -n "$probe" ] && [ "$probe" != 0 ]; }; then
    echo "ERROR: new container $id did not hold up beside the old one: '$status', newest probe exit ${probe:-none}. Its log:" >&2
    docker logs --tail 50 "$id" >&2 || true
    return 1
  fi
}

# Extra flags for `compose up`: a rollback must never build.
UP_FLAGS=()

roll() {
  local service="$1" old new
  old="$(docker compose ps -q "$service" | tr '\n' ' ' | sed 's/ *$//')"

  if [ -n "$DRY_RUN" ]; then
    if [ -z "$old" ]; then
      log "dry run, would start $service"
    else
      log "dry run, would start one new $service container next to $(echo "$old" | wc -w | tr -d ' ') running, wait for its health, let both serve ${SETTLE_SECONDS}s, then stop the old"
    fi
    return 0
  fi

  if [ -z "$old" ]; then
    log "$service: not running, starting it"
    docker compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} --wait "$service"
    return 0
  fi

  local old_count
  old_count="$(echo "$old" | wc -w | tr -d ' ')"
  log "$service: starting one new container next to $old_count running"
  # --no-recreate keeps the old container even though its config changed;
  # the scale target of old+1 makes compose create exactly one new one from
  # the freshly built image.
  docker compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} --no-recreate --scale "$service=$((old_count + 1))" "$service"

  new=''
  for id in $(docker compose ps -q "$service"); do
    case " $old " in *" $id "*) ;; *) new="$id" ;; esac
  done
  if [ -z "$new" ]; then
    echo "ERROR: compose did not create a new $service container." >&2
    return 1
  fi

  log "$service: waiting for ${new:0:12} to be healthy"
  if ! wait_healthy "$new"; then
    log "$service: rolling back — removing the failed new container, old one untouched"
    docker rm -f "$new" >/dev/null 2>&1 || true
    return 1
  fi

  if [ "$SETTLE_SECONDS" -gt 0 ]; then
    log "$service: ${new:0:12} healthy; both serve for ${SETTLE_SECONDS}s before the old one stops"
  fi
  if ! settle "$new"; then
    log "$service: rolling back — removing the new container, old one untouched"
    docker rm -f "$new" >/dev/null 2>&1 || true
    return 1
  fi

  local started stopped
  for id in $old; do
    log "$service: stopping old ${id:0:12} (grace ${STOP_GRACE}s)"
    started="$(date +%s)"
    docker stop -t "$STOP_GRACE" "$id" >/dev/null
    stopped="$(date +%s)"
    # How long the old one took to finish what it held: 0 s under load means
    # it held nothing (or died); the full grace means a stream was cut.
    log "$service: old ${id:0:12} stopped after $((stopped - started))s"
    docker rm "$id" >/dev/null
  done
  log "$service: done — serving from ${new:0:12}"
}

# ---------------------------------------------------------------------------
# The match guard
# ---------------------------------------------------------------------------

operator() { printf '%s' "${SUDO_USER:-$(id -un 2>/dev/null || echo unknown)}"; }

# The guard's lines: kick-off|status|home v away|members|fixture id. The
# psql login is the container's own POSTGRES_USER and POSTGRES_DB. The
# statement has 10 seconds inside Postgres; the whole call 30 outside, so a
# stuck `docker compose exec` never holds a rollout (or a rollback) either.
GUARD_SECONDS=30
guard_read() {
  local limit=()
  if command -v timeout >/dev/null 2>&1; then
    limit=(timeout "$GUARD_SECONDS")
  fi
  ${limit[@]+"${limit[@]}"} docker compose exec -T postgres sh -c \
    'PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=10s" exec psql -X -q -v ON_ERROR_STOP=1 -t -A -F "|" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    < deploy/match-guard.sql 2>"$GUARD_ERR"
}

log_matches() {
  local when status teams members id
  while IFS='|' read -r when status teams members id; do
    [ -n "$when" ] || continue
    log "  $when  $status  $teams  ($members member(s) predicted)  fixture $id"
  done <<<"$1"
}

# The override, in the rollout's log and in a record no later run overwrites
# (~/rollout.log is rewritten by every deploy): one line appended to
# $HOME/rollout-overrides.log, and the system journal where `logger` exists.
OVERRIDES_LOG="$HOME/rollout-overrides.log"
record_override() {
  local what="$1" line
  log "MATCH GUARD OVERRIDDEN by $(operator): $REASON"
  line="$(date -u +%FT%TZ) $MODE ${SERVICES[*]:-model api web} of $CHECKOUT_AT by $(operator): $REASON | $what"
  if [ -n "$DRY_RUN" ]; then
    log "dry run, would append to $OVERRIDES_LOG: $line"
    return 0
  fi
  printf '%s\n' "$line" >> "$OVERRIDES_LOG" ||
    log "WARNING: could not append to $OVERRIDES_LOG"
  if command -v logger >/dev/null 2>&1; then
    logger -t fmip-rollout -- "MATCH GUARD OVERRIDDEN: $line" || true
  fi
}

match_guard() {
  local rows count why status=0
  rows="$(guard_read)" || status=$?
  if [ "$status" -ne 0 ]; then
    why="$(tr -d '\r' < "$GUARD_ERR" | sed '/^$/d' | tail -n 1)"
    if [ "$status" -eq 124 ]; then
      why="no answer in $GUARD_SECONDS seconds"
    fi
    why="${why:-no answer}"
    if [ -n "$ROLLBACK" ]; then
      log "match guard: could not read the database ($why); a rollback is not refused"
      return 0
    fi
    if [ -n "$OVERRIDE" ]; then
      log "match guard: could not read the database ($why)"
      record_override "the guard could not read the database: $why"
      return 0
    fi
    echo "ERROR: the match guard could not read the database: $why" >&2
    echo '       Nothing was changed. Run it again when the database answers, or, if it cannot wait:' >&2
    echo '       bash deploy/rollout.sh --during-match="<why it cannot wait>" ...' >&2
    stop_with 3
  fi
  rows="$(printf '%s\n' "$rows" | tr -d '\r' | sed '/^$/d')"
  count="$(printf '%s' "$rows" | grep -c . || true)"

  if [ "$count" -eq 0 ]; then
    log 'match guard: no match members predicted is live or kicks off within 30 minutes'
    if [ -n "$OVERRIDE" ] && [ -z "$ROLLBACK" ]; then
      log "match guard: --during-match was not needed; its reason, for the record: $REASON"
    fi
    return 0
  fi

  if [ -n "$ROLLBACK" ]; then
    log "match guard: rolling back during $count match(es) members predicted (a rollback is not refused):"
    log_matches "$rows"
    return 0
  fi
  log "match guard: $count match(es) members predicted are live or kick off within 30 minutes:"
  log_matches "$rows"
  if [ -n "$OVERRIDE" ]; then
    record_override "$count match(es): $(printf '%s' "$rows" | cut -d'|' -f1,3,5 | tr '|\n' ' ;' | sed 's/; *$//')"
    return 0
  fi
  echo 'ERROR: refusing to roll out during a match members predicted (T-1998). Nothing was changed.' >&2
  echo '       Roll out after the last one ends (exit 3: try again after the match), or, if it' >&2
  echo '       cannot wait, say why: bash deploy/rollout.sh --during-match="<why it cannot wait>" ...' >&2
  stop_with 3
}

# ---------------------------------------------------------------------------
# The release before
# ---------------------------------------------------------------------------

# Compose names a built image <project>-<service>; the project is the compose
# file's `name:` unless COMPOSE_PROJECT_NAME says otherwise (the rehearsal).
PROJECT="${COMPOSE_PROJECT_NAME:-$(sed -n 's/^name:[[:space:]]*//p' "$COMPOSE_FILE" | sed -n 1p | tr -d "\"' \r")}"
PROJECT="${PROJECT:-$(basename "$(pwd)")}"

repo_of() { printf '%s-%s' "$PROJECT" "$1"; }
image_id() { docker image inspect --format '{{.Id}}' "$1" 2>/dev/null || true; }
short() {
  local id="${1#sha256:}"
  printf '%s' "${id:0:12}"
}
running_image() {
  local id
  id="$(docker compose ps -q "$1" 2>/dev/null | sed -n 1p || true)"
  [ -n "$id" ] || return 0
  docker inspect --format '{{.Image}}' "$id" 2>/dev/null || true
}

# Removes an image only when no name is left on it: never the one :latest
# still names, never one a container uses (docker refuses that itself). The
# containerd image store has usually dropped it already; the classic store
# keeps it, nameless, until it is removed.
drop_if_nameless() {
  local id="$1" service="$2" names
  if [ -n "$DRY_RUN" ]; then
    log "dry run, would remove $service's image $(short "$id") once no name is left on it"
    return 0
  fi
  names="$(docker image inspect --format '{{len .RepoTags}}' "$id" 2>/dev/null || echo gone)"
  if [ "$names" != '0' ]; then
    return 0
  fi
  if docker image rm "$id" >/dev/null 2>&1; then
    log "$service: removed $(short "$id"), the image kept before"
  else
    log "WARNING: $service: could not remove $(short "$id") (a stopped container may still use it); docker image prune -f frees it later"
  fi
}

# Takes one name off an image. A failure is a warning: a name left behind holds
# one image on disk, nothing worse.
untag() {
  if [ -n "$DRY_RUN" ]; then
    log "dry run, would run: docker image rm $1"
    return 0
  fi
  docker image rm "$1" >/dev/null 2>&1 || log "WARNING: could not remove the name $1; docker image rm $1 does it later"
}

# Names <repo>:<pin> the image a service runs, through a name that already
# points at it. This has to happen before a build or a rollback moves :latest:
# the containerd image store (Docker Engine 29's default for a new install)
# drops an image the moment its last name moves, even while a container runs
# it, and its id can then no longer be tagged (found by the T-1998 rehearsal).
# The classic store can still tag the id, which is the last resort.
pin_running() {
  local service="$1" pin="$2" repo running ref
  repo="$(repo_of "$service")"
  running="$(running_image "$service")"
  [ -n "$running" ] || return 1
  for ref in "$repo:latest" "$repo:previous" "$repo:serving" "$repo:leaving" "$repo:returning"; do
    if [ "$(image_id "$ref")" = "$running" ]; then
      # A name that exists and cannot be copied is not a state to go on from:
      # stop here, before the build or the swap changes anything.
      if ! run docker tag "$ref" "$repo:$pin"; then
        echo "ERROR: $service: could not tag $ref as $repo:$pin. Nothing was rolled; see docker image ls." >&2
        exit 1
      fi
      return 0
    fi
  done
  if [ -n "$DRY_RUN" ]; then
    log "dry run, would run: docker tag $(short "$running") $repo:$pin (if the image store still has it)"
    return 0
  fi
  if docker tag "$running" "$repo:$pin" 2>/dev/null; then
    return 0
  fi
  log "WARNING: $service: the image it serves, $(short "$running"), has no name left (it was rebuilt before this run), so it cannot be kept for a rollback this time"
  return 1
}

# Before anything can move :latest, each of model, api and web gets its
# serving image pinned as :serving. A run that stops before keep_previous_set
# leaves the pins; the next run moves them.
pin_serving_set() {
  local service
  for service in "$@"; do
    case "$service" in
      model | api | web) pin_running "$service" serving || true ;;
    esac
  done
}

# The pinned image (a dry run pins nothing, so: the one running).
pinned_of() {
  if [ -n "$DRY_RUN" ]; then
    running_image "$1"
  else
    image_id "$(repo_of "$1"):serving"
  fi
}

# The image build, behind the site (T-2525, D-668). Four images at once made pages
# take up to 9.6 s for minutes: each has a container's default share of the cores,
# more than the web has (D-490), and two Node builds left 303 MB of memory. So
# they are built one at a time, in a slice where the whole build has a tenth of
# what the containers have together while the site wants the cores. Compose cannot
# ask for a slice: each image is built by the file its compose service names
# (deploy-safety.spec.ts holds the two together). A server without the slice
# builds as before.
BUILD_SLICE='fmipbuild.slice'
build_images() {
  local image
  if ! systemctl is-active --quiet "$BUILD_SLICE" 2>/dev/null; then
    log "no $BUILD_SLICE here: the build takes its share of the cores from the site"
    run docker compose --profile tools build model api web migrate
    return
  fi
  for image in model:apps/model api:apps/api web:apps/web migrate:packages/db; do
    log "building ${image%%:*}, behind the site"
    # --load: a builder of another kind would end well and hand over no image.
    run docker buildx build --cgroup-parent="$BUILD_SLICE" --load \
      -t "$(repo_of "${image%%:*}"):latest" -f "${image#*:}/Dockerfile" .
  done
}

# After the build: when it changed any image, the pinned set becomes :previous
# and the image :previous named before goes; otherwise the set stays as it is.
# The pins are removed either way (another name always holds their image).
keep_previous_set() {
  local service repo running pinned latest old changed=''
  local -a kept=()
  for service in "$@"; do
    case "$service" in model | api | web) kept+=("$service") ;; esac
  done
  [ "${#kept[@]}" -gt 0 ] || return 0

  if [ -n "$BUILD_PENDING" ]; then
    for service in "${kept[@]}"; do
      log "dry run: after the build, if it changes an image, $service's serving image $(short "$(running_image "$service")") becomes $(repo_of "$service"):previous (now $(short "$(image_id "$(repo_of "$service"):previous")"))"
    done
    return 0
  fi

  # Ids compare in either store, named or not; only tagging needs a name.
  for service in "${kept[@]}"; do
    running="$(running_image "$service")"
    latest="$(image_id "$(repo_of "$service"):latest")"
    if [ -n "$running" ] && [ -n "$latest" ] && [ "$running" != "$latest" ]; then
      changed=1
    fi
  done

  for service in "${kept[@]}"; do
    repo="$(repo_of "$service")"
    pinned="$(pinned_of "$service")"
    old=''
    if [ -z "$pinned" ]; then
      # Its :previous would now be older than the release before: a rollback
      # of it must take the slow way rather than go two releases back.
      if [ -n "$changed" ] && [ -n "$(image_id "$repo:previous")" ]; then
        untag "$repo:previous"
        log "$service: no serving image pinned, so $repo:previous is removed: a rollback of $service takes the slow way this time"
      else
        log "$service: no serving image pinned; $repo:previous left as it is"
      fi
      continue
    fi
    if [ -n "$changed" ]; then
      old="$(image_id "$repo:previous")"
      if [ "$old" = "$pinned" ]; then
        log "$service: $repo:previous is already $(short "$pinned"), the image serving"
      else
        run docker tag "$repo:serving" "$repo:previous"
        log "$service: kept $(short "$pinned") (serving now) as $repo:previous"
      fi
    fi
    untag "$repo:serving"
    if [ -n "$old" ] && [ "$old" != "$pinned" ]; then
      drop_if_nameless "$old" "$service"
    fi
  done
  if [ -z "$changed" ]; then
    log "previous set: unchanged (every image to roll is the one already serving)"
  fi
}

rollback_one() {
  local service="$1" repo previous current latest swapped=''
  repo="$(repo_of "$service")"
  previous="$(image_id "$repo:previous")"
  current="$(running_image "$service")"
  latest="$(image_id "$repo:latest")"
  if [ "$previous" = "$current" ]; then
    log "$service: already serves $(short "$current"), its previous image; not rolled"
    return 0
  fi
  # Both images get a name of their own before any name moves: :returning for
  # the one it goes back to, :leaving for the one it serves (so a second
  # --rollback can return to it, and the containerd store does not drop it).
  # From here on on_exit can put :latest and :previous back from those two,
  # wherever the run stops.
  if ! run docker tag "$repo:previous" "$repo:returning"; then
    echo "ERROR: $service: could not tag $repo:previous as $repo:returning. Nothing was rolled back." >&2
    exit 1
  fi
  if [ -n "$current" ] && pin_running "$service" leaving; then
    swapped=1
  fi
  if [ -z "$DRY_RUN" ]; then
    RESTORE_SERVICE="$service"
    RESTORE_REPO="$repo"
    RESTORE_SWAPPED="$swapped"
  fi
  run docker tag "$repo:returning" "$repo:latest"
  if [ -n "$swapped" ]; then
    run docker tag "$repo:leaving" "$repo:previous"
    log "$service: back to $(short "$previous"); $(short "$current"), the image it leaves, is now $repo:previous"
  else
    log "$service: back to $(short "$previous"); the image it leaves has no name, so --rollback cannot return to it"
  fi
  roll "$service"
  RESTORE_REPO=''
  if [ -n "$swapped" ]; then
    untag "$repo:leaving"
  fi
  untag "$repo:returning"
  ROLLED+=("$service")
  # An image built by a rollout that never served (a failed one) lost its last name.
  if [ -n "$latest" ] && [ "$latest" != "$current" ] && [ "$latest" != "$previous" ]; then
    drop_if_nameless "$latest" "$service"
  fi
}

# ---------------------------------------------------------------------------

take_lock

CHECKOUT_AT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
if [ -n "$ROLLBACK" ]; then
  log "rollback of ${SERVICES[*]}; the checkout is at $CHECKOUT_AT${DRY_RUN:+ (dry run: nothing is changed)}"
else
  log "rollout of the checkout at $CHECKOUT_AT${DRY_RUN:+ (dry run: nothing is changed)}"
fi
if [ -n "$OVERRIDE" ] && [ -n "$ROLLBACK" ]; then
  log "reason given: $REASON"
fi

match_guard

if [ -n "$ROLLBACK" ]; then
  missing=()
  for service in "${SERVICES[@]}"; do
    if [ -z "$(image_id "$(repo_of "$service"):previous")" ]; then
      missing+=("$(repo_of "$service"):previous")
    fi
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "ERROR: no previous image: ${missing[*]}. Nothing was changed." >&2
    echo '       Every full rollout keeps one from T-1998 on; until then, roll back the slow way' >&2
    echo '       (docs/19-launch-runbook.md §6: the commit before, then a full rollout).' >&2
    exit 1
  fi
  UP_FLAGS=(--no-build)
  ROLLED=()
  for service in "${SERVICES[@]}"; do
    rollback_one "$service"
  done
  if [ "${#ROLLED[@]}" -eq 0 ]; then
    log "rollback: nothing to roll in ${SECONDS}s; ${SERVICES[*]} already serve their previous images"
  else
    log "rollback complete in ${SECONDS}s: ${ROLLED[*]} serve the images of the release before${DRY_RUN:+ (dry run: nothing was changed)}"
    log "the checkout is still at $CHECKOUT_AT: detach it to the commit those images were built from (git reflog), docs/19-launch-runbook.md §6"
    log 'they run with the current compose file and .env; migrations stay and Caddy was not rolled back; --rollback again returns to the release just left'
  fi
  docker compose ps
  exit 0
fi

FULL=''
BUILD_PENDING=''   # a build a dry run only described: the images are not new yet
if [ "${#SERVICES[@]}" -eq 0 ]; then
  SERVICES=(model api web)
  FULL=1
fi

pin_serving_set "${SERVICES[@]}"

if [ -n "$FULL" ]; then
  if [ -z "${NO_BUILD:-}" ]; then
    log "building images (model api web migrate)"
    if [ -n "$DRY_RUN" ]; then
      BUILD_PENDING=1
    fi
    build_images
  fi
fi

keep_previous_set "${SERVICES[@]}"

if [ -n "$FULL" ]; then
  log "migrating the database"
  # --no-deps: Postgres is already up, and letting Compose start the
  # dependency recreated it whenever its settings differed from .env (archiving
  # paused by hand, T-1472) -- under every job then running.
  run docker compose run --rm --no-deps migrate
fi

for service in "${SERVICES[@]}"; do
  roll "$service"
done

# The Caddyfile is bind-mounted as a single file, and `git pull` replaces the
# file rather than writing into it, so a running Caddy keeps reading the old
# copy (the /media/news route of T-1322 sat unserved for that reason). When
# the copy Caddy sees differs from the checkout, recreate it: a few seconds
# without the proxy, after the new app containers are already serving.
for file in Caddyfile cloudflare-ranges.caddy; do
  if ! docker compose exec -T caddy cat "/etc/caddy/$file" 2>/dev/null | cmp -s - "deploy/$file"; then
    log "caddy: deploy/$file changed — recreating caddy"
    run docker compose up -d --no-deps --force-recreate --wait caddy
    break
  fi
done

# Every build leaves its layers in BuildKit's cache, and nothing removes them:
# by 2026-10-01 the cache held 57 GB of a 75 GB disk (T-1344). Layers younger
# than ROLLOUT_BUILD_CACHE_HOURS stay, so the next build is still fast. A
# failed prune is a warning; the rollout itself has already succeeded.
log "pruning build cache older than ${ROLLOUT_BUILD_CACHE_HOURS:-24} h"
if [ -n "$DRY_RUN" ]; then
  log "dry run, would run: docker builder prune -f --filter until=${ROLLOUT_BUILD_CACHE_HOURS:-24}h"
else
  docker builder prune -f --filter "until=${ROLLOUT_BUILD_CACHE_HOURS:-24}h" | tail -n 1 ||
    log "WARNING: build cache prune failed; see docker system df"
fi

log "rollout complete in ${SECONDS}s${DRY_RUN:+ (dry run: nothing was changed)}"

# The signed-in smoke (T-2023): sign in, a prediction the lock must refuse, the
# history, a chat message, sign out, with the internal account in
# $HOME/.fmip-smoke. Not configured is a skip; a failure is a warning, because
# the rollout itself has already succeeded and the old containers are gone --
# read the FAIL line, then decide on --rollback once this run has ended (this
# run holds the rollout lock until then).
if [ -z "$DRY_RUN" ] && [ -f "${FMIP_SMOKE_FILE:-$HOME/.fmip-smoke}" ]; then
  smoke=0
  bash deploy/smoke-signed-in.sh || smoke=$?
  case "$smoke" in
    0) ;;
    3) log "signed-in smoke skipped: ~/.fmip-smoke is not usable (mode 600, three values)" ;;
    *) log "WARNING: the signed-in smoke did not pass (see above); after this run ends, consider bash deploy/rollout.sh --rollback" ;;
  esac
fi
docker compose ps
