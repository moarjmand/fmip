#!/usr/bin/env bash
# Zero-downtime redeploy of the production stack (T-074, D-048); refused while
# a match members predicted is on, and keeping the release before for a
# rollback without a build (T-1998).
#
#     bash deploy/rollout.sh              # build, migrate, roll model → api → web
#     bash deploy/rollout.sh web          # roll one service only (no build/migrate)
#     NO_BUILD=1 bash deploy/rollout.sh   # skip the image build (already built)
#     bash deploy/rollout.sh --during-match "why it cannot wait" [service ...]
#                                         # roll out although the match guard refuses
#     bash deploy/rollout.sh --rollback   # back to the release before: no build, no
#                                         # migration; rolls web → api → model
#     bash deploy/rollout.sh --dry-run [the same arguments]
#                                         # say what it would do; change nothing
#
# Exit status: 0 done; 1 failed (the old containers keep serving); 2 a wrong
# argument; 3 refused by the match guard (nothing was changed).
#
# How a service is rolled: a second container is started from the new image
# next to the running one (`--scale 2 --no-recreate`); when its healthcheck
# reports healthy, the old container gets SIGTERM and 30 s to finish (the API
# runs its shutdown hooks), then is removed. Caddy resolves `web` through
# Docker's DNS every second and retries a failed dial against the other
# upstream, so a request never sees the switch; open SSE streams reconnect and
# receive a fresh snapshot (D-034). The database is migrated first, before any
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
# guard cannot read refuses too. `--during-match "<reason>"` goes ahead anyway
# and prints the reason, who ran it and the matches into the rollout's log.
# `--rollback` is never refused (it is the urgent case); it prints the matches
# it rolls under.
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
# leaves becomes :previous, so a second --rollback returns to it. Migrations and
# Caddy are not rolled back, and the checkout stays where it is.
#
# Requires: COMPOSE_FILE=deploy/docker-compose.prod.yml in .env, a .env with
# the production values (docs/09-deploy.md), and the compose stack already up
# once (`docker compose up -d`). Run from anywhere; it cd's to the checkout.

set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: bash deploy/rollout.sh [--dry-run] [--during-match "<reason>"] [service ...]
       bash deploy/rollout.sh [--dry-run] --rollback [model|api|web ...]
  (no service)            build, migrate, roll model → api → web
  service ...             roll only these (no build, no migration)
  --during-match "<why>"  roll out although a match members predicted is on; the
                          reason goes into the log
  --rollback              the previous release's images back, no build (web → api → model)
  --dry-run               say what would be done; change nothing
  NO_BUILD=1              skip the build (the images are built already)
Exit: 0 done, 1 failed, 2 wrong argument, 3 refused by the match guard.
USAGE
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
        echo 'ERROR: --during-match needs the reason: --during-match "why it cannot wait".' >&2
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
  if [ -z "$REASON" ]; then
    echo 'ERROR: --during-match needs a reason that says why the rollout cannot wait.' >&2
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
set -a
# shellcheck disable=SC1090
. <(tr -d '\r' < ./.env)
set +a

if [ "${COMPOSE_FILE:-}" != 'deploy/docker-compose.prod.yml' ]; then
  echo "ERROR: COMPOSE_FILE must be deploy/docker-compose.prod.yml in .env (it is '${COMPOSE_FILE:-unset}')." >&2
  echo "       Without it, a plain 'docker compose' would mean the development stack." >&2
  exit 1
fi

HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"   # seconds to wait for the new container
STOP_GRACE="${STOP_GRACE:-30}"            # seconds the old container gets after SIGTERM

log() { printf '[rollout %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# A command that changes something: run it, or under --dry-run only say it.
run() {
  if [ -n "$DRY_RUN" ]; then
    log "dry run, would run: $*"
    return 0
  fi
  "$@"
}

GUARD_ERR="$(mktemp)"
# Set while a rollback has swapped one service's names and not finished rolling
# it: if the script stops there, :latest and :previous are swapped back, by
# name (on_exit), so :latest names the image the old container still serves.
RESTORE_SERVICE=''
RESTORE_REPO=''
RESTORE_SWAPPED=''
on_exit() {
  local status=$? repo
  rm -f "$GUARD_ERR"
  if [ -n "$RESTORE_REPO" ]; then
    repo="$RESTORE_REPO"
    if [ -n "$RESTORE_SWAPPED" ] &&
      docker tag "$repo:latest" "$repo:restoring" &&
      docker tag "$repo:previous" "$repo:latest" &&
      docker tag "$repo:restoring" "$repo:previous" &&
      docker image rm "$repo:restoring" >/dev/null; then
      echo "ERROR: the rollback of $RESTORE_SERVICE stopped; its old container keeps serving and its image names are as they were." >&2
    else
      echo "ERROR: the rollback of $RESTORE_SERVICE stopped; its old container keeps serving, but the image it serves has no name: a full rollout of the checkout names it again." >&2
    fi
  fi
  exit "$status"
}
trap on_exit EXIT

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

# Extra flags for `compose up`: a rollback must never build.
UP_FLAGS=()

roll() {
  local service="$1" old new
  old="$(docker compose ps -q "$service" | tr '\n' ' ' | sed 's/ *$//')"

  if [ -n "$DRY_RUN" ]; then
    if [ -z "$old" ]; then
      log "dry run, would start $service"
    else
      log "dry run, would start one new $service container next to $(echo "$old" | wc -w | tr -d ' ') running, wait for its health, then stop the old"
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

  for id in $old; do
    log "$service: stopping old ${id:0:12} (grace ${STOP_GRACE}s)"
    docker stop -t "$STOP_GRACE" "$id" >/dev/null
    docker rm "$id" >/dev/null
  done
  log "$service: done — serving from ${new:0:12}"
}

# ---------------------------------------------------------------------------
# The match guard
# ---------------------------------------------------------------------------

operator() { printf '%s' "${SUDO_USER:-$(id -un 2>/dev/null || echo unknown)}"; }

# The guard's lines: kick-off|status|home v away|members|fixture id. The
# psql login is the container's own POSTGRES_USER and POSTGRES_DB.
guard_read() {
  docker compose exec -T postgres sh -c \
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

match_guard() {
  local rows count why
  if ! rows="$(guard_read)"; then
    why="$(tr -d '\r' < "$GUARD_ERR" | sed '/^$/d' | tail -n 1)"
    why="${why:-no answer}"
    if [ -n "$ROLLBACK" ]; then
      log "match guard: could not read the database ($why); a rollback is not refused"
      return 0
    fi
    if [ -n "$OVERRIDE" ]; then
      log "match guard: could not read the database ($why)"
      log "MATCH GUARD OVERRIDDEN by $(operator): $REASON"
      return 0
    fi
    echo "ERROR: the match guard could not read the database: $why" >&2
    echo '       Nothing was changed. Run it again when the database answers, or, if it cannot wait:' >&2
    echo '       bash deploy/rollout.sh --during-match "<why it cannot wait>" ...' >&2
    exit 3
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
    log "MATCH GUARD OVERRIDDEN by $(operator): $REASON"
    return 0
  fi
  echo 'ERROR: refusing to roll out during a match members predicted (T-1998). Nothing was changed.' >&2
  echo '       Roll out after the last one ends, or, if it cannot wait, say why:' >&2
  echo '       bash deploy/rollout.sh --during-match "<why it cannot wait>" ...' >&2
  exit 3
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
  for ref in "$repo:latest" "$repo:previous" "$repo:serving" "$repo:leaving"; do
    if [ "$(image_id "$ref")" = "$running" ]; then
      run docker tag "$ref" "$repo:$pin"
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
  # What it serves keeps a name through the swap, so a second --rollback can
  # return to it (and the containerd store does not drop it).
  if [ -n "$current" ] && pin_running "$service" leaving; then
    swapped=1
  fi
  run docker tag "$repo:previous" "$repo:latest"
  if [ -n "$swapped" ]; then
    run docker tag "$repo:leaving" "$repo:previous"
    untag "$repo:leaving"
    log "$service: back to $(short "$previous"); $(short "$current"), the image it leaves, is now $repo:previous"
  else
    log "$service: back to $(short "$previous"); the image it leaves has no name, so --rollback cannot return to it"
  fi
  if [ -z "$DRY_RUN" ]; then
    RESTORE_SERVICE="$service"
    RESTORE_REPO="$repo"
    RESTORE_SWAPPED="$swapped"
  fi
  roll "$service"
  RESTORE_REPO=''
  # An image built by a rollout that never served (a failed one) lost its last name.
  if [ -n "$latest" ] && [ "$latest" != "$current" ] && [ "$latest" != "$previous" ]; then
    drop_if_nameless "$latest" "$service"
  fi
}

# ---------------------------------------------------------------------------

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
  for service in "${SERVICES[@]}"; do
    rollback_one "$service"
  done
  log "rollback complete in ${SECONDS}s: ${SERVICES[*]} serve the images of the release before"
  log "the checkout is still at $CHECKOUT_AT: detach it to the commit those images were built from (git reflog), docs/19-launch-runbook.md §6"
  log 'migrations and Caddy were not rolled back; --rollback again returns to the release just left'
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
    run docker compose --profile tools build model api web migrate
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
docker compose ps
