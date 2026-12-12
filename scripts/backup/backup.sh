#!/usr/bin/env bash
# Dumps the FMIP database, writes a manifest the restore drill can check
# against, copies both off-provider, and prunes old copies (T-072, D-032).
#
#     bash scripts/backup/backup.sh
#
# Runs anywhere the compose stack runs: the VPS (from the systemd timer in this
# directory) or a developer machine. Needs docker; pg_dump runs inside the
# postgres container, rclone inside its official image, so nothing else is
# installed on the host.
#
# Settings, all from .env (see .env.example and docs/07-backups.md):
#   BACKUP_DIR               local directory for dumps            (default ./backups)
#   BACKUP_KEEP_LOCAL_DAYS   local copies older than this go      (default 7)
#   BACKUP_RCLONE_REMOTE     rclone destination, e.g. offsite:fmip-backups
#                            (unset = local only, and the script says so)
#   BACKUP_KEEP_REMOTE_DAYS  remote copies older than this go     (default 90)
#   BACKUP_REMOTE_BUDGET_GB  the newest remote dumps are kept so the whole remote (media and base too) stays within this many GiB,
#                            the rest go (default 7; 0 = no budget; T-1487, D-259)
#   BACKUP_REMOTE_MIN_COPIES never fewer remote dumps than this, budget or not (default 3)
#   BACKUP_RCLONE_CONFIG     rclone.conf with the remote          (default ~/.config/rclone/rclone.conf)
#   BACKUP_MEDIA_VOLUME      the media volume copied to <remote>/media/ (default fmip_media,
#                            `off` skips it; T-1341)
#   PG_ARCHIVE_MODE          `on`: also the weekly base backup of point-in-time
#                            recovery (pitr.sh base --if-due; T-845, D-157)
#
# Every run, pass or fail, ends with a row in the `backup_run` table (T-805),
# which the API's watchdog reads for its `backup` condition, and a successful
# one with the remote's whole size for `backup_size` (T-1997). BACKUP_RECORD=off
# skips that (a rehearsal against a database without the table).

set -euo pipefail

cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  echo "ERROR: .env not found. Run: cp .env.example .env" >&2
  exit 1
fi

# Carriage returns are stripped first (a .env saved by a Windows editor).
# Read as Compose reads it, never run as shell code (T-2110).
# shellcheck source=deploy/env-file.sh
. ./deploy/env-file.sh
load_env_file ./.env
# shellcheck source=scripts/backup/lib.sh
. scripts/backup/lib.sh

BACKUP_DIR="${BACKUP_DIR:-./backups}"
BACKUP_KEEP_LOCAL_DAYS="${BACKUP_KEEP_LOCAL_DAYS:-7}"
BACKUP_KEEP_REMOTE_DAYS="${BACKUP_KEEP_REMOTE_DAYS:-90}"
BACKUP_REMOTE_BUDGET_GB="${BACKUP_REMOTE_BUDGET_GB:-7}"
BACKUP_REMOTE_MIN_COPIES="${BACKUP_REMOTE_MIN_COPIES:-3}"
BACKUP_RCLONE_CONFIG="${BACKUP_RCLONE_CONFIG:-$HOME/.config/rclone/rclone.conf}"
BACKUP_MEDIA_VOLUME="${BACKUP_MEDIA_VOLUME:-fmip_media}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="fmip-$STAMP"
mkdir -p "$BACKUP_DIR"
DUMP="$BACKUP_DIR/$NAME.dump"
MANIFEST="$BACKUP_DIR/$NAME.manifest"
STARTED="$(utc_now)"
STEP='start'

# A run that stops early still says so where the API can read it (T-805):
# the watchdog then raises `backup` at once rather than after 26 quiet hours.
on_exit() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    record_run backup false "$NAME.dump" "backup.sh stopped with status $status during: $STEP" "$STARTED" || true
  fi
}
trap on_exit EXIT

psql_src() {
  docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -v ON_ERROR_STOP=1 "$@"
}

STEP='snapshot'
# The dump and the manifest's counts read one snapshot (T-1712): a session
# holds a REPEATABLE READ transaction open, exports its snapshot, pg_dump
# dumps exactly that, and the counts below are taken in the same session.
# Counting after the dump let the feed's writes in between (2 incidents and 4
# ingest runs on 2026-11-02) fail a drill of a sound dump.
coproc SNAP { psql_src -q; }
echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();" >&"${SNAP[1]}"
read -r SNAPSHOT <&"${SNAP[0]}"
SNAPSHOT="${SNAPSHOT%$'\r'}"
[ -n "$SNAPSHOT" ] || { echo "no snapshot exported" >&2; exit 1; }

# Puts what the snapshot's session answers to $1, up to a marker line, in
# SNAP_OUT. Never call it in $( ) or a pipeline: a subshell does not have the
# coprocess's descriptors.
snap_query() {
  printf '%s;\nSELECT %s;\n' "$1" "'__end__'" >&"${SNAP[1]}"
  SNAP_OUT=''
  local line
  while read -r line <&"${SNAP[0]}"; do
    line="${line%$'\r'}"
    [ "$line" = '__end__' ] && return 0
    SNAP_OUT+="$line"$'\n'
  done
  return 1
}

STEP='pg_dump'
echo "==> pg_dump $POSTGRES_DB -> $DUMP (snapshot $SNAPSHOT)"
# Custom format: compressed, restorable table by table, and pg_restore can
# list its contents. --no-owner/--no-privileges so a restore into a database
# owned by another role (the drill, a new VPS) needs no role juggling.
# zstd at level 9 (T-1487): a third smaller than gzip at 6 on the feed's
# largest tables, so more days fit the off-provider budget.
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --snapshot="$SNAPSHOT" --format=custom --compress=zstd:9 --no-owner --no-privileges > "$DUMP"

STEP='manifest'
echo "==> manifest $MANIFEST"
# Exact row counts of every table in the application schemas, in the dump's
# own snapshot. The drill recomputes them on the restored copy; a mismatch
# fails the drill. n_live_tup would be an estimate, so this generates one
# COUNT(*) per table instead.
snap_query "
  SELECT string_agg(
           format('SELECT %L AS t, count(*) AS n FROM %I.%I', schemaname || '.' || tablename, schemaname, tablename),
           ' UNION ALL ' ORDER BY schemaname, tablename)
    FROM pg_tables WHERE schemaname IN ('public', 'training')"
COUNT_SQL="${SNAP_OUT%$'\n'}"
snap_query "SELECT 'migration ' || name FROM schema_migration ORDER BY id"
MIGRATIONS="$SNAP_OUT"
snap_query "$COUNT_SQL"
COUNTS="$SNAP_OUT"
echo "COMMIT;" >&"${SNAP[1]}"
{
  echo "database $POSTGRES_DB"
  echo "dumped_at $STAMP"
  echo "pg_dump $(docker compose exec -T postgres pg_dump --version | tr -d '\r')"
  printf '%s' "$MIGRATIONS"
  printf '%s' "$COUNTS" | tr '|' ' ' | sed 's/^/rows /'
  echo "size $(wc -c < "$DUMP")"
  echo "sha256 $(sha256sum "$DUMP" | cut -d' ' -f1)"
} | tr -d '\r' > "$MANIFEST"
exec {SNAP[1]}>&-
wait "${SNAP_PID:-}" 2>/dev/null || true

TABLES="$(grep -c '^rows ' "$MANIFEST")"
ROWS="$(awk '/^rows /{s+=$3} END{print s+0}' "$MANIFEST")"
echo "    $TABLES tables, $ROWS rows, $(grep -c '^migration ' "$MANIFEST") migrations, $(grep '^size ' "$MANIFEST" | cut -d' ' -f2) bytes"

# A size budget as well as an age (T-1487, D-259): a free remote has a hard
# cap, and a dump grows with the data. The newest dumps are kept while they
# fit BACKUP_REMOTE_BUDGET_GB (the whole remote, media and base included)
# less $1 bytes, never fewer than
# BACKUP_REMOTE_MIN_COPIES; each older dump goes with its manifest. Names carry
# the time, so a reverse sort puts the newest first. Called before the upload
# with the new dump's size as $1 (T-1724) and after it with 0: on 2026-11-02 an
# extra manual copy filled B2's storage cap, and since pruning ran only after a
# successful upload, no later run could upload, and so none could prune.
prune_to_budget() {
  [ "$BACKUP_REMOTE_BUDGET_GB" != '0' ] || return 0
  local reserve=$1 path size kept=0 used=0 full=no budget total dumps other
  STEP='remote budget'
  # The budget is the whole remote's (T-1724): media/ and the point-in-time
  # base live beside the dumps and count against the same cap, so on
  # 2026-11-03 7 GiB of dumps plus 2.2 GB of the rest still hit B2's 10 GB.
  total="$(rclone size --json "$BACKUP_RCLONE_REMOTE/" | sed -E 's/.*"bytes":([0-9]+).*/\1/')"
  dumps="$(rclone size --json --max-depth 1 --include 'fmip-*.dump' "$BACKUP_RCLONE_REMOTE/" | sed -E 's/.*"bytes":([0-9]+).*/\1/')"
  other=$(( total - dumps ))
  budget=$(( BACKUP_REMOTE_BUDGET_GB * 1024 * 1024 * 1024 - reserve - other ))
  echo "==> keep the newest remote dumps within ${BACKUP_REMOTE_BUDGET_GB} GiB for the whole remote, less $other bytes of other files and $reserve bytes for the new dump (at least $BACKUP_REMOTE_MIN_COPIES)"
  while read -r path size; do
    [ -n "$path" ] || continue
    # Once one dump does not fit, every older one goes too: the copies kept
    # are always the newest run of days, never a gap with an old one behind it.
    if [ "$kept" -lt "$BACKUP_REMOTE_MIN_COPIES" ] ||
       { [ "$full" = no ] && [ $(( used + size )) -le "$budget" ]; }; then
      kept=$(( kept + 1 ))
      used=$(( used + size ))
    else
      full=yes
      echo "    over budget: $path"
      rclone deletefile "$BACKUP_RCLONE_REMOTE/$path"
      rclone deletefile "$BACKUP_RCLONE_REMOTE/${path%.dump}.manifest" || true
    fi
  done < <(rclone lsf --max-depth 1 --files-only --format 'ps' --separator ' ' \
             --include 'fmip-*.dump' "$BACKUP_RCLONE_REMOTE/" | sort -r)
  echo "    kept $kept dumps, $used bytes"
}

# --- off-provider copy (rclone() is in lib.sh) --------------------------------
STEP='off-provider copy'
if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
  if [ ! -f "$BACKUP_RCLONE_CONFIG" ]; then
    echo "ERROR: BACKUP_RCLONE_REMOTE is set but $BACKUP_RCLONE_CONFIG does not exist" >&2
    exit 1
  fi
  prune_to_budget "$(grep '^size ' "$MANIFEST" | cut -d' ' -f2)"
  STEP='off-provider copy'
  echo "==> off-provider copy -> $BACKUP_RCLONE_REMOTE"
  # --no-check-dest (T-1719): each name is new, so there is nothing on the
  # remote to compare with, and the per-file check is a download-class request
  # (a HEAD). On B2's free tier that cap is shared with the restore drill's
  # download: on 2026-11-02 the drill used it up and the upload of the day's
  # dump failed on the check alone ("failed to HEAD for download: 403"). The
  # upload's own hash is still checked by rclone, and the size is re-read below.
  rclone copy --no-check-dest "/data/$NAME.dump" "$BACKUP_RCLONE_REMOTE/"
  rclone copy --no-check-dest "/data/$NAME.manifest" "$BACKUP_RCLONE_REMOTE/"
  # Re-read what landed. size and sha256 come back from the remote, not from the
  # local file, so a truncated upload fails here rather than on restore day.
  # By listing the folder, not by naming the file (T-1719): naming one file is
  # a per-file lookup that B2 counts against the same daily download cap, and
  # on 2026-11-02 it answered 0 bytes for a dump that had landed whole.
  REMOTE_SIZE="$(rclone size --json --max-depth 1 --include "$NAME.dump" "$BACKUP_RCLONE_REMOTE/" | sed -E 's/.*"bytes":([0-9]+).*/\1/')"
  LOCAL_SIZE="$(grep '^size ' "$MANIFEST" | cut -d' ' -f2)"
  if [ "$REMOTE_SIZE" != "$LOCAL_SIZE" ]; then
    echo "ERROR: remote copy is $REMOTE_SIZE bytes, local dump is $LOCAL_SIZE" >&2
    exit 1
  fi
  echo "    verified $REMOTE_SIZE bytes on the remote"
  echo "==> prune remote copies older than $BACKUP_KEEP_REMOTE_DAYS days"
  # Only the top level: media/ and the point-in-time copies keep their own rules.
  rclone delete --max-depth 1 --min-age "${BACKUP_KEEP_REMOTE_DAYS}d" "$BACKUP_RCLONE_REMOTE/"

  prune_to_budget 0
  COPIES="off-provider copy verified, $REMOTE_SIZE bytes"

  # --- crests, logos, player and news photos (T-1341) -------------------------
  # Not in the database: files in the media volume (T-1320, T-1322). Copied,
  # never synced, so a file deleted on the server is still on the remote;
  # rclone sends only what is new or changed, so a day costs that day's files.
  # The whole volume, deliberately: that includes `console-requests/`, the
  # pictures on the agents console's teammate requests (T-1731, D-357), which
  # are private. They may go only to a private copy, and this one is: the
  # remote is an rclone crypt remote, so names and bytes are encrypted before
  # they leave the server. They count toward BACKUP_REMOTE_BUDGET_GB with the
  # rest of media/ (prune_to_budget measures the whole remote).
  STEP='media copy'
  if [ "$BACKUP_MEDIA_VOLUME" != 'off' ] && docker volume inspect "$BACKUP_MEDIA_VOLUME" > /dev/null 2>&1; then
    echo "==> media $BACKUP_MEDIA_VOLUME -> $BACKUP_RCLONE_REMOTE/media/"
    # Size and modification time, not --checksum: a crypt remote keeps no hash
    # it shares with the source, and rclone falls back with a notice.
    rclone_media copy /media "$BACKUP_RCLONE_REMOTE/media/"
    MEDIA_COUNT="$(rclone_media size --json "$BACKUP_RCLONE_REMOTE/media/" | sed -E 's/.*"count":([0-9]+).*/\1/')"
    echo "    $MEDIA_COUNT media files on the remote"
    COPIES="$COPIES; $MEDIA_COUNT media files"
  else
    echo "    media: volume $BACKUP_MEDIA_VOLUME not found or off; not copied"
  fi
else
  echo "WARNING: BACKUP_RCLONE_REMOTE is not set; this copy exists only on this machine." >&2
  echo "         A backup on the same provider as the database is not a backup (D-032)." >&2
  COPIES='local only, BACKUP_RCLONE_REMOTE is not set'
fi

# --- weekly base backup for point-in-time recovery (T-845, D-157) -----------
# Only with archiving on. pitr.sh decides whether a week has passed since the
# newest base on the remote, so a missed Sunday is made up the next day; a
# failure fails this run, and the watchdog's `backup` condition says so.
if [ "${PG_ARCHIVE_MODE:-off}" = 'on' ]; then
  STEP='base backup when due (pitr.sh base --if-due)'
  echo "==> point-in-time recovery: weekly base backup"
  BASE_LOG="$(mktemp)"
  bash scripts/backup/pitr.sh base --if-due | tee "$BASE_LOG"
  COPIES="$COPIES; $(grep -E '^base backup not due|^    base-' "$BASE_LOG" | head -n 1 | sed 's/^ *//')"
  rm -f "$BASE_LOG"
fi

# --- the remote's whole size, for the watchdog's `backup_size` (T-1997) -------
# Measured last, after the media and the base backup, so it is what the remote
# holds until tomorrow's run: the API reads it from backup_run.remote_bytes
# against the remote's 10 GB cap. A listing, like prune_to_budget's; failing to
# measure is not the backup failing, it only leaves the size unrecorded.
REMOTE_BYTES=''
if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
  STEP='remote size'
  if REMOTE_BYTES="$(rclone size --json "$BACKUP_RCLONE_REMOTE/" | sed -E 's/.*"bytes":([0-9]+).*/\1/')" &&
     [[ "$REMOTE_BYTES" =~ ^[0-9]+$ ]]; then
    echo "==> the remote holds $REMOTE_BYTES bytes"
    COPIES="$COPIES; remote $REMOTE_BYTES bytes"
  else
    echo "WARNING: the remote's size could not be read; the watchdog keeps the last one it has" >&2
    REMOTE_BYTES=''
  fi
fi

STEP='local prune'
echo "==> prune local copies older than $BACKUP_KEEP_LOCAL_DAYS days"
find "$BACKUP_DIR" -maxdepth 1 -name 'fmip-*.dump' -mtime "+$BACKUP_KEEP_LOCAL_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'fmip-*.manifest' -mtime "+$BACKUP_KEEP_LOCAL_DAYS" -print -delete

STEP='record'
echo "==> record"
record_run backup true "$NAME.dump" "$TABLES tables, $ROWS rows; $COPIES" "$STARTED" "$REMOTE_BYTES"

echo "OK $NAME"
