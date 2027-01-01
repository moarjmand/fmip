# Production deployment

The runbook for T-074 (decision D-048): one VPS running the compose stack in
`deploy/docker-compose.prod.yml`, Caddy as the origin behind Cloudflare, and a
redeploy that replaces containers without dropping a request. Every step is a
command to copy; the few that need a browser say so. Read `07-backups.md` right
after the first deploy — a database without a backup is not in production.

## What is where

```
browser ──HTTPS──▶ Cloudflare (edge TLS, cache, WAF)
                      │ HTTPS, origin certificate, SSL mode "Full (strict)"
                      ▼
                   caddy :443 (:80 redirects)          deploy/Caddyfile
                      │ http, Docker DNS, refreshed every second
                      ├──────────────────────────────┐
                      ▼                              ▼ /me/conversations/socket
                   web :3000  ──http──▶ api :3001 ◀──┘  ──▶ postgres, redis,
                   (Next.js; proxies /api/*/stream)          model
                                                      (none published; postgres
                                                       and redis on 127.0.0.1)
```

- The browser talks to **one origin**, and almost everything behind it is
  `web`. The API is not on the network; the two server-sent-event streams
  reach the browser through the web app's `/api/scores/stream` and
  `/api/fixtures/:id/stream` routes.
- **The chat socket is the one exception** (T-234). A WebSocket upgrade cannot
  be proxied by a Next.js route handler — App Router handlers answer requests,
  not upgrades — so Caddy routes the exact path `/me/conversations/socket` to
  `api` instead. The browser still sees one origin, which is what D-027 is
  about: the session cookie works and there is no CORS anywhere. Nothing else
  reaches the API, and the API answers an upgrade on no other path.
- `postgres` and `redis` keep their `127.0.0.1` ports so `scripts/backup/`,
  `psql` and an SSH tunnel work exactly as in development.
- `migrate` (`packages/db/Dockerfile`) is a tool image: `docker compose run
  --rm migrate`. Nothing on the VPS needs Node or pnpm.
- `.env` at the checkout root holds everything, including
  `COMPOSE_FILE=deploy/docker-compose.prod.yml`, so a plain `docker compose`
  on the server means the production stack — the backup scripts rely on
  that.

## What you need before starting

| Item | Minimum | Why |
|---|---|---|
| VPS | Ubuntu 24.04, 2 vCPU, 4 GB RAM, 40 GB SSD | The images are built on the server; the web build wants ~2 GB free. 1,000 stream clients cost the API 189 MB (`08-load-test.md`). |
| Domain | any, nameservers moved to Cloudflare (Free plan) | Edge TLS, caching, the origin certificate |
| Cloudflare | account with the zone active | DNS, SSL/TLS, origin certificate |
| Backup bucket | see `07-backups.md` | Off-provider copies |

Nothing else. No registry, no CI deploy key: the server pulls the repository
and builds.

## 1. Prepare the server (once, ~10 minutes)

As root on a fresh Ubuntu 24.04:

```bash
# No dialog may open while this block is being pasted: the lines after it would
# be typed into the dialog instead of the shell.
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
apt-get update && apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold upgrade
adduser --disabled-password --gecos '' fmip && usermod -aG sudo fmip
# fmip has no password (it is reached by SSH key only), so sudo must not ask for one
echo 'fmip ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/fmip && chmod 440 /etc/sudoers.d/fmip && visudo -cf /etc/sudoers.d/fmip
mkdir -p /home/fmip/.ssh && cp /root/.ssh/authorized_keys /home/fmip/.ssh/ && chown -R fmip:fmip /home/fmip/.ssh
# The checkout lives here, owned by the account that runs everything
mkdir -p /opt/fmip && chown fmip:fmip /opt/fmip
# Docker Engine + Compose plugin, from Docker's repository
curl -fsSL https://get.docker.com | sh
usermod -aG docker fmip
systemctl enable --now docker
# 2 GB of swap: the Next.js build spikes above 4 GB otherwise
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
# Firewall: SSH, HTTP, HTTPS only
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
# SSH by key only: password guesses start within minutes of the first boot
echo 'PasswordAuthentication no' > /etc/ssh/sshd_config.d/10-fmip-keys-only.conf && sshd -t && systemctl reload ssh
# Unattended security updates
apt-get -y install unattended-upgrades && dpkg-reconfigure -f noninteractive unattended-upgrades
```

Log in again as `fmip` for everything below.

**Why the `sudoers.d` line.** `--disabled-password` leaves `fmip` with no
password at all, which is right for an account reached only by SSH key -- and
means `sudo` asks for a password that does not exist and refuses (checked on
Ubuntu 24.04: `sudo: a password is required`). Every later `sudo` in these
runbooks, the backup timer's installation among them, would stop there. The
line gives `fmip` what the default user of an Ubuntu cloud image already has.
If you would rather type a password, `passwd fmip` instead and leave the line
out.

**Why keys only.** Ubuntu 24.04 leaves `PasswordAuthentication yes` for every
account but root. No account here has a password, so no guess can succeed, but
the first production server logged 1,675 failed guesses in its first five
hours; with passwords off they are refused before a password is asked for, and
a password set later by mistake cannot open the door. The `10-` prefix puts
the file ahead of any `50-cloud-init.conf` a provider's image adds, and sshd
takes the first value it reads.

## 2. Check out and configure

```bash
git clone https://github.com/moarjmand/fmip.git /opt/fmip
cd /opt/fmip
cp .env.example .env
```

Edit `.env` (`nano .env`). Set these and leave the rest at their defaults:

| Variable | Value |
|---|---|
| `COMPOSE_FILE` | `deploy/docker-compose.prod.yml` — uncomment it |
| `SITE_HOST` | the public host name, e.g. `fmip.example` |
| `NODE_ENV` | `production` |
| `POSTGRES_PASSWORD` | output of `openssl rand -hex 32` -- hex, not base64; see below |
| `SESSION_SECRET` | output of `openssl rand -base64 48` (a different one) |
| `API_FOOTBALL_KEY` etc. | the provider key(s) once T-025 is decided; empty until then |
| `INGESTION_SOURCE`, `INGESTION_SCHEDULE` | the source profile and `on`, once T-025 is decided; `off` until then, and nothing is fetched |
| `DELIVERY_EMAIL_PROVIDER`, `DELIVERY_PUSH_PROVIDER` | `off` until a provider is chosen (T-330); `/health/delivery` reports the absence |
| `DEMONSTRATION_DATA` | leave `off`: it is the preview's marker for seeded fixtures (D-065), never a production setting |
| `BACKUP_RCLONE_REMOTE` | per `07-backups.md` |

**Why hex for the database password.** The compose file splices
`POSTGRES_PASSWORD` into `DATABASE_URL` as it is, and the connection-string
parser that `migrate`, `api` and `model` share refuses a URL whose password
holds `/`, `?`, `#` or `%` -- "Invalid URL", on start, naming nothing in
`.env`. A 48-character base64 string contains a `/` more often than not
(about 53% of the time), so the command this table used to give failed on
roughly every other new server. Hex is `0-9a-f` and nothing else, which also
keeps compose from reading a `$` in it as a variable. `check-setup.sh` fails
the run if the password holds one of the four. On a server that already
started with a bad one there is no data yet: set a new one, then
`docker compose down -v` (the volume keeps the password it was created
with) and start again.

`SITE_URL` and `WEB_BASE_URL` are derived from `SITE_HOST` by the compose
file; do not set them. `HTTP_PORT`/`HTTPS_PORT` stay at 80/443.

Then check the file parses and points at the production stack:

```bash
docker compose config --services
```

The list must include `caddy`. If it does not, `COMPOSE_FILE` is not set.

## 3. Cloudflare DNS (browser)

Cloudflare dashboard → the zone → DNS → Records:

- `A` record, name `@` (or the sub-domain you chose), content = the VPS
  IPv4, **Proxied** (orange cloud).
- If you want `www`, a `CNAME www → fmip.example`, proxied.

SSL/TLS → Overview: mode **Full (strict)**.
SSL/TLS → Edge Certificates: **Always Use HTTPS** on, **Automatic HTTPS
Rewrites** on, Minimum TLS 1.2. Speed → Optimization: leave **Rocket Loader
off** (it rewrites scripts and breaks the service worker registration).

## 4. Origin certificate (browser, then server)

SSL/TLS → Origin Server → **Create Certificate**: RSA (2048), host names
`fmip.example` and `*.fmip.example`, validity 15 years. Two text boxes
appear; copy each into a file on the server:

```bash
mkdir -p /opt/fmip/deploy/certs
nano /opt/fmip/deploy/certs/origin.pem   # paste "Origin Certificate"
nano /opt/fmip/deploy/certs/origin.key   # paste "Private Key"
chmod 600 /opt/fmip/deploy/certs/origin.key
```

Both files are git-ignored. Note the expiry in your calendar; renewal is the
same two pastes and `docker compose restart caddy`.

## 5. First start

```bash
cd /opt/fmip
docker compose --profile tools build        # 10–20 minutes on a 2 vCPU VPS
docker compose run --rm migrate             # creates every table
docker compose up -d --wait                 # postgres, redis, model, api, web, caddy
docker compose ps
```

Every service must say `healthy`. Then, from your laptop:

```bash
curl -sI https://fmip.example/en | head -1          # HTTP/2 200
curl -s https://fmip.example/robots.txt              # names the sitemap
curl -sN https://fmip.example/api/scores/stream --max-time 20 | head -5   # a snapshot, then a heartbeat
```

On the server, the API's own health (not public):

```bash
docker compose exec api node -e "fetch('http://127.0.0.1:3001/health/ingestion').then(r=>r.text()).then(console.log)"
```

Then one command for everything else (T-075):

```bash
bash deploy/check-setup.sh
```

It says which containers are healthy, whether the public site answers through
Caddy, and whether e-mail, push, a language model and match-data ingestion are
on -- with the `.env` line to add for each one that is off. Those four are
absent on a first start by design, so `off` never fails the run; what it
catches is a credential filled in with its switch forgotten. It prints no
secret (every key is reported only as `set` or `empty`), so its output is safe
to paste to whoever is helping. Run it again after every change to `.env`.

### The first administrator

A freshly migrated database has no roles in it, so nobody can open `/en/admin`,
the editorial desk or the moderation queue -- not a policy, just a table with no
rows. Nothing in the product grants a role: a grant is a decision by a person
and it is written as a row that names them and their reason (rule 10, D-053).

Register your own account on the site, verify it if e-mail is on, then once:

```bash
docker compose run --rm migrate node scripts/grant-role.mjs \
  --email you@your-domain --role admin --reason "first administrator"
```

That first grant records no `granted_by` and writes no audit row, and says so:
an audit record must name an actor and there is nobody yet. Every grant after it
should name one, which also writes the audit row:

```bash
docker compose run --rm migrate node scripts/grant-role.mjs \
  --email them@their-domain --role editor --reason "enters viewing listings" \
  --by you@your-domain
```

**Before e-mail is on**, the verification message has nowhere to go and the API
writes it to its own log instead. Signing in does not require a verified
address, so nothing is blocked -- but when you want the link:

```bash
docker compose logs api | grep -A 3 "mail] to="
```

The last block is the most recent message, and the `verify-email` link in it
works exactly like one that arrived by post.

`--list` shows every grant with who gave it and why; `--revoke` removes one and
takes the same `--reason`. The roles are `admin`, `founder`, `moderator` and
`editor`; the tool refuses anything else, an unknown account, and a blank
reason.

Two more things, both from other runbooks:

- **Backups**: `07-backups.md`, install `fmip-backup.timer`, then run one
  backup and one restore drill by hand.
- **Load test**: rerun the T-073 tool on the server before announcing the
  site. It runs inside the API image, so nothing is installed on the host,
  and it reaches the API by its compose name (the stream is timed without
  Cloudflare in the way, which is the point):

  ```bash
  docker compose run --rm --no-deps -v /opt/fmip/apps/api/scripts:/app/scripts:ro api \
    node scripts/load-sse.mjs --url http://api:3001 --clients 1000 --seconds 60
  ```

  Record the result in `08-load-test.md`. If the VPS misses the threshold,
  the doc says what to change first.

## 6. Redeploy (every release)

```bash
cd /opt/fmip
git pull --ff-only
bash deploy/rollout.sh
```

`rollout.sh` builds the images, migrates the database, then for `model`,
`api` and `web` in turn starts one new container beside the old one, waits
for its healthcheck, lets both serve for `SETTLE_SECONDS` (15 s, T-2070,
D-507), checks that the new one is still healthy and passed its newest probe,
then stops the old one with 30 s of grace and removes it, and logs how long
the stop took. Caddy resolves `web` through Docker's DNS every second and
retries a failed dial, and a GET whose round trip failed within 10 s, against
the other container; open SSE streams reconnect and get a fresh snapshot
(D-034). A new container that never becomes healthy, or does not hold up
through the settle, is removed and the old one keeps serving; the script
exits non-zero and prints the new container's log. One failed probe during
the settle is enough (a 5-second timeout under load counts): the whole
rollout stops there with exit 1: that service's old container keeps
serving, the services rolled before it stay on the new release, and those
after it are not rolled. Roll out again once the
load has eased; `SETTLE_SECONDS` takes a whole number from 0 to 120 (0 skips
the settle), anything else is refused with exit 2 before anything runs
(T-2071).

Not free of downtime under a burst (D-507): Docker's DNS hands Caddy the new
container from its start, before it is healthy, and a request that has run
more than 10 s when its container stops is a 502, not retried. Roll out
after a burst when it can wait; after one under load, compare the rollout
log's "old ... stopped after Ns" with Caddy's 502s of that minute
(`docker logs --since <time> fmip-caddy-1 | grep -c '"status":502'`).

**The match guard (T-1998, the launch weeks of D-459).** Before it builds or
rolls anything, `rollout.sh` asks the database, read-only, through the compose
`postgres` service (`deploy/match-guard.sql`, in a read-only session with a
10-second statement limit), for every match at least one member has a
prediction on that is live, kicks off within 30 minutes, or kicked off less
than four hours ago and is not marked ended. If there is one, it changes
nothing, prints the matches, and exits **3**: a build holds the server's two
vCPUs for minutes and a roll restarts the jobs and the live streams, just when
members are predicting and watching. A database the guard cannot read, or a
call that has not answered in 30 seconds (`timeout 30` around the whole
`docker compose exec`), refuses too. Roll out after the last one ends. If it
cannot wait (a fix for the match page itself, closing sign-ups in an
incident), say why, with an equals sign:

```bash
bash deploy/rollout.sh --during-match="the live score is frozen for every match (PR #1234)"
bash deploy/rollout.sh --during-match="security incident: closing sign-ups" api
```

The log then carries the matches and one line,
`MATCH GUARD OVERRIDDEN by <account>: <reason>`, and the same line, with the
matches, is appended to `~/rollout-overrides.log` (and the system journal,
`journalctl -t fmip-rollout`), which no later run overwrites; `~/rollout.log`
is rewritten by every deploy. The reason must say something: one that is
empty, shorter than 10 characters, starts with `-`, or is a service's name is
refused with exit 2 before anything runs, so a forgotten reason never turns
`--during-match api` into a full rollout, nor `--during-match --dry-run` into a
real one (review rev-2026-12-01-07). Single-service rolls (`rollout.sh api`
after an `.env` edit) are guarded the same way. `--rollback` (below) is never
refused: the guard still reads, and the rollback prints the matches it rolls
under.

The guard runs before the migration, so on the schema the release before
left. It reads only `fixture(id, kickoff_at, status)`,
`fixture_participant(fixture_id, side, team_id)`, `team(id, name)` and
`user_prediction(fixture_id)`, all there since the first migrations; a release
that renames one of them must keep the query working on both schemas, or every
rollout of it is refused (CI runs the query only on the fully migrated schema).

**One at a time (D-478).** A rollout and a rollback take the same lock,
`~/.fmip-rollout.lock` (`flock`; a host without it, a developer's Git Bash,
uses a `.d` directory beside it), for their whole run: they share the image
names, and a rollback in one tmux session while a rollout builds in another
would be undone by that rollout. A second run exits **4** at once and names
the one holding the lock; `tmux ls` and `tail ~/rollout.log ~/rollback.log`
show it. A dry run takes no lock.

**The release before (T-1998).** Before the build, the image each of `model`,
`api` and `web` serves is pinned by name as `fmip-<service>:serving`: the
containerd image store (Docker Engine 29's default for a new install, and
Docker Desktop's) drops an image the moment its last name moves, even while a
container runs it, and the build moves `:latest`. After the build, if it
changed an image, the pins become `fmip-<service>:previous`, and the image that
name held before is removed once nothing names it: one previous set on disk,
never more. An identical redeploy, and a roll of one service whose image did
not change, leave the set as it is. A serving image that had already lost its
name (rebuilt by hand before the rollout) cannot be kept; the rollout says so,
removes that service's older `:previous` (a rollback of it then refuses rather
than go two releases back) and goes on. The build-cache prune at the end is unchanged
(`ROLLOUT_BUILD_CACHE_HOURS`).

**A rollback without a build:** `bash deploy/rollout.sh --rollback` gives each
service whose `:previous` differs from what it serves that image back under
`:latest` and rolls it the same zero-downtime way, `web` first, then `api`, then
`model` (the old web on the new API is the pair every forward rollout already
passes through; the new web on the old API is not). No build, no migration,
no Caddy change, and the guard never refuses it; it ends with
`rollback complete in <n>s: <the services it rolled> serve the images of the
release before` (or `rollback: nothing to roll` when each already serves its
previous image) and the line to put the checkout on the matching commit
(`19-launch-runbook.md` §6). The previous images run with the checkout's
**current** compose file and `.env`: if the bad release changed
`deploy/docker-compose.prod.yml`, read `git diff --stat <the commit before> HEAD -- deploy/`
first. Migrations stay applied (never a down migration; every release's
migrations work with the code before it). The image it leaves becomes
`:previous`, so `--rollback` again returns to it. Before moving a name, both
images are pinned (`:returning`, `:leaving`), so if a rolled-back container
never turns healthy, a rename fails or the run is stopped, the names are put
back and the old container keeps serving (exit 1). Before the first full
rollout of this version there is no `:previous`, and `--rollback` refuses and
names the slow way.

**A dry run:** `bash deploy/rollout.sh --dry-run` (with any of the arguments
above) reads what it needs (the guard's query, the containers, the image
names) and prints every step it would take, changing nothing; the guard
refuses a dry run as it would the real one.

**Exit status (D-478), and no other:** 0 done; 1 failed (the old containers
keep serving); 2 a wrong argument (nothing ran); 3 refused by the match guard
(nothing changed: roll out after the match); 4 another rollout or rollback
holds the lock (nothing changed). A step's own code (a failed migration's,
say) is reported as 1, so `ROLLOUT_EXIT=3` always means "refused, try after
the match".

**Rule for migrations:** they run before the new code and while the old code
is still serving, so each release's migrations must work with the previous
release: add columns and tables freely, remove or rename only in a later
release after nothing reads the old name.

**A migration that gives up on a lock (T-1986, D-472).** A migration that
alters a table the jobs are reading (`fixture`) starts with
`SET LOCAL lock_timeout = '5s'`, so it waits at most five seconds for its
lock instead of queueing every query behind it. If `rollout.sh` stops at
"migrating the database" with `canceling statement due to lock timeout`,
nothing changed: all pending migrations ran in one transaction and rolled
back, and no service was rolled. Run `bash deploy/rollout.sh` again a minute
later, in a quieter minute (between live matches if one is being polled);
the old release keeps serving meanwhile.

**CI holds both rules (T-1999, D-477).** `Verify`'s "Migration safety check"
runs `packages/db/scripts/migration-check.mjs --base HEAD^1` on every
migration the pull request adds, and fails the run with file, line and rule:

| Rule | Refused | Way through |
|---|---|---|
| `shipped` | a migration on the base branch changed, deleted or renamed | none: write a new migration |
| `order` | a timestamp not after the base branch's newest migration (node-pg-migrate refuses one older than an applied one) | a later timestamp |
| `lock-timeout` | `ALTER TABLE`, `CREATE`/`DROP INDEX`, `CREATE`/`DROP TRIGGER`, `TRUNCATE`, `DROP TABLE` or `LOCK TABLE` on an existing table, or a `REFERENCES` to one (in `CREATE TABLE` or `ADD COLUMN`), with no `SET LOCAL lock_timeout` (above zero, at most 10 s) earlier in the up section; and `RESET lock_timeout`, `RESET ALL` or a session-wide `SET lock_timeout` anywhere in it | `SET LOCAL lock_timeout = '5s';` at the top of the up section, and nothing that undoes it |
| `big-table` | on a big table (`BIG_TABLES` in the script: the tables that grow with every match, event, story or member action), a statement that holds the lock for a whole build, scan or rewrite once it has it: an index; `ADD` UNIQUE, PRIMARY KEY or EXCLUDE without `USING INDEX`; a CHECK or FOREIGN KEY without `NOT VALID`; `ALTER COLUMN ... TYPE`; `SET NOT NULL`; `ADD COLUMN` with a volatile default (anything but a few stable built-ins such as `now()`), a stored generated, identity or serial column, or an inline constraint | the short form (`NOT VALID`, then `VALIDATE CONSTRAINT` in a later release; a unique index, then `USING INDEX`), or `-- migration-check: allow big-table: <rows, measured time, T-nnnn>` (T-1999's `allow big-index` is the same marker) |
| `concurrently` | `CREATE`/`DROP INDEX CONCURRENTLY`: it cannot run inside a transaction, and node-pg-migrate runs every pending migration in one | none: build it plainly, with the marker above if the table is big |
| `destructive` | in the up section: `DROP TABLE`, `DROP VIEW` not created again after it, a dropped column, `DROP SCHEMA`, `DROP TYPE ... CASCADE`, `DROP FUNCTION`/`PROCEDURE` (not a `pg_temp` helper or one the file creates), any `RENAME` (table, column, constraint, view, function, type value) or `SET SCHEMA` | in a later release, once nothing reads the old name: `-- migration-check: allow destructive: <why nothing reads it, T-nnnn>` |

A marker's reason is at least 20 characters and names the task, and a marker
in the down section allows nothing. A table is
"existing" unless no migration on the base leaves one by that name: only a
table the pull request really adds is exempt from `lock-timeout`, `big-table`
and `destructive`, and `CREATE TABLE IF NOT EXISTS` or a drop and a create of
a base table does not make it new.

What runs now is read as code (T-2002): a `DO` block's body; a function's
body from the moment the same up section calls it (`SELECT`, `PERFORM`,
`CALL`; the `pg_temp.widen_check` helper of `1764760000000_match-alerts.sql`),
reported at the call; and an `EXECUTE` of a literal or `format()` string, read
as the statement it runs. A placeholder there (`%I`, `%s`) is a table named at
run time: `lock-timeout` as for any existing table, and `big-table` when a big
table is among the literal arguments. A function that is created and never
called is text, and so is a trigger's function: `CREATE TRIGGER ... EXECUTE
FUNCTION f()` is a trigger on its table, and `f` runs when it fires. The review must still read an `EXECUTE` of a variable built
elsewhere, and `set_config('lock_timeout', ...)`, which the check does not.

`NOT VALID` and `VALIDATE CONSTRAINT` in the same release do not help: every
pending migration runs in one transaction, which keeps the ACCESS EXCLUSIVE
lock of the `ADD` until the commit. Validate in a later release.

Before pushing, run it yourself:
`node packages/db/scripts/migration-check.mjs` (compares with `origin/main`).

**Rolling back a release that deployed cleanly and is wrong:** `19-launch-runbook.md`
§6 (`rollout.sh --rollback`, then the checkout on the previous deploy's commit from
`git reflog`, then revert on `main`; the migrations stay).

To prove a rollout dropped nothing — do this once after the first deploy and
whenever the edge or the rollout script changes:

```bash
bash deploy/verify-rollout.sh
```

It probes `https://$SITE_HOST/en` every 200 ms while rolling `api` and
`web`, then prints how many probes did not get 200. Zero is the acceptance
criterion of T-074.

## 7. Day-to-day

| Need | Command |
|---|---|
| Logs (JSON lines, D-044) | `docker compose logs -f --tail 200 api` |
| Edge logs | `docker compose logs -f caddy` |
| A shell in Postgres | `docker compose exec postgres psql -U fmip -d fmip` |
| Restart one service without a rollout | `docker compose restart web` |
| Free disk after many builds | `docker image prune -f` |
| Renewed origin certificate | paste, then `docker compose restart caddy` |
| What is on and what is off | `bash deploy/check-setup.sh` |
| What a rollout would do, without doing it (T-1998) | `bash deploy/rollout.sh --dry-run` |
| Back to the previous release's images, no build (T-1998) | `bash deploy/rollout.sh --rollback`, then `19-launch-runbook.md` §6 |
| Give the API its own database role, or renew its grants (T-2270); the practice command's too (T-2506, D-665) | `bash deploy/app-role.sh`, then `bash deploy/rollout.sh api`; `--check` only checks. Back: take `APP_DB_USER` and `APP_DB_PASSWORD` out of `.env` and roll out again |
| Close or reopen sign-ups (T-1970, D-462) | On the console's page «مدیریت سایت», with no deploy (T-2308, D-592). Or the server's own switch, which is over it: `SIGNUPS_CLOSED=on` (or `off`) in `.env`, then `bash deploy/rollout.sh api` (during a match: `--during-match="<why>"`) |

**Change `SIGNUPS_CLOSED` only with `bash deploy/rollout.sh api`**, never with
a bare `docker compose up -d`: any value other than `on` or `off` stops the API
at boot, and `up -d` replaces the running api with that failing one, which takes
the whole site down (web waits on a healthy api), not only sign-up. The rollout
keeps the old container serving instead, and the log it prints names the value.
`docker compose restart api` does not pick up a changed `.env` at all.

Reboots are safe: every service has `restart: unless-stopped` and Docker is
enabled at boot.

## 8. Only Cloudflare reaches the origin (T-930, D-112)

Caddy closes, without an answer, any connection whose own address is outside
Cloudflare's published ranges. The ranges are committed in
`deploy/cloudflare-ranges.caddy` and imported by the `Caddyfile`; the matcher is
`remote_ip`, the connection's peer, never a header, so a request that skips
Cloudflare can no longer choose its own `CF-Connecting-IP` (D-093). Loopback
(a probe from inside the Caddy container) is also allowed, and
`ORIGIN_EXTRA_RANGES` in `.env` adds more -- empty on the server. SSH, port 22,
is not Caddy's and is untouched. Port 80 still answers everyone, with the
redirect to HTTPS and nothing else.

**What calls the origin from the server itself.** Nothing that the rule
refuses. The compose healthchecks never go through Caddy: Caddy's runs
`caddy validate`, and `api` and `web` probe their own ports inside their own
containers. `web` reaches the API as `http://api:3001` and Caddy reaches `web`
over the compose network, not the other way round. `verify-rollout.sh` and
`check-setup.sh` probe `https://$SITE_HOST`, which from the server resolves
through public DNS to Cloudflare, so their probes arrive from a Cloudflare
address -- exactly the path readers take. Two checks before applying, on the
server:

```bash
cd /opt/fmip && set -a && . ./.env && set +a
getent ahosts "$SITE_HOST"      # Cloudflare addresses only (104.x / 172.64-71.x / 2606:4700::...), not 127.0.0.1 or this server
docker compose logs --since 48h caddy | grep -o '"remote_ip":"[^"]*"' | sort | uniq -c | sort -rn | head -20
```

The second lists who reached Caddy in the last two days. Everything but a
scatter of scanners should be inside the ranges in
`deploy/cloudflare-ranges.caddy`; an address outside them that sends real
traffic is something to understand before applying, not after.

**Why private ranges are not allowed on the server.** Docker's userland proxy
can hand Caddy an IPv6 connection from anywhere as if it came from the bridge
gateway (a `172.x.0.1` address), so allowing private ranges would reopen the
gap for every IPv6 client. If Cloudflare ever reaches this origin over IPv6
(an `AAAA` record for the origin in Cloudflare's DNS) and Docker carries it
that way, those requests would be refused too; `verify-rollout.sh` through
Cloudflare catches that, and the fix is enabling IPv6 on the compose network,
not widening the list.

**Applying it (the first time).** `rollout.sh` does not recreate Caddy, and
this change adds a file mount and a variable to it:

```bash
cd /opt/fmip
git pull --ff-only
bash deploy/rollout.sh                    # the API with the weekly check
docker compose up -d --no-deps caddy      # Caddy with the rule (a few seconds of refused connections)
docker compose ps caddy                   # healthy
bash deploy/verify-rollout.sh             # every probe 200, through Cloudflare
curl -sk -m 10 -o /dev/null -w '%{http_code}
' --resolve "$SITE_HOST:443:$(curl -s4 https://ifconfig.me)" "https://$SITE_HOST/en"
                                          # 000: straight at the origin, refused
```

The last line goes around Cloudflare to this server's own public address and
must print `000` (curl exit 52, empty reply). Run it from the laptop too, with
the server's address in place of the `ifconfig.me` call.

**The weekly check.** The API's watchdog (the process with
`INGESTION_SCHEDULE=on`) reads https://www.cloudflare.com/ips-v4 and
https://www.cloudflare.com/ips-v6 once a week, and once at every start, and
compares them with the committed list (`CLOUDFLARE_RANGES_CHECK=on`, set by
the compose file). Any difference makes the condition `cloudflare_ranges`
`failing`, which is an alert to every administrator (T-802) naming each range
that differs; the System page shows it. A list that could not be read is
`unknown` and is tried again after an hour. When the alert comes: copy the
two lists into `deploy/cloudflare-ranges.caddy` **and**
`apps/api/src/modules/watchdog/internal/cloudflare-ranges.ts` (a unit test
fails while the two disagree), merge, then on the server
`git pull --ff-only && bash deploy/rollout.sh && docker compose up -d --no-deps caddy`.
The condition recovers at the new API's first tick.

**Rollback.** Two ways, the first for an emergency (a Cloudflare outage
during which the site must be served with DNS pointing straight at the server,
or readers refused after Cloudflare added a range):

```bash
# 1. Open the origin again without touching the code (seconds):
echo 'ORIGIN_EXTRA_RANGES=0.0.0.0/0 ::/0' >> .env
docker compose up -d --no-deps caddy
# ...and to close it again: delete that line, then the same `up`.

# 2. Undo the change itself: revert the T-930 merge commit on main, then
git pull --ff-only
docker compose up -d --no-deps caddy
bash deploy/rollout.sh                    # the API without the check
```

`CLOUDFLARE_RANGES_CHECK=off` in `.env` and `bash deploy/rollout.sh api`
silence the weekly check alone.

**Rehearsed on the laptop** (record below) with the real `Caddyfile` and
`cloudflare-ranges.caddy` in `caddy:2-alpine`, a stand-in for `web`, and two
Docker networks: one numbered inside a Cloudflare range (`173.245.48.0/24`),
one outside (`10.99.0.0/24`). The rehearsal stack below sets
`ORIGIN_EXTRA_RANGES=private_ranges`, because Docker Desktop hands Caddy the
laptop's own requests from the bridge gateway.

## 9. Point-in-time recovery (T-845, D-157)

What it is and how it works: `07-backups.md`, "Point-in-time recovery". It
is **off** until step 2 below; merging and deploying the release that
carries it changes nothing on the server (`rollout.sh` never recreates
`postgres`). Everything here runs **as `fmip`, in `/opt/fmip`**, except the
`sudo` lines. The off-provider backups must already be working
(`bash deploy/check-setup.sh` says `Backups ... ON`).

**1. Measure -- the gate.**

```bash
bash scripts/backup/pitr.sh measure
```

The last line must be `FITS`. The first run is marked `PROVISIONAL`; run the
same line again six or more days later, and decide on that measured week.
If it says `DOES NOT FIT` (exit 3), stop here: the numbers go to the
maintainer, and a bigger storage plan is theirs to buy (D-157).

**2. Switch archiving on.** Postgres restarts once: a few seconds in which
the API's queries fail and are retried; nothing else is touched.

```bash
git pull --ff-only        # the release with T-845, if not deployed yet
grep -q '^PG_ARCHIVE_MODE=' .env \
  && sed -i 's/^PG_ARCHIVE_MODE=.*/PG_ARCHIVE_MODE=on/' .env \
  || echo 'PG_ARCHIVE_MODE=on' >> .env
docker compose up -d postgres
docker compose exec postgres psql -U fmip -d fmip -tAc 'SHOW archive_mode'   # on
# The first ship makes the spool Postgres writes into; until it runs, the log
# shows "fmip-wal-archive: /wal-spool is missing" once a minute. That is expected.
bash scripts/backup/pitr.sh ship
```

**3. Install the shipper, and the drill unit that now also replays.**

```bash
sudo cp scripts/backup/fmip-wal-ship.{service,timer} scripts/backup/fmip-restore-drill.service \
  /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now fmip-wal-ship.timer
systemctl list-timers fmip-wal-ship.timer          # NEXT within five minutes
```

**4. The first base backup, now** (afterwards `backup.sh` takes one every `PITR_KEEP_DAYS` days, at most weekly,
by itself):

```bash
bash scripts/backup/pitr.sh base                   # ends "kept 1 base(s) ..."
```

**5. Check it is flowing** (after ten minutes):

```bash
docker compose exec postgres psql -U fmip -d fmip -c \
  'SELECT archived_count, last_archived_wal, last_archived_time, failed_count, last_failed_time FROM pg_stat_archiver'
journalctl -u fmip-wal-ship.service -n 10          # "shipped <n> segment(s) ..."
```

`archived_count` grows and `last_failed_time` is older than
`last_archived_time` (the failures from before the first ship are expected).
The admin System page shows `backup` `ok` with "point-in-time recovery:
newest WAL segment archived ... ago".

**6. Prove it: replay to a stated minute** (fifteen minutes or more after
step 4, so there is WAL after the base):

```bash
bash scripts/backup/restore-drill.sh --scheduled --pitr "$(date -u -d '10 minutes ago' '+%Y-%m-%d %H:%M')"
```

It ends `DRILL PASSED: pitr to <minute> UTC`, having printed Postgres's
`recovery stopping before commit ... time ...` and the last transaction
replayed; the System page's `restore_drill` stays `ok`. From now on the
monthly drill does this by itself, an hour back. Record the date and the
minute in the table below.

**Rollback** (archiving off; the dumps carry on exactly as before):

```bash
sed -i 's/^PG_ARCHIVE_MODE=.*/PG_ARCHIVE_MODE=off/' .env
docker compose up -d postgres                      # restarts Postgres once more
sudo systemctl disable --now fmip-wal-ship.timer
bash scripts/backup/pitr.sh ship || true           # send what is still spooled
```

With archiving off, `backup.sh` takes no base backups, the monthly unit's
replay step exits 0 without recording, and the watchdog's `backup` is the dump
alone again. What is on the remote stays, and can still be replayed from, until
`backup.sh`'s 90-day prune removes it; to remove it sooner:
`docker run --rm -v ~/.config/rclone/rclone.conf:/config/rclone/rclone.conf:ro rclone/rclone:1 purge offsite:/wal`
(and the same with `offsite:/base`). To undo the code as well, revert the T-845 merge commit
and `docker compose up -d postgres`. The `wal-spool` volume can then be
removed with `docker volume rm fmip_wal-spool`.

**Applying T-1458's settings** (once, after the release that carries
T-1458 is deployed; D-241). Postgres's memory and planner settings in
`deploy/docker-compose.prod.yml` apply only when Postgres is recreated, as
T-1374's did: a few seconds of failed and retried queries, and a cold cache
for some minutes after. While archiving stays off, recreate it the way the
archive-off step does, so the one restart does both:

```bash
git log -1 --oneline                              # the release with T-1458
PG_ARCHIVE_MODE=off docker compose up -d --no-deps --wait postgres
docker compose exec postgres psql -U fmip -d fmip -tAc   "SELECT name, setting, unit FROM pg_settings WHERE name IN ('shared_buffers','effective_cache_size','work_mem','random_page_cost','jit') ORDER BY 1"
# effective_cache_size|262144|8kB  jit|off|  random_page_cost|1.1|  shared_buffers|65536|8kB  work_mem|8192|kB
free -m                                           # swap should not climb in the hour after
```

If the box starts swapping hard, lower `shared_buffers` to 384MB the same way.

**Applying T-1374's settings** (once, after the release that carries T-1374
is deployed; D-192). The release's code needs nothing: its writers stop
rewriting unchanged rows as soon as the API is rolled out. The three
Postgres settings in `deploy/docker-compose.prod.yml` (`checkpoint_timeout`
15 min, `max_wal_size` 2 GB, `wal_compression` lz4) apply only when
Postgres is recreated, which `rollout.sh` never does. Postgres restarts
once: a few seconds in which the API's queries fail and are retried.

```bash
git log -1 --oneline                              # the release with T-1374
docker compose up -d postgres
docker compose exec postgres psql -U fmip -d fmip -tAc \
  "SELECT name, setting FROM pg_settings WHERE name IN ('checkpoint_timeout','max_wal_size','wal_compression') ORDER BY 1"
# checkpoint_timeout|900   max_wal_size|2048   wal_compression|lz4
```

Archiving carries on through the restart (the segment open at the time is
closed and archived as usual). Crash recovery after this replays at most
about 20 minutes of WAL: seconds. A week later, ask whether the window can
grow back towards D-157's seven days:

```bash
bash scripts/backup/pitr.sh measure --days 7      # FITS -> PITR_KEEP_DAYS=7 in .env
```

If it says `FITS`, set `PITR_KEEP_DAYS=7` in `.env` (no restart: only the
backup scripts read it; the next base follows the new interval). Rollback:
take the three lines out of the `command:` and `docker compose up -d
postgres` again.

| Date | Where | Result |
|---|---|---|
| 2026-10-09 | Production (`fmip-prod`), `PITR_KEEP_DAYS=3` (D-157 amended 2026-10-08) | Measured over 9 days: 5,106 MB of WAL a day, gzip keeps 5%, projected 6,732 MB of the 10 GB budget: FITS. Archiving switched on at about 06:00 UTC, `fmip-wal-ship.timer` enabled (first ship 06:05, 3 segments), first base `base-20261009T060250Z-…` (306 MB, verified on the remote). `restore-drill.sh --scheduled --pitr '2026-10-09 09:30'`: **DRILL PASSED** -- constraints and migrations as live, forecast 516/516, fixture 12,544/12,544. |
| 2026-09-30 | Maintainer's laptop, production compose file under `COMPOSE_PROJECT_NAME=fmip-pitr`, `PG_ARCHIVE_MODE=on`, `PG_ARCHIVE_TIMEOUT=60`, a `type = local` rclone remote | See `07-backups.md`, "Rehearsed on 2026-09-30": a row written before the stated minute present after the replay, a row written after it absent. |

## 10. Container limits, log rotation and a match-day peak (T-2021, D-490)

Every service in `deploy/docker-compose.prod.yml` has a memory limit and
rotates its logs; api, web and model also have a CPU cap. The server has 2
cores, 3,814 MiB of memory and 2,047 MiB of swap (read on 2026-12-06: 422 MiB
of swap in use, 2,010 MiB available). "Measured" is `docker stats` at 21:48
UTC on 2026-12-05, a Friday evening with matches on: memory, then CPU as a
share of one core (`docker stats` counts 100 % a core, 200 % both).

| Service | Measured | `mem_limit` | `mem_reservation` | `memswap_limit` | CPU | `oom_score_adj` | Why |
|---|---|---|---|---|---|---|---|
| postgres | 934 MiB, 18 % | 2048m | 1024m | 2048m (T-2179) | no cap, `cpu_shares` 2048 | -500 | Above its own anonymous peak, 1,854 MB: shared memory 558 MB (`shared_memory_size` on production) + `/dev/shm` 256 MB + 3 autovacuum workers at `autovacuum_work_mem` 64 MB + one `maintenance_work_mem` 128 MB + 30 backends each hashing at `work_mem` 8 MB x `hash_mem_multiplier` 2 and sorting at `work_mem` (`apps/api/src/deploy-limits.spec.ts` checks the sum). The rest is the database's file cache, which the kernel charges to this container and reclaims at the limit instead of killing anything; the reservation keeps 1 GB of it when others press. `stop_grace_period: 60s`: a fast shutdown writes a checkpoint of up to 512 MB of shared buffers, and Docker's default 10 s would SIGKILL it into crash recovery. |
| api | 155 MiB, 1 % | 800m | | 800m | 1.5, `cpu_shares` 1024 | 0 | 239 MB at 2,000 SSE clients in the load test (`08-load-test.md`), plus ingestion. Its heap is set as the web's, `--max-old-space-size=448` (T-2077, D-508): the read cache at its caps (about 83 MB) and 2,000 streams fit, and a runaway ends in a named heap error. |
| web | 355 MiB, 7 % | 800m | | 800m | 1.5, `cpu_shares` 512 | 0 | 2.3 x its resting size, from one measurement. Its heap is set, `--max-old-space-size=448` (T-2064, D-502): left to Node it was about 390 MB and ran out in the crawler burst of 2026-12-09. |
| model | 15 MiB idle | 1536m (`MODEL_MEM_LIMIT`) | | same | 1.0, `cpu_shares` 256 | 300 | It fits its models in process (once a day a division, plus the joint cross-league fit); the fit's peak is not measured yet, so 1.5 GB until it is. The lab's `docker compose run model` (`15-model.md`) inherits the limit; a run that needs more: `MODEL_MEM_LIMIT=3072m docker compose run --rm --no-deps -T model ...`. A run killed for memory exits 137. |
| redis | 22 MiB (peak 25) | 192m | 64m | (default) | no cap | -300 | `maxmemory 96mb`, `noeviction`: BullMQ must never lose a key, so a full Redis refuses writes with an error the API logs instead of being killed; half the limit, so the fork of an AOF rewrite fits beside it. |
| renderer (profile `video`, off by default) | 850 MiB at peak, one core for 42 s a 9:16 clip (D-454's server measurement, 2026-11-20); idle, one Redis connection and no browser | 1280m | | 1280m | 1.0, `cpu_shares` 128 | 500 | The social videos' render worker (T-1932, D-454 point 3): one clip at a time, a 180 s timeout, the lightest CPU weight and the first container shed, so the live site is never starved for a clip. On the internal network `render`, which only Redis shares: no route to Postgres, the API or the internet; no secret in its environment (`apps/renderer/src/render.spec.ts` checks both). |
| caddy | 50 MiB | 256m | 64m | (default) | no cap | -300 | Each SSE stream it proxies holds its own buffers (Cloudflare opens one origin connection per stream); TLS at the front door is the last thing to slow down. |

**CPU.** api and web are capped at 1.5 cores, so neither alone can take both;
together they can. Postgres is not capped and has twice Docker's default CPU
weight (`cpu_shares` 2048 against 1024), so when the two cores are contended
the kernel gives it twice the time of any one other container. Nothing
reserves it a fixed share. Since T-2077 (D-508) the other weights follow the
shed order: api 1024 (streams, ingestion), web 512 (page rendering), model 256
(the daily fit). They matter only while the cores are contended; an idle core
is anyone's.

**Database connections.** The api process holds 10 connections in two pools
(T-2077, D-508): 7 for HTTP requests and chat frames (`DATABASE_POOL_MAX` less
`DATABASE_JOBS_POOL_MAX`; past a 5 s wait a 503 `busy`), of which one is held
for good by the fixture change feed's `LISTEN`, so 6 serve requests, and 3 for background
work (`DATABASE_JOBS_POOL_MAX`; the BullMQ workers, ingestion, the schedulers'
ticks; a 30 s wait). A page burst can exhaust the first and never the second:
on 2026-12-10 one shared pool let a burst fail `live` 74 times and line-ups 20
times. `/health` reports `db_pool` (requests) and `db_jobs_pool` (jobs); the
log has one `database.pool` line per pool a minute. Since T-2265 it carries the longest
wait, and a `database.pool_wait` line names what held the connections during a wait of 250 ms or more.
Postgres ends a statement that runs too long (T-2269, D-562): 30 s for a request, 10 minutes for a
job (`DATABASE_STATEMENT_TIMEOUT_MS`, `DATABASE_JOBS_STATEMENT_TIMEOUT_MS`), and a transaction left
open with nothing running after one and five minutes. Migrations, `packages/db`'s scripts and the
backups connect by themselves and have no such limit.

**Swap.** With only `mem_limit`, Docker lets a container use as much swap again
before the kernel kills it. api, web, model and Postgres have `memswap_limit`
equal to their limit: a runaway is killed at its limit and restarted, instead of
pushing the server into swap. Redis and Caddy keep the default: they may swap a
little rather than be killed.

Postgres joined them with T-2179 (D-490 amended, finding ops-2026-12-12-01).
Its container sits at its limit all the time, because the file cache fills it
(`memory.events` counted 2,653,220 reclaims at the limit and no OOM kill by
2026-12-16), and at the limit the kernel swapped out shared buffers, which are
swap-backed shared memory, rather than only dropping cache: the cgroup read
on 2026-12-16 a swap peak of 486 MiB (`memory.swap.peak`) against 56 MiB of
private memory (`anon`), 541 MiB of shared memory (`shmem`) and 1.6 GiB of
file cache. A swapped-out buffer is a disk read on what Postgres counts as a
cache hit. Without swap the kernel reclaims the file cache instead; Postgres
can only be killed when its anonymous peak (above, 1,854 MB) passes 2 GB.
Read it after a busy evening:

```bash
cg=/sys/fs/cgroup/system.slice/docker-$(docker compose ps -q postgres).scope
cat $cg/memory.swap.max $cg/memory.events     # 0, and oom_kill 0
grep -E '^(anon|shmem|file) ' $cg/memory.stat
```

If `oom_kill` ever counts, Postgres restarted into crash recovery: lower
`work_mem` or the API's pools before raising the limit, and say so in D-490.
before the kernel kills it. api, web and model have `memswap_limit` equal to
their limit: a runaway is killed at its limit and restarted, instead of
pushing the server into swap. Postgres, Redis and Caddy keep the default: they
may swap rather than be killed. For Postgres that is not "a little": its file
cache fills its 2 GB limit by design, and at the limit the kernel pages out
some of its shared memory too (485 MiB of swap at its peak, read 2026-12-16).

**Measured again (2026-12-16, T-2167).** The snapshot (`ops-check`) now prints
each container's memory from its cgroup: now, `own` (anon + shmem), the peak
since it started, the limit, swap, OOM kills and restarts. At 12:30 UTC on a
Wednesday, in MiB (peak since the container started: postgres 9 days, the
others 6 hours, so no Saturday evening for web yet): postgres own 604, peak
2,048 = its limit (file cache; 2.65 million reclaims at the limit, no kill),
swap peak 485; web own 271, peak 482 of 800; api own 191, peak 320 of 800;
model peak 178 of 1,536; renderer peak 841 of 1,280; redis peak 66 of 192;
caddy peak 96 of 256. No container has an OOM kill or a restart. Every peak is
under its limit, so the limits stand; whether Postgres should rather be killed
than swap (`memswap_limit: 2048m`) is open in finding `ops-2026-12-12-01`.

The limits are ceilings against a runaway, not what is used: together they
are 5,632 MiB, more than the server has, on purpose; what the six use today
is about 1.5 GiB. If the whole host still runs short, `oom_score_adj` decides
whom the kernel kills: model first, then api or web, then Caddy or Redis,
Postgres last. `restart: unless-stopped` brings a killed container back.

**Logs.** `x-logging` gives every service Docker's `json-file` driver with
`max-size: 10m`, `max-file: 5`: at most 50 MB a container, the oldest file
dropped. Postgres's slow-query log (1 s) writes there too. `docker compose
logs <service>` and `docker logs` read all five files.

**Live streams at a peak (T-2045, D-494).** The api holds at most
`SSE_MAX_CLIENTS` live streams (default 1500, below the 2,000 the load test
held within the api's 800 MB). Past it a new stream is refused with a 503 and
`Retry-After: 60`, one `stream.refused` warning a minute in the api's log, and
the page keeps working on a snapshot a minute (the lite-mode poll, which takes
no slot). `curl -s 127.0.0.1:3001/health/live` inside the api container shows
`stream_subscribers`, `stream_clients`, `stream_ceiling` and `stream_refused`.
To shed sooner, set a lower `SSE_MAX_CLIENTS` in the server's `.env` and
recreate the api; `0` removes the ceiling. **Check the value before you
recreate:** anything but a plain whole number (`1,500`, `1.5k`,
`-1`) stops the api at boot and it restarts in a loop, at the
peak; the same holds for `WATCHDOG_QUEUE_BACKLOG_JOBS` and
`WATCHDOG_QUEUE_BACKLOG_MINUTES` (whole numbers above zero), which stop the
whole api, not only the watchdog. `docker compose logs api` names the variable.
A page refused a stream polls a snapshot a minute and tries the stream again
about ten minutes later. The watchdog's `backlog:<queue>` raises when a BullMQ
queue's waiting and delayed jobs stay at or above
`WATCHDOG_QUEUE_BACKLOG_JOBS` (200) for `WATCHDOG_QUEUE_BACKLOG_MINUTES` (10):
the workers are not keeping up, which at a peak is most often the database.

### How the change reaches the server

model, api and web take everything at the next rollout: each new container is
created from the file. rollout.sh never recreates caddy, postgres or redis.

1. **Their limits, live, no restart.** `docker update` changes a running
   container's memory and CPU limits in place (the values are the file's;
   `--memory-swap` is the default of twice the limit, except Postgres's,
   equal to its limit since T-2179; pages already in swap stay there until
   Postgres reads them, and nothing more is swapped out):

   ```bash
   docker update --memory 2048m --memory-reservation 1024m --memory-swap 2048m --cpu-shares 2048 "$(docker compose ps -q postgres)"
   docker update --memory 192m --memory-reservation 64m --memory-swap 384m "$(docker compose ps -q redis)"
   docker update --memory 256m --memory-reservation 64m --memory-swap 512m "$(docker compose ps -q caddy)"
   docker compose exec -T redis redis-cli CONFIG SET maxmemory 96mb
   docker compose exec -T redis redis-cli CONFIG SET maxmemory-policy noeviction
   ```

   Check with `docker stats --no-stream` (each line shows its limit).
2. **Log rotation, `oom_score_adj` and the command line need a recreate.**
   Outside any match, Redis then Caddy, one at a time, each waiting for its
   health check:

   ```bash
   docker compose up -d --no-deps --wait redis
   docker compose up -d --no-deps --wait caddy
   ```

   Redis's restart takes seconds; BullMQ jobs running at that moment are
   marked stalled and run again. Caddy's restart drops open connections; SSE
   streams reconnect with a fresh snapshot.
3. **Postgres's recreate is the maintainer's**, at the next planned restart
   (the WAL-archive one, section 9), not a separate one: it brings
   `autovacuum_work_mem`, log rotation, `oom_score_adj` and the 60 s
   `stop_grace_period`. Until then its limits are the live ones of step 1 and
   its log is not rotated.

### The rollout still fits

`rollout.sh` rolls model, then api, then web, one at a time: only one service
ever has two containers, from the new one's start until its health check
passes and the old one has had its 30 s to stop. The new container gets the
same limit as the old one.

- On today's figures (2,010 MiB available): rolling api adds about 155 MiB
  (about 1.8 GiB left), web about 355 MiB (about 1.6 GiB left), model a few
  tens.
- At the ceilings: 5,632 MiB plus the extra api or web (800) is 6,432 MiB,
  against 3,814 MiB of memory and 2,047 MiB of swap, which api, web, model and
  Postgres may not use. That is the overcommitted case above, not a state a roll
  reaches: no container is near its limit.
- The image build happens before any roll, while the old stack serves, and is
  not under these limits (the Next.js build already relies on the swap). It is
  behind the site all the same, in a slice of its own (T-2525, D-668), once
  that is installed:

  ```bash
  cd /opt/fmip
  sudo cp deploy/fmipbuild.slice /etc/systemd/system/
  sudo systemctl daemon-reload
  sudo systemctl enable --now fmipbuild.slice
  cat /sys/fs/cgroup/fmipbuild.slice/cpu.weight   # 10; the containers' slice has 100
  ```

  Undo with `sudo systemctl disable --now fmipbuild.slice`: the next rollout
  builds the four images at once, as it did before.
- Postgres connections during a roll: two API pools of 10 + the model +
  backups, about 25 of `max_connections` 100; the 30 in the peak sum above
  covers it.

### Reading `docker stats`

```bash
docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}'
```

- `MEM USAGE / LIMIT` shows each container's own limit, and `MEM %` is of
  that limit. Postgres high is normal: its file cache fills toward the limit
  and is given back on demand. Any other service above 80 % for more than a
  few minutes is the one to look at.
- `CPU %` is of one core: 200 % is both cores. api and web stop at 150 %,
  model at 100 %; a capped service held at its cap is being throttled (slower,
  not failing).
- A container killed for memory: `docker inspect -f '{{.State.OOMKilled}}
  {{.RestartCount}}' <container>`, and `docker events --since 1h --filter
  event=oom`.
- Host-wide: `free -m` (the `available` column and the `Swap` row),
  `swapon --show`, `cat /proc/pressure/memory /proc/pressure/cpu` (`some
  avg60` above 10 is pressure).

### What is shed first at a match-day peak

From ops-release's readiness report
(`E:/FMIP/ops/reports/ops-release/2026-12-05-readiness.md` section 2), in this
order; each through `.env` and `bash deploy/rollout.sh api` (no build), never
during a match unless the match itself is at risk:

1. The post-match backlog (`INGESTION_BACKLOG_BATCH`; already held to 20 a run
   by itself while a covered match is on, T-2018) and the catalogue passes:
   `INGESTION_PEOPLE_NAMES_BATCH`, `INGESTION_KIT_COLOURS_BATCH`,
   `INGESTION_PLAYER_SEASONS_BATCH`, `INGESTION_TEAM_SEASONS_BATCH`,
   `INGESTION_TRANSFERS_BATCH`, `INGESTION_SQUADS_PER_DAY`,
   `INGESTION_COACHES_BATCH`.
2. News (`GNEWS_INTERVAL_MINUTES` higher), highlights and box scores
   (`HIGHLIGHTS_DAILY_BUDGET`), media, and the live statistics
   (`INGESTION_LIVE_DETAIL_MINUTES` from 3 to 6).
3. Forecasts every 10 minutes rather than 5, social publishing, console
   reminders, retention (these need code; there is no switch yet).
4. Never shed: `live`, line-ups in a match window, fresh post-match results,
   the watchdog, match alerts, settlement, backups. These draw on the jobs
   pool, which requests cannot take (D-508).

If memory runs out first, the kernel's own order is the `oom_score_adj`
column above. There is no single "peak mode" switch; that needs code.

### The render worker (T-1932, D-454)

`renderer` is behind the compose profile `video`: `docker compose up -d` and
`deploy/rollout.sh` neither build nor start it. It is turned on by hand, in
a quiet window, once `SOCIAL_VIDEO` is to be switched on:

```
docker compose up -d redis                              # once: joins Redis to the `render` network (recreates it; the queues are on its volume)
docker compose --profile video build renderer           # about 1.3 GB; Chrome Headless Shell is downloaded into the image
docker compose --profile video up -d --no-deps renderer
docker compose --profile video logs --tail 5 renderer   # one `worker.ready` line with the versions
```

Recreating Redis drops the API's connections for a few seconds (BullMQ
reconnects by itself); `docker network connect fmip_render <the redis
container>` joins it without a restart until the next recreation. The worker
writes `<video_id>.mp4` and `<video_id>.png` into the volume `social-videos`
(`/data/social-videos`), each renamed into place only when whole; a render
that fails, times out at 180 s or is killed at the memory limit leaves
nothing behind and is tried once more (the producer's `attempts: 2`; a killed
worker's job comes back as stalled, once). Off again:
`docker compose --profile video stop renderer`.

## 11. The signed-in smoke after a deploy (T-2023)

The daily QA walk reads public pages only. `deploy/smoke-signed-in.sh` walks
what a member does, with one fixed internal account, against the api inside
its container: sign in, read the session (the address must be verified), try a
prediction on the most recent match of yesterday or today that kicked off at
least 15 minutes ago -- the lock must answer 409 `locked`, so sign-in, the
route, validation and the lock all run and **nothing is stored** (no community
consensus, rating or leaderboard ever counts the smoke) -- read the account's
prediction history, send "deploy smoke <time>" to the account's own private
conversation and remove it, and sign out whatever failed. Every request has a
15 s limit and the whole walk 150 s, so a hung api never holds the rollout
lock for long. Every step prints `PASS`, `SKIP` (no match kicked off; chat
paused by an administrator) or `FAIL` with its time; the last line is
`SMOKE PASS` or `SMOKE FAIL`.

**Once, by the maintainer** (the agent never creates accounts or handles
passwords):

1. Register the account on the site with a mailbox you read, verify it, accept
   the rules. No friends, no public groups. Add its user id to
   `E:/FMIP/data-audit/launch-internal-ids.txt` so the launch numbers leave it
   out.
2. Create a private group with only this account in it, open its discussion,
   and copy the conversation id from the address bar.
3. On the server:

   ```bash
   umask 077
   cat > ~/.fmip-smoke <<'X'
   SMOKE_IDENTIFIER='<username>'
   SMOKE_PASSWORD='<password>'
   SMOKE_CONVERSATION='<conversation uuid>'
   X
   chmod 600 ~/.fmip-smoke
   bash deploy/smoke-signed-in.sh
   ```

From then on `rollout.sh` runs it after every rollout (not after
`--rollback`, which ends before it). Exit 0 passed, 1 a step
failed, 3 not configured (no file, or a file others can read). A failure does
not change the rollout's exit status, since the new containers are already
serving: read the `FAIL` line, and if sign-in, predicting or chat is broken,
`bash deploy/rollout.sh --rollback`.

The credentials never appear on a command line or in output: the wrapper
turns tracing off, sources the file and passes the variables to
`docker compose exec` by name (`-e NAME`). No prediction is ever stored; the
message is removed in the same run.

## Uptime check (from outside, T-806)

`.github/workflows/uptime.yml` asks `https://traveltohormuz.ir/health` every
10 minutes from GitHub's runners, outside the VPS (D-156). `/health` answers
200 only when the web app and, through it, the API both answer; 503 when the
API does not. Three tries 30 s apart; the run fails when none answers 200.

- **Where you see it.** The repository's **Actions** tab, workflow
  **Uptime**: a red run is an outage (its log says what each try got). **Run
  workflow** there runs it once on demand.
- **The alert is GitHub's e-mail.** GitHub e-mails the workflow's owner when a
  scheduled run fails. Make sure it is on: github.com -> Settings ->
  Notifications -> **Actions**, tick **Email**, and choose "Only notify for
  failed workflows". No other account is involved.
- **After 60 days without any commit** GitHub disables scheduled workflows.
  If development pauses that long, open Actions -> Uptime -> **Enable
  workflow**.
- Scheduled runs can start a few minutes late when GitHub is busy; expect an
  outage to be reported within 10 to 20 minutes.

To check by hand: `curl -si https://traveltohormuz.ir/health`. It goes through
Cloudflare like a reader, so T-930's rule (§8) does not refuse it.

## Rehearsal on a laptop

The same files run on a developer machine; this is how the zero-downtime
claim was verified before there was a VPS (record below). With Docker
Desktop running and the development `.env` set aside:

```bash
cp .env .env.dev-backup
{ grep -E '^(POSTGRES_USER|POSTGRES_PASSWORD|POSTGRES_DB|SESSION_SECRET)=' .env.dev-backup
  printf '%s\n' COMPOSE_FILE=deploy/docker-compose.prod.yml COMPOSE_PROJECT_NAME=fmip-rehearsal \
    SITE_HOST=localhost HTTPS_PORT=8443 HTTP_PORT=8080 POSTGRES_PORT=55432 REDIS_PORT=56379 \n    ORIGIN_EXTRA_RANGES=private_ranges; } > .env
docker compose --profile tools build
docker compose run --rm migrate
# The certificate before the first start: Caddy will not come up without one,
# and `up --wait` then reports it unhealthy. On Windows (Git Bash) prefix the
# openssl line with MSYS_NO_PATHCONV=1, or `/CN=localhost` becomes a path and
# no certificate is written.
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=localhost' \
  -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' \
  -keyout deploy/certs/origin.key -out deploy/certs/origin.pem
docker compose up -d --wait
bash deploy/verify-rollout.sh
docker compose down -v                 # afterwards
mv .env.dev-backup .env
```

The model image cannot be built on a machine whose Docker has no route to
PyPI; `docker tag fmip-model:latest fmip-rehearsal-model:latest` reuses the
development one and `up` then starts it without building.

`COMPOSE_PROJECT_NAME` keeps the rehearsal apart from the development stack
(`fmip`), and the shifted ports keep both up at once.

## Record

| Date | Where | Result |
|---|---|---|
| 2026-09-12 | Maintainer's laptop, rehearsal as above | see the T-074 note in `04-tasks-phase-1.md` |
| 2026-09-19 | Maintainer's laptop, rehearsal as above, on the tree after PR #203 (34 migrations, the viewing epic, the compose env fix of PR #205) | 46 probes of `https://localhost:8443/en` during the api and web rollout, 46 answered 200, slowest 0.367 s; `/en/watch` answered 200 through Caddy. The first pass found Caddy unhealthy because the certificate was generated after `up`, and on Windows not at all (`/CN=localhost` mangled into a path); both are fixed above and `verify-rollout.sh` now fails loudly on a missing certificate. |
| 2026-09-20 | Maintainer's laptop, rehearsal as above, on the tree after PR #227 (58 migrations, delivery, the intelligence layer, campaigns, the setup check) | **Passed, on the second attempt.** The four images built from this tree; `docker compose run --rm migrate` applied all 58 migrations to an empty database; all six services came up healthy; `bash deploy/check-setup.sh` reported every required check `ok` and all four optional capabilities `off` with the line to set for each; and `bash deploy/verify-rollout.sh` rolled `api` then `web` -- **47 probes of `https://localhost:8443/en`, 47 answered 200**, slowest 0.403 s, longest gap between probes 757 ms. Walked through Caddy afterwards: `/en`, `/en/scores`, `/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest` and `/sw.js` all 200, `/en/nope` 404, `/en/admin` and `/en/following` redirected an anonymous visitor to `/en/login` (the second carrying `?next=`), and `/api/scores/stream` delivered `: ping` and then a `snapshot` event -- the live path unbuffered at the edge (D-034). **The first attempt, hours earlier, was abandoned half-way** and nothing was wrong with the stack: the images, the migrations and five healthy services were fine, then Caddy's health check failed and the Docker daemon stopped answering altogether -- `compose ps`, `inspect`, `logs` and even `docker ps` hung past their timeouts -- with three compose projects up on the host. Everything passed after the machine was restarted, so read an unhealthy Caddy here as a saturated laptop before reading it as a fault. Two things to know before repeating this: another project on this laptop holds 55432 and 56379, so the rehearsal `.env` needs different `POSTGRES_PORT` and `REDIS_PORT` (55433 and 56380 worked); and the run caught `check-setup.sh` naming the site without the port it had actually probed, fixed in the same commit. |
| 2026-09-22 | Maintainer's laptop, rehearsal as above, on the tree after PR #238 (the catalogue tool, the season backfill and its admin route, the paid provider's profile, the role-granting tool) | **Passed.** The four images built from this tree; `docker compose run --rm migrate` applied all 58 migrations to an empty database, leaving 106 tables and no teams — what a fresh deployment actually starts from; all six services came up healthy; `deploy/check-setup.sh` reported every required check `ok` and the four optional capabilities `off`; and `deploy/verify-rollout.sh` rolled `api` then `web` — **47 probes of `https://localhost:8443/en`, 47 answered 200**, slowest 0.334 s, longest gap 692 ms. Through Caddy: `/en`, `/en/scores`, `/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest` and `/sw.js` 200, `/en/nope` 404, `/en/admin` and `/en/following` redirected an anonymous visitor to `/en/login` (the second carrying `?next=`), and `/api/scores/stream` delivered `: ping` and then a `snapshot` event. **Two things were exercised here for the first time.** The operator's tools were run the way `14-maintainer.md` tells the operator to run them on the server — `docker compose run --rm migrate node scripts/catalog.mjs --list` and `... scripts/grant-role.mjs --list` — rather than through pnpm on a laptop: both answered from inside the image ("Nothing is waiting to be placed."; "No role has been granted on this deployment."). And the backfill route of T-030 was proved registered in the production build: `POST /admin/ingestion/backfill` from inside the api container answered `401 unauthenticated`. The run caught `check-setup.sh` printing `Site: https://localhost` in its header while probing `:8443` — the other half of the defect fixed on 2026-09-20 — corrected in the same commit. |
| 2026-09-22 | Maintainer's laptop, rehearsal as above on the tree after PR #242, with `INGESTION_SCHEDULE=on` and the offline `replay` profile — a fresh production database an hour after the switch is thrown | **Passed, and the point of the run was the report rather than the stack.** 58 migrations onto an empty database, six healthy services, `/en`, `/en/scores` and `/robots.txt` 200 through Caddy, `/en/admin` redirecting an anonymous visitor. `check-setup.sh` said `Match data ... IDLE` and `Backups ... off` where it would have said `ON` and nothing a day earlier, and `catalog.mjs --list` from inside the `migrate` image printed the two flags that create a competition rather than a bare "Nothing is waiting to be placed." Earlier the same night, on the tree after PR #238: `verify-rollout.sh` 47 of 47 probes 200; a successful `api` roll probed on `/en` **and** `/en/scores` gave 258 of 258; and **a deliberately broken deploy** -- `POSTGRES_PASSWORD` mistyped in `.env`, the state an operator reaches by editing that file -- had the new container die on Postgres `28P01`, `rollout.sh` remove it and leave the old one serving, exit 1, and **386 of 386 probes answer 200 while it happened**. The run also caught its own fix: `Match data` named a blank provider, because `INGESTION_SOURCE=replay` resolves to nothing in an image carrying no recordings and the resolver's reason was reaching nobody (PR #243). |
| 2026-09-25 | **Production**: Hetzner CPX22 (2 shared vCPUs, 4 GB, Nuremberg), Ubuntu 24.04, `traveltohormuz.ir` behind Cloudflare (proxied, SSL Full (strict), origin certificate), on the tree after PR #248 and redeployed to PR #250 the same evening | **Live.** Steps 1-5 of this runbook on the real server; `check-setup.sh` PASS with every required check `ok`. The first real registration found what no seeded environment could: an empty country list (nobody could register, PR #250, D-078) and blank primary buttons (PR #249); both fixed, redeployed with `rollout.sh` in about a minute, and checked on the live site. Then the first administrator, the catalogue (six competitions and their 2026/27 seasons, 155 adopted clubs) and two backfills: 358 real fixtures and a real Premier League table; `Match data ... ON`, 6 of 6 in season. Backups: first dump verified on B2, the nightly `fmip-backup.service` run once through systemd as `fmip`, `restore-drill.sh` PASSED; `Backups ... ON`. **`verify-rollout.sh` on the real host: 47 probes, 47 answered 200**, slowest 0.390 s, longest gap 603 ms. The load test on this machine is recorded in `08-load-test.md`. The server's first five hours also logged 1,675 failed SSH password guesses -- none could succeed, no account has a password -- and step 1 now turns password logins off. |
| 2026-09-30 | Maintainer's laptop, T-930's rule alone (§8): the real `Caddyfile` and `cloudflare-ranges.caddy` in `caddy:2-alpine` 2.11.4, `SITE_HOST=fmip.test`, a stand-in `web` answering on :3000, one Docker network numbered `173.245.48.0/24` (inside Cloudflare's `173.245.48.0/20`) and one `10.99.0.0/24` | **Passed.** With `ORIGIN_EXTRA_RANGES` empty (the server's setting): a client at `173.245.48.4` got the page (Caddy logged status 200); a client at `10.99.0.3` got no answer (connection closed, logged status 0); the laptop's own request to the published port, which Docker Desktop delivers from the bridge gateway `10.99.0.1`, got no answer (curl exit 52); a probe from inside the Caddy container over loopback got the page. With `ORIGIN_EXTRA_RANGES=private_ranges` (the laptop rehearsal's setting) all four got the page. `caddy adapt` shows the refusal as the first route of the site, before the chat socket and `web`, and the Cloudflare lines, loopback and the extra ranges merged into one `remote_ip` matcher under `not`. |
| 2026-12-01 | Maintainer's PC (Docker Desktop, engine 29.8, the containerd image store), T-1998's `rollout.sh` on a stand-in stack: a compose project `fmip-t1998` with the same service names, tiny Alpine images whose healthcheck passes within about 2 s, a Postgres holding the four tables the guard reads, and a plain container as `caddy` with the two Caddy files mounted | **Passed, on the script's second version.** The first version tagged the serving image by its id after the build, and Docker answered `No such image`: the containerd store had dropped the image the moment the build moved `:latest`, though a container was running it. The script now pins it by name (`:serving`) before the build, and the spec's stand-in docker behaves both ways. Then: the first rollout met serving images that were already nameless (an earlier `up --build` had rebuilt them without recreating the containers), warned for each and rolled on; the rollouts to releases 3, 5 and 6 each kept the serving set as `:previous` and removed the set before (`docker image ls` showed one `:latest` and one `:previous` per service). With a live match and one prediction in the database, a rollout and a dry run were refused (`ROLLOUT_EXIT=3`, no image name changed), and `--during-match` went ahead with `MATCH GUARD OVERRIDDEN by <account>: <reason>` in the log. `--rollback`, during that match, put web, api and model back on release 5 (`cat /release` in each) in **88 s**: the three rolls took 30 s, start to old container gone, and the rest was this Windows shell's docker calls at 1 to 2 s each (about a tenth of that on Linux). `--rollback api` then returned api to release 6 in 32 s. On the server the healthchecks set the pace (api and web are first checked 10 s after start) with the old API's graceful stop; the first rollback there is the measure. The run also found the script's own `RELEASE` variable reaching the compose build through the environment (renamed `CHECKOUT_AT`). Caddy was recreated on every run here only because this shell rewrites `/etc/caddy/...` in `docker compose exec` arguments (the `/CN=localhost` mangling above). |
