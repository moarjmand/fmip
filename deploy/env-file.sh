#!/usr/bin/env bash
# load_env_file <file>: the compose project's .env into this shell, exported,
# read the way Docker Compose reads it -- each KEY=VALUE line taken literally --
# and never run as shell code (T-2110). Sourcing the file made bash parse every
# value: `DELIVERY_EMAIL_FROM=Stadiomind <name@example.com>`, which Compose
# reads fine, stopped every script that read .env (rollout, check-setup,
# verify-rollout, backup, pitr, restore-drill) with a syntax error.
#
# A line is `KEY=VALUE` or `export KEY=VALUE`, KEY a shell name; blank lines and
# lines starting with `#` are skipped, as is anything else. A carriage return is
# dropped (a file saved on Windows). A value in double or single quotes is the
# text between them, a trailing ` # comment` after the closing quote ignored;
# an unquoted value ends before ` #` and loses trailing spaces. Nothing is
# expanded: `$` and backslashes are kept as written. Exit 1 when the file is
# missing.
load_env_file() {
  local file=$1 line key value
  [ -f "$file" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    [[ $line =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    key=${BASH_REMATCH[2]}
    value=${BASH_REMATCH[3]}
    if [[ $value =~ ^\"([^\"]*)\"[[:space:]]*(#.*)?$ ]]; then
      value=${BASH_REMATCH[1]}
    elif [[ $value =~ ^\'([^\']*)\'[[:space:]]*(#.*)?$ ]]; then
      value=${BASH_REMATCH[1]}
    else
      [[ $value =~ ^(.*[^[:space:]])?[[:space:]]+#.*$ ]] && value=${BASH_REMATCH[1]}
      value=${value%"${value##*[![:space:]]}"}
    fi
    printf -v "$key" '%s' "$value"
    export "${key?}"
  done < "$file"
}
