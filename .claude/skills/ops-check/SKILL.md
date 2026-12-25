---
name: ops-check
description: Production health and release checks for FMIP / Stadiomind - containers, disk, memory, build cache, watchdog conditions, backups, ingestion runs, request budget, HTTP 5xx, site probes, certificate - by a read-only snapshot, compared with the previous one; plus the pre- and post-deploy release checklist. Use for the daily ops check, before and after a deploy, or when the site misbehaves.
---

# Ops check and release (T-1682, D-328)

The method of the `ops-release` agent. Read `.claude/skills/team-charter/SKILL.md` first.

## Daily check

1. `bash .claude/skills/ops-check/ops-check.sh`. It prints a snapshot and saves it under
   `E:/FMIP/ops/reports/ops-release/snapshots/`. A line `OPS-ERROR` is itself a critical
   finding (the server or ssh is unreachable).
2. Compare with the newest snapshot from an earlier UTC day, and for trends (disk, build cache,
   database size) with the snapshots of the last 7 days in the same folder (`grep -h '^/dev/' ...`).
   **On a first run, or when the last snapshot is older than 3 days,** judge levels only and say so;
   rules that need a baseline ("restarted since", "full within 14 days") are reported as not judged.
3. Judge each section against the thresholds below; one finding per problem, in the charter's
   format, filed with `finding.mjs`; a finding seen before keeps its id (`seen`).
4. Write `E:/FMIP/ops/reports/ops-release/<date>.md` in Persian: a traffic light (green, amber,
   red) first, then the findings, then what was not checked.

| Section | Amber (major) | Red (critical) |
|---|---|---|
| containers | any not `healthy`, or restarted since the last snapshot | api, web, postgres or caddy not running |
| postgres started | changed since the last snapshot (it should not restart, T-1472) | down |
| disk | above 80%, or full within 14 days at the week's rate | above 90% |
| wal spool (T-2267) | archiving `off` and the size up since the last snapshot; `on` and above 1 GB | `on` and above 5 GB: segments are not being shipped |
| memory available | below 600 MB | below 250 MB |
| swap and containers' memory (T-2167) | swap used above 1,000 MB; a container's `own` (anon + shmem) above 80% of its `limit`; `swap peak` of postgres above 512 (its shared buffers paged out at its own limit) | any `OOM kills` above 0, or `restarts` up since the last snapshot. A `peak` at the `limit` with no kill is the page cache, not a shortage (postgres sits there by design, D-490) |
| build cache | reclaimable above 15 GB (`rollout.sh` prunes only what is older than 72 h) | disk red because of it |
| site probes | any above 2.5 s, or `/en` above 1.5 s (for a `challenged` row, its origin seconds) | any non-200; a `challenged` row (Cloudflare's bot protection answered this server's own request with `403` and `cf-mitigated`, T-2114) is not a failure by itself: judge it by its `origin` code and seconds, measured inside the web container (they leave out Cloudflare and Caddy, so they read a little faster than a visitor's) |
| watchdog | any condition `degraded`; `data_quality` failing (unreviewed findings of the platform's own checks: a triage task for the data auditor, not an outage) | any other condition `failing` |
| site e-mail | `notification` `FAILING` or `NOT SENT` (T-1967); `refused for the recipient only` (a mailbox the provider calls unknown: one member's address, not the channel; logged as `delivery.email_recipient_refused`) growing | `sign-up/verify` or `reset` `FAILING` or `NOT SENT (absent: no channel)`: a new member cannot verify or reset, and `delivery:email` stays failing while a failure lasts; the cause is the api log's `delivery.email_failed` line (code, reply code, command, reply) |
| database pools | `jobs` with any minute waiting in an hour, or `requests` waiting in 3 or more hours of the day; `db_pool_wait` degraded (T-2087, D-508: jobs failed only waiting for a connection, not the provider) | `jobs` at its size with waits in a match window; `db_pool_wait` failing; the jobs pool waiting while `requests` is idle is D-508 point 6's split trigger: say so. The longest wait and what held the connections (T-2265) are in the last column and the section after: name the statement, not only the count. On `requests` the holder of hours "between two statements" is the score stream's LISTEN, by design (T-2115), not an abandoned transaction |
| request budget | above 80% before 18:00 UTC; `api_football_refused`'s note says our ceiling is ABOVE the provider's allowance (T-1997) | above 95%; `api_football_refused` not ok (the provider itself refuses: live scores stand still) |
| backups | last ok `backup` older than 30 h | older than 54 h, or the last run not ok |
| restore drill | older than 35 days | the last drill not ok |
| ingest runs | a failed run that was not interrupted (the snapshot lists them with their error) | a job with every run failed, or `live` failing |
| HTTP 5xx | any route with 10 or more | the home, scores or match route with any |
| certificate | expires within 60 days | within 14 days |

Runs failed with "interrupted: the process running it was stopped" were cut by a deploy or a
restart: count them as info, not as failures. `partial` ingest runs are runs that worked and found disagreements (the standings check, line-ups
not yet announced): count them, do not flag them, unless their share jumps against the last week. But
while `api_football_refused` is `degraded` or `failing`, a `partial` run hides an outage: the refused calls end it that
way, and the ingest watchdogs stay green (2026-12-22). Say red, with how many matches wait for a result.

**The traffic light is what a visitor gets,** not the sum of the rows: green needs the probes, the
backups *and* fresh match data. Name in one line the row that set the colour.

## Practicalities

- Paths: Git Bash uses `/e/FMIP/...`, Node and Windows tools `E:/FMIP/...`; both name the same folder.
- JSON: `python3` is not on this machine; `node` is. Findings are written and checked by the
  charter's `finding.mjs`, never by hand.
- `ingest_run` columns: `id`, `provider`, `job`, `scope`, `status` (succeeded, partial, failed,
  running), `started_at`, `finished_at`, `items_seen`, `items_written`, `error`, `requests`.
- Docker: `docker system df` and `docker builder du` work over ssh; reading `/var/lib/docker`
  does not (no permission). Do not try `sudo`.
- The final message gives one line per finding; the evidence lives in the findings file and the report.

## Proposals, never actions

The agent proposes; the engineering session acts with the maintainer's approval. Each proposal
names the exact command and what it changes. Never propose restarting Postgres; never propose
`docker compose down`, a volume removal, or anything touching `/opt/fmip/.env`. Typical
proposals: prune build cache (`docker builder prune --filter until=72h`), re-run a failed job,
look at a failed run's error (`ingest_run.error` via a read-only query).

## Release checklist

**Before a deploy** (asked by the engineering session; report PASS or the blocking items):
- the PR's checks are green (`gh pr checks <n>`), and it is merged to `main`;
- a migration in it: it is new (never an edited shipped one), its down section exists, and its
  data changes were tried on a copy;
- a visible change: real-data screenshots were shown to the maintainer and approved
  (bug and data fixes are exempt);
- the rollback: the previous commit is known (`git log --oneline -2` on the server).

**The deploy itself** stays with the engineering session:
`ssh fmip-prod 'cd /opt/fmip && timeout 60 git pull -q --ff-only'`, then `deploy/rollout.sh` in a
tmux session, ending with `ROLLOUT_EXIT=<code>`.

**After a deploy** (the agent runs these, read-only):
- `ROLLOUT_EXIT=0` in the rollout log;
- Postgres's start time unchanged; every container healthy;
- `bash deploy/check-setup.sh` ends with `PASS`;
- the site probes all 200 (a `challenged` row by its `origin` code);
- the data auditor's invariants show nothing new (`bash .claude/skills/data-audit/run.sh`).

## Incidents (the golden set)

| Date | What happened | What must catch it |
|---|---|---|
| 2026-10 (T-1472) | a rollout recreated Postgres | postgres started changed |
| 2026-10-25 (#649) | backups near the remote's 10 GB free limit | backups section, remote size in the backup's detail |
| 2026-10-28 | line-ups late because our job asked too late | ingest runs (`lineups`), and the data auditor |
| 2026-10-31 | 25.6 GB of build cache, 23.9 GB reclaimable, on a 75 GB disk at 71% | build cache, disk |
| 2026-10-31 | 3 failed `post_match` runs in 24 h | ingest runs |
| 2026-10-29..11-27 (T-1967) | site e-mail refused on every send (Google SMTP 534-5.7.9), 216 `failed`; `delivery:email` raised and recovered 19 times in a week | site e-mail `FAILING`, `delivery:email` held failing |
| 2026-12-11..23 (ops-2026-12-12-01) | jobs and requests waiting for a database connection in bursts, average use low | database pools: waits by hour, never the daily average |
| 2026-12-22 (ops-2026-12-22-01) | the provider cut the allowance from 75,000 to 100 and refused every request; ingest runs stayed `partial` | request budget (`api_football_refused`) |
