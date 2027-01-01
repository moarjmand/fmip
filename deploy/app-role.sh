#!/usr/bin/env bash
# The API's own database role (T-2270, D-563): rows, not structure. And the
# practice command's (T-2506, D-665), which has no password of its own here:
# practice-role.sql says what it may do, scripts/data-jobs/practice.sh runs as it.
#
#     bash deploy/app-role.sh            # make the role, grant, check (run it again after a restore)
#     bash deploy/app-role.sh --check    # only check what it may and may not do
#
# The first run makes the password with openssl and writes APP_DB_USER and
# APP_DB_PASSWORD to .env, printing neither. The running API is not touched:
# it takes the role at the next `bash deploy/rollout.sh api`. To go back,
# remove both lines from .env and run that rollout again.
set -euo pipefail

cd "$(dirname "$0")/.."

die() {
  echo "ERROR: $*" >&2
  exit 1
}

check_only=0
case "${1:-}" in
  '') ;;
  --check) check_only=1 ;;
  *) die "unknown argument: $1" ;;
esac

[ -f .env ] || die 'no .env here'
# shellcheck source=deploy/env-file.sh
. ./deploy/env-file.sh
load_env_file ./.env
[ -n "${POSTGRES_USER:-}" ] && [ -n "${POSTGRES_DB:-}" ] || die 'POSTGRES_USER and POSTGRES_DB are not in .env'

APP_DB_USER="${APP_DB_USER:-}"
APP_DB_PASSWORD="${APP_DB_PASSWORD:-}"
new=0
if [ -z "$APP_DB_USER" ] && [ -z "$APP_DB_PASSWORD" ]; then
  [ "$check_only" -eq 0 ] || die 'the role is not set up: APP_DB_USER is not in .env'
  APP_DB_USER=fmip_app
  APP_DB_PASSWORD="$(openssl rand -hex 32)"
  new=1
elif [ -z "$APP_DB_USER" ] || [ -z "$APP_DB_PASSWORD" ]; then
  die 'APP_DB_USER and APP_DB_PASSWORD go together: .env has only one of them'
fi
[ "$APP_DB_USER" != "$POSTGRES_USER" ] || die 'APP_DB_USER is the owner itself'
[[ $APP_DB_USER =~ ^[a-z_][a-z0-9_]*$ ]] || die 'APP_DB_USER must be a plain lower-case name'
[[ $APP_DB_PASSWORD =~ ^[A-Za-z0-9]+$ ]] || die 'APP_DB_PASSWORD must be letters and digits (it goes into a URL)'
export APP_DB_USER APP_DB_PASSWORD

if [ "$check_only" -eq 0 ]; then
  docker compose exec -T -e APP_DB_USER -e APP_DB_PASSWORD postgres \
    psql -X -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" < deploy/app-role.sql
  docker compose exec -T postgres \
    psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" < deploy/practice-role.sql
  echo 'the roles are there and their grants are set'
fi

# As the role itself, over the network name the API uses, so the password is
# proved too (the container's own socket and loopback ask for none).
docker compose exec -T -e APP_DB_USER -e APP_DB_PASSWORD -e APP_DB_NAME="$POSTGRES_DB" postgres \
  sh -c 'PGPASSWORD="$APP_DB_PASSWORD" exec psql -X -q -t -A -h "$(hostname -i | cut -d" " -f1)" -U "$APP_DB_USER" -d "$APP_DB_NAME"' \
  < deploy/app-role-check.sql

if [ "$new" -eq 1 ]; then
  # Written only once the role exists and has passed its check, so no later
  # rollout can put the API on one that did not. Compose must not read half a
  # file: a whole copy takes its place.
  trap 'rm -f .env.app-role' EXIT
  cp -p .env .env.app-role
  chmod 600 .env.app-role
  printf '\n# The API'"'"'s own database role (deploy/app-role.sh, T-2270)\nAPP_DB_USER=%s\nAPP_DB_PASSWORD=%s\n' \
    "$APP_DB_USER" "$APP_DB_PASSWORD" >> .env.app-role
  mv .env.app-role .env
  echo 'APP_DB_USER and APP_DB_PASSWORD are in .env'
fi
