#!/usr/bin/env bash
# The signed-in smoke after a deploy (T-2023, readiness item 8d86a46b):
# sign in, read the session, predict on a match tomorrow, read it back, send a
# chat message to the account's own private conversation and remove it, sign
# out. Runs deploy/smoke-signed-in.mjs inside the api container.
#
#     bash deploy/smoke-signed-in.sh
#
# The account is an internal one (no friends, no public groups, kept out of
# the leaderboards by the launch-measure internal-ids file). Its credentials
# live only in $HOME/.fmip-smoke on the server, mode 600, written by the
# maintainer:
#
#     SMOKE_IDENTIFIER='<username or e-mail>'
#     SMOKE_PASSWORD='<password>'
#     SMOKE_CONVERSATION='<uuid of a private conversation the account is in>'
#
# Nothing prints them: they reach the container by name (`exec -e NAME`),
# never on a command line. Exit 0 passed, 1 a step failed, 3 not configured
# (also when the file is missing or readable by others).
set -euo pipefail
cd "$(dirname "$0")/.."

FILE="${FMIP_SMOKE_FILE:-$HOME/.fmip-smoke}"
if [ ! -f "$FILE" ]; then
  echo "SMOKE SKIP: $FILE does not exist"
  exit 3
fi
mode=$(stat -c %a "$FILE" 2>/dev/null || echo unknown)
if [ "$mode" != "600" ] && [ "$mode" != "400" ]; then
  echo "SMOKE SKIP: $FILE must be mode 600 (is $mode)"
  exit 3
fi

set -a
# shellcheck disable=SC1090
. "$FILE"
set +a
export SMOKE_RUN=1

docker compose exec -T \
  -e SMOKE_RUN -e SMOKE_IDENTIFIER -e SMOKE_PASSWORD -e SMOKE_CONVERSATION \
  api node --input-type=module - < deploy/smoke-signed-in.mjs
