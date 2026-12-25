#!/usr/bin/env bash
# Runs ON the production server, fed by ops-check.sh over ssh (T-1682, D-328).
# Read-only: it lists, measures and queries; it never restarts, prunes, deploys or writes.
# Prints no secret: no .env, no key file, no connection string, no address of a person.

cd /opt/fmip || exit 2
psql_ro() {
  docker compose exec -T postgres sh -c 'PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=30000" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qtA -F " | "'
}

echo "== now"; date -u +%FT%TZ
echo "== deployed commit"; git log --oneline -1
echo "== containers"; docker compose ps --format '{{.Service}} | {{.State}} | {{.Status}}'
echo "== postgres started"; docker inspect -f '{{.State.StartedAt}}' "$(docker compose ps -q postgres)"
echo "== disk"; df -h / | tail -1
# T-2267: the WAL spool (T-1472). Archiving off, only old segments lie there; on, a growing spool means they are not being shipped.
echo "== wal spool (size | files | archive_mode)"
docker compose exec -T postgres sh -c '[ -r /wal-spool ] && printf "%s | %s | " "$(du -sh /wal-spool | cut -f1)" "$(ls /wal-spool | wc -l)"' </dev/null 2>/dev/null || printf 'unreadable | '
echo 'SHOW archive_mode;' | psql_ro 2>/dev/null || echo "unreadable"
echo "== memory MB (total used free shared cache available)"; free -m | awk 'NR==2{print $2,$3,$4,$5,$6,$7}'
echo "== swap MB (total used free)"; free -m | awk '/^Swap:/{print $2,$3,$4}'
# T-2167: each container's memory from its cgroup (v2), so the limits of D-490 are read daily.
# "peak" is the most since the container started and counts the page cache the kernel charges to
# it (Postgres's own file cache sits at its limit by design); "own" is anon + shmem, what a kill
# would be about. OOM kills and restarts since the container was created.
echo "== containers' memory MiB (service | now | own | peak | limit | swap now | swap peak | OOM kills | restarts)"
for svc in $(docker compose ps --services 2>/dev/null); do
  id="$(docker compose ps -q "$svc" 2>/dev/null | head -1)"
  [ -n "$id" ] || continue
  cg="/sys/fs/cgroup/system.slice/docker-$(docker inspect -f '{{.Id}}' "$id").scope"
  mib() { [ -r "$cg/$1" ] && awk '{ if ($1 == "max") print "max"; else printf "%d", $1 / 1048576 }' "$cg/$1" || echo "-"; }
  own="$(awk '$1 == "anon" || $1 == "shmem" { s += $2 } END { printf "%d", s / 1048576 }' "$cg/memory.stat" 2>/dev/null || echo "-")"
  kills="$(awk '$1 == "oom_kill" { print $2 }' "$cg/memory.events" 2>/dev/null)"
  echo "$svc | $(mib memory.current) | $own | $(mib memory.peak) | $(mib memory.max) | $(mib memory.swap.current) | $(mib memory.swap.peak) | ${kills:--} | $(docker inspect -f '{{.RestartCount}}' "$id")"
done
echo "== load"; cut -d' ' -f1-3 /proc/loadavg
echo "== docker disk"; docker system df --format '{{.Type}} | {{.Size}} | reclaimable {{.Reclaimable}}'
echo "== timers (next | left | last | passed | unit | activates)"; systemctl list-timers --all --no-pager 2>/dev/null | grep -i fmip
echo "== origin certificate expiry"
for f in deploy/certs/*; do
  end="$(openssl x509 -enddate -noout -in "$f" 2>/dev/null)" && echo "$(basename "$f") | $end"
done
# T-2114: since Cloudflare's Bot Fight Mode (2026-12-11) this server's own curl through Cloudflare
# gets `403` with `cf-mitigated: challenge` - Cloudflare doing its job, not the site failing (the
# same answer T-2111 taught check-setup.sh). Such a row says "challenged" and the page is then
# measured at the origin instead: the web app inside the stack (the upstream Caddy hands every one
# of these paths to), asked from its own container, status and seconds with the body read, no
# redirect followed, as curl does. Caddy itself is not asked: it closes a connection that skips
# Cloudflare (D-112). A 403 without that header is still a 403.
origin_js='
const t = performance.now();
fetch("http://localhost:3000" + process.argv[1], { redirect: "manual", signal: AbortSignal.timeout(20000) })
  .then(async (r) => { await r.arrayBuffer(); console.log(r.status + " " + ((performance.now() - t) / 1000).toFixed(6)); },
        () => console.log("no answer"));'
echo "== site probes (path | code seconds through Cloudflare; when Cloudflare challenged this server's request: challenged | origin code seconds, measured inside the web container)"
for path in /health /en /fa /en/scores /en/news /en/model-accuracy; do
  printf '%s | ' "$path"
  out="$(curl -s -o /dev/null -D - -m 20 -w '\n%{http_code} %{time_total}' "https://traveltohormuz.ir$path" 2>/dev/null | tr -d '\r')"
  result="$(printf '%s\n' "$out" | tail -1)"
  case "$result" in
    000\ *|'') echo "no answer" ;;
    403\ *)
      if printf '%s\n' "$out" | grep -qi '^cf-mitigated:'; then
        # </dev/null: this script arrives on stdin (`bash -s`), which the exec would otherwise eat.
        origin="$(docker compose exec -T web node -e "$origin_js" "$path" </dev/null 2>/dev/null | tr -d '\r')"
        echo "challenged | origin ${origin:-no answer}"
      else
        echo "$result"
      fi ;;
    *) echo "$result" ;;
  esac
done
# The database pools (T-2087, D-508 point 7): the newest minute as the api's /health reports it, then the
# api's own `database.pool` log lines of the last 24 h by hour, per pool, for the trend. Node in
# the api container parses the JSON; nothing is written and no .env or secret is read.
pool_js='
const mode = process.argv[1];
const row = (p) => [p.size ?? "?", p.in_use_max, p.waiting_max, p.waiting_samples, p.samples].join(" | ");
if (mode === "holders") {
  let text = "";
  process.stdin.on("data", (c) => { text += c; });
  process.stdin.on("end", () => {
    const rows = [];
    for (const line of text.split("\n")) {
      let r;
      try { r = JSON.parse(line.slice(line.indexOf("{"))); } catch { continue; }
      if (r.event === "database.pool_wait") rows.push(r);
    }
    if (rows.length === 0) console.log("none");
    rows.sort((a, b) => b.wait_longest_ms - a.wait_longest_ms);
    for (const r of rows.slice(0, 5)) {
      console.log([r.measured_at, r.pool, r.wait_longest_ms, r.waits].join(" | "));
      for (const h of r.holders ?? []) console.log("    " + h.held_ms + " ms | " + (h.statement ?? "between two statements"));
    }
  });
} else if (mode === "health") {
  // The api answers its own /health on the compose network, as its healthcheck asks it.
  fetch("http://127.0.0.1:3001/health", { signal: AbortSignal.timeout(10000) })
    .then((r) => r.json())
    .then((h) => {
      for (const [name, key] of [["requests", "db_pool"], ["jobs", "db_jobs_pool"]]) {
        const p = h[key];
        console.log(name + " | " + (p ? row(p) + " | " + p.measured_at : "not measured yet (or a build before T-2077)"));
      }
    }, (e) => console.log("no answer from the api /health: " + e.message));
} else {
let text = "";
process.stdin.on("data", (c) => { text += c; });
process.stdin.on("end", () => {
  const hours = new Map();
  for (const line of text.split("\n")) {
    if (!line.includes("database.pool")) continue;
    const at = line.indexOf("{");
    let r;
    try { r = JSON.parse(line.slice(at)); } catch { continue; }
    if (r.event !== "database.pool" || typeof r.measured_at !== "string") continue;
    const k = r.measured_at.slice(0, 13) + " | " + (r.pool ?? "requests");
    const s = hours.get(k) ?? { size: r.size, inUse: 0, waiting: 0, minutes: 0, waited: 0, longest: null };
    s.inUse = Math.max(s.inUse, r.in_use_max ?? 0);
    s.waiting = Math.max(s.waiting, r.waiting_max ?? 0);
    s.minutes += 1;
    if ((r.waiting_samples ?? 0) > 0) s.waited += 1;
    if (typeof r.wait_longest_ms === "number") s.longest = Math.max(s.longest ?? 0, r.wait_longest_ms);
    hours.set(k, s);
  }
  if (hours.size === 0) { console.log("none (no database.pool line in the last 24 h)"); return; }
  for (const k of [...hours.keys()].sort()) {
    const s = hours.get(k);
    console.log([k, s.size ?? "?", s.inUse, s.waiting, s.waited, s.minutes, s.longest ?? "-"].join(" | "));
  }
});
}'
echo "== database pools, newest minute from the api's /health (pool | size | in use max | waiting max | seconds waiting | seconds read | measured at)"
docker compose exec -T api node -e "$pool_js" health </dev/null 2>/dev/null || echo "no answer"
echo "== database pools by hour, last 24 h (UTC hour | pool | size | in use max | waiting max | minutes with a wait | minutes logged | longest wait ms)"
docker compose logs --no-log-prefix --no-color --since 24h api 2>/dev/null | grep -F 'database.pool' \
  | docker compose exec -T api node -e "$pool_js" hours 2>/dev/null || echo "unreadable"
echo "== database pools, the five longest waits of 24 h of 250 ms or more, and what held the connections (minute UTC | pool | longest ms | waits)"
docker compose logs --no-log-prefix --no-color --since 24h api 2>/dev/null | grep -F 'database.pool_wait' \
  | docker compose exec -T api node -e "$pool_js" holders 2>/dev/null || echo "unreadable"
psql_ro <<'SQL'
\echo == watchdog conditions not ok (key | level | since | observed unit | note)
SELECT key, level, to_char(since, 'MM-DD HH24:MI'), coalesce(observed::text, '') || ' ' || unit, note
  FROM watchdog_condition WHERE level <> 'ok' ORDER BY level DESC, key;
\echo == watchdog: request budget, the allowance and refusal the provider reports, live feed, model, forecasts, moderation, backup size, jobs failed waiting for a database connection
SELECT key, level, note FROM watchdog_condition
 WHERE key IN ('request_budget', 'api_football_refused', 'live_feed', 'model_service', 'forecast_gap',
               'moderation_waiting', 'backup_size', 'db_pool_wait')
 ORDER BY key;
\echo == site e-mail, last 7 days (mail | sent | failed | refused for the recipient only | absent | last sent | last failed | state; FAILING = failed and nothing sent after it)
SELECT m.what, coalesce(o.sent, 0), coalesce(o.failed, 0), coalesce(o.refused, 0), coalesce(o.absent, 0),
       coalesce(to_char(o.last_sent, 'MM-DD HH24:MI'), '-'), coalesce(to_char(o.last_failed, 'MM-DD HH24:MI'), '-'),
       CASE WHEN coalesce(o.sent + o.failed + o.refused + o.absent, 0) = 0 THEN 'no attempt'
            WHEN o.last_failed IS NOT NULL AND (o.last_sent IS NULL OR o.last_sent < o.last_failed) THEN 'FAILING'
            -- An e-mail nothing carried is never ok (rule 3). For a notification, absent is also a kind that is
            -- not e-mailed; for an account mail it is only a deployment with no channel.
            WHEN o.sent = 0 AND o.failed = 0 AND o.absent > 0 AND m.what = 'notification'
              THEN 'NOT SENT (absent: no channel, or a kind not e-mailed)'
            WHEN m.what <> 'notification' AND o.last_absent IS NOT NULL AND (o.last_sent IS NULL OR o.last_sent < o.last_absent)
              THEN 'NOT SENT (absent: no channel)'
            WHEN o.sent = 0 THEN 'recipient refused only'
            ELSE 'ok' END
  FROM (VALUES ('notification'), ('sign-up/verify'), ('reset')) m (what)
  LEFT JOIN (
    SELECT 'notification' AS what, count(*) FILTER (WHERE email = 'sent') AS sent,
           count(*) FILTER (WHERE email = 'failed') AS failed, count(*) FILTER (WHERE email = 'skipped') AS refused,
           count(*) FILTER (WHERE email = 'absent') AS absent,
           max(carried_at) FILTER (WHERE email = 'sent') AS last_sent, max(carried_at) FILTER (WHERE email = 'failed') AS last_failed,
           max(carried_at) FILTER (WHERE email = 'absent') AS last_absent
      FROM notification_delivery WHERE carried_at > now() - interval '7 days'
    UNION ALL
    -- Read through to_jsonb so the line works before migration 1765901896700 too (it reads as no attempt).
    SELECT CASE kind WHEN 'verify_email' THEN 'sign-up/verify' ELSE 'reset' END,
           count(*) FILTER (WHERE outcome = 'sent'), count(*) FILTER (WHERE outcome = 'failed'),
           count(*) FILTER (WHERE outcome = 'skipped'), count(*) FILTER (WHERE outcome = 'absent'),
           max(mailed_at) FILTER (WHERE outcome = 'sent'), max(mailed_at) FILTER (WHERE outcome = 'failed'),
           max(mailed_at) FILTER (WHERE outcome = 'absent')
      FROM (SELECT kind, to_jsonb(t) ->> 'mail_outcome' AS outcome, (to_jsonb(t) ->> 'mailed_at')::timestamptz AS mailed_at
              FROM email_token t WHERE created_at > now() - interval '8 days') e
     WHERE mailed_at > now() - interval '7 days' GROUP BY kind
  ) o ON o.what = m.what
 ORDER BY 1;
\echo == watchdog: delivery (key | level | since | note)
SELECT key, level, to_char(since, 'MM-DD HH24:MI'), note FROM watchdog_condition WHERE key LIKE 'delivery:%' ORDER BY key;
\echo == backups (kind | last ok | last run ok? | last detail)
SELECT kind, to_char(max(finished_at) FILTER (WHERE ok), 'MM-DD HH24:MI'),
       (array_agg(ok ORDER BY started_at DESC))[1],
       left((array_agg(detail ORDER BY started_at DESC))[1], 160)
  FROM backup_run WHERE started_at > now() - interval '40 days' GROUP BY kind ORDER BY kind;
\echo == ingest runs, last 24 h (job | runs | failed | of which interrupted by a deploy or restart | partial | requests)
SELECT job, count(*), count(*) FILTER (WHERE status = 'failed'),
       count(*) FILTER (WHERE status = 'failed' AND error ILIKE 'interrupted%'),
       count(*) FILTER (WHERE status = 'partial'), coalesce(sum(requests), 0)
  FROM ingest_run WHERE started_at > now() - interval '24 hours' GROUP BY job ORDER BY 3 DESC, 1;
\echo == failed runs, last 24 h, not interrupted (job | started | error)
SELECT job, to_char(started_at, 'MM-DD HH24:MI'), left(error, 200)
  FROM ingest_run WHERE started_at > now() - interval '24 hours' AND status = 'failed'
   AND coalesce(error, '') NOT ILIKE 'interrupted%' ORDER BY started_at DESC LIMIT 8;
\echo == partial share, last 24 h against the 7 days before (job | 24 h % | 7 d %)
SELECT job,
       round(100.0 * count(*) FILTER (WHERE status = 'partial' AND started_at > now() - interval '24 hours')
             / nullif(count(*) FILTER (WHERE started_at > now() - interval '24 hours'), 0)),
       round(100.0 * count(*) FILTER (WHERE status = 'partial' AND started_at <= now() - interval '24 hours')
             / nullif(count(*) FILTER (WHERE started_at <= now() - interval '24 hours'), 0))
  FROM ingest_run WHERE started_at > now() - interval '8 days'
 GROUP BY job HAVING count(*) FILTER (WHERE status = 'partial') > 0 ORDER BY 1;
\echo == HTTP 5xx, last 24 h (route | status | count; "none" when there were none)
SELECT coalesce(route, 'none'), coalesce(status::text, ''), coalesce(sum(count)::text, '')
  FROM (SELECT 1) one LEFT JOIN http_error_count
    ON hour > now() - interval '24 hours' AND status >= 500
 GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 8;
\echo == failed queue jobs, last 24 h (queue | job | kind | count | last job id; job "*" = the total for the queue)
SELECT coalesce(queue, 'none'), coalesce(job, ''), coalesce(kind, ''), coalesce(sum(count)::text, ''), coalesce(max(last_job_id), '')
  FROM (SELECT 1) one LEFT JOIN job_failure_count ON hour > now() - interval '24 hours'
 GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 8;
\echo == database size
SELECT pg_size_pretty(pg_database_size(current_database()));
SQL
echo "== end"
