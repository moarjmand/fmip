#!/usr/bin/env bash
# One command that says what this deployment can and cannot do (T-075).
#
#     bash deploy/check-setup.sh
#
# On the VPS, from /opt/fmip. It asks the running stack rather than reading
# files: which containers are healthy, whether the public site answers through
# Caddy, and -- from the API's own health endpoints -- whether e-mail, push, a
# language model, the daily channel post and match-data ingestion are on.
#
# Against an API you can already reach (a laptop running `node apps/api/dist/
# main.js`, or a tunnel), skip Docker entirely:
#
#     SETUP_CHECK_API=http://localhost:3001 bash deploy/check-setup.sh
#
# What it is for. Everything optional below is off on a new deployment and the
# product says so on the surface rather than pretending (rule 3). That is the
# designed state, so `off` is never a failure here -- the exit code is about
# the required half only. What this catches is the other thing: a credential
# filled in and its switch forgotten, which from outside looks exactly like
# having done nothing.
#
# It prints no secret. Every key, password and connection string is reported
# as `set` or `empty`, so the output can be pasted to whoever is helping.
#
# Exit 0: everything required is healthy. Exit 1: something required is not.

set -euo pipefail

cd "$(dirname "$0")/.."

if [ -f ./.env ]; then
  # Read as Compose reads it, never run as shell code (T-2110).
  # shellcheck source=deploy/env-file.sh
  . ./deploy/env-file.sh
  load_env_file ./.env
fi

REPORT="$(mktemp)"
trap 'rm -f "$REPORT"' EXIT

# The deployment's public origin, written one way for the whole report: with
# the port whenever it is not 443. A rehearsal runs on 8443, and a line saying
# `https://localhost` would name an address nothing answers on. The same value
# is what the site probe below asks for, so the report cannot describe a
# request it did not make.
public_origin() {
  if [ -z "${SITE_HOST:-}" ]; then
    echo '<SITE_HOST not set in .env>'
  elif [ "${HTTPS_PORT:-443}" = '443' ]; then
    echo "https://${SITE_HOST}"
  else
    echo "https://${SITE_HOST}:${HTTPS_PORT}"
  fi
}

failures=0
notes=()

# `label ...... STATE  detail`, so a column of states can be read at a glance.
row() {
  local label="$1" state="$2" detail="${3:-}" pad=''
  if [ "${#label}" -lt 30 ]; then
    pad="$(printf '%*s' "$((30 - ${#label}))" '' | tr ' ' '.')"
  fi
  printf '  %s%s %-7s %s\n' "$label" "$pad" "$state" "$detail"
}

require() { # label, state, detail -- anything but `ok` fails the run
  row "$1" "$2" "${3:-}"
  [ "$2" = 'ok' ] || failures=$((failures + 1))
}

value_of() { sed -n "s/^$1=//p" "$REPORT" | head -1; }

# A container's health, or its plain state when the image declares no check.
container_state() {
  local id
  id="$(docker compose ps -q "$1" 2>/dev/null | head -1)"
  if [ -z "$id" ]; then
    echo 'missing'
    return
  fi
  docker inspect --format \
    '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null ||
    echo 'unknown'
}

echo
echo "FMIP setup check -- $(date -u '+%Y-%m-%dT%H:%M:%SZ')"

# ---------------------------------------------------------------------------
# The report from inside the API.

if [ -n "${SETUP_CHECK_API:-}" ]; then
  echo "API: ${SETUP_CHECK_API}"
  SELF_BASE_URL="$SETUP_CHECK_API" node deploy/report-capabilities.mjs >"$REPORT" 2>/dev/null ||
    echo 'api=unreachable' >"$REPORT"
else
  echo "Site: $(public_origin)"
  docker compose exec -T api node - <deploy/report-capabilities.mjs >"$REPORT" 2>/dev/null ||
    echo 'api=unreachable' >"$REPORT"
fi

# ---------------------------------------------------------------------------
# Required: the deployment itself.

echo
echo 'Required'

if [ -z "${SETUP_CHECK_API:-}" ]; then
  if ! docker compose version >/dev/null 2>&1; then
    require 'Docker' 'MISSING' 'Docker Compose is not installed or not running here.'
  else
    for service in postgres redis model api web caddy; do
      state="$(container_state "$service")"
      case "$service:$state" in
        *:healthy) require "$service" 'ok' ;;
        # Every service in the production file declares a health check; a bare
        # `running` means an image that stopped declaring one, which is worth
        # saying rather than silently accepting as healthy.
        *:running) require "$service" 'ok' 'running, but reporting no health' ;;
        *:missing) require "$service" 'MISSING' 'not created -- run: docker compose up -d' ;;
        *) require "$service" 'FAILED' "$state -- run: docker compose logs --tail=50 $service" ;;
      esac
    done
  fi
fi

api_state="$(value_of api)"
if [ "$api_state" = 'ok' ]; then
  require 'API answers' 'ok' "up $(value_of api_uptime_seconds)s"
else
  require 'API answers' 'FAILED' 'the health endpoint did not answer'
fi

if [ -z "${SETUP_CHECK_API:-}" ] && [ -n "${SITE_HOST:-}" ]; then
  # The address that was actually asked, port and all -- one value, so what is
  # printed here and in the header above cannot drift apart.
  site_url="$(public_origin)/en"
  # curl prints 000 through -w itself when it cannot connect, then exits
  # non-zero; an `|| echo 000` on top of that made the code 000000, missed the
  # branch below and printed a bare number instead of what to check.
  headers="$(curl -sk -m 15 -o /dev/null -D - "$site_url" 2>/dev/null || true)"
  code="$(printf '%s\n' "$headers" | tr -d '\r' | awk 'toupper($1) ~ /^HTTP/ { c = $2 } END { print c }')"
  [ -n "$code" ] || code='000'
  # T-2111: Cloudflare's bot protection (Bot Fight Mode, 2026-12-11) answers
  # this server's own curl with a challenge, `cf-mitigated: challenge`. That is
  # Cloudflare doing its job, not the site failing: the row then says so and
  # asks the web app inside the stack instead (Caddy rightly drops a request
  # that does not come through Cloudflare).
  if [ "$code" = '403' ] && printf '%s' "$headers" | grep -qi '^cf-mitigated:'; then
    inner="$(docker compose exec -T web node -e 'fetch("http://localhost:3000/en").then((r) => console.log(r.status), () => console.log(0))' 2>/dev/null | tr -d '\r' || true)"
    if [ "$inner" = '200' ]; then
      require 'Public site' 'ok' "Cloudflare challenged this server's own request (bot protection); behind it the web app answered 200"
    else
      require 'Public site' 'FAILED' "Cloudflare challenged this server's own request, and the web app inside the stack answered ${inner:-nothing} -- run: docker compose logs --tail=50 web"
    fi
    code='challenged'
  fi
  case "$code" in
    challenged) ;;
    200) require 'Public site' 'ok' "$site_url answered 200" ;;
    000) require 'Public site' 'FAILED' "$site_url did not answer -- check the Cloudflare A record (proxied, pointing at this server) and SSL mode Full (strict), then that Caddy is up and the origin certificate matches its key" ;;
    *) require 'Public site' 'FAILED' "$site_url answered $code" ;;
  esac
fi

bus="$(value_of chat_bus)"
case "$bus" in
  connected) require 'Chat bus' 'ok' ;;
  '' | unknown) row 'Chat bus' 'unknown' 'the API did not answer' ;;
  *) require 'Chat bus' 'FAILED' "$bus -- chat messages will not arrive live" ;;
esac

if [ "$(value_of env_SESSION_SECRET)" = 'set' ]; then
  require 'Session secret' 'ok'
elif [ "$api_state" = 'ok' ]; then
  require 'Session secret' 'FAILED' 'SESSION_SECRET is empty -- nobody can stay signed in'
fi

# The compose file splices POSTGRES_PASSWORD into DATABASE_URL unencoded, and
# the connection-string parser refuses a password holding `/`, `?`, `#` or
# `%` -- "Invalid URL" from migrate, api and model alike, naming nothing in
# .env. `openssl rand -base64` produces a `/` about half the time. Read from
# .env itself, so it is said even when the API never came up to say anything.
if [ -n "${POSTGRES_PASSWORD:-}" ]; then
  case "$POSTGRES_PASSWORD" in
    */* | *'?'* | *'#'* | *%*)
      require 'Database password' 'FAILED' "POSTGRES_PASSWORD holds / ? # or %, which breaks DATABASE_URL -- make one with: openssl rand -hex 32 (docs/09-deploy.md §2)"
      ;;
    *) require 'Database password' 'ok' ;;
  esac
fi

# One of the pair alone would join one role's name to the other's password.
if [ -n "${APP_DB_USER:-}${APP_DB_PASSWORD:-}" ]; then
  if [ -n "${APP_DB_USER:-}" ] && [ -n "${APP_DB_PASSWORD:-}" ]; then
    require "The API's database role" 'ok'
  else
    require "The API's database role" 'FAILED' 'APP_DB_USER and APP_DB_PASSWORD go together: set both (deploy/app-role.sh) or neither'
  fi
fi

# ---------------------------------------------------------------------------
# Optional: each one off until someone turns it on, and the product says so.

echo
echo 'Optional -- off is a designed state, not a fault'

email="$(value_of email)"
if [ "$email" = 'configured' ]; then
  row 'E-mail' 'ON' "$(value_of email_provider)"
else
  row 'E-mail' 'off' 'nothing is e-mailed, including sign-up verification'
  if [ "$(value_of env_SMTP_URL)" = 'set' ]; then
    notes+=("E-mail: SMTP_URL is filled in but DELIVERY_EMAIL_PROVIDER is '$(value_of delivery_email_provider)'. Set it to smtp and restart the API.")
  else
    notes+=('E-mail: set SMTP_URL, DELIVERY_EMAIL_FROM and DELIVERY_EMAIL_PROVIDER=smtp in .env, then restart the API (docs/14-maintainer.md, T-330).')
  fi
  if [ "$(value_of env_DELIVERY_EMAIL_FROM)" = 'empty' ] && [ "$(value_of env_SMTP_URL)" = 'set' ]; then
    notes+=('E-mail: DELIVERY_EMAIL_FROM is empty. It is the visible sender, e.g. Stadiomind <no-reply@your-domain>.')
  fi
fi

push="$(value_of push)"
if [ "$push" = 'configured' ]; then
  row 'Push' 'ON' "$(value_of push_provider)"
else
  row 'Push' 'off' 'the toggle in Settings stays unavailable'
  if [ "$(value_of env_VAPID_PUBLIC_KEY)" = 'set' ] || [ "$(value_of env_VAPID_PRIVATE_KEY)" = 'set' ]; then
    notes+=("Push: VAPID keys are filled in but DELIVERY_PUSH_PROVIDER is '$(value_of delivery_push_provider)'. Set it to webpush and restart the API.")
  else
    notes+=('Push: generate the pair once with `docker compose run --rm --no-deps api npx web-push generate-vapid-keys`, put them in .env as VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY with VAPID_SUBJECT=mailto:you@your-domain and DELIVERY_PUSH_PROVIDER=webpush.')
  fi
fi

model_state="$(value_of language_model)"
if [ "$model_state" = 'configured' ]; then
  row 'Language model' 'ON' "$(value_of language_model_provider) / $(value_of language_model_name)"
else
  row 'Language model' 'off' 'every Phase 5 surface says so in a sentence'
  if [ "$(value_of env_ANTHROPIC_API_KEY)" = 'set' ] || [ "$(value_of env_MISTRAL_API_KEY)" = 'set' ] ||
    [ "$(value_of env_INTELLIGENCE_API_KEY)" = 'set' ]; then
    notes+=("Language model: a key is filled in but INTELLIGENCE_PROVIDER is '$(value_of intelligence_provider)'. Set it to the provider whose key you filled in (anthropic, mistral or openai_compatible) and restart the API.")
  else
    notes+=('Language model: set INTELLIGENCE_PROVIDER and that provider key in .env, then restart the API (docs/14-maintainer.md §9).')
  fi
fi

# The daily post of the model's forecasts to a public channel (T-525). It
# turns on by itself once both values are in .env; half of them stops the API
# at boot, so what is left to catch here is a channel with nothing to post it
# (the jobs off on this API) and a day the channel refused.
channel_post="$(value_of channel_post)"
case "$channel_post" in
  configured)
    post_provider="$(value_of channel_post_provider)"
    post_hour="$(value_of channel_post_hour)"
    last_day="$(value_of channel_post_last_day)"
    last_state="$(value_of channel_post_last_state)"
    if [ "$(value_of channel_post_scheduled)" != 'true' ]; then
      row 'Daily channel post' 'IDLE' "$post_provider -- configured, but this API does not run the jobs"
      notes+=("Daily channel post: the channel is configured but INGESTION_SCHEDULE is '$(value_of ingestion_schedule)'. The post runs with the other jobs: set INGESTION_SCHEDULE=on and run: bash deploy/rollout.sh api.")
    elif [ -z "$last_day" ]; then
      row 'Daily channel post' 'ON' "$post_provider, from ${post_hour}:00 UTC, nothing posted yet"
    else
      row 'Daily channel post' 'ON' "$post_provider, from ${post_hour}:00 UTC, $last_day $last_state"
      case "$last_state" in
        refused | failed)
          notes+=("Daily channel post: the post for $last_day was $last_state. The reason is in the API log: docker compose logs api | grep channel_post. A refusal is most often a bot that is not an administrator of the channel (docs/14-maintainer.md §10).")
          ;;
      esac
    fi
    ;;
  unknown)
    row 'Daily channel post' 'unknown' 'the API did not answer'
    ;;
  *)
    row 'Daily channel post' 'off' 'no channel is configured; nothing is posted'
    if [ "$(value_of env_TELEGRAM_BOT_TOKEN)" = 'set' ] || [ "$(value_of env_TELEGRAM_CHANNEL)" = 'set' ]; then
      notes+=('Daily channel post: TELEGRAM_BOT_TOKEN or TELEGRAM_CHANNEL is set but the running API does not read it -- it predates the daily post. Run: bash deploy/rollout.sh api.')
    else
      notes+=('Daily channel post: create a bot with @BotFather and a channel, make the bot an administrator that can post, put TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL in .env, then run: bash deploy/rollout.sh api (docs/14-maintainer.md §10, T-524).')
    fi
    ;;
esac

# Match highlights from Highlightly (T-1366, D-184). On by itself once
# HIGHLIGHTLY_KEY is in .env; it runs where the jobs run, and stores nothing
# until the competitions and teams it names are mapped -- which the newest
# run reports, because a feed that is on and placing nothing looks like a
# feed that is working.
case "$(value_of highlights_feed)" in
  configured)
    hl_spent="$(value_of highlights_requests_today)"
    hl_budget="$(value_of highlights_budget)"
    if [ "$(value_of highlights_scheduled)" != 'true' ]; then
      row 'Highlights' 'IDLE' "key set, but this API does not run the jobs"
      notes+=("Highlights: HIGHLIGHTLY_KEY is set but INGESTION_SCHEDULE is '$(value_of ingestion_schedule)'. The feed runs with the other jobs (docs/14-maintainer.md §13).")
    elif [ -z "$(value_of highlights_last_run)" ]; then
      row 'Highlights' 'ON' "every 2 hours, not run yet since the API started; ${hl_spent:-0} of ${hl_budget} requests today"
    else
      row 'Highlights' 'ON' "last run $(value_of highlights_last_run): $(value_of highlights_last_stored) stored; ${hl_spent:-0} of ${hl_budget} requests today"
      if [ "$(value_of highlights_last_unmapped_competitions)" != '0' ] || [ "$(value_of highlights_last_team_unmapped)" != '0' ]; then
        notes+=("Highlights: the last run could not place every clip -- $(value_of highlights_last_unmapped_competitions) competition(s) and $(value_of highlights_last_team_unmapped) clip(s) with a team not yet mapped to Highlightly. Map them with catalog.mjs --map --provider highlightly (docs/14-maintainer.md §13).")
      fi
    fi
    ;;
  unknown)
    if [ "$(value_of api)" = 'unreachable' ]; then
      row 'Highlights' 'unknown' 'the API did not answer'
    else
      row 'Highlights' 'unknown' 'the running API predates the feed (T-1366); run: bash deploy/rollout.sh api'
    fi
    ;;
  *)
    row 'Highlights' 'off' 'no HIGHLIGHTLY_KEY; the desk enters highlight pages by hand'
    ;;
esac

schedule="$(value_of ingestion_schedule)"
source_name="$(value_of ingestion_source)"
if [ -n "$source_name" ] && [ -n "$schedule" ] && [ "$schedule" != 'off' ]; then
  # A schedule that is on and a catalogue that is empty look identical from
  # the environment alone, and they are opposite states: the second fetches
  # nothing at all. A freshly migrated database holds no competition, so this
  # is what a first deployment reads until somebody adds one.
  mapped="$(value_of pollable_competitions)"
  seasons="$(value_of pollable_current_seasons)"
  provider="$(value_of pollable_provider)"
  if [ "$mapped" = 'unknown' ]; then
    row 'Match data' 'ON' "$source_name, schedule $schedule"
  elif [ -z "$provider" ]; then
    # The environment and the resolved source can disagree: a value the
    # resolver refused -- a missing key, a profile whose recordings are not in
    # this build -- leaves the switch reading `on` with nothing behind it.
    # Repeat the API's own reason rather than the two variables.
    row 'Match data' 'IDLE' "$source_name, schedule $schedule -- no provider serves the fixtures job"
    notes+=("Match data: $(value_of pollable_reason). The switch is on and nothing is behind it, so no fixture will be fetched until that is resolved (docs/14-maintainer.md §2).")
  elif [ "$mapped" = '0' ]; then
    row 'Match data' 'IDLE' "$source_name, schedule $schedule -- but nothing is mapped to poll"
    notes+=("Match data: the schedule is on and no competition is mapped to $provider, so the jobs ask for nothing and no fixture will ever appear. Add one on the server: docker compose run --rm migrate node scripts/catalog.mjs --add-competition ... then --add-season --current (docs/14-maintainer.md §2).")
  elif [ "$seasons" = '0' ]; then
    row 'Match data' 'IDLE' "$source_name, schedule $schedule -- $mapped mapped, none with a current season"
    notes+=('Match data: every mapped competition is without a current season, so the jobs poll nothing. Add one with `node scripts/catalog.mjs --add-season --current` (docs/14-maintainer.md §2).')
  else
    row 'Match data' 'ON' "$source_name, schedule $schedule, $seasons of $mapped competition(s) in season"
    # What today has cost against the plan (T-501): the provider counts every
    # request, and a ceiling of our own turns an overrun into a partial run
    # rather than the provider's refusal mid-match.
    spent="$(value_of requests_today)"
    budget="$(value_of request_budget)"
    if [ "$spent" != 'unknown' ] && [ -n "$spent" ]; then
      row 'Requests today' "$spent" "since 00:00 UTC${budget:+, of a ceiling of $budget}"
    fi
  fi
else
  row 'Match data' 'off' 'no fixture, score or table is being fetched'
  if [ "$(value_of env_API_FOOTBALL_KEY)" = 'set' ] || [ "$(value_of env_FOOTBALL_DATA_ORG_KEY)" = 'set' ] ||
    [ "$(value_of env_HIGHLIGHTLY_KEY)" = 'set' ]; then
    notes+=("Match data: a provider key is filled in but INGESTION_SOURCE='$source_name' and INGESTION_SCHEDULE='$schedule'. Name the source and give it a schedule, then restart the API.")
  else
    notes+=('Match data: this waits on the purchase in docs/14-maintainer.md §2 (T-100). Until then the product shows the coverage state rather than an empty page.')
  fi
fi

# English stories from GNews' free plan (T-1367, D-185): off until a key is in
# .env, and then it runs with the other jobs. What it fetched is on the
# console's news sources page, on the GNews row.
if [ "$(value_of env_GNEWS_API_KEY)" = 'set' ]; then
  if [ "$schedule" = 'on' ]; then
    row 'English news (GNews)' 'ON' 'free plan; see Admin -> News sources, the GNews row'
  else
    row 'English news (GNews)' 'IDLE' "the key is set but INGESTION_SCHEDULE is '$schedule'"
    notes+=("English news (GNews): it runs with the other jobs. Set INGESTION_SCHEDULE=on and run: bash deploy/rollout.sh api.")
  fi
else
  row 'English news (GNews)' 'off' 'English stories come from the publishers'"'"' feeds only'
  notes+=('English news (GNews): create a free account at gnews.io, put its key in .env as GNEWS_API_KEY, then run: bash deploy/rollout.sh api (docs/14-maintainer.md §14, D-185).')
fi

# Backups. `07-backups.md` opens with "a database without a backup is not in
# production", and nothing above this line would notice their absence: every
# container is healthy on a deployment that has never written a dump. Read from
# the directory the scripts write to rather than from a switch, because a timer
# that is installed and failing looks exactly like one that is working. And
# from the watchdog's `backup` condition (D-101, D-157), which is what sees a
# dump written here but refused by the remote, or WAL that stopped shipping:
# then the run fails (T-1427, D-219), because a deployment whose copies stopped
# leaving the machine is not healthy. The decision is deploy/backup-verdict.sh.
# shellcheck source=deploy/backup-verdict.sh
. deploy/backup-verdict.sh
backup_dir="${BACKUP_DIR:-./backups}"
newest_dump=''
dump_age_h=''
if [ -d "$backup_dir" ]; then
  newest_dump="$(ls -t "$backup_dir"/fmip-*.dump 2>/dev/null | head -1 || true)"
fi
if [ -n "$newest_dump" ]; then
  dump_age_h=$((($(date -u +%s) - $(date -r "$newest_dump" +%s)) / 3600))
fi
watchdog_backup=''
if [ -z "${SETUP_CHECK_API:-}" ] && [ -n "${POSTGRES_USER:-}" ]; then
  watchdog_backup="$(docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-fmip}" -tA -F '|' -c \
    "SELECT level, to_char(since AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), coalesce(note, '')
       FROM watchdog_condition WHERE key = 'backup'" 2>/dev/null | tr -d '\r' | head -1 || true)"
fi
wd_level='' wd_since='' wd_note=''
if [ -n "$watchdog_backup" ]; then
  IFS='|' read -r wd_level wd_since wd_note <<<"$watchdog_backup"
fi
backup_line=''
backup_failed=0
backup_line="$(backup_verdict "$dump_age_h" "${BACKUP_RCLONE_REMOTE:-}" "$wd_level" "$wd_since" "$wd_note" "$backup_dir")" ||
  backup_failed=1
IFS='|' read -r backup_state backup_detail backup_note <<<"$backup_line"
if [ "$backup_failed" -eq 1 ]; then
  require 'Backups' "$backup_state" "$backup_detail"
else
  row 'Backups' "$backup_state" "$backup_detail"
fi
if [ -n "$backup_note" ]; then
  notes+=("$backup_note")
fi

# The restore drill (T-805): whether the monthly timer is installed, and what
# the newest drill recorded in backup_run -- the same record the watchdog's
# `restore_drill` condition reads. A timer on a machine without systemd (a
# laptop) is simply not reported as on.
drill_timer='timer off'
if command -v systemctl >/dev/null 2>&1 &&
  [ "$(systemctl is-enabled fmip-restore-drill.timer 2>/dev/null || true)" = 'enabled' ]; then
  drill_next="$(systemctl show -p NextElapseUSecRealtime --value fmip-restore-drill.timer 2>/dev/null || true)"
  drill_timer="timer on${drill_next:+, next $drill_next}"
fi
drill_last=''
if [ -z "${SETUP_CHECK_API:-}" ] && [ -n "${POSTGRES_USER:-}" ]; then
  drill_last="$(docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-fmip}" -tA -F '|' -c \
    "SELECT CASE WHEN ok THEN 'passed' ELSE 'FAILED' END, (extract(epoch FROM now() - finished_at) / 86400)::int, coalesce(subject, '')
       FROM backup_run WHERE kind = 'restore_drill' ORDER BY finished_at DESC, id DESC LIMIT 1" 2>/dev/null | tr -d '\r' || true)"
fi
if [ -n "$drill_last" ]; then
  IFS='|' read -r drill_outcome drill_days drill_dump <<<"$drill_last"
  if [ "$drill_outcome" = 'FAILED' ]; then
    row 'Restore drill' 'FAILED' "${drill_days}d ago on $drill_dump, $drill_timer"
    notes+=("Restore drill: the newest drill failed. That is the week's first task: journalctl -u fmip-restore-drill -n 100, then the checklist in docs/07-backups.md.")
  elif [ "$drill_days" -gt 35 ]; then
    row 'Restore drill' 'STALE' "passed ${drill_days}d ago, $drill_timer"
    notes+=('Restore drill: no drill has passed for more than five weeks. systemctl status fmip-restore-drill.timer (docs/07-backups.md).')
  else
    row 'Restore drill' 'ON' "passed ${drill_days}d ago on $drill_dump, $drill_timer"
  fi
else
  row 'Restore drill' "$([ "$drill_timer" = 'timer off' ] && echo off || echo ON)" "no drill recorded yet, $drill_timer"
fi
if [ "$drill_timer" = 'timer off' ]; then
  notes+=('Restore drill: install scripts/backup/fmip-restore-drill.timer so the off-provider copy is restored and checked every month (docs/07-backups.md).')
fi

if [ "$(value_of demonstration_data)" = 'on' ]; then
  row 'Demonstration data' 'ON' 'seeded fixtures are labelled as such -- turn off on a real deployment'
fi

# The console publisher's forced command (T-1927): the installed gate against
# the repository's copy, by sha256 (T-2117). Read only; the decision is
# deploy/console-gate-verdict.sh.
# shellcheck source=deploy/console-gate-verdict.sh
. deploy/console-gate-verdict.sh
IFS='|' read -r gate_state gate_detail gate_note \
  <<<"$(console_gate_verdict /usr/local/bin/fmip-console-gate deploy/fmip-console-gate)"
row 'Console gate' "$gate_state" "$gate_detail"
if [ -n "$gate_note" ]; then
  notes+=("$gate_note")
fi

# ---------------------------------------------------------------------------

if [ "${#notes[@]}" -gt 0 ]; then
  echo
  echo 'To turn the off ones on'
  for note in "${notes[@]}"; do
    printf '  - %s\n' "$note"
  done
fi

echo
if [ "$failures" -eq 0 ]; then
  echo 'PASS -- everything required is healthy.'
else
  echo "FAIL -- $failures required check(s) did not pass; the lines marked above say what to run." >&2
  exit 1
fi
