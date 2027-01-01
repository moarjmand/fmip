#!/usr/bin/env bash
# The production data jobs that ran only from the maintainer's PC, through a
# Claude desktop scheduled task (fmip-server-followup), now run on the server
# from systemd timers (T-2123, D-517). Deterministic commands only: nothing
# here needs a language model or a person's judgement.
#
#     bash scripts/data-jobs/data-job.sh adoption [--dry-run]   # fmip-person-adoption.timer, daily
#     bash scripts/data-jobs/data-job.sh aliases  [--dry-run]   # fmip-training-aliases.timer, weekly
#     bash scripts/data-jobs/data-job.sh practice [--dry-run]   # fmip-practice.timer, twice a day
#
# adoption  The API-Football people and grounds waiting in `unresolved_entity`
#           are adopted into the catalogue (catalog.mjs --adopt-people, then
#           --adopt-venues) when all three hold, as the PC task did (D-079):
#           the detail backlog is done (every finished match fetched), at least
#           one API-Football person or ground waits, and the last API-Football
#           person was adopted three days ago or more. Adoption clears
#           `fixture_detail_fetch` on purpose, so the backlog starts again and
#           the next adoption waits for it.
# aliases   The training names' bridge (catalog.mjs --alias-training, the
#           committed packages/db/scripts/data/training-aliases.csv) is applied
#           again and checked against our results, division by division. The
#           football-data downloads it used to follow need no job: the model
#           service reloads the main leagues daily since T-1770 (D-380).
# practice  The numbers of the league matches to come, for the forecast practice
#           page (T-2506, D-662): practice.sh beside this file, as a database
#           role of its own. A run that was skipped is caught up by the next,
#           for the matches that have not begun by then.
#
# One run at a time: the jobs share $HOME/.fmip-data-jobs.lock (flock); a
# second one waits for it up to an hour (DATA_JOBS_LOCK_WAIT seconds), then
# exits 0, doing and recording nothing. While a rollout
# holds its own lock (deploy/rollout.sh, D-478) the job is skipped, and says so.
#
# Every run that gets past the lock ends with one row in `backup_run`
# (kind person_adoption, training_aliases or practice), pass, skip or fail, as the
# backup's do: the API's watchdog reads it for the condition of the same name.
# --dry-run says what the run would do and writes and records nothing.
#
# Settings, from .env:
#   DATA_JOBS_BY   the administrator's e-mail the audit rows name (rule 10).
#                  Unset: the account that added the first competition
#                  (`catalog.competition_added` in audit_log), as the PC's
#                  watch-channels task does. Never printed.
#   BACKUP_RECORD  `off` records nothing (scripts/backup/lib.sh)

set -euo pipefail

usage() {
  echo 'usage: bash scripts/data-jobs/data-job.sh adoption|aliases|practice [--dry-run]'
}

JOB="${1:-}"
DRY_RUN=''
case "${2:-}" in
  '') ;;
  --dry-run) DRY_RUN=1 ;;
  *) usage >&2; exit 2 ;;
esac
case "$JOB" in
  adoption) KIND=person_adoption UNIT=fmip-person-adoption ;;
  aliases) KIND=training_aliases UNIT=fmip-training-aliases ;;
  practice) KIND=practice UNIT=fmip-practice ;;
  *) usage >&2; exit 2 ;;
esac

cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  echo "ERROR: .env not found in $(pwd)." >&2
  exit 1
fi
# Read as Compose reads it, never run as shell code (T-2110).
# shellcheck source=deploy/env-file.sh
. ./deploy/env-file.sh
load_env_file ./.env
# record_run and utc_now.
# shellcheck source=scripts/backup/lib.sh
. scripts/backup/lib.sh

LOCK_FILE="${DATA_JOBS_LOCK:-$HOME/.fmip-data-jobs.lock}"
ROLLOUT_LOCK="${DATA_JOBS_ROLLOUT_LOCK:-$HOME/.fmip-rollout.lock}"
STARTED="$(utc_now)"
RECORDED=''
LOCK_DIR=''
# Three days: the PC task's rule, so an adoption never follows the last one
# before its re-asked matches had time to come back (D-079).
ADOPTION_GAP_SECONDS=$((3 * 24 * 3600))

# finish OK DETAIL: say it, record it once, and exit 0 (ok) or 1.
finish() {
  local ok="$1" detail="$2"
  if [ "$ok" = true ]; then echo "$KIND: OK: $detail"; else echo "$KIND: FAILED: $detail" >&2; fi
  if [ -n "$DRY_RUN" ]; then
    echo '    dry run: nothing recorded'
  else
    record_run "$KIND" "$ok" '' "$detail" "$STARTED"
  fi
  RECORDED=1
  if [ "$ok" = true ]; then exit 0; fi
  exit 1
}

on_exit() {
  local code=$?
  # A stop nobody planned (set -e, a killed command) is still a verdict.
  if [ -z "$RECORDED" ] && [ "$code" -ne 0 ] && [ -n "${LOCKED:-}" ]; then
    RECORDED=1
    if [ -z "$DRY_RUN" ]; then
      record_run "$KIND" false '' "stopped with exit $code before it finished (journalctl -u $UNIT.service)" "$STARTED" || true
    fi
  fi
  if [ -n "$LOCK_DIR" ]; then rmdir "$LOCK_DIR" 2> /dev/null || true; fi
}
trap on_exit EXIT
# systemd ends a stuck job with SIGTERM: leave through the EXIT trap, so that
# the stop is recorded too.
trap 'exit 143' TERM INT HUP

take_lock() {
  if command -v flock > /dev/null 2>&1; then
    exec 9>> "$LOCK_FILE"
    if ! flock -w "${DATA_JOBS_LOCK_WAIT:-3600}" 9; then
      echo "$KIND: another data job still holds $LOCK_FILE; this run does nothing."
      exit 0
    fi
  else
    # A host without flock (a developer machine): a directory is the lock.
    if ! mkdir "$LOCK_FILE.d" 2> /dev/null; then
      echo "$KIND: another data job holds $LOCK_FILE.d; this run does nothing."
      exit 0
    fi
    LOCK_DIR="$LOCK_FILE.d"
  fi
  LOCKED=1
}

rollout_running() {
  [ -e "$ROLLOUT_LOCK" ] || return 1
  command -v flock > /dev/null 2>&1 || return 1
  ! flock -n "$ROLLOUT_LOCK" true
}

psql_q() {
  docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -tA -q -v ON_ERROR_STOP=1 -c "$1"
}

# The catalogue tool in the migrate image, never touching Postgres's container.
catalog() {
  docker compose run --rm --no-deps -T migrate node scripts/catalog.mjs "$@" < /dev/null
}

audit_actor() {
  if [ -n "${DATA_JOBS_BY:-}" ]; then
    BY="$DATA_JOBS_BY"
    echo '    audit actor: DATA_JOBS_BY'
    return
  fi
  BY="$(psql_q "SELECT u.email FROM audit_log a JOIN user_account u ON u.id = a.actor_id
                 WHERE a.action = 'catalog.competition_added'
                 ORDER BY a.created_at, a.id LIMIT 1")" ||
    finish false 'the database did not answer the audit actor question'
  [ -n "$BY" ] ||
    finish false 'no audit actor: set DATA_JOBS_BY in .env (rule 10: every write names an administrator)'
  echo '    audit actor: the account that added the first competition'
}

# The newest line of a command's output that says something, for the record.
last_line() {
  printf '%s\n' "$1" | sed '/^[[:space:]]*$/d' | tail -n 1
}

run_adoption() {
  local state done_n fetched people venues age
  state="$(psql_q "SELECT (SELECT count(*) FROM fixture WHERE status = 'finished')
      || '|' || (SELECT count(*) FROM fixture_detail_fetch)
      || '|' || (SELECT count(*) FROM unresolved_entity
                  WHERE status = 'pending' AND entity_type = 'person' AND provider = 'api_football')
      || '|' || (SELECT count(*) FROM unresolved_entity
                  WHERE status = 'pending' AND entity_type = 'venue' AND provider = 'api_football')
      || '|' || coalesce((SELECT floor(extract(epoch FROM now() - max(resolved_at)))::bigint::text
                            FROM unresolved_entity
                           WHERE status = 'resolved' AND entity_type = 'person'
                             AND provider = 'api_football'), 'never')")" ||
    finish false 'the database did not answer the backlog question'
  IFS='|' read -r done_n fetched people venues age <<< "$state"
  if ! [[ "$done_n" =~ ^[0-9]+$ && "$fetched" =~ ^[0-9]+$ && "$people" =~ ^[0-9]+$ &&
    "$venues" =~ ^[0-9]+$ && "$age" =~ ^([0-9]+|never)$ ]]; then
    finish false "the backlog question gave an answer it cannot read: $state"
  fi
  echo "    finished matches $done_n, fetched $fetched; waiting: $people people, $venues grounds; last person adopted: ${age} s ago"

  if [ "$fetched" -lt "$done_n" ]; then
    finish true "skipped: the detail backlog is unfinished ($fetched of $done_n finished matches fetched)"
  fi
  if [ $((people + venues)) -eq 0 ]; then
    finish true 'skipped: no API-Football person or ground is waiting'
  fi
  if [ "$age" != never ] && [ "$age" -lt "$ADOPTION_GAP_SECONDS" ]; then
    finish true "skipped: the last person was adopted $((age / 3600)) hours ago; adoption waits 72"
  fi
  if [ -n "$DRY_RUN" ]; then
    finish true "would adopt $people people and $venues grounds"
  fi

  audit_actor
  local out code people_said
  set +e
  out="$(catalog --adopt-people --by "$BY")"
  code=$?
  set -e
  printf '%s\n' "$out"
  [ "$code" -eq 0 ] || finish false "--adopt-people exited $code: $(last_line "$out")"
  people_said="$(last_line "$out")"
  set +e
  out="$(catalog --adopt-venues --by "$BY")"
  code=$?
  set -e
  printf '%s\n' "$out"
  [ "$code" -eq 0 ] || finish false "people: $people_said; --adopt-venues exited $code: $(last_line "$out")"
  finish true "people: $people_said; grounds: $(last_line "$out")"
}

run_aliases() {
  if [ -n "$DRY_RUN" ]; then
    finish true 'would apply the training aliases again (catalog.mjs --alias-training) and check them'
  fi
  audit_actor
  local out code written short detail
  set +e
  out="$(catalog --alias-training --by "$BY")"
  code=$?
  set -e
  printf '%s\n' "$out"
  written="$(printf '%s\n' "$out" | grep -m 1 'alias(es) written' || true)"
  # "  E0: 160 of 160 results in the newest season agree with ours ..."
  short="$(printf '%s\n' "$out" |
    sed -n 's/^  \([A-Z0-9]*\): \([0-9]*\) of \([0-9]*\) results.*/\1 \2 \3/p' |
    awk '$2 < $3 { printf "%s%s %s of %s", sep, $1, $2, $3; sep = ", " }')"
  if [ "$code" -ne 0 ]; then
    finish false "--alias-training exited $code: $(last_line "$(printf '%s\n' "$out" | grep -v '^  ' || true)")"
  fi
  detail="${written:-no summary line}"
  if [ -n "$short" ]; then
    detail="$detail Short of full agreement: $short (a club under the wrong name? docs/14-maintainer.md)"
  else
    detail="$detail Every division agrees in full."
  fi
  finish true "$detail"
}

run_practice() {
  if [ -n "$DRY_RUN" ]; then
    finish true 'would write the numbers of the league matches to come (practice.sh coming)'
  fi
  local out code said
  set +e
  out="$(bash scripts/data-jobs/practice.sh coming)"
  code=$?
  set -e
  printf '%s\n' "$out"
  # Lines of these shapes only: an error's own words may hold the database's
  # address, and the record is read on the console. The journal has the rest.
  said="$(printf '%s\n' "$out" | tr -d '\r' | sed -nE \
    -e '/^edition [0-9]+: [0-9]+ matches written, [0-9]+ there already, [0-9]+ begun or moved$/p' \
    -e '/^edition [0-9]+: not written \((None|[0-9A-Z]{5})\)$/p' \
    -e 's/^(edition [0-9]+ is left out):.*$/\1/p' \
    -e '/^[0-9]+ matches wait for the last result of one of their clubs$/p' \
    -e '/^no (edition to write for|league match to write)$/p' |
    awk '{ printf "%s%s", sep, $0; sep = "; " }')"
  [ "$code" -eq 0 ] ||
    finish false "practice.sh coming exited $code (journalctl -u $UNIT.service)${said:+; $said}"
  finish true "${said:-it said nothing this script knows}"
}

take_lock
if rollout_running; then
  finish true 'skipped: a rollout holds its lock'
fi
echo "$KIND: started $STARTED${DRY_RUN:+ (dry run)}"
case "$JOB" in
  adoption) run_adoption ;;
  aliases) run_aliases ;;
  practice) run_practice ;;
esac
