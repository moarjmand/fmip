#!/usr/bin/env bash
# The signed-in smoke after a deploy (T-2023, readiness item 8d86a46b):
# sign in, read the session, try a prediction on a match already kicked off
# (409 locked: nothing is stored, so no consensus or rating counts it), read
# the account's prediction history, send a chat message to the account's own
# private conversation and remove it, sign out. Runs deploy/smoke-signed-in.mjs inside the api container.
#
#     bash deploy/smoke-signed-in.sh
#
# The account is an internal one: no friends, no public groups, and its id
# in the launch-measure internal-ids file so the launch numbers leave it out. Its credentials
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
# Never traced: a `bash -x` run would print the sourced credentials.
set +x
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

# 15 s per request inside; 150 s for the whole walk, so a hung api never
# holds the rollout lock for long.
timeout 150 docker compose exec -T \
  -e SMOKE_RUN -e SMOKE_IDENTIFIER -e SMOKE_PASSWORD -e SMOKE_CONVERSATION \
  api node --input-type=module - < deploy/smoke-signed-in.mjs
