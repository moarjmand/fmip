# Data providers

## The three data needs

Treating these as one requirement is the most common way to overpay.

| Need | Nature | Source strategy |
|---|---|---|
| Live operations — scores, incidents, lineups, tables | Continuous, high volume | Commercial API (paid tier at launch) |
| Historical training data | One-time bulk, then incremental | Free open datasets |
| Long-term team strength prior | Daily, tiny volume | Free dedicated source |

---

## Candidates for live operations

Figures gathered 2026-09-08 and **must be re-verified with a live key** before
the decision gate (T-025). A large share of published comparisons are authored by
vendors ranking themselves; treat all of the below as leads, not conclusions.

| Provider | Free tier | Entry paid | Notes |
|---|---|---|---|
| API-Football (api-sports.io) | 100 req/day, all endpoints, limited seasons | ~$19/mo → 7,500/day; ~$29 → 75,000/day; ~$39 → 150,000/day | 15s live updates. Top-five European leagues have lineups, player stats, xG; smaller leagues patchy. No feature gating between tiers. |
| football-data.org | 12 competitions, 10 req/min, delayed scores | ~€12/mo upward | Lineups, substitutions, cards, squads are paid. Match statistics and odds are separate add-ons. |
| Highlightly | 100 req/day, includes lineups | from ~$9.49/mo; top tier ~$45.99 for 65,000/day | Only candidate bundling structured data with video highlights. Smaller developer ecosystem. |
| Sportmonks | Permanent free plan, 2 leagues | varies | 14-day trial on paid plans requires a credit card. |
| TheStatsAPI | none | ~$50/mo | 150 competitions, xG and odds included, 10 years history. Vendor authored much of the comparison landscape. |
| Sportradar / Opta | none | enterprise contract | Only if officially licensed league data becomes a requirement. |

### Verified with live keys (2026-09-10)

The maintainer holds one free key per candidate (`API_FOOTBALL_KEY`,
`FOOTBALL_DATA_ORG_KEY`, `HIGHLIGHTLY_KEY` in `.env`, never in the tree). One
request each, to confirm the tier and learn the authentication each direct API
really wants:

| Provider | Base URL | Auth header(s) | What the first request said |
|---|---|---|---|
| API-Football | `https://v3.football.api-sports.io` | `x-apisports-key` | `/status`: plan `Free`, active, `limit_day: 100`, no errors. |
| football-data.org | `https://api.football-data.org/v4` | `X-Auth-Token` | `/competitions` and `/competitions/PL`: 200; `x-requests-available-minute: 9` after one call, so the 10/min figure holds. |
| Highlightly | `https://soccer.highlightly.net`, the Football API product (T-1392, D-208; until then the All Sports route `sports.highlightly.net/football`) | `x-rapidapi-key` **and** `x-rapidapi-host: soccer.highlightly.net` | `/leagues?limit=1`: 200, `plan.tier: BASIC`. `x-api-key` or `Authorization: Bearer` alone → 403 "Missing mandatory HTTP Headers", even off RapidAPI. |

The adapters (T-021..T-023) must send exactly these headers; the harness
records real responses with the key redacted.

### Why no free tier can serve production

```
live polling, 30s interval, 6h of matches/day   ≈   720 req
fixtures + standings + lineups + post-match     ≈   300–800 req
                                                ───────────────
                                        daily   ≈   1,000–1,500
```

Against a 100/day free quota that resets at 00:00 UTC with no rollover, free
tiers cover roughly ten percent of need. They are a development and evaluation
environment.

---

## The bake-off protocol (T-024)

Evidence beats vendor marketing. Run all three free adapters simultaneously
against the **same fixture set** for **seven days** and record, per fixture:

| Metric | Definition |
|---|---|
| Goal latency | Seconds between kick event and provider reflecting it |
| Lineup lead time | Minutes before kick-off that a confirmed lineup appears |
| Lineup accuracy | Diff against the official post-match record |
| Field completeness | Percentage of expected fields populated, per module |
| Error rate | Non-200 responses, malformed payloads, contradictions |
| Quota efficiency | Requests consumed per useful update |
| Disagreement | Cases where two providers report different facts |

Fixture set: 20 matches spanning all five target leagues plus the Champions
League, mixing high-profile and low-profile fixtures.

Output: a results table appended to this file, feeding the decision gate.

The harness is `packages/ingestion/src/bakeoff/` (T-024), run by
`node scripts/bakeoff.mjs --live` from `packages/ingestion` after a build, with
the three keys in the environment. Each run is one day's snapshot: it replaces
the table below and keeps the full result under `packages/ingestion/bakeoff/`,
so the seven days are seven runs. The free plans serve past seasons only
(API-Football: 2022–2024), so the fixture set is the 2023/24 opening weekends
of the five target leagues; goal latency and lineup lead time cannot be
measured on finished matches and are listed as not measured until the polling
job (T-026) runs against the current season on a paid plan. Field
completeness, error rate, quota efficiency and disagreement are measured now.
`--recorded` runs the same harness over the committed recordings without a
network, which is what the package tests do.

<!-- bakeoff:start -->
### Results — live run, 2026-09-11 05:04 UTC

Fixture set: 2023/24 opening weekends: Premier League, La Liga, Bundesliga, Serie A, Ligue 1. Written by `scripts/bakeoff.mjs`; do not edit by hand.

| Provider | Tier | Calls ok | Errors | Requests | Mean latency | Fixture fields | Lineup fields | Detail fields | Table fields |
|---|---|---|---|---|---|---|---|---|---|
| API-Football (api-sports.io) | free | 35/35 | 0 | 35 | 546 ms | 90% | 99% | 95% | 50% |
| football-data.org | free (TIER_ONE) | 25/35 | 10 unsupported | 35 | 627 ms | 70% | — | 25% | 100% |
| Highlightly | BASIC (free) | 25/35 | 10 unsupported | 50 | 233 ms | 40% | — | 57% | 0% |

Field completeness is the share of optional normalised fields a provider filled, per module; "—" means the module never came back. Requests are what the adapters reported consuming, so quota efficiency is requests against calls ok.

**Disagreements** (0): same match, different facts.

None among the matched fixtures.

**Not measured by this run:**

- goal latency (needs the live polling job, T-026)
- lineup lead time (needs polling across match days)
- lineup accuracy (needs an official post-match record to diff against)

<details><summary>Every call</summary>

| Provider | Call | Label | Result | Requests | Items | Latency |
|---|---|---|---|---|---|---|
| api_football | listFixtures | Premier League | ok | 1 | 9 | 763 ms |
| api_football | getStandings | Premier League | ok | 1 | 1 | 478 ms |
| api_football | getFixtureDetail | Premier League: Burnley v Manchester City | ok | 1 | 1 | 448 ms |
| api_football | getLineup | Premier League: Burnley v Manchester City | ok | 1 | 1 | 457 ms |
| api_football | getFixtureDetail | Premier League: Arsenal v Nottingham Forest | ok | 1 | 1 | 443 ms |
| api_football | getLineup | Premier League: Arsenal v Nottingham Forest | ok | 1 | 1 | 416 ms |
| api_football | getLive | Premier League | ok | 1 | 0 | 409 ms |
| api_football | listFixtures | La Liga | ok | 1 | 8 | 428 ms |
| api_football | getStandings | La Liga | ok | 1 | 1 | 486 ms |
| api_football | getFixtureDetail | La Liga: Almeria v Rayo Vallecano | ok | 1 | 1 | 3211 ms |
| api_football | getLineup | La Liga: Almeria v Rayo Vallecano | ok | 1 | 1 | 422 ms |
| api_football | getFixtureDetail | La Liga: Sevilla v Valencia | ok | 1 | 1 | 433 ms |
| api_football | getLineup | La Liga: Sevilla v Valencia | ok | 1 | 1 | 431 ms |
| api_football | getLive | La Liga | ok | 1 | 0 | 445 ms |
| api_football | listFixtures | Bundesliga | ok | 1 | 9 | 433 ms |
| api_football | getStandings | Bundesliga | ok | 1 | 1 | 382 ms |
| api_football | getFixtureDetail | Bundesliga: Werder Bremen v Bayern Munich | ok | 1 | 1 | 450 ms |
| api_football | getLineup | Bundesliga: Werder Bremen v Bayern Munich | ok | 1 | 1 | 424 ms |
| api_football | getFixtureDetail | Bundesliga: VfL Wolfsburg v FC Heidenheim | ok | 1 | 1 | 430 ms |
| api_football | getLineup | Bundesliga: VfL Wolfsburg v FC Heidenheim | ok | 1 | 1 | 433 ms |
| api_football | getLive | Bundesliga | ok | 1 | 0 | 410 ms |
| api_football | listFixtures | Serie A | ok | 1 | 10 | 419 ms |
| api_football | getStandings | Serie A | ok | 1 | 1 | 400 ms |
| api_football | getFixtureDetail | Serie A: Empoli v Hellas Verona | ok | 1 | 1 | 1016 ms |
| api_football | getLineup | Serie A: Empoli v Hellas Verona | ok | 1 | 1 | 402 ms |
| api_football | getFixtureDetail | Serie A: Frosinone v Napoli | ok | 1 | 1 | 809 ms |
| api_football | getLineup | Serie A: Frosinone v Napoli | ok | 1 | 1 | 453 ms |
| api_football | getLive | Serie A | ok | 1 | 0 | 523 ms |
| api_football | listFixtures | Ligue 1 | ok | 1 | 9 | 297 ms |
| api_football | getStandings | Ligue 1 | ok | 1 | 1 | 317 ms |
| api_football | getFixtureDetail | Ligue 1: Nice v Lille | ok | 1 | 1 | 312 ms |
| api_football | getLineup | Ligue 1: Nice v Lille | ok | 1 | 1 | 332 ms |
| api_football | getFixtureDetail | Ligue 1: Marseille v Reims | ok | 1 | 1 | 524 ms |
| api_football | getLineup | Ligue 1: Marseille v Reims | ok | 1 | 1 | 377 ms |
| api_football | getLive | Ligue 1 | ok | 1 | 0 | 685 ms |
| football_data_org | listFixtures | Premier League | ok | 1 | 9 | 806 ms |
| football_data_org | getStandings | Premier League | ok | 1 | 1 | 392 ms |
| football_data_org | getFixtureDetail | Premier League: Burnley FC v Manchester City FC | ok | 1 | 1 | 416 ms |
| football_data_org | getLineup | Premier League: Burnley FC v Manchester City FC | error: unsupported | 1 | 0 | 442 ms |
| football_data_org | getFixtureDetail | Premier League: Arsenal FC v Nottingham Forest FC | ok | 1 | 1 | 424 ms |
| football_data_org | getLineup | Premier League: Arsenal FC v Nottingham Forest FC | error: unsupported | 1 | 0 | 421 ms |
| football_data_org | getLive | Premier League | ok | 1 | 2 | 384 ms |
| football_data_org | listFixtures | La Liga | ok | 1 | 8 | 564 ms |
| football_data_org | getStandings | La Liga | ok | 1 | 1 | 418 ms |
| football_data_org | getFixtureDetail | La Liga: UD Almería v Rayo Vallecano de Madrid | ok | 1 | 1 | 414 ms |
| football_data_org | getLineup | La Liga: UD Almería v Rayo Vallecano de Madrid | error: unsupported | 1 | 0 | 396 ms |
| football_data_org | getFixtureDetail | La Liga: Sevilla FC v Valencia CF | ok | 1 | 1 | 386 ms |
| football_data_org | getLineup | La Liga: Sevilla FC v Valencia CF | error: unsupported | 1 | 0 | 381 ms |
| football_data_org | getLive | La Liga | ok | 1 | 2 | 407 ms |
| football_data_org | listFixtures | Bundesliga | ok | 1 | 9 | 455 ms |
| football_data_org | getStandings | Bundesliga | ok | 1 | 1 | 411 ms |
| football_data_org | getFixtureDetail | Bundesliga: SV Werder Bremen v FC Bayern München | ok | 1 | 1 | 397 ms |
| football_data_org | getLineup | Bundesliga: SV Werder Bremen v FC Bayern München | error: unsupported | 1 | 0 | 1691 ms |
| football_data_org | getFixtureDetail | Bundesliga: Bayer 04 Leverkusen v RB Leipzig | ok | 1 | 1 | 506 ms |
| football_data_org | getLineup | Bundesliga: Bayer 04 Leverkusen v RB Leipzig | error: unsupported | 1 | 0 | 589 ms |
| football_data_org | getLive | Bundesliga | ok | 1 | 2 | 371 ms |
| football_data_org | listFixtures | Serie A | ok | 1 | 10 | 415 ms |
| football_data_org | getStandings | Serie A | ok | 1 | 1 | 402 ms |
| football_data_org | getFixtureDetail | Serie A: Empoli FC v Hellas Verona FC | ok | 1 | 1 | 386 ms |
| football_data_org | getLineup | Serie A: Empoli FC v Hellas Verona FC | error: unsupported | 1 | 0 | 468 ms |
| football_data_org | getFixtureDetail | Serie A: Frosinone Calcio v SSC Napoli | ok | 1 | 1 | 1702 ms |
| football_data_org | getLineup | Serie A: Frosinone Calcio v SSC Napoli | error: unsupported | 1 | 0 | 1915 ms |
| football_data_org | getLive | Serie A | ok | 1 | 2 | 1855 ms |
| football_data_org | listFixtures | Ligue 1 | ok | 1 | 9 | 1510 ms |
| football_data_org | getStandings | Ligue 1 | ok | 1 | 1 | 536 ms |
| football_data_org | getFixtureDetail | Ligue 1: OGC Nice v Lille OSC | ok | 1 | 1 | 433 ms |
| football_data_org | getLineup | Ligue 1: OGC Nice v Lille OSC | error: unsupported | 1 | 0 | 402 ms |
| football_data_org | getFixtureDetail | Ligue 1: Olympique de Marseille v Stade de Reims | ok | 1 | 1 | 421 ms |
| football_data_org | getLineup | Ligue 1: Olympique de Marseille v Stade de Reims | error: unsupported | 1 | 0 | 404 ms |
| football_data_org | getLive | Ligue 1 | ok | 1 | 2 | 427 ms |
| highlightly | listFixtures | Premier League | ok | 3 | 9 | 1187 ms |
| highlightly | getStandings | Premier League | ok | 1 | 1 | 206 ms |
| highlightly | getFixtureDetail | Premier League: Burnley v Manchester City | ok | 1 | 1 | 308 ms |
| highlightly | getLineup | Premier League: Burnley v Manchester City | error: unsupported | 1 | 0 | 191 ms |
| highlightly | getFixtureDetail | Premier League: Newcastle United v Aston Villa | ok | 1 | 1 | 321 ms |
| highlightly | getLineup | Premier League: Newcastle United v Aston Villa | error: unsupported | 1 | 0 | 216 ms |
| highlightly | getLive | Premier League | ok | 2 | 2 | 467 ms |
| highlightly | listFixtures | La Liga | ok | 3 | 8 | 639 ms |
| highlightly | getStandings | La Liga | ok | 1 | 1 | 180 ms |
| highlightly | getFixtureDetail | La Liga: Sevilla FC v Valencia | ok | 1 | 1 | 317 ms |
| highlightly | getLineup | La Liga: Sevilla FC v Valencia | error: unsupported | 1 | 0 | 217 ms |
| highlightly | getFixtureDetail | La Liga: Almería v Rayo Vallecano | ok | 1 | 1 | 411 ms |
| highlightly | getLineup | La Liga: Almería v Rayo Vallecano | error: unsupported | 1 | 0 | 211 ms |
| highlightly | getLive | La Liga | ok | 2 | 2 | 400 ms |
| highlightly | listFixtures | Bundesliga | ok | 3 | 9 | 570 ms |
| highlightly | getStandings | Bundesliga | ok | 1 | 1 | 195 ms |
| highlightly | getFixtureDetail | Bundesliga: Werder Bremen v Bayern Munich | ok | 1 | 1 | 326 ms |
| highlightly | getLineup | Bundesliga: Werder Bremen v Bayern Munich | error: unsupported | 1 | 0 | 195 ms |
| highlightly | getFixtureDetail | Bundesliga: Borussia Dortmund v FC Koln | ok | 1 | 1 | 260 ms |
| highlightly | getLineup | Bundesliga: Borussia Dortmund v FC Koln | error: unsupported | 1 | 0 | 169 ms |
| highlightly | getLive | Bundesliga | ok | 2 | 2 | 387 ms |
| highlightly | listFixtures | Serie A | ok | 3 | 10 | 568 ms |
| highlightly | getStandings | Serie A | ok | 1 | 1 | 177 ms |
| highlightly | getFixtureDetail | Serie A: Genoa v Fiorentina | ok | 1 | 1 | 264 ms |
| highlightly | getLineup | Serie A: Genoa v Fiorentina | error: unsupported | 1 | 0 | 185 ms |
| highlightly | getFixtureDetail | Serie A: Inter v Monza | ok | 1 | 1 | 258 ms |
| highlightly | getLineup | Serie A: Inter v Monza | error: unsupported | 1 | 0 | 191 ms |
| highlightly | getLive | Serie A | ok | 2 | 2 | 373 ms |
| highlightly | listFixtures | Ligue 1 | ok | 3 | 9 | 587 ms |
| highlightly | getStandings | Ligue 1 | ok | 1 | 1 | 331 ms |
| highlightly | getFixtureDetail | Ligue 1: Nice v Lille | ok | 1 | 1 | 271 ms |
| highlightly | getLineup | Ligue 1: Nice v Lille | error: unsupported | 1 | 0 | 181 ms |
| highlightly | getFixtureDetail | Ligue 1: Paris Saint Germain v Lorient | ok | 1 | 1 | 331 ms |
| highlightly | getLineup | Ligue 1: Paris Saint Germain v Lorient | error: unsupported | 1 | 0 | 169 ms |
| highlightly | getLive | Ligue 1 | ok | 2 | 2 | 406 ms |

</details>
<!-- bakeoff:end -->

---

## Running the pipeline on a free source (2026-09-12)

T-025 is deferred (D-033), so the ingestion jobs of T-026 need a source that is
free **today** and serves the **current** season of the five target leagues.
Every figure below was measured against the live endpoint on **2026-09-12,
19:35-19:45 UTC**, not taken from a vendor page. Where a vendor page is the only
source, the row says so.

### What each free option actually served

| Option | Key needed | Current season | Fixtures + scores | Standings | Lineups | Incidents | Quota measured | Verdict |
|---|---|---|---|---|---|---|---|---|
| football-data.org (TIER_ONE) | yes, held | **yes** | yes, in-play | yes | **no** | **no** | 10/min, no daily cap seen | **primary** |
| Highlightly (BASIC) | yes, held | **yes** | yes, with clock | yes | **yes** | **yes** | **100/day** | **secondary** |
| API-Football (Free) | yes, held | **no - 2022-2024 only** | past seasons | past | past | past | 100/day | replay only |
| TheSportsDB (free key `123`) | test key | yes | yes | yes | truncated | truncated | 30/min | rejected |
| OpenLigaDB | none | yes (German only) | yes | yes | no | goals only | none seen | cross-check only |
| ESPN site API | none | yes | yes | yes | yes | yes | none seen | **forbidden** |
| Big Balls Data | yes, **not held** | claimed | claimed | claimed | claimed | claimed | claimed 1,000/day | candidate, unverified |
| Sportmonks free / GOAL API / TheStatsAPI | yes, not held | - | - | - | - | - | - | not evaluated |

### The evidence, one option at a time

**football-data.org - free tier, the key we already hold.** `GET /v4/competitions`
returned **13** competitions, all on their current season: `PL`, `PD`, `SA`,
`BL1`, `FL1` and `CL` - the whole target set - plus `ELC`, `DED`, `PPL`, `BSA`,
`CLI`, `EC`, `WC`. `x-requests-available-minute` was `9` after one call, so the
documented 10/min holds; no daily cap appeared. The pricing page says the free
tier has no livescores, and that is not what the wire showed: `GET
/v4/matches?date=2026-09-12` returned 9 `IN_PLAY` and 3 `PAUSED` matches whose
`lastUpdated` was 25-90 seconds behind the request, and the scores agreed
**exactly** with two independent sources probed in the same minute (see the
three-way check below). What the free tier genuinely withholds is detail: the
`minute` field was `null` on every in-play match, and a finished Serie A match
fetched by id came back with `score`, `status`, `referees`, `venue` and `odds`
and **no** `goals`, `bookings`, `substitutions` or `lineup` - those arrays were
empty, which is a paid gate, not sparse data.

**Highlightly - BASIC (free), the key we already hold.**
`x-ratelimit-requests-limit: 100` per day. On the **current** season it served
what the bake-off could not get out of it on 2023/24:
`/football/matches?leagueId=33973&date=...` carried a live clock (`clock: 37`,
`"First half"`) with the score; `/football/lineups/{id}` returned a formation
(`4-2-3-1`) with named starters and substitutes **for a match in progress**;
`/football/matches/{id}` returned venue, referee and an `events` array (a yellow
card at 28' with the player's name); `/football/standings` returned the table
with home and away splits. The bake-off's `unsupported` lineups were a **season**
gate, not an endpoint gate - free gets the current season, not the archive.

**API-Football - free tier, the key we already hold.** `/status` confirmed plan
`Free`, `limit_day: 100`. `fixtures?league=39&season=2026` answered 200 with
`errors: {plan: "Free plans do not have access to this season, try from 2022 to
2024."}`. Unchanged from 2026-09-10 and fatal for this purpose: the richest free
adapter we have cannot see a match that is happening now. It stays useful for
replaying 2022-2024.

**TheSportsDB - free test key `123`, 30 req/min.** The schedule endpoints are
honest and keyless enough to be tempting: `eventsround.php?id=4328&r=3&s=2026-2027`
returned the current Premier League round with scores, and `livescore.php?s=Soccer`
answered on the free key. The detail endpoints are not. For one finished Premier
League match, `lookuplineup.php`, `lookuptimeline.php` and `lookupeventstats.php`
each returned **exactly 5 rows** - five players for a 22-player lineup, five
timeline entries, five statistics. A truncated list that does not say it is
truncated is precisely the failure rule 3 exists to prevent, and we would have to
mark every such module `limited` while paying full price in requests for it. v2
(`/api/v2/json/livescore/soccer`) returns `400 "Missing API key"`; it is the
premium version and the only one being developed. Terms: apps may be built on it,
free-tier apps may **not** be published to an app store, the API may not be
resold, and the source must be credited.

**OpenLigaDB - keyless, no terms friction.** `getmatchdata/bl1` returned the
current 1. Bundesliga matchday, `getbltable/bl1/2026` the table, and each match
carried a `goals` array with scorer name and id, minute, and `isPenalty` /
`isOwnGoal` flags - better incident detail than football-data.org gives us for
free. There are no lineups, and `getavailableleagues` returns 831 entries of
which only the German competitions are maintained; the rest (`'Premier League'`,
`-Serie A-`, `.Champions League.`) are user-created and of unknown quality.
Useful as a free second opinion on Bundesliga scores, not as a source.

**ESPN's undocumented JSON - technically the best, and not usable.**
`site.api.espn.com` needs no key, answered 200 for `eng.1`, `esp.1`, `ger.1`,
`ita.1`, `fra.1` and `uefa.champions`, and `summary?event=...` returned two
rosters with formation, 20 players each, starter / `subbedIn` / `subbedOut` flags
and 14 per-player statistics, 39 key events, full team statistics and standings -
in one request. The Disney Terms of Use that cover ESPN prohibit "access,
monitor, copy or extract ... using a robot, spider, script, or other automated
means" and any "commercial or business-related use". That is not a grey area, it
is the opposite of D-014's critical-path rule, and "it is only for testing" does
not change what the product would be built on. **Not used, at any stage.**

**Big Balls Data - a real service we have not signed up for.**
`api.bigballsdata.com/v1/leagues` answers `401` with a structured error naming
`Authorization: Bearer bbs_live_...`, so the API exists. Everything else - 1,000
requests/day free (2,000 after linking GitHub), 100/min, top-five leagues plus
the Champions League, lineups, events, statistics and standings on the free tier,
no credit card - comes from the vendor's own page and is **unverified**; creating
accounts is out of scope for an agent session. If the 100/day Highlightly ceiling
starts to bite, this is the first thing to try. Sign-up:
<https://bigballsdata.com/football-api>, then `BIG_BALLS_DATA_KEY` in `.env`.
GOAL API, Sportmonks' free plan (2 leagues, neither of them a target league) and
TheStatsAPI are vendor claims with no free key in hand and were not evaluated.

### The three-way live check

At **19:40:13 UTC** on 2026-09-12 the same Premier League matchday was read from
football-data.org, Highlightly and ESPN within the same fifteen seconds:

| Match | football-data.org | Highlightly | ESPN |
|---|---|---|---|
| Sunderland v Arsenal (in play) | 0-0, `lastUpdated` 19:39:33Z | 0-0, clock 40, First half | 0-0, 40' |
| Chelsea v Hull City | 2-2 | 2-2 | 2-2 |
| Crystal Palace v Ipswich | 2-3 | 2-3 | 2-3 |
| Aston Villa v Nottingham Forest | 1-2 | 1-2 | 1-2 |
| Bournemouth v Brentford | 2-2 | 2-2 | 2-2 |
| Liverpool v Fulham | 0-0 | 0-0 | 0-0 |
| Tottenham v Everton | 0-0 | 0-0 | 0-0 |

No disagreement, and the free football-data.org score for the in-play match was
forty seconds old. One snapshot is not a latency measurement - goal latency still
needs the polling job running across a match - but it is enough to say the free
tier is not serving a stale feed.

### Recommendation

1. **football-data.org for the spine** - fixtures, kick-off times, statuses,
   scores and standings for the five leagues and the Champions League, polled
   inside 10 requests/minute. It is the only free option that covers the whole
   target set on the current season with no daily cap.
2. **Highlightly for what the spine lacks** - lineups, incidents and the live
   clock, rationed against 100 requests/day. That budget buys roughly one lineup
   fetch and a dozen detail polls for a handful of matches a day: enough to
   exercise the code paths, nowhere near enough for coverage, so every module it
   does not reach stays `not_supplied` rather than being quietly skipped.
3. **The replay source for CI and for anything that must not touch a network**
   (below). No key, no quota, no terms.

**When a plan is bought, the split ends.** `INGESTION_SOURCE=api_football`
(T-028) puts one provider behind all five jobs, which is what the table at the
top of this file says a paid API-Football plan is for: its free tier's only
fatal limitation was the seasons it can see (2022-2024), not its completeness.
The profile is already written, so the purchase is `API_FOOTBALL_KEY` and that
one line in `.env` -- no code change, no new adapter, and `INGESTION_SOURCE`
back to `live` or `replay` if the plan is ever dropped.

Both keys are already in `.env` and both adapters already exist (T-022, T-023),
so this needs no purchase, no sign-up and no new adapter. What it does need is
honesty about the split: two providers, each `limited` or `not_supplied` where it
does not reach, never one stitched together out of both to look complete. D-049
records it.

### The offline replay source - no terms, no key, no network

The zero-risk way to run the real pipeline is to give it recorded truth instead
of a live provider. The pieces already exist: `packages/ingestion/src/testing/`
holds the recorded-fixture harness (T-020) and `packages/ingestion/recordings/`
holds real responses captured through `scripts/record.mjs`.

The replay source is a fourth entry in the source registry. It wraps an existing
adapter in the `ReplayTransport` that already backs the contract check, pointed
at that provider's committed recordings, so the jobs run the real adapter, the
real mapping, the real resolver and the real writers with no key and no network.
The recordings to use are API-Football's: they are the only set with lineups,
incidents and statistics in them, and the seed already maps API-Football's
Premier League and team ids to catalog rows.

Because a recording is one snapshot per URL, a replay is deterministic: run the
same job twice and the second run must write nothing. That is exactly T-026's
acceptance criterion, and it is what the tests assert. What a snapshot cannot
show is a match *changing* - a lineup appearing, then a goal, then another.
Recording a sequence of snapshots through a real match and replaying them on a
compressed clock is the natural next step, and it is what goal latency and
lineup lead time (still "not measured" in the bake-off above) need; it is not
required for T-026 and is not built yet.

---

## The request budget at fifteen competitions (T-501, 2026-09-26)

The paid plan (Pro, D-076) allows **7,500 requests a day**, reset at 00:00 UTC.
Until T-501 nothing on our side counted them; now every ingest run records the
requests it sent (`ingest_run.requests`), `/health/ingestion` sums the day as
`requests_today` beside the deployment's own ceiling, and `check-setup.sh`
prints both. A ceiling (`API_FOOTBALL_DAILY_BUDGET`) turns an overrun into our
own partial run naming the budget, rather than the provider's refusal
mid-match; **7000** leaves 500 for hand-run backfills.

Measured on the server during the international break (no matches): about
**740 a day**, nearly all of it the hourly fixtures and standings polls and the
post-match backlog.

Projected for a Saturday with all fifteen competitions playing (Phase 6, E50),
job by job, from the schedule and one request per call (`/fixtures?id=` carries
a match's line-ups, events, statistics and players together):

| Job | How often | Requests on a busy day |
|---|---|---|
| fixtures | hourly, one per competition | 360 |
| standings | hourly, one per competition | 360 |
| live | once a minute while any match is in its window (30 min before to 210 after kick-off) | up to 720 |
| lineups | every 5 min, one per match near kick-off until its line-up is held | up to 720 |
| availability | each match in the next 72 hours, re-asked after 3 hours, ten a run | about 800 |
| post-match | every 30 min, one per finished match, plus the backlog's 20 a run while one exists | 70, up to 960 more |
| squads (T-1324) | daily, one per club, each club at most once a month | at most 60 (`INGESTION_SQUADS_PER_DAY`); about 20 once every club has been asked |
| **total** | | **about 4,000**, or 3,000 with no backlog |

**What T-501 changed to make that true.** The live job asked the provider's
live list once *per competition* with a match in the window. The answer is the
same list whichever competition asks, so at fifteen competitions that was up
to fifteen requests a minute -- 10,800 on a Saturday, more than the plan on its
own. It now asks once a tick with every id we hold and sends each fixture back
to its competition (`liveQuestion`). The first match day after the break will
be measured from `ingest_run.requests` and recorded here beside the
projection.

**Measured on Saturday 2026-10-10** (the first full club Saturday after the
break: 19 competitions in season, 91 fixtures that UTC day, the backlog at the
default 20 a run), summed from `ingest_run.requests` by job:

| Job | Runs | Requests measured | Projected |
|---|---|---|---|
| fixtures | 24 | 456 | 360 |
| standings | 24 | 456 | 360 |
| live | 1,307 | 713 | up to 720 |
| lineups (with availability) | 265 | 1,339 | up to 1,520 |
| post-match (with the backlog) | 48 | 1,158 | 70, up to 960 more |
| squads | 1 | 0 | at most 60 |
| **total** | | **4,122** | **about 4,000** |

The day came in on the projection: fixtures and standings scale with the 19
competitions (19 x 24 = 456), the live job held one request a tick, and the
day used 55% of the Pro plan's 7,500. On the Ultra plan (D-197, 75,000 a day)
the same day leaves ample room for the backlog at 200 a run.

**The backlog while matches are on (T-2018, D-486, 2026-12-05).** At 200 a
run, each post-match run took about two minutes and the live tick, on the
same worker, waited behind it: 48 gaps of more than two minutes in a day, the
longest 298 s (ops-2026-12-04-01). The live tick now has its own queue and
worker (`ingestion-live`), and while a covered match is in play or kicks off
within 30 minutes the backlog is held to 20 a run (`LIVE_BACKLOG_CAP`); the
setting applies in the quiet hours only.

**Past seasons, and what they cost (2026-09-26).** A past season is one
request per competition for its whole fixture list (`backfill.js --season`),
then one per finished match for its details through the post-match backlog
(which reaches past seasons since T-536).
Loading 2023/24 to 2025/26 for Iran's league and the three UEFA cups, and
2025/26 for the eleven domestic leagues, took 27 list requests and put about
7,400 matches in the backlog: at `INGESTION_BACKLOG_BATCH=120` (the
international break's setting; the default returns afterwards) that is about
5,800 requests a day for a day and a half, under the 7,000 ceiling. The
feed's own records also train the model where the free sources do not reach
(D-083): Iran's league, the cup matches, line-ups.

| Source (training) | Contents | Licence posture |
|---|---|---|
| Our own records of API-Football | Finished matches, line-ups and player ratings as the product recorded them | The plan's terms forbid reselling the data and say nothing about models; the maintainer allowed training on it (D-083). Copied from our tables, never fetched by the model. |

## What the past-season findings are (T-910, 2026-09-28)

The data-quality sweep (T-820) opened its first findings at 08:30 UTC on
2026-09-28. The plan counted 2,447 of them. By 20:07 UTC the past-season
detail backlog had fetched more matches, and there were **6,633 open, none
reviewed, none yet resolved**: `lineup_not_eleven` **5,486** and
`goals_disagree` **1,147**. No other check has an open finding. This
diagnosis read only stored rows on the server (read-only SQL). It spent
**no provider request** and marked no finding.

| Class | Check | Open | Cause | Whose | Example fixture |
|---|---|---|---|---|---|
| A. Players not yet adopted | `lineup_not_eleven` | 5,483 | The feed supplied the player. The resolver queued them (`unresolved_entity`, 3,780 people pending, every one first seen since the past-season backlog started on 2026-09-27 16:30). The writer leaves out a player it cannot place (T-026), so the side is stored short | Ours, by design: D-079's adoption waits for the backlog | `08d6d7cc-b5ef-4d88-9776-fe3322cd6977` (Belgian Pro League 2025/26, away side with 8 starters) |
| B. Scorers not yet adopted | `goals_disagree` | 1,139 | As A, for the goal's scorer: the incident is left out, so the timeline is short of the score. All 1,139 timelines are *below* the score, and 1,131 of those fixtures also have a short line-up. The other 8 have eleven starters and a short bench (a substitute scored) | Ours, by design, as A | `22ef4f85-834b-49a0-a752-c6f63e0920c1` (La Liga 2025/26, timeline 1-0, score 2-0) |
| C. Extra-time goals missing from the feed's score | `goals_disagree` | 8 | 2026/27 cup qualifiers settled after extra time. In 7, the stored `current` equals the 90-minute `full_time`, and there is no `extra_time` row beside `penalties`. The timeline carries the extra-time goals (minutes 95 to 120), so it is 2 goals *above* the score. In the eighth, `full_time` 4-0 is larger than `current` 2-0, and `extra_time` is 0-2. The adapter maps `goals`, `score.fulltime` and `score.extratime` one to one, and `upsertScores` writes what it was given | The feed (inferred from stored rows, not yet confirmed against the provider's answer) | `0c6353d5-7f04-4fda-8908-73bfd81407b5` (UECL 2026/27, timeline 1-3, score 0-2, penalties 3-4); `c46dbe02-2a2e-45f5-a9bd-3356c0f25a5e` (UEL 2026/27) |
| D. A current-season side with ten starters | `lineup_not_eleven` | 3 | Fetched on 2026-09-26, before any person in the queue was pending, so no player was queued. The adapter leaves out a line-up entry without a player id or name (`lineupPlayers`), so the feed most likely listed one starter without an id | The feed (inferred) | `e2e5fdc9-9050-4adb-8da0-b0c64650bf50` (Persian Gulf Pro League 2026/27) |

By competition and season (open findings at 20:09 UTC; class C is the
2026/27 cup rows' `goals_disagree`, and one Belgian extra-time match is class B):

| Competition | Season | `lineup_not_eleven` | `goals_disagree` |
|---|---|---|---|
| Belgian Pro League | 2025/26 | 402 | 85 |
| Bundesliga | 2025/26 | 341 | 82 |
| Championship | 2025/26 | 736 | 153 |
| Eredivisie | 2025/26 | 393 | 103 |
| La Liga | 2025/26 | 480 | 99 |
| Ligue 1 | 2025/26 | 340 | 84 |
| Persian Gulf Pro League | 2025/26 | 206 | 36 |
| Persian Gulf Pro League | 2026/27 | 2 | 0 |
| Premier League | 2025/26 | 343 | 69 |
| Primeira Liga | 2025/26 | 381 | 79 |
| Scottish Premiership | 2025/26 | 356 | 80 |
| Serie A | 2025/26 | 411 | 70 |
| Süper Lig | 2025/26 | 423 | 85 |
| UEFA Champions League | 2025/26 | 200 | 30 |
| UEFA Champions League | 2026/27 | 1 | 2 |
| UEFA Conference League | 2025/26 | 246 | 49 |
| UEFA Conference League | 2026/27 | 0 | 5 |
| UEFA Europa League | 2025/26 | 225 | 35 |
| UEFA Europa League | 2026/27 | 0 | 1 |
| **Total** | | **5,486** | **1,147** |

Seasons 2023/24 and 2024/25 (Iran and the three cups) have no findings
because none of their matches' details had been fetched yet.

**The evidence for A and B.** Current seasons, whose people were adopted on
2026-09-26, have 3 short sides in 1,152 fetched matches. The 2025/26 seasons,
whose players are still queued, have a short side in 3,310 of 3,532 fetched
matches. No side anywhere has more than eleven starters, so the feed never
over-supplied. Sides are short by 15,068 starter places in total, and the most
common shortfall is one or two players. That fits players who left the
competition before the current season and so were never adopted. It does not
fit a feed that drops whole line-ups.

**Nothing of ours is wrong in the checks or the parser (T-911).** Each
finding reports a real difference between what we store and what the page
would show. A and B are the gap D-079 already names ("every one of them had
been left out of what it arrived in"), and D-079 already repairs it: adopting
people deletes the provider's `fixture_detail_fetch` rows, so the post-match
job asks those matches again within its budget. The findings then resolve on
the next sweep. The own-goal and shoot-out readings in `goals_disagree` did
not cause any of these findings. Every shoot-out fixture among them is in
class C, and its extra goals are at minutes other than 120 or are not
penalties.

**What each class needs (D-109).**

- **A and B** need the people adopted (`catalog.mjs --adopt-people`, D-079)
  once the backlog has fetched the last past season (2023/24 and 2024/25 for
  Iran and the three cups had no details fetched at 20:07). Adoption then
  re-asks every fetched match. They are **not** reviewed in bulk, and they do
  **not** make a season's coverage `limited`, because the feed supplied the
  players. A review would hide a gap that is ours to close.
- **C and D** are the feed's own answer. They are sampled against the
  provider's answer by the first re-ask of the fixture (T-913), which is
  counted against the day's budget. If the re-ask leaves them unchanged, they
  are reviewed with the reason "the feed's own answer, asked again on <date>"
  (T-912). Class C's score is the one the page shows, so the match page shows
  the feed's 90-minute score for those eight ties. No person corrects a stored
  score (N-3).
- **What remains after adoption and one re-ask** is the feed's. A past
  season's line-up or incident coverage is proposed as `limited` from that
  remainder (T-914), with the thresholds D-109 states.

## Historical training data (free)

| Source | Contents | Licence posture |
|---|---|---|
| football-data.co.uk | Match results plus bookmaker odds going back decades, plain CSV | Free download; verify terms before redistribution |
| Club Elo | Daily Elo ratings for European clubs back to 1939, free keyless CSV API | Free; attribute |
| StatsBomb Open Data | Event-level data with xG for selected competitions | **Non-commercial with attribution. Redistribution of raw files not permitted. Building a commercial product on it is not permitted.** Research and offline validation only — never inside the product. |
| Understat | Shot-level xG for the top European leagues since 2014/15 | Requires scraping; legal and reliability risk. Not on the critical path. |
| FBref | Broad advanced statistics | Same posture as Understat |

The bookmaker odds in football-data.co.uk serve a second purpose: they are the
calibration benchmark. A model that cannot match the market's calibration on
historical fixtures is not ready to publish.

---

## Sourcing policy

See decision D-014. Summary:

- **Critical path** — licensed API only.
- **Enrichment, degradable** — permitted under constraints, always with an
  explicit `not_supplied` state when unavailable.
- **Offline research** — open datasets, licence respected.

---

## Switching cost

By design, changing provider is: write one adapter directory, pass the contract
tests, change one config value. No API module, page, or type outside
`packages/ingestion/adapters/` should need to change. If a provider swap ever
requires touching the frontend, the adapter layer has been violated.
