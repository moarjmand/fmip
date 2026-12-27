# 19 — Launch-day safety runbook (the three invitation weeks)

> **خلاصه:** این صفحه برای سه هفتهٔ دعوت است: برای سنجش هفتگی، بستن و بازکردن ثبت‌نام، تعلیق حساب و اعتراض، پیام‌ها و گزارش‌ها، پشتیبان و آزمون بازگردانی، برگرداندن آخرین استقرار (اکنون بی build و حدود یک دقیقه، و استقرار هنگام بازیِ پیش‌بینی‌شده فقط با دلیل)، کندی یا خوابیدن سایت، اصلاح ورزشگاه یک بازی، بازپیوند اخبار ذخیره‌شده با قاعدهٔ امروز، برداشتن پیوندهای ذخیره‌شدهٔ خبرهای فوتبال زنان و ردهٔ پایه از باشگاه‌ها و رقابت‌های مردان، گام‌های سخت‌سازی پیش از دعوت (بخش ۱۱)، رخداد امنیتی (بخش ۱۲)، و وقتی PC نگهدارنده خاموش است (بخش ۱۳)، فرمان دقیق و نتیجهٔ درست را می‌گوید.
> هر خطی که **writes** دارد سرور را تغییر می‌دهد و فقط با «بله»ی تو اجرا می‌شود؛ ایمیل سایت تا T-1952 کار نمی‌کند و هم‌تیمی هنوز نقش `moderator` ندارد (بخش ۴).

T-1971, launch phase (D-459). Every read-only command here was run once against production on
2026-11-27, and the "good result" quoted is what it printed then. Server commands run as `fmip`
in `/opt/fmip` (`ssh fmip-prod`, then `cd /opt/fmip`); long ones in `tmux`, because a long-held
ssh session gets closed. A line marked **writes** changes production: it is the maintainer's, or
the engineering session's with his yes. No agent runs one.

| Situation | Section |
|---|---|
| Monday: how is the launch doing | 1 |
| Too many sign-ups, spam, a bad day | 2 |
| A member misbehaves | 3 |
| A member writes, reports or appeals | 4 |
| Data lost or wrong; the monthly drill | 5 |
| The last deploy broke something | 6 |
| The site is slow or down | 7 |
| A match's ground is wrong (the organiser moved it) | 8 |
| Stored news misses a link the linker now makes (after an alias or a rule change) | 9 |
| Women's or youth stories stored under a men's club, competition or match | 10 |
| Before the invitation: the hardening steps that are the maintainer's | 11 |
| An account, the server, a secret or members' data may be in someone else's hands | 12 |
| The maintainer's PC is off (travel, a fault, a power cut) | 13 |
| A failed public launch: abort, roll back, recover (RPO and RTO, levers, what members are told) | 14 |

## 1. The weekly measure (every Monday)

Run on the maintainer's PC by the growth analyst, not on the server. The queries reach the
database only through `data-audit/run.sh`'s read-only session.

```bash
bash .claude/skills/growth-funnel/launch-measure.sh <invitation date yyyy-mm-dd> E:/FMIP/data-audit/launch-internal-ids.txt
```

- **The ids file** holds the internal accounts' ids (the maintainer's, the teammate's, the test
  accounts), one per line, with `#` for a comment. It lives outside every git tree, and the
  command refuses a file git would take. Never paste it into chat or a report.
- **Good result:** a Persian table with one row per invitation week (week 1 is the invitation
  day's first seven days, UTC): sign-ups, verified e-mails, active members, predictions, and
  predictions per active member. Then a «همه» row, the 7-day return line (seen again on or after
  day 7, and predicted on or after day 7), and `written: E:/FMIP/ops/reports/growth-analyst/<date>-launch-measure.md`.
  A cell under 5 reads «کمتر از ۵». That is the privacy floor, not a fault.
- **Bad result:** `MEASURE-ERROR: ...` and no file. The line says which: the date is not a day or
  is after today, a line of the ids file is not an id (its number is given), the file is inside a
  git tree, or the queries did not run (run.sh's `AUDIT-...` line above it; check ssh as in 7).
- **Limits, stated every week:** "seen again" comes from `session.last_seen_at`, which a tab left
  open also moves. A signed-out visit, and anyone who never registers, are not measured. How many
  people were invited is the maintainer's count, not the site's.
- **Status:** the command is PR #966 (T-1966, T-1968), **not merged on 2026-11-27**. It was run
  once from that branch, with launch `2026-11-01` and an empty ids file: four weeks of
  «کمتر از ۵», totals 1 signed up, 0 verified, 0 predictions, return «۰ از ۱».

## 2. Close sign-ups, and reopen them

**Not every switch needs a deploy.** Pausing the chat or the match panels, and hiding one news
story, are database switches set in seconds with no `.env` edit and no rollout (T-2016, D-488):
section 12, step 2a.

**The quick way (T-2308, D-592):** the console's page «مدیریت سایت» → «ثبت‌نام» → «ببند…», a
reason, «ثبت‌نام را ببند». It holds from the next sign-up, with no rollout, during a match too.
«دوباره باز کن…» opens them again and asks for the console password. The page's list of changes
says who closed them, when and why. Use the server's switch below when the console cannot be
reached, or when nobody may open them from a browser: it is over the console's, which then says
«روی سرور بسته شده است» and offers no button.
**Signed out just now by five wrong console passwords?** That name cannot sign in for 15 minutes:
the other person closes them on the page, or use the server's switch.

The server's switch is `SIGNUPS_CLOSED` in the server's `.env` (T-1970, D-462). **Merged 2026-11-27
(#967) and deployed:** the running api reads the line, so closing sign-ups needs no new release,
only the `.env` edit and `rollout.sh api` below (T-2075 corrected the earlier "not deployed yet").
Change it only with `rollout.sh api`, never with a bare
`docker compose up -d` (`09-deploy.md` §7: a wrong value would then take the whole site down)
and not with `docker compose restart api`, which does not read a changed `.env`.

Close sign-ups (**writes**; about a minute, no build, no migration):

```bash
cd /opt/fmip
grep -q '^SIGNUPS_CLOSED=' .env && sed -i 's/^SIGNUPS_CLOSED=.*/SIGNUPS_CLOSED=on/' .env || echo 'SIGNUPS_CLOSED=on' >> .env
bash deploy/rollout.sh api
```

Reopen them the same way with `off`, then `bash deploy/rollout.sh api`.

While a match members predicted is on, `rollout.sh` refuses (section 6, the match guard). Closing
sign-ups cannot wait for the final whistle, so say why:
`bash deploy/rollout.sh --during-match="closing sign-ups: <one line>" api`.

- **What it does:** `POST /auth/register` answers 403 `registration_closed`, and the sign-up
  form (`/en/register`, `/fa/register`) says, after Submit, "Sign-ups are closed for now. If you
  already have an account, you can still sign in." («ثبت‌نام فعلاً بسته است. ...»). Sign-in,
  password reset, verification and everything else keep working.
- **A typo is loud:** any value other than `on`, `off` or empty stops the new api container at
  boot. `rollout.sh` then keeps the old one serving and exits non-zero. Read its last lines.
- **Good result (closed):** `rollout.sh api` ends without an error.
  `docker compose logs --since 5m api | grep -c identity.signups_closed` prints `1` or more (the
  API says it once at start-up while the switch is on). A sign-up from a private
  window gets the sentence above, and the maintainer still signs in.
- **Good result (reopened):** the same grep prints `0`, and the sign-up form takes a new account.
  Still refused? The console closed them as well: open them on its page «مدیریت سایت».
  An account made only to test this is a test account: list it for T-1970's clean-up.

## 3. Suspend a member, and how they appeal

There is no CLI for either tool below: the web pages are the way. Both write the audit row
(actor, time, reason, previous value; rule 10).

| To stop | Where | Who | Effect |
|---|---|---|---|
| The whole account | `/en/admin` → **Members** → search (username, e-mail or display name) → **Account status: Suspend**, **Reason**, submit. API `POST /admin/users/:id/status` `{status, reason}` | `admin` only | Every session stops at its next request and sign-in is refused (both accept only `status = 'active'`). The content stays. **Reinstate** in the same form undoes it. An admin cannot suspend themselves |
| One thing, for some days or for good | `/en/admin/moderation` (the queue) → `/en/admin/moderation/<username>` (history, decide). API `POST /admin/moderation/decisions`: outcome `warned`, `content_removed` or `sanctioned` with `sanction {scope, days or permanent}`. Lift: `POST /admin/moderation/sanctions/:id/lift` with a reason | `moderator` or `admin` | Scope `contact` stops friend requests, `messaging` stops messages. The member still reads and predicts |

- **Good result:** the form says "Account active → suspended, recorded.", and
  `/en/admin/members/<username>` lists the new audit row. On 2026-11-27 no account was suspended
  and no report had ever been filed.
- **Appeal of a restriction:** the API exists (`POST /me/sanctions/:id/appeal`). The member's
  page for it, Settings → «محدودیت‌های حساب» / "Restrictions on your account" (`/en/settings`),
  and where a moderator reads appeals, are T-1973: **to confirm when T-1973 merges**. Until then a
  member appeals as in 4.
- **Appeal of a whole-account suspension:** a suspended member cannot sign in, so cannot use the
  site's appeal. They answer the person who invited them (4). If the maintainer reinstates, he
  writes the reason in the same form.

## 4. Where a member's message or report arrives, and who answers

Decided 2026-11-27: in the first weeks **the maintainer and the teammate** moderate and answer.

| A member... | Arrives | Answered by |
|---|---|---|
| reports a member in the site | the queue at `/en/admin/moderation` (`POST /reports`) | the maintainer or the teammate, once a day. The content-community agent prepares cases from the queue and never decides |
| appeals a restriction | see 3 (T-1973) | where possible, the moderator who did not make the decision |
| sends feedback or a question | **no channel in the site yet**: the "Send feedback" link is T-1965, which waits for T-1952. Members reply on the channel the invitation came through (the maintainer sends each invitation himself, T-1956) | the maintainer |
| cannot sign in, or forgot a password | reset is by e-mail, which does not work (below). There is no admin password reset in the code | the maintainer: wait for T-1952; never set a password for anyone |

**Before day 1 (writes, the maintainer's).** On 2026-11-27 production had exactly one role
holder, one `admin`, and **no `moderator`**. Once the teammate has a site account:

```bash
docker compose run --rm migrate node scripts/grant-role.mjs \
  --email <teammate's address> --role moderator --reason "launch-week moderation (D-459)" --by <maintainer's address>
```

Good result: `/en/admin/moderation` opens for the teammate. `--list` on the same tool shows every
grant; it prints addresses, so the maintainer runs it, not an agent. `moderator` gives the queue
and the restrictions, not `/en/admin`: a whole-account suspension stays the maintainer's unless
he also grants `admin`.

**The site's e-mail is down until T-1952.** `check-setup.sh` says `E-mail ... ON smtp` because
the setting is there, but the sends fail: 216 failures (T-1967, finding `ops-2026-11-27-01`).
Promise no verification, reset or notification e-mail, and never tell a member to "check your
inbox". Signing in and predicting do not need a verified address.

## 5. Backups and the restore drill

| What | When / where | Last seen (2026-11-27) |
|---|---|---|
| Nightly `pg_dump` and manifest (`scripts/backup/backup.sh`) | `fmip-backup.timer`, 03:30 UTC plus up to 10 min. Local copies kept 7 days in `/opt/fmip/backups` | `fmip-20261127T033246Z.dump`, 1,187,400,152 bytes, 212 tables, 32,088,229 rows, 383 s |
| Off-site copy | the same run, rclone remote `offsite:` (another company's storage, kept 90 days within a 7 GiB budget), with the media volume | "off-provider copy verified", 64,362 media files |
| Monthly drill (`restore-drill.sh --scheduled`) | `fmip-restore-drill.timer`, first Monday 04:40 UTC | next on Mon 2026-12-07 04:43 UTC |
| Point-in-time recovery | paused while the remote is on a free plan (`07-backups.md`) | — |
| Not backed up | Redis, images, `.env` (kept in the maintainer's password manager) | — |

```bash
bash deploy/check-setup.sh                 # Backups ... ON, newest dump 7h old, off-site copy to offsite:, watchdog ok
                                           # Restore drill ... ON, passed 25d ago on fmip-20261102T103116Z.dump
ls -la backups | tail -n 4                 # today's .dump (about 1.19 GB) and .manifest
systemctl list-timers --all 'fmip-*'       # 2 timers: backup within a day, drill on the first Monday
journalctl -u fmip-backup.service -n 6     # ends "recorded: backup ok=true" and "OK fmip-<stamp>"
```

**The last drill:** 2026-11-28 07:15 UTC, **passed** in 307 s, on the local dump
`fmip-20261128T033901Z.dump`: 197 migrations, 212 tables, 32,121,159 rows (the record below).
The one before: 2026-11-02 11:19 UTC, passed in 229 s, on `fmip-20261102T103116Z.dump` (169
migrations, 185 tables, 28,174,236 rows); that day's scheduled drill at 04:43 had failed on row
counts, the fault T-1712 fixed.

**A drill by hand.** The restore goes into a throwaway container and never touches the live
database. Run it in a match-free hour, away from the backup (03:30 to 03:50 UTC) and from a deploy.

```bash
bash scripts/backup/restore-drill.sh --scheduled --dry-run   # says what it would do; does nothing
tmux new -d -s drill "cd /opt/fmip && { date -u '+start %F %T'; bash scripts/backup/restore-drill.sh --no-record; echo DRILL_EXIT=\$?; date -u '+end %F %T'; } > \$HOME/drill.log 2>&1"
tail -n 20 ~/drill.log                                       # repeat until DRILL_EXIT= appears
```

- **Which dump:** with no argument, the newest local dump, the same file whose off-site copy was
  verified by size. `--offsite` downloads it from the remote first (about 1.2 GB), which counts
  against the free remote's daily download cap (`07-backups.md`, "A daily download cap").
- **`--no-record`** writes nothing to the database. Without it, the drill adds one `backup_run`
  row, which is how the System page and `check-setup` learn of a drill.
- **Good result:** `ok <sha256>`, `ok N migrations, last: ...`, `ok 212 tables, <rows> rows`,
  `ok forecast_probabilities_total_one`, `ok forecast_immutable`,
  `DRILL PASSED: ... restores and matches its manifest`, then `DRILL_EXIT=0`. Anything else is
  `DRILL FAILED` with the difference printed above it, and it is the week's first task.
- **Load:** one `postgres:18-alpine` container, restored by a single `pg_restore` stream. That is
  about one of the server's 2 vCPUs, plus heavy disk writes, for about 4 to 5 minutes (229 s at
  28.2 M rows; 32.1 M now). The restored copy needs about the live database's size on disk
  (8.3 GB, with 38 GB free), and the drill frees it at the end (T-1735). The unit's `Nice=10` does
  not reach the container, so the restore competes with live Postgres as an equal.

**Drill of 2026-11-28** (planned for 2026-11-27, run the next morning in a match-free hour by a
one-time task with the preconditions above): started `07:15:39` UTC, ended `07:20:46` UTC (`307` s),
dump `fmip-20261128T033901Z.dump` (3 h old; checksum `ok`), `197` migrations (last
`1765901888200_console-command-finding-kinds`), `212` tables, `32,121,159` rows,
`forecast_probabilities_total_one` and `forecast_immutable` ok, result `DRILL PASSED`
(`DRILL_EXIT=0`), run with `--no-record` (nothing written to `backup_run`). Before: no live match,
none within 45 min, no rollout, 36 GB free. `check-setup.sh` PASS during and after; 36 GB free after,
the throwaway container removed. Five minutes at 32.1 M rows: plan about 5 to 6 minutes of one
vCPU and heavy disk writes for the next one.

**Restoring for real** (data lost or wrong): `07-backups.md`, "Restoring for real". Restore
beside live as `fmip_restore`, inspect, then swap. That is the maintainer's call, never an agent's.

## 6. Roll back the last deploy

A deploy is `git pull --ff-only` on the server, then `bash deploy/rollout.sh` (`09-deploy.md`
§6). A rollout that fails rolls itself back: a new container that never turns healthy is
removed, the old one keeps serving, and `ROLLOUT_EXIT` is non-zero. This section is for a
rollout that succeeded and is wrong.

**Were sign-ups closed on the console's page (section 2)?** A release from before T-2308 does not
read that switch, so a rollback to it opens them again without a word: set `SIGNUPS_CLOSED=on` in
`.env` first (section 2). And roll `api` back together with `web`, never `api` alone: the page «مدیریت سایت»
does not open on an older `api`.

**Deploys in these weeks: the match guard (T-1998).** `rollout.sh` changes nothing and exits
**3** while a match at least one member predicted is live, kicks off within 30 minutes, or kicked
off less than four hours ago and is not marked ended: a build holds both vCPUs for minutes, and a
roll restarts the jobs and the live streams. Deploy between matches. When it cannot wait (the
fix is for the live match's own page, or sign-ups must close in an incident), the maintainer
decides, and the reason goes into the logs. Write it with an equals sign:

```bash
bash deploy/rollout.sh --dry-run     # read-only: the guard's answer and every step a rollout would take
tmux new -d -s deploy "cd /opt/fmip && { bash deploy/rollout.sh --during-match='<why it cannot wait>'; echo ROLLOUT_EXIT=\$?; } > \$HOME/rollout.log 2>&1"
grep -E 'match guard|MATCH GUARD|ROLLOUT_EXIT=' ~/rollout.log
```

From the maintainer's PC the same deploy is one line; the `\$` stay escaped, so `$?` is read in
tmux on the server, after the rollout, not by the shell that starts it:

```bash
ssh fmip-prod 'cd /opt/fmip && tmux new -d -s deploy "cd /opt/fmip && { bash deploy/rollout.sh; echo ROLLOUT_EXIT=\$?; } > \$HOME/rollout.log 2>&1"'
ssh fmip-prod 'grep ROLLOUT_EXIT= ~/rollout.log'    # repeat until it prints one
```

**What `ROLLOUT_EXIT` says (D-478), and nothing else:** `0` done; `1` failed, the old containers
keep serving, read the log; `2` a wrong argument, nothing ran; `3` refused by the match guard,
nothing changed: **try again after the match** (or override, above); `4` another rollout or
rollback is running, nothing changed: `tmux ls`, let it finish. Anything a step returns itself is
reported as `1`.

- **Refused (as meant, during a match):** `match guard: 1 match(es) members predicted are live or
  kick off within 30 minutes:`, then one line per match
  (`<kick-off> UTC  live  <home> v <away>  (<n> member(s) predicted)  fixture <id>`), the
  `ERROR: refusing to roll out during a match members predicted` line, and `ROLLOUT_EXIT=3`.
  Nothing was built or rolled. A database the guard cannot read, or that does not answer in 30
  seconds, refuses the same way.
- **Overridden:** the match lines (no `ERROR` line), then `MATCH GUARD OVERRIDDEN by fmip: <reason>`,
  and the rollout as usual. The same line, with the matches, is appended to
  `~/rollout-overrides.log` (and `journalctl -t fmip-rollout`), which later deploys do not
  overwrite. A reason that is empty, shorter than 10 characters, an option or a service's name
  (`--during-match api`, a forgotten reason) is refused with exit 2 before anything runs.
- **Clear:** `match guard: no match members predicted is live or kicks off within 30 minutes`.
- The guard is `deploy/match-guard.sql`, run read-only through the compose `postgres` service,
  before the migration (on the schema the live release left; it reads only columns there since
  the first migrations). Not yet run on production (2026-12-01); its query is proved on the
  migrated schema by `apps/api/src/deploy-safety.spec.ts`, and its refusal and override by the
  same spec.

```bash
git reflog -3 --date=iso     # line 1 is live, line 2 is the deploy before it
                             # 2026-11-27: 51c9bb11 (07:47 UTC, #963), then 4938749b (2026-11-22)
git log --oneline -3         # the merge commits on top
```

**The fast way: the previous release's images** (**writes**; no build, no migration; T-1998).
Every full rollout from T-1998 on keeps the images that were serving before it as
`fmip-model:previous`, `fmip-api:previous` and `fmip-web:previous`. A rollback is never refused by
the match guard (it prints the matches it rolls under). It runs those images with the checkout's
**current** compose file and `.env`, and migrations stay applied (never a down migration). A
rollout and a rollback never run together: the second exits 4 (D-478).

```bash
cd /opt/fmip
tmux ls                                          # no `deploy` session still running
git diff --stat <line-2 sha> HEAD -- deploy/     # did the bad release change the compose file?
bash deploy/rollout.sh --rollback --dry-run      # which services differ, and the names it would swap
tmux new -d -s rollback "cd /opt/fmip && { bash deploy/rollout.sh --rollback; echo ROLLOUT_EXIT=\$?; } > \$HOME/rollback.log 2>&1"
grep -E 'back to|not rolled|rollback complete|ROLLOUT_EXIT=' ~/rollback.log   # repeat until ROLLOUT_EXIT= appears
git checkout --detach <line-2 sha>               # the tree now matches what runs (seconds)
bash deploy/check-setup.sh                       # ends PASS
```

- **Good result:** `web: back to <id>; <id>, the image it leaves, is now fmip-web:previous`, the
  same for `api` and `model` (a service the release did not change says
  `already serves <id>, its previous image; not rolled`), then
  `rollback complete in <n>s: <the services rolled> serve the images of the release before` and
  `ROLLOUT_EXIT=0`. Web goes first: the old web on the new API is the pair every rollout already
  passes through. `rollback: nothing to roll` means every service already served its previous
  image.
- **If the compose file changed** in the bad release (the `git diff --stat` above lists
  `deploy/docker-compose.prod.yml`), the previous images start under the new file's settings. A
  container that then never turns healthy is removed, the names are put back and the release
  keeps serving (`ROLLOUT_EXIT=1`): use the slow way, which checks out the older compose file too.
- **How long:** one zero-downtime roll per changed service, each about the time the new container
  takes to report healthy (api and web are first checked 10 s after start) plus the old one's
  graceful stop; no build, which was most of the 4 minutes. On the laptop rehearsal of 2026-12-01
  with tiny images, 88 s, of which the three rolls took 30 s and the rest was that Windows shell's
  docker calls (`09-deploy.md`, record). On the server the first rollback is the measure: write
  its `rollback complete in <n>s` here.
- **No previous image** (before the first full rollout of the T-1998 version, or after a rollout
  that warned a serving image had no name left, rebuilt by hand before it: that service's
  `:previous` is then removed rather than left two releases back):
  `ERROR: no previous image: fmip-web:previous ...`, exit 1, nothing changed. Use the slow way.
- **Twice:** `--rollback` again returns to the release just left (the names are swapped, not
  thrown away). A full rollout afterwards keeps what is serving as the new `:previous`.
- **Not undone:** migrations (below), Caddy (if the bad release changed `deploy/Caddyfile`, after
  the checkout step: `docker compose up -d --no-deps --force-recreate --wait caddy`, a few seconds
  without the proxy), and `.env` (below).

The slow way, when there is no previous image (**writes**: a deploy that rebuilds the images from
the older tree; the deploy of 2026-11-27 took about 4 minutes). It is a full rollout, so the match
guard applies: during a match, add `--during-match='<why>'` as above.

```bash
cd /opt/fmip
git checkout --detach <line-2 sha>
tmux new -d -s deploy "cd /opt/fmip && { bash deploy/rollout.sh; echo ROLLOUT_EXIT=\$?; } > \$HOME/rollout.log 2>&1"
grep ROLLOUT_EXIT= ~/rollout.log     # repeat until it prints one: 0 done; 3 refused by the match
                                     # guard, try after the match; 4 another run holds the lock; 1 failed
bash deploy/check-setup.sh           # ends PASS
```

Then the lasting fix, the same day, after either way. Revert the bad PR's merge commit on `main`
in its own PR (`git revert -m 1 <merge sha>`) and merge it when CI is green. Then, on the server:
`git checkout main && git pull --ff-only`, and `bash deploy/rollout.sh` in tmux as above (between
matches; it keeps what is serving as the new `:previous`).

- **While the checkout is detached,** the usual deploy line (`git pull --ff-only`) refuses
  ("not currently on a branch"), so nobody redeploys the bad release by accident.
- **Migrations stay applied.** The older code's `migrate` step finds nothing to run, because
  node-pg-migrate compares only the migrations both trees know. The older code works with the
  newer schema, because every release's migrations must (`09-deploy.md` §6, "Rule for
  migrations"). Never run a
  down migration to roll back.
- **An `.env` change** is undone by putting the line back and running `bash deploy/rollout.sh api`
  (no build).
- **Good result:** `ROLLOUT_EXIT=0`, `check-setup` ends PASS, and `ops-check` shows the older
  commit under "deployed commit" with the site probes at 200.

## 7. The site is slow or down

**Who:** only the maintainer has the server, Cloudflare and the hosting account, so he is the
one to call. The engineering session acts with his yes, and the ops agent (ops-release) reads and
proposes. The teammate reports what he saw: the page, the time and a screenshot.

**Check first, in this order** (all read-only):

1. `curl -si https://traveltohormuz.ir/health`, from anywhere. Good: `200` and
   `{"status":"ok",...}` (1.5 s on 2026-11-27). A `503` means the web app answers and the API
   does not. No answer at all means Cloudflare, the server or the network.
2. `bash .claude/skills/ops-check/ops-check.sh` on the maintainer's PC (it needs `ssh fmip-prod`).
   Good: every container `(healthy)`, disk under 80 % (49 %), load under about 4 on 2 vCPUs
   (2.80), the six site probes `200` (0.13 s to 0.95 s), no watchdog condition listed as not ok,
   `HTTP 5xx ... none`, `failed queue jobs ... none`. It saves the snapshot under
   `E:/FMIP/ops/reports/ops-release/snapshots/`, so the next run compares with it.
3. `ssh fmip-prod 'cd /opt/fmip && bash deploy/check-setup.sh'`. Good:
   `PASS -- everything required is healthy.` (8 s).
4. If the API is failing: `ssh fmip-prod 'cd /opt/fmip && docker compose logs --since 30m api | grep -c "\"level\":\"error\""'`
   (`0` on 2026-11-27), and the watchdog on the admin System page, `/en/admin/system`.
5. If nothing on the server is wrong: https://www.cloudflarestatus.com and https://status.hetzner.com.

**Then** (each **writes**, with the maintainer's yes):

- one service is stuck: `docker compose restart web` (or `api`);
- the disk is full of build cache: `docker builder prune -f --filter until=72h`;
- a bad release: section 6.

Never `docker compose down`, never restart Postgres, never remove a volume.

**Do not count on the outside check** to notice an outage within the hour.
`.github/workflows/uptime.yml` is scheduled every 10 minutes, and GitHub e-mails the owner when a
run fails. But GitHub ran it only three times in the 24 hours to 2026-11-27 (10:54, 19:53 and
02:29 UTC).

### The watchdog's four launch conditions (T-1997)

Added after the team's launch review of 2026-11-30, so these weeks do not depend on someone
noticing. Each one, when it leaves `ok`, is an alert to every administrator by the path every
condition uses: the inbox, Web Push, and e-mail where this deployment has e-mail (none while the
site's e-mail is down, T-1952; nothing here adds an e-mail of its own). Each is on the System
page (`/en/admin/system`) and in the
ops snapshot's watchdog lines with its level, since when, the measured value and a note. The
thresholds and their evidence are in `apps/api/src/modules/watchdog/internal/conditions.ts`.

**`api_football_refused`: the data provider itself refuses us.** API-Football has answered
"request limit for the day" to every request since the time in the note: live scores,
line-ups and results stand still until its daily reset. `degraded` at the first refusal,
`failing` after 15 minutes. On 2026-11-21 this lasted about ten hours and nothing said so
(finding ops-2026-11-22-02). Its note also says the daily allowance the provider reports with
its answers against our ceiling `API_FOOTBALL_DAILY_BUDGET` (70,000): **"ABOVE the provider's
allowance"** means the provider will refuse before our ceiling stops anything. After a deploy
or a restart it is `unknown` until the provider's first answer (the live job asks every
minute), unless a refusal was on record, which is kept.

- Read the note and `request_budget` (requests so far today). Nothing on our side can make the
  provider answer again before its reset; the site shows the last scores with their age (rule 4).
- The plan and its limit are the maintainer's: he looks at the provider's dashboard.
- If the note says our ceiling is ABOVE the allowance, the engineering session proposes, and with
  the maintainer's yes sets, `API_FOOTBALL_DAILY_BUDGET` to about 93 % of the allowance in the
  server's `.env` (D-183's rule), applied with `bash deploy/rollout.sh api` as in section 2. A
  lower ceiling makes the bulk jobs stop first and keeps live scores and line-ups for longer.

**`forecast_gap`: matches about to be played without a forecast.** The number of covered
matches (a mapped league, or a cup match between clubs of different leagues) kicking off in the
next 48 hours with no forecast the model made, while the model service answers. One is
`degraded`, three `failing`; the note names the first kick-off and how many more lack one up
to 7 days ahead. A match the model declined in its own words is not counted; one that only has
"model unreachable" is, because nothing asks again on its own. A match is counted only once the
forecast tick has had half an hour since it was stored or last changed, so a match rescheduled
into the window is not an alert. While the model service is down this condition is `unknown`
and `model_service` carries the alert.

**After a model outage it can alert again, days later.** A match whose early forecast was
asked during the outage holds "model unreachable" and is not asked again on its own; it is
counted when it comes within 48 hours. The note then says how many of the gap are such
leftovers ("asked while the model could not answer"). So once `model_service` is `ok` again,
list them and ask each again rather than wait for the alert (read-only list first):

```bash
ssh fmip-prod 'cd /opt/fmip && docker compose exec -T postgres psql -U fmip -d fmip -Atc "
  SELECT f.id, f.kickoff_at FROM fixture f
   WHERE f.status = '\''scheduled'\'' AND f.kickoff_at BETWEEN now() AND now() + interval '\''7 days'\''
     AND EXISTS (SELECT 1 FROM forecast fc WHERE fc.fixture_id = f.id AND fc.role = '\''published'\''
                   AND fc.unavailable_reason IN ('\''model_unreachable'\'', '\''contract_violation'\''))
     AND NOT EXISTS (SELECT 1 FROM forecast fc WHERE fc.fixture_id = f.id AND fc.role = '\''published'\''
                   AND fc.unavailable_reason IS DISTINCT FROM '\''model_unreachable'\''
                   AND fc.unavailable_reason IS DISTINCT FROM '\''contract_violation'\'')
   ORDER BY f.kickoff_at"'
```

- Check the forecast tick ran: `ssh fmip-prod 'cd /opt/fmip && docker compose logs --since 30m api | grep -c forecast.tick'`
  (about six in 30 minutes). None: the scheduler is stuck; a `docker compose restart api` with
  the maintainer's yes (section 7 above).
- Ticks run but a match stays without one: an administrator asks for it with
  `POST /fixtures/<id>/forecasts` and the body `{"kind":"early"}` (an admin session), which
  writes a new version (rule 5).

**`moderation_waiting`: a report is waiting.** Seconds the oldest open report about a member
or a group -- the two queues `/en/admin/moderation` shows -- has waited. `degraded` at 12 hours,
`failing` at 48. Until now nothing told a moderator that a report had arrived. The alert goes to
administrators only (not to moderators without the role), by the path above: the inbox, Web
Push, and e-mail only where this deployment has it.

- Open `/en/admin/moderation`, read the report and record a decision (no action is a decision
  too, section 3). The condition recovers on the next minute's tick once nothing is waiting
  past 12 hours.

**`backup_size`: the off-provider backup is near its 10 GB cap.** The remote's whole size
(dumps, media and the point-in-time base), as the nightly backup measured it, against B2's free
10 GB. `degraded` at 80 %, `failing` at 90 %: with under 1 GB left the next dump (about 1.2 GB
on 2026-11-30) does not fit and the upload fails, as on 2026-11-02. `unknown` until the first
backup after this release records the size, and when the newest size is over 50 hours old.

- Read section 5 and `docs/07-backups.md` ("A full storage cap with no way out"). Never delete
  the newest dumps by hand.
- With the maintainer's yes, lower `BACKUP_REMOTE_BUDGET_GB` (7 now) in the server's `.env` so
  the next nightly prunes more; it needs no restart (the script reads `.env` each run). A bigger
  storage plan is the maintainer's purchase.

## 8. Correct one match's ground (T-1986, D-472)

When the organiser moves a match and the feed keeps naming the old ground, an `editor` or
`admin` corrects it from the official source. The fixtures job asks only from 2 days back to 7
ahead, so a match outside that window is never corrected by the feed. The tool is
`catalog.mjs`, run in the `migrate` image. Every step below **writes**. The case on file was corrected on production on 2026-11-30
(steps 1 and 2, 05:37 UTC, audited); a new case follows the same steps.

**The case on file (aud-2026-11-27-01).** UEFA moved Beşiktaş v Hapoel Be'er Sheva (Europa
League, 2026-11-26) to Batumi Stadium, Georgia ([UEFA, 2026-10-30](https://www.uefa.com/uefaeuropaleague/news/02aa-21f3c412413d-15f310f161f8-1000--change-of-venue-for-besiktas-vs-hapoel-beer-sheva/)). The match page
said "Tüpraş Stadium, İstanbul" until steps 1 and 2 were run on 2026-11-30 with the maintainer's
yes (Batumi Stadium is `f1b428af-dd24-4c93-98d7-253a36789c00`). **For another case, run the steps
only with the maintainer's yes for each.** `--by` is an
active account with the `admin` or `editor` role; the address is his and is not written here.

1. Add the ground, once. The feed has never named it, so it is not in the catalogue:

   ```bash
   docker compose run --rm --no-deps migrate node scripts/catalog.mjs --add-venue \
     --name "Batumi Stadium" --city "Batumi" --country GEO \
     --by <maintainer's address> \
     --reason "UEFA, 2026-10-30: Change of venue for Beşiktaş vs Hapoel Beer-Sheva, https://www.uefa.com/uefaeuropaleague/news/02aa-21f3c412413d-15f310f161f8-1000--change-of-venue-for-besiktas-vs-hapoel-beer-sheva/"
   ```

   Good result: `Batumi Stadium, Batumi -> <uuid>`. Two other answers write nothing:

   - `already held: <uuid>`: a ground with this name and city (any case or spacing) exists. A name
     is not a key, so before using that UUID check that it is this ground: its country and
     whether a provider id points at it (`--list --type venue` shows only what waits; ask the
     engineering session for a read of the row).
   - `No country has the FIFA code GEO`: production lacks Georgia's row (FIFA's members arrive
     with the migrations, D-078, so this is not expected). Add it with
     `--add-country --code GEO --name "Georgia" --iso2 GE --by <maintainer's address>`, then
     run step 1 again.
2. Set it on the match, neutral:

   ```bash
   docker compose run --rm --no-deps migrate node scripts/catalog.mjs --set-venue \
     --fixture e80ce516-1523-4930-835c-9c64e5eac500 --venue <uuid from step 1> --neutral \
     --by <maintainer's address> \
     --reason "UEFA, 2026-10-30: moved to Batumi Stadium, Batumi (neutral), https://www.uefa.com/uefaeuropaleague/news/02aa-21f3c412413d-15f310f161f8-1000--change-of-venue-for-besiktas-vs-hapoel-beer-sheva/"
   ```

   Good result: `e80ce516-…: Tüpraş Stadium, provider's -> Batumi Stadium (neutral), editor's.`
   Then `/en/match/e80ce516-1523-4930-835c-9c64e5eac500` reads "Batumi Stadium, Batumi
   (neutral)" under the score, and `/fa/…` reads «Batumi Stadium, Batumi (زمین بی‌طرف)».

**Afterwards.** The feed never moves this ground until it is released. If the feed one day
names Batumi's own id, the id waits in the queue. `--adopt-venues` does not adopt it, whether an
operator runs it or the scheduled follow-up does: its name and city are those of the ground added
by hand, so it prints `= Batumi Stadium, Batumi (api_football <id>) is not adopted ...` and the
exact `--map --type venue --external-id <id> --to <uuid>`. Check that it is the same ground, then
run that line. The ground's card says "not supplied" until then, since nobody can ask the
provider about a ground it has no id for.

**Undo.**

- A wrong ground: `--set-venue` with the right one (`--not-neutral` if it is the home club's).
- Handing a ground back: `--release-venue --fixture <uuid> --by <address> --reason "<why>"`.
  This returns the owner, not the old ground. Outside the fixtures window the ground stays,
  labelled the feed's, unless the match is re-asked (`POST /admin/data-quality/refetch`, D-110).

Each step writes an `audit_log` row (`catalog.venue_added`, `fixture.venue`) with the actor, the
reason, the time and the value before.

## 9. Re-link stored news with today's rule

T-1988, D-474. The linker files a news item when it is written and never again, so a name the
catalogue learns later reaches only newer items: T-1843's "Man Utd", "Man City" and "Spurs"
(2026-11-16) left about 150 older headlines filed to nothing (the architect's paper of
2026-11-29). `relink-news` runs the news job's own link step over stored items and adds only
what it now finds. It never removes a link, touches no publication time or story, sends no
alert or push, and asks no provider anything. Persons follow `NEWS_PERSON_LINKS`, as the news
job does; a summary's team and competition names are not read. **First run in production on
2026-11-30:** a week (about 4700 items) took 8 minutes, 30 days (about 23000) 40 minutes, the
real run of 657 links 79 seconds; read the rows: women's-team stories are filed to the men's club
and are struck by hand. Run it after any alias migration or linker
change, with the maintainer's yes for step 3.

What it leaves alone:

- **The last hour.** The window ends an hour ago at the latest (the default `--until`; a later
  one is refused). The newest items are the live news job's: it may be writing or placing them
  again at that moment, and it links them with today's rule as it does.
- **An item the lists leave out for what it is.** Another sport, a betting page (D-469), a page
  that is not football's, a headline that is no article or one on the hidden list are skipped
  and counted, never linked: filed, part of the football-only judgement no longer applies and
  such an item could reach a team's page. An item hidden only for want of a filing (a search's
  item with no football evidence, D-468) is re-linked; that is the point.

On the server, in `tmux` (`ssh fmip-prod`, `cd /opt/fmip`, `tmux new -s relink`):

1. **A one-week dry run** (read-only; writes nothing to the database). The week before
   T-1843's aliases:

   ```bash
   mkdir -p ~/relink
   docker compose exec -T api node dist/cli/relink-news.js --dry-run \
     --since 2026-11-09 --until 2026-11-16 > ~/relink/week.tsv
   head -8 ~/relink/week.tsv
   ```

   Good result: the last line on the terminal is `relink dry run: N article(s) read in S s,
   M link(s) proposed; nothing written.`. The file's comment lines say the window, whether
   persons were linked, the links to add by type, the stored links the rule would not make now
   (kept, never removed) and the items skipped by reason. Then one tab-separated row per link:
   article, type, entity id, entity name, the article's time, the publisher's own headline (the
   words the rule linked from) and the newest translation's headline, if any. Read the rows from
   the PC: `ssh fmip-prod 'cat relink/week.tsv' > E:/FMIP/ops/reports/relink-week.tsv`.
2. **The 30-day dry run** (read-only), once the week reads right. Take `S` from step 1 times
   about four for the time it needs. The window is the 30 days before the deploy, ending at the
   deploy day's 00:00 UTC; move both dates to that day:

   ```bash
   docker compose exec -T api node dist/cli/relink-news.js --dry-run \
     --since 2026-10-31 --until 2026-11-30 > ~/relink/plan.tsv
   ```

   Read it as in step 1. Delete any row that is wrong; the real run adds only the rows left.
   **Deleting a team's row also strikes the match and the persons of that article that the rule
   linked through that team**: the real run does not add them, and counts them. At most 5000 rows
   per real run: a larger plan is cut by `--until` into windows.
3. **The real run** (**writes**: adds links, and one `audit_log` row), with the maintainer's yes
   and an administrator's e-mail:

   ```bash
   docker compose exec -T api node dist/cli/relink-news.js --apply --plan - \
     --as <admin e-mail> --reason "T-1988: older items named by T-1843's aliases" \
     < ~/relink/plan.tsv > ~/relink/applied.tsv
   head -3 ~/relink/applied.tsv
   ```

   It probes each article of the plan again and adds a row only when today's rule still makes it
   and the article still lacks it. Good result: `# relink-news applied (T-1988, D-474): N link(s)
   added (team ...); audit_log <id>.`. The next line says what it left: plan rows already linked,
   rows the rule no longer makes, rows made only through a struck row, rows of an item the lists
   now leave out, and links the rule makes that the plan does not list. None of these is added.
   The audit row `news.relink` names every link it added (`next->'added_links'`).
4. **Check** (read-only): the same dry run as step 2, same dates, to another file. It lists the
   rows that were deleted from the plan and the ones they struck. With `NEWS_PERSON_LINKS=on` it
   may also list persons that the newly linked teams now make possible: a person is linked
   through a team of the story, which the real run may just have added. These are a second
   round, read as in step 2. (Step 3 run again would add nothing new from the same plan, but it
   writes one more audit row, so it is no check.) The stories appear on the clubs' pages and in
   their followers' Following feeds at their own dates, and nobody is notified by the run. A
   breaking mark or a new transfer or availability type on such a story later reaches the
   members following the club it was re-linked to, as it would had the story been filed when
   written.

`--batch 50 --pause-ms 250` are the defaults (articles per batch, pause between batches); a
smaller batch or a longer pause makes a long run gentler on the database.

## 10. Remove stored women's and youth links (T-1996, D-476)

Since T-1996's deploy the linker files no men's team or competition from women's football (its
words, the address path, the publisher's category, or a listed full name such as Mary Fowler or
Martin Ho) and no senior national team, senior competition or match from youth football ("U21 |
France 1-2 Italy", "England Under-21s beat France", "u18 Premier League Cup"); a club keeps its
academy's stories. Links stored before stay until this runs: about 221 women's items since the
start and about 30 youth items in the 30 days to 2026-11-29 (the architect's paper of
2026-11-30). `relink-news --drops` is the re-link of section 9 in its removal mode: it removes
**only** stored team, competition and match links that today's rule would not make **and** that
the article's women's or youth evidence rules out, by a plan a person reads first. It never adds,
never removes a person link, touches no article, version, story or category, sends no alert or
push, and asks no provider anything. Every item in the window is read, those the lists leave out
included (removing a wrong link shows nothing new anywhere); the window ends an hour ago at the
latest, as in section 9. **Run by the coordinator with the maintainer's yes, after T-1996's
deploy.** The good results below were printed on local, freshly migrated databases
(`fmip_t1996`, and `fmip_t1996_clean` again after review round 1, four items written for the
check), not production.

On the server, in `tmux` (`ssh fmip-prod`, `cd /opt/fmip`, `tmux new -s drops`):

1. **The dry run over all stored news** (read-only; writes nothing). `--since 2026-01-01` is
   before the first stored item (the paper's first such item is of September 2026):

   ```bash
   mkdir -p ~/relink
   docker compose exec -T api node dist/cli/relink-news.js --dry-run --drops \
     --since 2026-01-01 > ~/relink/drops-plan.tsv
   head -8 ~/relink/drops-plan.tsv
   ```

   Good result: the last terminal line is `relink --drops dry run: N article(s) read, P probed in
   S s, M link(s) to remove; nothing written.` Only items with a team, competition or match link
   and women's or youth evidence are probed (`P` is a few hundred, not `N`). The comment lines say
   the window, the links to remove by type, the other stored links the rule would not make now
   for another reason (kept) and the stored person links on those items (never removed). Then one
   tab-separated row per link: article, type, entity id, entity name, the article's time, the
   publisher's headline and the **evidence**, for example:

   ```
   ...0205	UEFA Champions League	2026-11-10T08:00:00.000Z	Fowler helps Man City fly to Champions League win	women: name Mary Fowler
   ...0606	England	2026-11-13T08:00:00.000Z	U21 | England 1-2 Iran: late winner seals it	youth: age-group label
   ...0204	FA Cup	2026-11-06T08:00:00.000Z	Mitre has unveiled the ball for the FA Cup	women: words
   ```

   **First run on production, 2026-12-01, after T-1996's deploy:** 48137 articles read, 306
   probed, 360 links (team 231, competition 118, fixture 11; 320 women's, 40 youth). Of these, 46
   came from a women's word deep in a men's story's summary (Agência Brasil's related news,
   Milan's youth schedule, Mitre's ball). T-2001 (D-476 amended) reads the words only in a
   headline or a summary's first sentence. **After T-2001's deploy, expect about 314 links**
   (team 195, competition 115, fixture 4; the simulation of D-476's amendment), plus whatever
   newer items add. Far more means the rule reads something it should not, and the run stops
   there. The third example above is from the first run and is no longer listed. Copy the plan
   to the PC:
   `ssh fmip-prod 'cat relink/drops-plan.tsv' > E:/FMIP/ops/reports/relink-drops-plan.tsv`.
2. **Read it and strike the men's rows.** Delete every row that is men's football:
   - a mixed story whose first sentence names a women's cup and no men's side;
   - a men's line-up the words caught.

   The paper counted about 3 such rows in 30 days.
   **Deleting a team's row also keeps the match of that article**: the real run removes a match
   only with its teams. At most 5000 rows per real run; a larger plan is cut by `--until` into
   windows.
3. **The real run** (**writes**: removes links, and one `audit_log` row), with the maintainer's
   yes and an administrator's e-mail:

   ```bash
   docker compose exec -T api node dist/cli/relink-news.js --apply --drops --plan - \
     --as <admin e-mail> --reason "T-1996: women's and youth stories off men's pages" \
     < ~/relink/drops-plan.tsv > ~/relink/drops-applied.tsv
   head -3 ~/relink/drops-applied.tsv
   ```

   It probes each article of the plan again and removes a row only when it is still stored, the
   rule still does not make it and the evidence still rules it out. Good result (the local check,
   the Mitre row struck):
   `# relink-news --drops applied (T-1996, D-476): 3 link(s) removed (team 2, competition 1); audit_log <id>.`
   and `# of 3 plan row(s): 0 no longer stored, 0 made by the rule now, 0 not ruled out by women's
   or youth evidence, 0 match(es) kept with a struck team (none of these removed).` The audit row
   `news.unlink` names every removed link as the previous value
   (`previous->'removed_links'`). Given without `--drops`, the same plan is refused before
   anything is opened: `relink not run: this is a removal plan (--dry-run --drops); give --apply
   --drops to run it.` (exit 2), and an adding plan of section 9 is refused by `--apply --drops`.
   A run that removes nothing (every row struck, or the same plan run again) still writes its
   `news.unlink` row, with `removed: 0`: the run is recorded either way.
4. **Check** (read-only): the dry run of step 1 again, to another file. It lists only the rows
   struck in step 2. **Once, after T-2001's deploy**, also run section 9's dry run (the adding
   one) from T-1996's deploy, `--since 2026-12-01T06:18Z`. Between the two deploys the live news
   job filed men's stories that carry a women's word deep in their summary without their men's
   links, and this run proposes them again. Read it and apply it as section 9 says. The stories leave the clubs', competitions' and matches' news lists and their
   followers' Following feeds, and nobody is notified. **They may leave `/news` too**: a story
   left filed to nothing is listed there only as its source allows unfiled items. A publisher's
   football feed's item stays (D-290). An item a search brought, or a general sports feed's,
   needs D-468's football evidence, so a women's story with none leaves the lists altogether.
   A row struck in step 2 is not kept for good either: the live news job applies today's rule,
   so it removes that link the next time the item gets a new version.

**To undo a removal, never run a down migration** (section 6). The down migration drops
`news_youth_article`, which the live news job's `linkEntities` calls for every item it files,
so filing would stop. Instead:

1. Ship a migration that narrows the rule so it makes the link again: remove a name's row from
   `news_womens_name`, or a word. Deploy it as usual.
2. Run section 9's dry run over the item's days. It proposes the link again, because the rule
   now makes it. Check each row against the audit row's `previous->'removed_links'`, which names
   every removed link by id.
3. Run section 9's real run with the maintainer's yes.

## 11. Before the invitation: the hardening steps that are the maintainer's (T-2000)

T-2000 shipped the code half of the security agent's retest of 2026-12-01. What is left needs a
DNS record, the server's `.env` or the maintainer's yes, and is listed here in the order to do it.
No agent runs a line marked **writes**. The findings are named by id only; their detail is in
the security agent's report, not in this public file.

### 11.1 The agents console on its own host (`sec-2026-11-19-04`)

**Done 2026-12-22 (T-2196), once deployed:** the DNS record since 2026-12-13, both people signed in on the host, and the
path turned off by the compose default (`CONSOLE_PATH` empty) instead of a line in `.env`. Steps 1-5
below are kept for a rebuilt server and for the way back.

The code has been ready since D-341: the compose file names `CONSOLE_HOST` `agents.<SITE_HOST>`,
Caddy has that host's block, the origin certificate names `*.traveltohormuz.ir`, and the web
answers 404 under the site's `/agents` as soon as `CONSOLE_PATH` is empty.

1. **DNS** (whoever holds the site's Cloudflare zone; the teammate, in the T-1974 move): one
   record, `agents` CNAME `traveltohormuz.ir`, **proxied** (orange cloud). Nothing else changes in
   Cloudflare.
2. **Check the new host before anything else changes** (read-only, from the PC):

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://agents.traveltohormuz.ir/login      # 200
   curl -sI https://agents.traveltohormuz.ir/login | grep -i -E '^(x-frame-options|content-security-policy):'
   ```

   Good result: `200`, then `x-frame-options: DENY` and an enforced policy carrying `'nonce-`.
   Then each console person signs in once at `https://agents.traveltohormuz.ir/login`, in his
   own browser (the cookie is host-only, so the path's sign-in does not carry over).
3. **Turn the path off** (**writes**; the maintainer's yes; about a minute, no build, no
   migration, no Postgres restart). In `/opt/fmip/.env`, the line `CONSOLE_PATH=` with nothing
   after the `=` (since T-2196 the compose default is already empty, so an absent line also
   turns the path off; `CONSOLE_PATH=/agents` is the way back), then:

   ```bash
   cd /opt/fmip
   bash deploy/rollout.sh web
   ```

   Only `web` reads it. Caddy is not restarted: its `/agents` matcher is written out, not read
   from the environment (the comment above it in `deploy/Caddyfile`), and only adds headers.
   Never `docker compose restart web`: it does not read a changed file.
4. **Check** (read-only):

   ```bash
   for path in /agents /agents/login /en; do
     printf '%s ' "$path"; curl -s -o /dev/null -w '%{http_code}\n' "https://traveltohormuz.ir$path"
   done
   curl -s -o /dev/null -w '%{http_code}\n' https://agents.traveltohormuz.ir/login
   ```

   Good result: `/agents 307` (the site's locale redirect, to `/en/agents`, which is `404`),
   `/agents/login 307` (to `/en/agents/login`, `404`), `/en 200`, then `200` for the console host.
   No console page on the site's host.
5. **Point everything that opens the console at the new address** (the maintainer's PC, his
   session): every scheduled task text and the bridge that name `traveltohormuz.ir/agents` get
   `agents.traveltohormuz.ir` instead; in the repository, a PR changes the same address where a
   skill names it (`grep -rn 'traveltohormuz.ir/agents' .claude/`).

**Way back:** the line back to `CONSOLE_PATH=/agents`, then `bash deploy/rollout.sh web`. The DNS
record can stay.

### 11.2 The site's content policy, enforced (`sec-2026-11-02-01`, D-332)

Since T-2000, CI's journeys run `apps/web/tests/e2e/journeys/site-policy.spec.ts`: the pages a
guest and a member walk, in English and Persian, under the exact header `deploy/Caddyfile`
sends, with nothing refused by the browser. T-2177 added a match in play with its stream open,
the embedded highlight player and a match thread with its chat socket. Enforcing the same policy:

1. **When:** that spec green on `main`, and a week of the QA agent's daily walk of production
   with no console error that names `Content Security Policy` (read-only; its report says so).
2. **The maintainer's yes**, as a D-332 step. Then the engineering session opens a PR that
   changes one thing in `deploy/Caddyfile`, the site block's `header {`: the name
   `Content-Security-Policy-Report-Only` becomes `Content-Security-Policy`, the value unchanged.
   After merge the coordinator deploys as usual; `rollout.sh` recreates Caddy because the
   Caddyfile changed.
3. **Check** (read-only):

   ```bash
   curl -sI https://traveltohormuz.ir/en | grep -i '^content-security-policy'
   ```

   Good result: one line, `content-security-policy: default-src 'self'; ...` with the same value
   as before and no `-report-only`; the QA walk that day reads no policy error, and the home
   page, a match page and sign-in work as before.

**Way back:** revert that PR and deploy it the same way. Later, for the public launch and not the
invitation: the per-request policy the console already has (`consoleContentPolicy` in
`apps/web/src/proxy.ts`) for the site's pages, report-only first.

### 11.3 The language model stays off until T-2000 is deployed (`sec-2026-11-30-01`)

T-2000 changes what the briefing and the moderation assistant give the model and what a briefing
may say. Until that release is deployed, the model stays off during the invitation weeks. The
read-only check first:

```bash
cd /opt/fmip
bash deploy/check-setup.sh | grep 'Language model'
```

Good result: `Language model ... off`. If it says `ON` (**writes**; his yes): in `/opt/fmip/.env`
the line `INTELLIGENCE_PROVIDER=off`, then `bash deploy/rollout.sh api`, and the check again
prints `off`. After T-2000's deploy, switching it on is his choice as before
(`docs/14-maintainer.md` §9).

### 11.4 T-2000's own deploy

- **It is visible:** Settings gains a section, **Change password** («تغییر گذرواژه»), above
  Download my data. Real-data screenshots (en and fa, desktop and phone, light and dark) and the
  maintainer's yes come before the deploy.
- **A full rollout** (`bash deploy/rollout.sh`): the API's dependencies changed, so its image is
  rebuilt; no migration.
- **After it:** T-1957 M6 can be run as written (change the password signed in on one device:
  the other device's session ends, the old password stops working, the new one works). The
  data auditor runs the one read-only count `sec-2026-12-01-01` asks for, and a clean-up is
  proposed only if it is above zero.

## 12. A security incident

Section 11 is what the maintainer does beforehand (T-2000's hardening steps); this section is
what to do when something has happened anyway.

**When:** an account, the server, a secret or members' data may be in someone else's hands. A
member reports their account acting on its own; the audit list on `/en/admin` or the console's
audit page shows a change nobody made; a key turns up where it should not be; the agents' console
does what nobody asked; or the security agent says so. Not for a slow site (7) or a bad release (6).

**Who:** the maintainer decides and runs every line marked **writes** below; he alone has the
server, Cloudflare and the hosting account. The engineering session prepares commands with his
yes; agents read and propose and never run these. The teammate is the controller of members' data
for the invitation weeks (T-1953): the maintainer tells him at once (step 6).

**First, a timeline.** From the first minute, keep a private file outside every git tree, on the
maintainer's PC: `E:/FMIP/ops/incidents/<yyyy-mm-dd>/timeline.md`. Write when it was noticed
(UTC) and by whom, what was seen, and each step below with its time and result. The 72 hours of
step 6 run from "noticed".

**Order:** contain (1, 2 and 2a: seconds, nothing restarts), keep the evidence (3) before anything
that replaces a container, then close sign-ups (4), rotate (5), decide and tell (6). Server lines
run as `fmip` in `/opt/fmip`.

### 1. End members' sessions (writes; seconds)

Every member, administrators too (the maintainer then signs in again):

```bash
docker compose exec -T -e BY=<your admin username> -e MEMBER='*' -e REASON='security incident <yyyy-mm-dd>: <one line>' postgres \
  sh -c 'exec psql -X -q -v ON_ERROR_STOP=1 -t -A -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v by="$BY" -v member="$MEMBER" -v reason="$REASON"' \
  < deploy/end-sessions.sql
```

One member only: `-e MEMBER=<their username>`.

- **Good result:** `ENDED <n> session(s) of <m> member(s); audit_log <id>`. Each signed-in
  browser is signed out at its next request, and an open chat closes within 30 seconds
  (`session ended`). The `session.revoked` row is on the audit list of `/en/admin` (one member's,
  also on `/en/admin/members/<username>`), with the reason and how many sessions were open.
- **Nothing done:** `NOTHING CHANGED: <you> is not an active administrator; ...` (a mistyped
  username) or `NOTHING CHANGED: no member is named <name>; ...`. An `ERROR:` line (a blank
  reason, say) also changed nothing. Correct it and run it again.
- **What it does not do:** sign-in still works. For a member whose password may be known, also
  suspend the account (section 3): a suspension refuses the account while it lasts, and because its
  sessions are ended, a reinstatement does not bring a stolen cookie back. To stop new accounts,
  step 4.

### 2. Close the agents' console (writes; seconds)

For each console account, the owner's too:

```bash
docker compose exec -T api node dist/cli/agents-console.js disable-user --name <username> --by <your name> --reason "security incident <yyyy-mm-dd>"
```

- **Good result:** `<username> is disabled: it cannot sign in, <n> session(s) ended, <n> queued
  command(s), <n> unanswered message(s) and <n> run mark(s) on teammate requests called off.` For
  the owner a warning follows (the console has no usable owner): expected here. Each run writes a
  `console.user_disabled` row on the console's audit page. An unknown name prints
  `No console account <name>.` and exits 1.
- A command the maintainer's computer has already taken, or an agent run already started, is not
  stopped by this. If the server key may be out, also pause the agents' scheduled runs on the
  maintainer's computer (they reach the server over `ssh fmip-prod`), and see step 5.
- Only the sessions, keeping the account open: `end-sessions --name <username> --by <your name>
  --reason "..."` (`<n> session(s) of <username> ended.`).
- Only its power over the site's members (T-2289, D-575), keeping the account open:
  `unlink-member --name <username> --by <your name> --reason "..."`. The page of a member can
  then be read, and nothing on it done. `link-member` with `--member <site username>` gives it
  back; the site account must be an active administrator, and stands behind one console account.
  A disabled account keeps its link, and `enable-user` brings the power back with it: if the
  account was in the wrong hands, unlink it as well.

### 2a. Pause posting, or hide a story (writes; seconds, no deploy)

When the incident is in what members write (a spam or abuse wave) or in one news story (a legal
complaint, a harmful report). Database switches (T-2016, D-488): no `.env` edit, no rollout, no
restart, so the evidence of step 3 is untouched. `--by` is **your own** username (an active
administrator's), the audit row's actor; the reason is recorded with the previous value (rule 10).

```bash
docker compose exec -T api node dist/cli/incident.js status
docker compose exec -T api node dist/cli/incident.js pause --switch chat  --by <your admin username> --reason "security incident <yyyy-mm-dd>: <one line>"
docker compose exec -T api node dist/cli/incident.js pause --switch panel --by <your admin username> --reason "security incident <yyyy-mm-dd>: <one line>"
docker compose exec -T api node dist/cli/incident.js hide-story --id <story uuid> --by <your admin username> --reason "<one line>"
```

The story id is the last part of its address (`/en/news/story/<id>`). The same switches are on
`/en/admin/moderation` → **Incident switches** (administrators only), each with a reason.

- **What they do:** `chat`: sending a message and opening a group thread answer 503
  `posting_paused`, and the conversation page says "Posting is paused for now. Everything already
  written can still be read." («ارسال مطلب فعلاً متوقف است. ...») in place of the composer.
  Opening a group thread and creating a group poll are chat too. `panel`: posts on the public
  match panels answer the same. Reading, reactions, removals and reports keep working; nothing
  written is changed. A hidden story leaves every list, search, the Following feed and alerts and
  the sitemap, its page is a 404, a member who saved it sees the row as unavailable, and its photo
  (`/media/news/...`) answers 404; nothing of it is deleted. A guest's page cached at the edge may
  show it for up to 30 seconds.
- **If the photo is the problem** (an image complaint): the photo's address is cached at
  Cloudflare for a year, so hiding the story stops new fetches from the server but not the copy at
  the edge. The person who holds the Cloudflare account purges its three addresses: dashboard →
  Caching → Configuration → **Purge Cache** → Custom purge → the photo's full URL
  (`https://<site>/media/news/<uuid>.<ext>`, from the story page's image before hiding) and its two
  resized copies `https://<site>/media/news/<uuid>-400.webp` and `.../<uuid>-800.webp` (T-2050,
  D-498). Nothing is changed on the server for this.
- **A syndicated copy is a separate story.** The same report carried by another publisher, filed
  as another story, is not hidden with this one: search for the headline and hide each id.
- **Good result:** `chat: PAUSED; audited; every API process reads it within 5 s.` (or `story
  <id>: HIDDEN ...`), and `status` then prints `chat: PAUSED since <time> by <you>: <reason>`. The
  `incident.pause` / `story.hide` row is on the audit list of `/en/admin`.
- **Nothing done:** `NOTHING CHANGED: <you> is not an active administrator ...`, `... is already
  paused`, `... no story <id>` or a usage line (exit 1 or 2). Correct it and run it again.
- **Undo:** `resume --switch chat|panel` and `show-story --id <uuid>`, with `--by` and
  `--reason`, the same way.
- Not here: hiding everything one member wrote. Suspend the account (section 3); their sessions end
  at the next request.

### 3. Keep the evidence (reads; before any rollout, rollback or restart)

A rollout, a rollback or `docker compose up -d` removes the old containers and their logs with
them: no log driver keeps them yet (the security review's readiness item 12). Save them first:

```bash
D=$HOME/incident-$(date -u +%Y%m%dT%H%MZ); mkdir -m 700 "$D"
cd /opt/fmip
for s in api web caddy model postgres; do docker compose logs --no-color --timestamps "$s" > "$D/$s.log" 2>&1; done
sudo -n journalctl -u ssh -u sshd --since '14 days ago' --no-pager > "$D/ssh.log"
last -Fw > "$D/logins.txt"
{ git log -1 --format='%H %ci'; docker compose ps; ls -la backups | tail -n 4; } > "$D/state.txt"
sha256sum "$D"/* > "$D/SHA256SUMS" && ls -la "$D"
```

Then, from the maintainer's PC (Git Bash), with the folder name `ls -la` printed:

```bash
mkdir -p E:/FMIP/ops/incidents && ssh fmip-prod 'tar -C ~ -czf - incident-<stamp>' > E:/FMIP/ops/incidents/incident-<stamp>.tgz
```

- **Good result:** every `.log` has lines (`caddy.log` and `api.log` are JSON lines),
  `SHA256SUMS` lists each file, and the `.tgz` on the PC is not empty.
- **The database keeps its own record:** `audit_log` and the console's audit rows cannot be
  changed or deleted, and the nightly dump holds them. Local dumps are deleted after 7 days: if
  the incident may be older, copy the last dump from before it into the folder too
  (`cp backups/fmip-<stamp>.dump backups/fmip-<stamp>.manifest "$D"/`, about 1.2 GB; the
  off-site copies stay 90 days).
- **This is personal data** (addresses in Caddy's request headers, usernames, browsers). Never in
  git, a chat, a finding or a report. The controller decides how long it is kept; delete both
  copies when he closes the incident.

### 4. Close sign-ups (writes; about a minute)

At once from the console's page «مدیریت سایت» (section 2). When the console itself may be in
other hands, use the server's switch, which no page opens. It and its command are in section 2;
during a match the guard (section 6) needs the reason:
`bash deploy/rollout.sh --during-match="security incident <yyyy-mm-dd>: closing sign-ups" api`.

- **Good result:** as in section 2: the rollout ends without an error, and
  `docker compose logs --since 5m api | grep -c identity.signups_closed` prints `1` or more.
- The switch was deployed by 2026-11-30 (the security review read it in `f4414761`), but a first
  test on production is not recorded yet (the security review's item 5, ops item 14). Until it
  is, check the good result above every time, and try a sign-up from a private window.

### 5. Rotate what may have been read (writes; names here, never values)

Only what may have been read. Each new value goes into the server's `.env` and into the copy in
the maintainer's password manager (`.env` is not backed up, section 5), then
`bash deploy/rollout.sh api` (with `--during-match` if needed). The names are in `.env.example`.

| If this may be out | Rotate | Note |
|---|---|---|
| A member's session cookie | nothing more: step 1 | |
| `.env`, or the server itself | `SESSION_SECRET`, then every key below the file holds | A new `SESSION_SECRET` signs everyone out again and voids every e-mail verification and reset link (`.env.example`) |
| A data provider's key | `API_FOOTBALL_KEY`, `HIGHLIGHTLY_KEY`, `SPORTMONKS_API_TOKEN`, `GNEWS_API_KEY`, `YOUTUBE_API_KEY`: a new key at each provider | That feed pauses until the new key is in |
| A language model's key | `ANTHROPIC_API_KEY`, `MISTRAL_API_KEY`, `INTELLIGENCE_API_KEY`: at the provider | |
| The Telegram bot | `TELEGRAM_BOT_TOKEN`: a new token from BotFather (`/revoke`) | The daily post waits for it |
| The mail service | the password inside `SMTP_URL`, at the mail service | |
| The push key | `VAPID_PRIVATE_KEY` with `VAPID_PUBLIC_KEY`, only if it was read | A new pair ends every push subscription; members subscribe again |
| The database password | `POSTGRES_PASSWORD`, only if the file or the database was reached | Needs `ALTER ROLE` inside Postgres as well as `.env`, and every service that connects: plan it with the engineering session, never in a hurry |
| The API's database password | `APP_DB_PASSWORD` (T-2270) | Take `APP_DB_USER` and `APP_DB_PASSWORD` out of `.env`, `bash deploy/app-role.sh` (it makes and sets a new one), then at once `bash deploy/rollout.sh api`: until then the running API opens no new connection |
| The off-site backup | the storage company's application key in the rclone config (`BACKUP_RCLONE_CONFIG`, by default `~/.config/rclone/rclone.conf`), then `rclone config` on the server (`07-backups.md`) | |
| The server's SSH key | a new key pair, the old one out of `~/.ssh/authorized_keys`; keep the hosting company's web console as the way back in | The agents' runs stop until their key is replaced |
| Cloudflare, the hosting account, the domain | password and 2FA at each, by the person who holds it | |

Never paste a value into a chat, a finding, a report or this file.

### 6. Who decides, and who tells members

- **Containment (1 to 5):** the maintainer, at once, without waiting for anyone.
- **The controller:** for the invitation weeks, the teammate (T-1953, decided 2026-11-27); the
  maintainer is his processor and tells him without delay, with the timeline.
- **The regulator:** whether this is a personal data breach to report to the ICO, within 72 hours
  of becoming aware of it (UK GDPR Article 33), is the controller's decision. The business
  adviser lays out the options; a lawyer gives the answer. This runbook is not legal advice.
- **Members:** whether to tell them (Article 34: when they are likely to be at high risk) and in
  what words is the controller's call. The maintainer sends it on the channel each invitation went
  through (T-1956): the site's e-mail does not work until T-1952, and the site has no message to
  every member. Say what happened, which data, what was done (sessions ended, so everyone signs in
  again), and what they should do (change that password wherever else they use it).
- **The record:** the timeline, the evidence and the decisions with their times stay outside
  git. A finding for the team says what was fixed, never the data.

**Afterwards:** reopen in reverse, each only when the cause is closed: the console (`enable-user
--name <username> --by <your name> --reason "..."`; ended sessions stay ended), the chat and the
panels (`incident.js resume --switch chat|panel`, step 2a), a hidden story only if it should come
back (`show-story`), then sign-ups
(`SIGNUPS_CLOSED=off` as in section 2). The fix ships as a normal pull request, reviewed by the
security agent. Delete the evidence when the controller closes the incident.

**Status (2026-12-01, T-1998):** written; none of these commands has been run on production.
`deploy/end-sessions.sql` is proved on the migrated schema by
`apps/api/src/deploy-safety.spec.ts`, the console's account commands by T-1880's specs
(`agents-console.http.spec.ts`), and the sign-up switch by T-1970's. The good results are what
each prints by design. Step 2a (T-2016, 2026-12-05) is proved by `incident.http.spec.ts`; not
deployed yet when written, so until its release is out `dist/cli/incident.js` does not exist.
each prints by design.

## 13. When the maintainer's PC is off

T-2018, from ops-release's `E:/FMIP/ops/reports/ops-release/2026-12-05-readiness.md` section 4
(finding ops-2026-12-04-04, request d75d5431). Estimates are that report's, with its evidence;
nothing here was measured again. Times are Tehran time.

**What runs on the PC.** Seven scheduled tasks in the Claude desktop app (Bypass mode; a run missed
while the PC was off runs when the app opens again):

| Task | When | What it does | Where it acts |
|---|---|---|---|
| `stadiomind-daily-team` | daily 09:00 | the agents, their reports and the brief | PC |
| `stadiomind-console-sync` | 09:25 and 21:25 | the console's snapshot and its commands (pause, run, accept) | PC to server |
| `stadiomind-console-chat` | on request (disabled) | the agents' chat answers | PC |
| `fmip-server-followup` | every 6 hours | health, people and grounds adoption, the weekly training load, cup stages, PR checks | PC over ssh |
| `fmip-iran-watch-channels` | daily 10:30 | the IRIB channel of each Persian Gulf Pro League match | PC over ssh |
| `fmip-promotion-watch` | Monday 10:00 | the model candidate | PC |
| `fmip-xg-forward-test-2027-01` | once, 2027-01-05 | the xg_form test (D-334) | PC, then tmux on the server |

Besides them, by hand: deploys (`fmip-deploy-*`, the engineering session), `catalog.mjs`
(adoption, alias training, `--add-stage`), the model ledger and lab, the teammate requests pull and
`launch-measure.sh`. **The `fmip-prod` ssh key is on the PC, and it is the only known way into the
server**; no second one was found.

**What keeps running on the server without the PC:** all ingestion (`INGESTION_SCHEDULE=on`), the
watchdog, the forecast tick every 5 minutes, settlement, news, media, notifications,
`fmip-backup.timer` (daily, about 03:38 UTC), `fmip-restore-drill.timer`, WAL archiving, the site
and its live scores, the model page, and the console's calendar and reminders (server side).

**What stops**
- No agent runs: no brief, no new finding, no daily report. Nobody reads the server; a fault is
  seen only by the server's watchdog, and nobody is told.
- The console's snapshot goes stale; its commands (run, pause, accepting a finding) wait in line.
- The IRIB "Watch" list is not updated.
- The Monday training load, adoption, and adding the cup knockout stages do not happen.
- No deploy, hotfix, migration or emergency command is possible (the ssh key is on the PC).
- The one-off xg test (2027-01-05) and the model lab stop.

**What members notice**
- The site, live scores, forecasts, picks, news and notifications are normal.
- A Persian Gulf Pro League match shows only Telewebion, not channel 3 or Varzesh (less
  information, not wrong).
- A cup's new knockout match may be left without a stage and show incompletely or under "Other"
  on the cup's page (after a few days).
- Moderation reports wait for the maintainer or the teammate; `/en/admin` works, but nothing alerts.

**How long it can stay off**
- **Up to 2 to 3 days:** no noticeable cost to members: two days of IRIB Watch late, one or two cup
  stages late.
- **4 to 7 days:** a Monday training load is missed; forecasts go on with the previous week's data
  (the server's `forecast_gap` still checks). An important match must not be left without a stage
  or a channel.
- **More than 7 days: a real risk**, because nobody sees a fault. Disk was 55% (about +0.5 to +1
  point a day the week before, swinging ±5 with the build cache; more than 2 weeks to 80%), the
  backup remote 7.39 of 10 GB (about +14 to 15 MB a day, about 170 days to the cap); the restore
  drill runs on the server's own timer. The hard limit is "nobody is watching", not usage.
- **Never more than 24 hours without ssh access** in a launch week or on a big match day; if the
  PC is to stay off, someone else must have access.

**What to move to the server first** (by value against cost; each is a proposal for the
maintainer, none is decided)
1. An alert channel for the watchdog that does not need the PC (e-mail from the site does not work
   yet; Telegram or push need an account and the maintainer's decision). Without it, a PC off means
   a silent fault.
2. A second ssh access for the teammate with a key of their own (the maintainer's decision; the
   current key is not restricted without his yes, as decided for the bridge).
3. `fmip-iran-watch-channels`, the weekly training load and `--add-stage` as jobs or systemd timers
   on the server (a separate branch; they write production data, so review and approval first).
4. An "emergency deploy" script that works with one command and no agent, with the secret kept
   only in a password manager.
5. A staleness line on the console: "last sync N hours ago" after 12 hours.

**When the PC is back:** `git pull -q --ff-only`, `publish.ts sync`,
`bash .claude/skills/ops-check/ops-check.sh`, review the findings that went stale, run the IRIB
Watch by hand and, if a Monday passed, the training load and `--add-stage` for the cups. The
desktop app runs its missed tasks itself when it opens.

## 14. A failed public launch: abort, roll back, recover

Written 2026-12-08 from ops-release's report `2026-12-08-recovery-signups-load-fa.md`
(`E:/FMIP/ops/reports/ops-release/`, section 1); approved by the maintainer on 2026-12-11 (T-2089,
D-513) and added here unchanged except the bracketed notes. Figures marked
**measured** were observed; **estimate** is a planning figure nobody has timed on this server (the blanks
in 14.7 are filled on the rehearsal stack, never on production). Nothing here was run on production
except the read-only checks. A line marked **writes** is the maintainer's, or the engineering
session's with his yes. No agent runs one.

### 14.1 What can be lost, and how long it takes (RPO and RTO)

**RPO (recovery point), from facts.** One `pg_dump` a day, `fmip-backup.timer` at 03:30 UTC plus up to 10
minutes (the run of 2026-12-07 started 03:34 and was recorded ok at 03:44). Point-in-time recovery is
off (the off-provider remote is on a free plan, `07-backups.md`). So a restore returns the database as it
was at the start of the last good dump:

- **worst case about 24 hours and 10 minutes of member data**: sign-ups, picks, chat, follows, reports and
  everything else written after the last dump started;
- **up to 48 hours** if one night's dump failed (the watchdog is amber at 30 hours and red at 54);
  [Note, T-2089: 30 and 54 hours are the `ops-check` skill's amber and red lines
  (`.claude/skills/ops-check/SKILL.md`). The API watchdog's own `backup` condition is `degraded` at
  26 hours and `failing` at 50 (`BACKUP_THRESHOLD`, `apps/api/src/modules/watchdog/internal/conditions.ts`).]
- the off-site copy is the same dump (size verified); local copies are kept 7 days;
- not backed up at all: Redis (queues and the chat bus rebuild themselves), the images (rebuilt from git),
  and `.env` (the maintainer's password manager only).

Picks lost by a restore cannot be entered again once their match has kicked off. Whether those matches are
voided for the rating is the maintainer's decision (the controller's, for what members are told); the
rating itself stays reproducible from the picks and settlements that remain (CLAUDE.md rule 8).

**RTO (time to serve again), by situation.**

| Situation | Procedure | RTO | Basis |
|---|---|---|---|
| A bad release | 14.4, `rollout.sh --rollback` | **estimate 2 to 4 minutes** | three zero-downtime rolls, each the new container's first health check (10 s) plus the old one's graceful stop (up to 30 s); laptop stand-in measured 88 s |
| A bad `.env` value (for example sign-ups) | `.env` line back, `rollout.sh api` | **about 1 minute** | `09-deploy.md`; not yet timed with the switch on production |
| Posting or one story is the problem | `incident.js pause` / `hide-story` (section 12, step 2a) | **seconds** (every API process reads it within 5 s); the homepage news boxes keep a story up to 60 s more, entity news lists up to 5 minutes (D-503), so wait rather than restart | specified; not run on production |
| Data wrong, server fine | `07-backups.md` "Restoring for real": restore beside live, inspect, swap | **estimate 20 to 40 minutes**, of which the site is down about 5 | `pg_restore` alone measured 307 s at 32.1M rows (2026-11-28) |
| Server lost | rebuild on a new VPS: `09-deploy.md` section 1, `.env` and `rclone.conf` from the password manager, newest dump from the off-site copy, restore, up | **planning figure 4 hours, not measured** | `07-backups.md` says "under an hour" once a VPS and `.env` exist; the VPS, DNS and the off-site download cap are on top; never rehearsed on a fresh host |

The only way into the server is the key on the maintainer's PC (section 13): while that PC is off, every
RTO above is unbounded.

### 14.2 When to abort, and who decides

**The decision belongs to the maintainer alone** and he does not wait for anyone (the same rule as section
12, step 6). The engineering session carries it out only on his yes; ops-release and the other agents
recommend, with evidence. The teammate (the controller of members' data) is told at once, with the timeline.
If the maintainer cannot be reached within 15 minutes and a trigger below holds, the engineering session
may use only the **seconds-level, reversible** levers (14.3 steps 1 and 2) and keeps trying to reach him.

**Triggers.** Any one is enough:

1. `/health` or `/en` answers non-200 on two probes in a row, or the home, scores or match route returns
   5xx on more than 2% of requests for 5 minutes (`ops-check` red conditions).
2. Memory available under 250 MB, or any of api, web, postgres, caddy not running, or Postgres restarted
   without a planned reason.
3. `live_feed` failing in a match window, or `api_football_refused` not ok (the provider itself refuses).
4. A flood of sign-ups or posts the team cannot moderate by hand (spam, abuse), or a legal complaint about
   one story.
5. Members' data lost or wrong, or a security incident (section 12 runs first; it is a superset).
6. The signed-in smoke after a deploy fails and the fix is not ready in 15 minutes.

A condition that is only amber (disk, build cache, a slow probe, the known `delivery:email` failure)
is not a trigger.

### 14.3 The levers, fastest first (each undoes the one before it only when its cause is closed)

1. **Pause posting** (**writes**; seconds, no deploy, audited):
   `docker compose exec -T api node dist/cli/incident.js pause --switch chat --by <admin> --reason "<why>"`,
   then `--switch panel`. Reading, reactions, removals and reports keep working. Undo: `resume`.
2. **Hide one story** (**writes**; seconds, but kept news boxes clear within 60 s and entity news lists within 5 minutes, D-503; do not restart the API to hurry it): `incident.js hide-story --id <uuid> --by <admin> --reason "<why>"`.
3. **Close sign-ups** (**writes**): on the console's page «مدیریت سایت», at once, with no deploy; or
   the server's switch, about a minute, a rollout of `api` only: section 2. For the second, during a predicted
   match add `--during-match="closing sign-ups: <why>"`. Members who have an account keep signing in.
   Check of the second: `docker compose logs --since 5m api | grep -c identity.signups_closed` prints 1 or more.
4. **Shed load** (**writes**; minutes, `.env` plus `rollout.sh api`): `09-deploy.md` section 10, "What is
   shed first at a match-day peak".
5. **Cloudflare, in front of the server** (proposal, **not written, not tested, the maintainer's account**):
   a custom rule that blocks `POST` to `/en/register` and `/fa/register` (instant and needs no deploy), and
   Under Attack mode for a flood. The maintainer tries both once on a test path and writes the exact
   clicks here. A maintenance page for the whole site is not proven to be possible and is not promised.
6. **Roll back the last release** (**writes**): 14.4.
7. **Restore data** (**writes**, the last resort and the only one that loses member data): 14.5.

Never `docker compose down`, never restart Postgres, never remove a volume.

### 14.4 Roll back the last release (**writes**)

0. Sign-ups closed on the console's page? Section 6 first: an older release opens them.
1. `cd /opt/fmip; tmux ls` (no `deploy` session running); `git reflog -3 --date=iso` (line 2 is the release
   before); `git diff --stat <line-2 sha> HEAD -- deploy/` (did the bad release change the compose file?).
2. `bash deploy/rollout.sh --rollback --dry-run`: names which services differ and which images it would swap.
   If it prints `no previous image`, use the slow way in section 6.
3. `tmux new -d -s rollback "cd /opt/fmip && { bash deploy/rollout.sh --rollback; echo ROLLOUT_EXIT=\$?; } > \$HOME/rollback.log 2>&1"`
   Never refused by the match guard. Order: web, api, model. **Estimate 2 to 4 minutes.**
4. `grep -E 'back to|not rolled|rollback complete|ROLLOUT_EXIT=' ~/rollback.log` until `ROLLOUT_EXIT=` shows:
   `0` done (record `rollback complete in <n>s` in 14.7), `1` failed (the old containers keep serving),
   `4` another rollout holds the lock.
5. `git checkout --detach <line-2 sha>` (seconds), then `bash deploy/check-setup.sh` ends `PASS` (about 8 s),
   and the six site probes answer 200.
6. Not undone by a rollback: migrations (never run a down migration), Caddy (recreate it only if
   `deploy/Caddyfile` changed), `.env`.
7. The lasting fix the same day: revert the bad PR on `main` in its own pull request, then deploy normally.

### 14.5 Restore data (**writes**; the maintainer's call)

Only when data is lost or wrong and a rollback cannot help. `07-backups.md`, "Restoring for real": restore the
newest good dump into `fmip_restore` beside live (about 5 minutes of one vCPU, **measured** 307 s at 32.1M
rows), inspect it, stop `api` and `model`, rename the two databases, bring the stack up. Before the swap, say
in writing which matches' picks are lost (14.1). Keep the broken database as `fmip_broken` until the
maintainer signs off. Afterwards run the data auditor's invariants and `check-setup.sh`, and look at sign-ups
and the pauses on the console's page «مدیریت سایت»: they are back to what they were when the dump was made.

### 14.6 What members are told

The site's e-mail does not work, so the message goes out on the channel each invitation went through
(T-1956), sent by the maintainer; in English and Persian, short, no cause that is not known.

Sign-ups paused (14.3 step 3 or 5):

> We have paused new sign-ups while we look after the site. If you already have an account, nothing changes:
> sign in as usual. We will say here when sign-ups reopen.

> ثبت‌نام جدید را موقتاً متوقف کرده‌ایم تا به سایت رسیدگی کنیم. اگر حساب دارید چیزی تغییر نمی‌کند و مثل همیشه وارد شوید. هر وقت ثبت‌نام دوباره باز شد همین‌جا خبر می‌دهیم.

Site slow or down, being fixed (14.3 steps 4 to 6):

> Stadiomind is slow or unavailable right now and we are working on it. Your account and your picks are safe.
> Scores may be late; we will not show an old score as current. We will update this message.

> Stadiomind الان کند است یا در دسترس نیست و داریم رویش کار می‌کنیم. حساب و پیش‌بینی‌های شما در امان است. ممکن است نتیجه‌ها دیر برسند؛ نتیجهٔ قدیمی را به‌جای نتیجهٔ فعلی نشان نمی‌دهیم. این پیام را به‌روز می‌کنیم.

After a restore (14.5), only after the maintainer decided the voiding rule (and the controller agreed what to tell):

> We restored the site from its nightly copy. Anything you did after <date and time, UTC> may be missing,
> including picks. Picks for matches that have already started cannot be entered again; <what we decided
> about those matches>. We are sorry.

> سایت را از نسخهٔ پشتیبان شبانه برگرداندیم. هر کاری که بعد از <تاریخ و ساعت، UTC> کرده‌اید ممکن است نباشد، از جمله پیش‌بینی‌ها. پیش‌بینی بازی‌هایی که شروع شده‌اند دوباره ثبت‌شدنی نیست؛ <تصمیم ما دربارهٔ آن بازی‌ها>. متأسفیم.

A personal-data incident has its own wording and its own decider (section 12, step 6); never reuse these.

### 14.7 To time on a rehearsal stack (never production)

Use the laptop rehearsal of `09-deploy.md` ("Rehearsal on a laptop", `COMPOSE_PROJECT_NAME=fmip-rehearsal`) with
the real images built from the tree and the production compose file (limits included). Record each result
here with its date and the machine (a laptop is not 2 vCPUs: say so beside the number).

| To time | Measure | Result |
|---|---|---|
| `bash deploy/rollout.sh --rollback` of the three real images | `rollback complete in <n>s`, and each `back to` line's time | _blank_ |
| the same with `--rollback api` only, and `--rollback` run twice (return to the release just left) | seconds | _blank_ |
| `rollout.sh api` with `SIGNUPS_CLOSED=on`, then `off` | seconds each, with `verify-rollout.sh` probes: every probe 200 | _blank_ |
| a sign-up refused while the switch is on, through the real web form and Caddy | 403 `registration_closed`, the sentence in en and fa | _blank_ |
| `incident.js pause` then the chat refuses a post | seconds until the 503 `posting_paused` | _blank_ |
| `pg_restore` of a synthetic database of production's size (about 8.5 GB, 221 tables) into `fmip_restore` beside a running stack, then the rename swap | minutes, and minutes with the site down | _blank_ |
| the whole "server lost" rebuild on a fresh Linux VM or a clean Docker host from the repository and a pulled copy (`pull-copy.sh`, which already puts a dump on the maintainer's PC) | minutes per step: checkout, `.env`, build, restore, `up`, `check-setup` | _blank_ |
| Cloudflare rule blocking `POST /register` (a test rule, then removed) | seconds from saving to the first refusal | _blank_ |
| abort drill on paper: from "trigger seen" to "message sent" | minutes | _blank_ |

A restore on the rehearsal stack must use a synthetic or seeded database. Never copy the production dump to
another machine for this: it holds members' personal data. The server's own scheduled drill already proves
the real dump restores (last: 2026-12-07 04:47 UTC, passed).
