#!/usr/bin/env bash
# The module and provider boundaries, read-only, for the architect (T-1684); the check itself, and
# what counts as a crossing, are in boundary-check.mjs beside this file (T-2240).
#
#     bash .claude/skills/fmip-architecture/boundary-check.sh

set -uo pipefail
exec node "$(dirname "$0")/boundary-check.mjs" "$@"
