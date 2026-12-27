# The site's settings: where each one lives

**Purpose.** Every setting the running site has on 2026-12-27, read from the code,
with who may change it, whether the change is recorded, how it reaches readers and
what a wrong value breaks. It is the inventory behind the console's page
«مدیریت سایت» (T-2300, D-590). A new setting gets a row here in the pull request
that adds it.

A **setting** here is a value somebody may change without a release and that changes
what the site does from then on. Editorial work on one item (a translation, a match
note, a moderation decision, a player's name) is not a setting and is listed at the
end only to say where it is done.

## 1. Rows in the database, changed at run time

"Used" is what production's `audit_log` holds on 2026-12-27.

| Setting | What it does and where it shows | Where it is changed today | Who | Audit | Reaches readers in | Default | A wrong value | Used |
|---|---|---|---|---|---|---|---|---|
| `incident_switch` `chat` | Pauses new messages, group threads and polls; everything written stays readable | `/admin/moderation` on the site, `dist/cli/incident.js` | admin | `incident.pause`, `incident.resume` | 5 s (`SWITCH_CACHE_MS`), at once in the process that changed it | open | Members cannot write; nothing is lost | once, a drill on 12-06 |
| `incident_switch` `panel` | Pauses new posts on the public match panels | the same | admin | the same | 5 s | open | the same | never |
| `signup_switch` | Closes sign-ups from the console (T-2308, D-592): nobody can make an account until it is opened again. Members sign in as always. Closed when this or `SIGNUPS_CLOSED` says so, and it never opens what the server closed | «مدیریت سایت» on the console | admin; opening asks for the console password too | `signups.close`, `signups.open` | the next sign-up: it is read at each one, and one that cannot read it is refused | open | Nobody can join, or bots can; put back by one action | new on 12-27 |
| `story_hidden` | Takes one news story from every reader (lists, its page, search, alerts, sitemap) | the same, by the story's id | admin | `story.hide`, `story.unhide` | the story's page at once; the home page's latest 60 s, a club's, a competition's and a player's news 5 min (D-503); a guest's cached page up to 30 s more | shown | A good story disappears; shown again by one action | never |
| `homepage_feature` | One match first on the home page, with a note readers see, for 1 to 336 hours | `/admin/homepage`, by the match's id | editor, admin | `homepage_feature.feature`, `.clear` | next render; a guest's cached page up to 30 s | none | A match nobody cares about is first until cleared or its hours end | never |
| `competition.display_order` | The order of competitions on the scores page, the home page and the lists, for every language without an order of its own (Persian today) | `/admin/competitions`, `catalog.mjs --set-order` | admin | `catalog.competition_order_set` | next render; a guest's cached page up to 30 s | unplaced: by country and name, after the placed | A league sinks or rises; put back by one action | 62 times, last 10-11 (most by the script); 16 of 49 competitions placed |
| `competition_display_order` | The same for one language (`en` has 16 rows) | `/admin/competitions?order=en`, `--set-order --locale` | admin | the same action, with the language | the same | the default order | the same, for that language alone | in the 62 |
| `locale_hold` | Takes a ready language out of the language picker and the first run; a reader with no language in the address gets English, and links of notifications are made in English. Its own pages stay open at their address and are marked `noindex, nofollow` (`proxy.ts`, D-155) | `/admin`, language table | admin | `locale.hold`, `locale.release` | next request; a guest's cached page up to 30 s | none held | A language's readers are sent to English, and its pages leave the search engines, which take them back in their own time | never |
| `rating_threshold_version` | When a rating is provisional or established, who may become a contributor | `/admin/rating-thresholds` | admin | `rating_thresholds.supersede` | at `effective_from`; insert only | version 1: 30, 50, 70, 50, 90, 30 | Members' rating labels and contributor rights change (rule 8 keeps it recomputable) | never |
| `news_source` name, address, kind, rights, language | A publisher the news jobs read; adding fetches the feed once after robots.txt | `/admin/news-sources` | admin | `news_source.add`, `.edit` | next hourly run | 11 feeds and 1 aggregator carried | A dead or wrong feed; a rights value beyond the licence (D-061) | 11 added on 09-29, 2 edits on 10-31 |
| `news_source.same_language_only` | Whether a publisher's stories show only to readers of its language | the same | admin | `news_source.visibility` | next read of the lists (short cache) | off for a feed, on for the aggregator | Stories in a language the reader cannot read | never |
| `news_source.dropped_at` | Drops a publisher who asks: every story of it leaves the site; **not undone** | the same | admin | `news_source.drop` | as a hidden story | carried | A publisher is gone for good | never |
| `coverage_profile` (module states) | What the site says it has for a season: available, limited, not supplied, delayed | `/admin`, coverage table | admin | `coverage.set` | up to 5 min | set by adoption | The site claims data it lacks, or hides data it has (rule 3) | never by hand |
| `viewing_coverage`, `viewing_default`, `broadcaster` | Which service shows which competition in which country | `/admin/viewing`, `viewing.mjs` | editor, admin | `viewing.*`, `broadcaster.create` | next render; a guest's cached page up to 30 s | none | A wrong channel for a match | 1 default, 3 broadcasters |
| `rate_limit.per_hour` (36 rows) | How many of each write one member, address or console account may make in an hour | nothing: `UPDATE` in a migration | nobody | none (a migration's own record) | next request | the migrations' numbers | Too high opens abuse, too low locks members out | no refusal in the last 7 days |
| `story_breaking`, `story_debate`, the story type and person links | One story's label | `/admin/news` | editor, admin | yes | next render | none | | never |
| `audience`, `campaign` | A message to a group of members | `/admin/campaigns` | admin | yes | at sending, **not undone** | none | | never |
| `match_panel` open and close | A public panel for one match | `/admin/panels` | moderator, admin | yes | next render | opened by rule | | |

**What the page «مدیریت سایت» does with them (D-590).** It changes the first eight rows of
this table: the two switches, sign-ups, a hidden story, the home page's match, the two orders and a
held language. The rest it names in one line each, with a link to where it is done.

## 2. Already on the console

The new page links to these and repeats none of them.

| Setting | Console page |
|---|---|
| Publishing on X and Instagram stopped or running (`social_switch`), what is generated, posts a day for each network, each kind's level, the publisher's key, one match added or skipped | «شبکه‌های اجتماعی» |
| A member suspended or opened again, their sign-ins ended, a confirmation mail sent again | «کاربران سایت» |
| Calendar, subscriptions and reminders | «تقویم و یادآورها» |
| Server load, containers, jobs, conditions of the watchdog | «وضعیت سرور» (read only) |
| The plans and request budgets of the data providers | «ارائه‌دهنده‌های داده» (read only) |
| The model's versions and their record | «مدل پیش‌بینی» (read only) |

## 3. Environment variables on the server

Changing one means editing `/opt/fmip/.env` and a rollout (`docs/09-deploy.md`), because
the process reads it at boot. No page can change one, and none is moved into the
database without the maintainer's decision. Names only; the full list with what reads
each is `docs/map/env.md`.

**What a reader or an operator notices, so the page may say "on", "off", "set" or "not set":**

| Variable | What it decides | May the page show the value? |
|---|---|---|
| `SIGNUPS_CLOSED` | Whether anybody can make an account (D-459, D-462); over the console's own switch, `signup_switch` in section 1 (D-592) | yes: closed on the server |
| `REGISTER_IP_PER_DAY` | Sign-ups one network address may try in a day | no: a number tells an attacker how much is enough |
| `SITE_NOINDEX` | The whole site out of search engines (D-496) | yes: on or off |
| `DEMONSTRATION_DATA` | Marks every page as invented football | yes, but not shown: every page says so itself while it is on |
| `SITE_CONTACT_EMAIL` | The contact mailbox: feedback link, contact page, the appeal address in a suspension mail | set or not set |
| `DELIVERY_EMAIL_PROVIDER`, `SMTP_URL`, `DELIVERY_EMAIL_FROM` | Whether the site sends e-mail | one state for the channel; never which part is missing, the server's address or its error |
| `DELIVERY_PUSH_PROVIDER`, `VAPID_*` | Whether browser notifications leave | one state |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHANNEL`, `CHANNEL_POST_HOUR` | The daily post to the channel | one state |
| `INTELLIGENCE_PROVIDER`, `INTELLIGENCE_MODEL`, keys | Match summaries, briefings and the ask box | one state; never the model or whose it is |
| `SOCIAL_VIDEO` | Clips for the social posts | not shown: «شبکه‌های اجتماعی» says what is made |
| `NEWS_PERSON_LINKS` | Players linked to stories (D-126) | not shown: an engineer's |
| `INGESTION_SCHEDULE` | Whether this instance runs the jobs | not shown: «وضعیت سرور» says whether they run |

**Never on a page, not even as "set":** `SESSION_SECRET`, the database's and Redis's
addresses and passwords, `APP_DB_*`, `POSTGRES_*`, `CATALOG_DATABASE_URL`, `BACKUP_*`,
`PG_ARCHIVE_*`, `PITR_*`, `ORIGIN_EXTRA_RANGES`, `CLOUDFLARE_RANGES_CHECK`,
`CHAT_ALLOWED_ORIGINS`, every provider's and language model's key, the `VAPID` private key,
the model service's address and `DATA_JOBS_BY`. They say something only to somebody who
should not know it.

**Tuning** (`INGESTION_*_BATCH`, `API_FOOTBALL_*`, `HIGHLIGHT*`, `GNEWS_*`, `DATABASE_*`,
`WATCHDOG_*`, `SSE_MAX_CLIENTS`): an engineer's, with a measurement and a decision behind
each number, and not shown either: the last three say how big a flood has to be.

## 4. In the code, changed by a release

The rating formula, the model's version in use, the windows of retention (`RETENTION_DAYS`,
in the privacy notice), the hours a breaking mark lasts, the read cache's times, the
thresholds of the watchdog, the order of the blocks on the home page and the words of
every page. Each is reviewed with the code that reads it, on purpose.

## 5. On the server's command line only

Roles of a site account (`grant-role.mjs`), the site account behind a console account
(`agents-console.js link-member`), console accounts and their owner, the catalogue
(`catalog.mjs`, `catalog-editor.mjs`: teams, seasons, stages, names, colours),
line-up corrections, merges. They stay there (D-046, D-575 point 6).

## 6. Outside the repository

Cloudflare (DNS, the bot check, the edge cache), GitHub (repository, secrets), Backblaze,
the providers' plans, the Buffer account. The console shows none of them as a setting.

## 7. Editorial work, not a setting

Translations, match notes, contributors and their analyses, moderation, data-quality
findings, match summaries. Each has its own page on the site under `/admin`.
