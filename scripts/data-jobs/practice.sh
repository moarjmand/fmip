#!/usr/bin/env bash
# One command of the forecast practice page's table (T-2506, D-662, D-665), in
# the model's image, as a database role that can add to three tables only:
#
#     bash scripts/data-jobs/practice.sh coming                          # fmip-practice.timer, through data-job.sh
#     bash scripts/data-jobs/practice.sh check --edition <number>
#     bash scripts/data-jobs/practice.sh edition --by <who> --reason <why>   # by hand, seldom
#     bash scripts/data-jobs/practice.sh edition --by <who> --reason <why> --site-line - < line.csv
#                                        # with the site's method walked over the past (D-667)
#
# The role (deploy/practice-role.sql, set by deploy/app-role.sh) cannot log in.
# Each run gives it a password of its own, good for 45 minutes, hands that to
# its container by name in the environment, and takes it away again: no file
# and no command line ever holds it.
#
# One run at a time, whoever starts it: a second one would take the first one's
# container and password away. It waits five minutes for the first to end.
#
# The container is apart from the model service: its own name, half a gigabyte
# of memory, the lowest processor weight. It is taken away when the run ends,
# when it is stopped, and, after a kill that left no time for that, by the next.
set -euo pipefail

cd "$(dirname "$0")/../.."

case "${1:-}" in
  coming | check | edition) ;;
  *)
    echo 'usage: bash scripts/data-jobs/practice.sh coming | check --edition N | edition --by WHO --reason WHY [--site-line - < FILE]' >&2
    exit 2
    ;;
esac

[ -f .env ] || { echo 'ERROR: no .env here' >&2; exit 1; }
# shellcheck source=deploy/env-file.sh
. ./deploy/env-file.sh
load_env_file ./.env
[ -n "${POSTGRES_USER:-}" ] && [ -n "${POSTGRES_DB:-}" ] ||
  { echo 'ERROR: POSTGRES_USER and POSTGRES_DB are not in .env' >&2; exit 1; }

CONTAINER=fmip-practice-job

owner_psql() {
  docker compose exec -T -e PRACTICE_PASSWORD postgres \
    psql -X -q -tA -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"
}

if command -v flock > /dev/null 2>&1; then
  exec 8>> "${PRACTICE_LOCK:-$HOME/.fmip-practice.lock}"
  flock -w "${PRACTICE_LOCK_WAIT:-300}" 8 ||
    { echo 'ERROR: another run of the practice command is still going' >&2; exit 1; }
fi

GIVEN=''
put_away() {
  docker rm -f "$CONTAINER" > /dev/null 2>&1 || true
  [ -n "$GIVEN" ] || return 0
  PRACTICE_PASSWORD='' owner_psql <<< 'ALTER ROLE fmip_practice NOLOGIN PASSWORD NULL;' > /dev/null 2>&1 ||
    echo 'WARNING: the practice role keeps its password until it runs out' >&2
}

PRACTICE_PASSWORD="$(openssl rand -hex 32)"
export PRACTICE_PASSWORD
docker rm -f "$CONTAINER" > /dev/null 2>&1 || true

# Before the password is given, so that a stop at any moment takes it back.
trap put_away EXIT
GIVEN=1
# The statement that holds the password is kept out of the log and the query statistics.
owner_psql << 'SQL' || { GIVEN=''; echo 'ERROR: no practice role to run as: bash deploy/app-role.sh makes it' >&2; exit 1; }
\getenv password PRACTICE_PASSWORD
SET pg_stat_statements.track = 'none';
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET log_min_error_statement = 'panic';
SELECT format('ALTER ROLE fmip_practice LOGIN PASSWORD %L VALID UNTIL %L',
              :'password', now() + interval '45 minutes')
\gexec
SQL

export DATABASE_URL="postgresql://fmip_practice:$PRACTICE_PASSWORD@postgres:5432/$POSTGRES_DB"
export MODEL_MEM_LIMIT=512m
# Only a run that asks for it reads this script's own input; a timer's has none to give.
exec 3< /dev/null
case " $* " in *' --site-line - '*) exec 3<&0 ;; esac
timeout -k 30 25m docker compose run --rm --no-deps -T --name "$CONTAINER" -e DATABASE_URL model \
  nice -n 19 python -m fmip_model.practice "$@" <&3
