# Decision log

Append-only. Never edit a decided entry — supersede it with a new one and mark
the old one `Superseded by D-0xx`.

Format: **D-0NN — Title** · Status · Date · Decision · Why · Alternatives · Consequences

**Layout (D-530).** This file is the index of every decision (one line each, with
the file that holds its full text) followed by the newest decisions in full. Older
full texts live, unchanged, in `docs/decisions/D-<n>00-D-<n>99.md`.

- **Find a decision:** look its id up in the index below, then open that file
  (`grep -n "^## D-123 " docs/00-decisions.md docs/decisions/*.md`).
- **Add a decision:** append it, in full, to the **end of this file** as before
  (`## D-NNN — Title`). Do not edit the index or the archive files by hand.
- **Archive:** when more than about fifteen decisions are in full below, run
  `node scripts/decisions.mjs --archive` (moves all but the newest eight into
  their range files and rewrites the index); `--check` proves every decision is
  reachable and runs in CI.

---

<!-- decision-index:start -->

### [`docs/decisions/D-001-D-099.md`](decisions/D-001-D-099.md)

- D-001 — Deliver in vertical slices, not one complete launch
- D-002 — Phase 1 = data core + prediction core
- D-003 — English only at launch, RTL-safe from day one
- D-004 — Portability outranks convenience in infrastructure
- D-005 — GitHub as the single source of truth
- D-006 — Monorepo with shared types
- D-007 — Next.js for the web application
- D-008 — NestJS (Fastify adapter) for the backend
- D-009 — Python + FastAPI for the model service
- D-010 — SSE for scores, WebSocket for chat
- D-011 — Modular monolith for Phase 1
- D-012 — VPS + Docker Compose, Cloudflare in front
- D-013 — Data sourcing: three-way free bake-off, then buy
- D-014 — Data sourcing policy by criticality
- D-015 — xG and advanced statistics deferred to Phase 2
- D-016 — Free historical data for model training
- D-017 — Pin TypeScript to 5.9 for now
- D-018 — Prettier does not format Markdown
- D-019 — SWC transforms the API's tests, not esbuild
- D-020 — ESLint pinned to 9 while the Next lint stack catches up
- D-021 — Logical-property enforcement is a lint error in two tools
- D-022 — node-pg-migrate for schema migrations, no ORM
- D-023 — The repository is public
- D-024 — Enumerations are CHECK constraints, not Postgres enum types
- D-025 — Data access is plain `pg` with hand-written SQL
- D-026 — Passwords, sessions and e-mail tokens: built-in scrypt, opaque tokens, HMAC at…
- D-027 — The browser talks only to the web app; the web app talks to the API
- D-028 — The training store is a Postgres schema, loaded by the model service
- D-029 — Baseline forecast: time-weighted Dixon-Coles with a Club Elo prior
- D-030 — Every model answer is a forecast version, including "unavailable"
- D-031 — Model performance counts only forecasts made before kick-off
- D-032 — Daily pg_dump to another provider, and a restore drill that has to pass
- D-033 — The read and prediction slices are built against the schema, not against live i…
- D-034 — Live updates ride on Postgres NOTIFY and server-sent events, full snapshots eve…
- D-035 — Performance Rating formula v1: difficulty from stored forecasts, snapshots only…
- D-036 — Career Points are a ledger over settlements; privileges never read them
- D-037 — The leaderboard's minimum-sample filter has a floor, and the floor is the provi…
- D-038 — Tables and leaders are computed from stored results, not ingested as numbers
- D-039 — Entity search is Postgres trigrams over the catalog plus an alias table
- D-040 — One canonical URL per page under its locale; the pseudo-locale and member pages…
- D-041 — The accessibility standard is WCAG 2.2 AA, checked by axe-core in CI
- D-042 — The PWA is an installable shell with an honest offline page, not an offline cac…
- D-043 — Two E2E modes: the web app alone for its honest states, the whole stack for the…
- D-044 — Observability is structured stdout, request ids and honest health views; no tra…
- D-045 — A live match whose data stops changing is "behind", on the server and on the cl…
- D-046 — Administration is a role-gated boundary; every high-impact write carries its au…
- D-047 — The agreed peak is 1,000 concurrent stream clients per API process, measured th…
- D-048 — One VPS, Caddy behind Cloudflare with an origin certificate, containers rolled…
- D-049 — Until a paid plan exists, ingestion runs on two free sources plus an offline re…
- D-050 — A Cloudflare quick tunnel is the free public address for testing, and its missi…
- D-051 — The stable free preview is one Koyeb container holding the web app and the API,…
- D-052 — The community consensus is weighted only by established ratings, and is not pub…
- D-053 — Moderation is built before the first member can message another, not after
- D-054 — What Phase 3 deliberately does not build: uploads, an abuse classifier, and pus…
- D-055 — The chat socket is plain `ws` on the server already running, and the `Origin` h…
- D-056 — Chat fan-out is Redis pub/sub on one channel, and a bus that cannot deliver say…
- D-057 — How you get into a group follows from its visibility, and the one-owner rule is…
- D-058 — A group conversation's membership is the group's, not a copy of it
- D-059 — The Phase 3 policy is settled as configuration, and the two texts it needs are…
- D-060 — The group board is the global board with its population narrowed, and reputatio…
- D-061 — News comes from free publisher feeds as headline and link, and every source car…
- D-062 — A match thread is a conversation with a fixture on it, not a new kind of place
- D-063 — A group's prediction comparison repeats the stored settlement and obeys the mem…
- D-064 — The preview runs on Render with a Neon database, keeping the shape D-051 chose…
- D-065 — Demonstration data is a statement the deployment makes about itself, separate f…
- D-066 — The translator's catalogue is a JSON file per locale that a fluent speaker edit…
- D-067 — A plural is a catalogue entry of CLDR forms, selected by `Intl.PluralRules`; a…
- D-068 — Public discussion goes live over the fixture stream, not the chat socket
- D-069 — Viewing data is editorial and link-only until a licence says otherwise
- D-070 — A language model runs behind one port, speaks only from the record, says it is…
- D-071 — The launch acceptance review is signed, with the real-fixture clause re-checked…
- D-072 — A second adapter behind the intelligence port: the chat-completions shape, Mist…
- D-073 — The e-mail channel is SMTP, which every service speaks and no vendor owns, and…
- D-074 — Push is Web Push signed with the deployment's own VAPID keys: no account anywhe…
- D-075 — A campaign is the inbox's own kind sent to a saved audience: the vocabulary is…
- D-076 — API-Football's Pro tier is the licensed source: the bake-off's most complete pr…
- D-077 — The catalogue is adopted from the resolver's queue, one row per external id, an…
- D-078 — The migrations write FIFA's member associations, because registration requires…
- D-079 — People and grounds are adopted from the queue like clubs: one row per external…
- D-080 — The model's bridge to the catalogue is a committed list keyed by the provider's…
- D-081 — Line-up quality and stability are read from our own match records, as positions…
- D-082 — A candidate model version runs in shadow, and is promoted only on its own pre-k…
- D-083 — The feed's own records may train the model, and reach it through our tables, no…
- D-084 — No native app for now: the installable web app is the mobile product
- D-085 — Clubs of different leagues on one scale: one fit, a club's strength its league'…
- D-086 — Line-ups and absences move the expected goals by one fitted number, in the cand…
- D-087 — Search widens to stories, groups and members on the same trigrams; only what ma…
- D-088 — A guest's first-run choices live in a cookie and reach the account at sign-up
- D-089 — The identity: FMIP, calm and data-first, one green, the device's theme, Vazirma…
- D-090 — Colour tokens on `:root`, a theme chosen by cookie and kept on the account
- D-091 — Achievements are derived and change nothing; a group poll is a member's questio…
- D-092 — Text size, contrast and motion kept like the theme; more contrast is AAA; a gue…
- D-093 — Sign-in rate limits: per address and per identifier typed, on `rate_limit`, the…
- D-094 — Deleting an account leaves an anonymous tombstone: records stay, the person goe…
- D-095 — The watchdog: one tick a minute, stated thresholds, an alert is a transition
- D-096 — System alerts go to every administrator once, through the inbox and the device,…
- D-097 — Data-quality checks: a sweep every five minutes over stored rows, findings that…
- D-098 — Match alerts: raised from the live job's own writes, one per member per event,…
- D-099 — The API takes JSON bodies only: a url-encoded body is refused before any handler

### [`docs/decisions/D-100-D-199.md`](decisions/D-100-D-199.md)

- D-100 — Team news, line-ups and a friend's prediction: opt-in, once each, and never the…
- D-100 (continued) — Editorial notifications: the founder's analysis to its match's followers, a rev…
- D-101 — The restore drill runs itself monthly, and both runs are rows the watchdog reads
- D-102 — Activity counts: what is counted, per UTC day, from rows the product already ke…
- D-103 — The rate-limit inventory: every write has a ceiling or a stated reason, and thr…
- D-104 — `GET /ask` is limited: a member per account, a guest per address, and a refusal…
- D-105 — Match alerts leave the live job: recorded in the run, written per event in one…
- D-106 — Carrying a burst: claims and outcomes set-based, and the send pool sized for th…
- D-107 — Campaign emission is one statement per audience page, like match alerts
- D-108 — A `forbidden` error code: 401 is "who are you", 403 is "not you"
- D-109 — The past-season findings are our adoption lag, not the feed's gaps; coverage is…
- D-110 — Re-asking the feed: an administrator queues it, the post-match job carries it w…
- D-111 — An Elo prior from our own records, within D-014, when Club Elo does not answer
- D-112 — The origin answers only Cloudflare's addresses: Caddy's `remote_ip` from a comm…
- D-113 — The platform-rules version is recorded at registration, and a new version is ac…
- D-114 — The scores card summarises the model's latest pre-kick-off version, the communi…
- D-115 — The member's homepage: friends' calls under their own visibility, active group…
- D-116 — Following a match: its alerts under the member's own switches, once, until thre…
- D-117 — An achievement unlock is told once, the first time it is derived, and never tak…
- D-118 — Leaders beyond goals: assists, clean sheets and cards, each a stated rule
- D-119 — The manager is the coach on the team's latest line-up; news on entity pages is…
- D-121 — The line-up term is judged by D-139's bar on held-out matches; the candidate ca…
- D-122 — The Power Index's line-up quality and stability are validated on our own record…
- D-123 — Story types: blueprint 3.2's eleven, from the publisher's own category by an ex…
- D-124 — News filters by story type, player and date, and what a filter says about the s…
- D-125 — "Breaking": an editor's mark with a window, the homepage strip, and who is told
- D-126 — Linking a person to a story: the rule, its precision on a sample, and what it n…
- D-127 — A player's related news and current availability
- D-128 — Trending counts saves beside discussion
- D-129 — News coverage per competition, stated rather than implied
- D-130 — The glossary is the translators' file per locale; translation memory is a named…
- D-131 — The automatic translation checks, and a reviewer's recorded reason to pass one
- D-132 — Who may invite to a group is the owner's choice of three, applied by the schema…
- D-133 — A group's language is a tag for markup and a filter, its favourite is one club…
- D-134 — A group's owner and moderators remove messages in the group's conversations, wi…
- D-135 — Administrators close, reopen and clear a group as moderation decisions about th…
- D-136 — A panel post links to one incident, player, prediction or statistic of its own…
- D-137 — A contributor below the threshold for a sustained period is flagged to administ…
- D-138 — The message catalogues stay on the server; a client component is handed message…
- D-139 — An input passes its backtest only by beating the current candidate on the same…
- D-140 — Several candidates run in shadow at once, each named by its version and numbere…
- D-141 — Rest and congestion as a model input, from the stored schedule: failed its back…
- D-142 — The Power Index's rest component is scored from the stored schedule, and keeps…
- D-143 — League stakes: a side whose place in the table is locked, read without zones
- D-144 — The second leg of a tie is forecast given the first leg's score, from our recor…
- D-145 — A match on neither club's usual ground is forecast without home advantage
- D-146 — The Power Index's competition context: a side's stake as a position, measured a…
- D-147 — Coach changes are read from stored line-ups by person id; a line-up naming no c…
- D-148 — Head-to-head is read only as what past meetings leave after current strength, a…
- D-149 — Home advantage by team is a penalised deviation fitted with the strengths, and…
- D-150 — No next candidate: none of Phase 11's inputs passed its bar
- D-152 — Rating thresholds are versioned rows set from the console
- D-153 — Featured matches on the homepage: an editor's placement with a window and a not…
- D-154 — The competitions' order is set from the console, the same audited write as the…
- D-155 — A ready language can be held back by an administrator; a hold only takes a lang…
- D-156 — The off-machine uptime check is a scheduled GitHub Actions workflow; its failur…
- D-157 — Point-in-time recovery: WAL archived by Postgres itself through the existing en…
- D-158 — A member can download a copy of their own data
- D-159 — Predicted line-ups: none of our own making; the module says `not_supplied`
- D-160 — Women's and youth football: none added now, and no filter shown for what the ca…
- D-161 — The feed's values are not overridden by hand; review and re-asking are the corr…
- D-162 — Club Elo is retired: no new model version reads it, and asking stops once none…
- D-163 — High-rating privileges are contributor access, exclusive groups and the badge;…
- D-164 — Rating thresholds become versioned rows set from the console; the formula chang…
- D-165 — Story types are never labelled by a machine
- D-166 — Transfers and injuries come from typed stories, with opt-in alerts; the feed's…
- D-167 — Trending does not count views or shares
- D-168 — Groups: no automatic entry criteria and no administrator role
- D-169 — The sustained period is 30 consecutive days below the contributor threshold
- D-170 — Travel: a cross-border proxy is measured; placing grounds from an open dataset…
- D-171 — League zones: a committed list per competition and season, from the published r…
- D-172 — Territory settings: viewing coverage and language holds; nothing is proposed fr…
- D-173 — Coaching spells are not read from the feed's coaches endpoint
- D-174 — The share of a season an input covers is stated, not a gate: D-139 stands
- D-175 — Persian joins as a product language, its words written by the agent and reviewe…
- D-176 — Entity images: crests, logos and player photos from API-Football, cached on our…
- D-177 — News photos: only from sources whose licence covers them, only the agency's own…
- D-178 — A source's stories can be shown only to readers of its language, set per source…
- D-179 — A national team is told from a club by the scope of the competition it was seen…
- D-180 — A group-stage match's group is the provider group both its teams are in, read f…
- D-181 — A default broadcaster per competition and territory is a signed editorial fact;…
- D-183 — The daily request budget is tiered: bulk and standard work stop early so live s…
- D-184 — Match highlights from Highlightly: verified clips only, a link to the original,…
- D-185 — English news from GNews' free plan while the site is non-commercial, filed unde…
- D-186 — A collaborator proposes a model change as a candidate file with its comparison…
- D-187 — RPS is computed when read, and accuracy over time is published with its sample…
- D-188 — Highlightly's teams are suggested by matching kick-offs and written only when c…
- D-189 — A freshness time says its day; the match header says when the match was last ch…
- D-190 — Candidate 0.6.0: tuned constants for the Persian Gulf Pro League, in shadow bes…
- D-191 — dixon-coles-elo@0.6.0 replaces 0.1.0 on the site, as a recorded exception to D-…
- D-192 — A row is written only when it changes and locked only when it will be; fewer fu…
- D-193 — A score reads in the page's direction, and a provider label we cannot name is l…
- D-195 — A forecast is refreshed, at most once a day, when results its fit did not read…
- D-196 — An incident's detail is ours: what a VAR review decided, or nothing
- D-197 — API-Football Ultra: 20 more competitions, two more past seasons, a larger budget
- D-198 — The Hybrid design system: one green, editorial and data modes, five families, a…
- D-199 — The Hybrid shell: one header nav, a live strip on every page, a phone tab bar

### [`docs/decisions/D-200-D-299.md`](decisions/D-200-D-299.md)

- D-200 — The Hybrid homepage: a lead story or the day's biggest match, three forecasts a…
- D-201 — The Hybrid editorial pages: Predictions by day with a pick in each row, the sto…
- D-202 — The Hybrid match centre: a score band on the stage, tabs that need no script, a…
- D-203 — The competition page in data mode: a brand band, tabs that open on an Overview,…
- D-204 — The player and club pages in data mode: a brand band because no club colour exi…
- D-205 — Lite mode for slow connections: a browser's choice, on by itself when the brows…
- D-206 — The Hybrid data atoms: one bar per product, a stamp that ages, badges that neve…
- D-207 — The English site for readers abroad: its own competition order, UK time, Englis…
- D-208 — Highlightly through its Football API product
- D-209 — Live state, accuracy samples, a cup's main competition and what a page may deri…
- D-210 — English names and reader-facing copy on the English site
- D-211 — News filed by what a headline names, one report shown once, and no item that is…
- D-212 — A starter's place in the shape is stored, so every formation can be drawn on th…
- D-213 — Full player names from the provider's player profile
- D-214 — A group table belongs to its stage, counts its teams' group-less matches, and a…
- D-215 — Association football only from GNews, a national team only as a team, and Engli…
- D-217 — The news links D-215 left open: a shirt number, an away host, a match only by i…
- D-218 — A club's colour from the licensed feed's shirt colours, derived into our own te…
- D-219 — The setup check reads the watchdog's backup verdict, and a failing backup fails…
- D-220 — Player bios and squad listings from the provider answers we already pay for, fi…
- D-221 — Push is offered at the moment of a follow, once per click, after the browser sa…
- D-222 — The channel also posts yesterday's results and the week's accuracy, from stored…
- D-223 — A player's season in every competition and his career, as the provider counts t…
- D-224 — Per-player expected goals from Highlightly's box score, as a source of its own
- D-225 — A competitions bar under the header, and an All competitions page grouped by re…
- D-226 — A Highlights page of every feed clip, by the match page's territory rule, and o…
- D-227 — A source's player is mapped by our line-up when the match, the side, the shirt…
- D-228 — A team's season statistics as the provider counts them, beside our own table, w…
- D-229 — Grounds, clubs and the referee from the plan we pay for; the referee is a name,…
- D-230 — Coaches have their own id space; a team's coach and a coach's career come from…
- D-231 — Transfers from the licensed feed, by club and by player, as records of the prov…
- D-232 — The competition's player tables are counted from our incidents; the provider's…
- D-233 — The model learns fourteen more leagues, from football-data.co.uk's extra files…
- D-234 — League zones for a league the model does not hold: keyed by country, and only w…
- D-240 — Heavy crawlers are throttled by robots.txt, not refused
- D-241 — Postgres sized for the VPS: 512 MB of buffers, SSD costs, no JIT
- D-242 — Crests, logos and photos are served at their drawn size as WebP, made by sharp
- D-243 — An English page names no Persian web font; no font is preloaded
- D-244 — Guests' pages are kept at the edge for 30 seconds, told by the origin
- D-245 — A stopping API closes the ingest runs it leaves open
- D-246 — A page's CSS is inlined into its HTML
- D-247 — A slow connection found after load makes the next page lite, not this one
- D-248 — A provider request is given 30 seconds
- D-249 — A run's outcome is retried while the database is away
- D-250 — A per-minute refusal is asked again; two played matches are not a duplicate
- D-251 — A data audit of the stored feed, and what it changed
- D-252 — Overlapping settlement runs serialise on the fixture
- D-253 — A shoot-out is shown as a shoot-out, found from the score it adds up to
- D-254 — The match centre's words: who came on, who did not play, one heading
- D-255 — Below 1280px the header's links take a row of their own
- D-256 — Maintainer's answers to the UI/UX review of 2026-10-23
- D-257 — The Render preview is retired
- D-258 — The watchdog's live feed is measured as the pages measure it
- D-259 — Backups live within B2's free 10 GB until the remote is paid for
- D-260 — With no territory chosen, the Highlights page lists every clip and says which m…
- D-261 — Official YouTube channels as a second highlights source (proposed)
- D-262 — The product is named Stadiomind
- D-263 — The Stadiomind visual system replaces the Hybrid palette and display faces
- D-264 — The redesign ships foundation first, then page by page, within a 5 KB allowance
- D-265 — The model's biggest miss of a day: which day, which competitions, which matches
- D-266 — The visual baseline is Linux renders of the no-API pages, with both clocks fixed
- D-267 — The navigation follows the theme, keeps a More, and gives phones five tabs
- D-268 — Matches and predictions are one page: rows with the model's percentages and a P…
- D-269 — The Predictions page goes: its address redirects to the matches page, the found…
- D-270 — The home page opens on the big match, and keeps the blueprint's other sections…
- D-271 — The Stadiomind player page: the club only in the photo's ring, facts with their…
- D-272 — The Stadiomind match centre: the model's card first, two columns, one pitch tha…
- D-273 — The desktop header is one row at every width; the search field gives way first
- D-274 — The Stadiomind competition page: the canvas's six tabs, the full table on the O…
- D-275 — The club page's top scorer is counted from our recorded goals, per competition
- D-276 — The club page follows the Club board, keeps its five tabs, and reads results fr…
- D-277 — The chosen row stands on a solid selected ground, not a saffron wash
- D-278 — The competition page's model record is the season's: only the months the season…
- D-279 — Fallback faces by weight and width, the last boundary's styles on demand, the m…
- D-280 — Logos on a white tile, crests with a halo on Night
- D-281 — One way to each section: Predictions is the prediction league, Highlights joins…
- D-282 — Country flags are entity media, noted from the fixture lists
- D-283 — The All competitions page: a chooser of country tiles, kept in the address
- D-284 — The news front page: a lead, cards and a list in the section's own order; a sto…
- D-285 — Highlights as match posters drawn from our own crests and logos, never a video…
- D-286 — The About page explains the site with a drawn flow and a map of its sections, i…
- D-287 — Player photos inside the line-up discs; the number circle stays for a missing p…
- D-288 — Crests, logos and photos on the remaining pages, and where a phone leaves them…
- D-289 — A player rating of 0 is "not rated": it is not stored, and one stored before is…
- D-290 — A publisher feed's item about another sport is left out when it is filed to non…
- D-291 — The model page follows the theme: a band, tiles, the design system's table and…
- D-292 — The matchday rail: one bar under the header, the leagues by what they are doing…
- D-293 — Line-ups asked from 75 minutes before kick-off, the missing ones first; absence…
- D-294 — A line-up filed under the other team is put back by our own records, never by t…
- D-295 — A player's club is the newest record of a club, never a national team; the nati…
- D-296 — Club squads owed since the listing began, and every "updated" time says what it…
- D-297 — The matchday rail asks the server to draw it again while a match is played
- D-298 — The competition page's coming matches are a round, with a picker for every roun…
- D-299 — Moments that matter: today's matches for the top bar, picked by the pitch and t…

### [`docs/decisions/D-300-D-399.md`](decisions/D-300-D-399.md)

- D-300 — The moments rail: today's matches worth a look, under the header, with a hover…
- D-301 — The header's Competitions opens a menu of every competition, grouped by region
- D-302 — The big one stays on the moments rail while it is played
- D-303 — Model factors: a programme judged on a lab store, decided by shadow, reported i…
- D-304 — A competition can be kept out of the training store: on the site and in the lab…
- D-305 — Team statistics and line-ups in the training store: two tables beside `training…
- D-306 — Past seasons' absences: a training-only history, fetched by an operator's comma…
- D-307 — Rest with what comes next: a European or domestic cup match in the next four da…
- D-308 — The draw recalibrated by the gap between the sides: a second kind of input, fit…
- D-309 — The cross-league fit's candidate options: an Elo prior, a home advantage per co…
- D-310 — Coach quality: a coach's sides against a simple strength baseline across his sp…
- D-311 — Late-season stakes: in the last eight rounds, each side chasing a prize, in dan…
- D-312 — Expected-goals form as a model input: what a side's recent results owe to its f…
- D-313 — The regulars index: the share of a side's recent minutes missing from its XI, r…
- D-314 — League zones back to 2020/21: the earlier seasons the late-season stakes are fi…
- D-315 — A zone kind for the AFC Champions League before the Elite: IR1 2020/21 and 2022…
- D-316 — A team the provider's group tables do not name takes the group all its opponent…
- D-317 — A finished match is shown with its score after extra time, the ninety minutes a…
- D-318 — A shoot-out with a kick missing from the feed is read from the score after play
- D-319 — A league split into conferences: each club's conference from the provider's tab…
- D-320 — A group stage a later one has replaced follows the current one, closed
- D-321 — Football only on the news pages: other sports' "Premier Leagues", general sport…
- D-322 — A shoot-out's kicks are marked on the incident and never counted as goals
- D-323 — MLS ranks clubs level on points by wins first: a league's own ranking in its se…
- D-324 — IRNA and Khabar Varzeshi are read from their football feeds
- D-325 — A league's table counts its own rounds; the play-offs filed in it are matches o…
- D-326 — A data auditor: invariants run read-only on production, and a Claude Code subag…
- D-327 — Extra time and a shoot-out are stored only for a match that reached them
- D-328 — The agent team: twenty-seven roles in twelve agents, one writer of code, gates…
- D-329 — Phase 14's verdicts: no new factor passed; the tuned half-lives failed the hold…
- D-330 — The agent team's second wave: model scientist, architect, designer, security, a…
- D-331 — The teammate decides like the maintainer, on a shared decision desk
- D-332 — Security headers on every response, in stages
- D-333 — A player the feed lists on both sides is marked as unclear, never moved
- D-334 — Expected-goals form gets one forward test on the main leagues, written before a…
- D-335 — Coach quality failed: Phase 14's last verdict
- D-336 — A version that only adds divisions is promoted on "no worse, and better than ch…
- D-337 — Persian pages show times in Tehran time
- D-338 — On a phone's match page the moments rail folds to one line
- D-339 — The agent team's third wave: product and strategy, content and community, busin…
- D-340 — The agents console: `agents.traveltohormuz.ir`, its own login, fed from the mai…
- D-341 — The agents console also under `traveltohormuz.ir/agents`, until its host has DNS
- D-342 — A line-up slot labelled "Trialist", "Unknown" or "TBA" is never a person
- D-343 — A scheduled match long past its kick-off is `awaiting_update`, derived at read…
- D-344 — The match centre's first-load budget goes from 191 to 192 kB
- D-345 — Retention periods and a daily purge
- D-346 — GNews and the publishers it brings are kind `aggregator` and `aggregated`, not…
- D-347 — A finished match whose recorded goals disagree with its result shows the score…
- D-348 — The Persian site shows Persian news only
- D-349 — The agent team's marketing wing: marketing manager, search, social drafts, grow…
- D-350 — Chat with every agent in the console, answered by the maintainer's computer wit…
- D-351 — Share cards: a dark match poster, a "called it" stamp behind a public link the…
- D-352 — The agents console is Persian only, and each agent page draws how the agent wor…
- D-353 — The Activity page keeps anonymous daily sign-ins and active members before the…
- D-354 — Teammate requests in the agents console: kept by the maintainer, answered by Cl…
- D-355 — The agents console shows the forecast model: what it reads, how accurate it is…
- D-356 — The browser gets the contracts as ES modules, and the match centre's budget fal…
- D-357 — Pictures on the teammate requests: re-encoded without metadata, stored privatel…
- D-358 — From guest to first pick, part one: a safe return address, one gate card, Creat…
- D-359 — One pick control with three outcomes and four states, a guest link contract, an…
- D-360 — The pick card under the model's card on the match page, and a fixed phone bar u…
- D-361 — A pick made before the e-mail address is confirmed is saved as pending, and is…
- D-362 — A way to the pick from the team page and the news story: one outlined link to t…
- D-363 — The match page's tabs stick, and a compact score bar shows once the band has sc…
- D-364 — On a phone the match page opens with one tools row, a short band and one freshn…
- D-365 — The match page says the model's forecast once; the other predictions are one ro…
- D-366 — Before kick-off the in-play modules are one card, "After kick-off you'll see",…
- D-367 — A compact table for the competition context, "No forecast" said once with a sto…
- D-368 — One bar for the model's three probabilities: steps by rank, a fixed order, a la…
- D-369 — What happened is an outline and a tick; saffron leaves the model's bar
- D-370 — The accuracy page opens with two plain facts and their warning, draws the weekl…
- D-371 — The console's model page shows every version, the lab's whole ledger, and no fi…
- D-372 — On a phone the moments rail is one line on every page but home, and no rail at…
- D-373 — Home: the main match before "Live now", and the first run's offer a 48px strip…
- D-374 — The matches list on a phone: a 72px row with D-368's bar beside the names, "Not…
- D-375 — The player's first screen on a phone: a 64px identity row, the facts on one lin…
- D-376 — The header sticks, by CSS alone, everywhere but the match page; `--site-header-…
- D-377 — The standings tables: every column reachable on a phone behind a fixed "# + Tea…
- D-378 — The competition's Matches tab one round at a time in D-374's row; a cup without…
- D-379 — The team page opens on the club's domestic league, set once by the API's order;…
- D-380 — The main football-data leagues reload daily; a version being judged gives count…
- D-381 — The Champions League's league-phase zones are data: one entry in the committed…
- D-382 — A match in play is asked for its whole detail every three minutes by the live j…
- D-383 — An empty prediction product, an empty home block or the season's coverage is on…
- D-384 — The season's coverage is said once: one line "All 7 available this season", the…
- D-385 — The matches list's freshness: short group stamps, said once what they mean, and…
- D-386 — The Live view with nothing in play shows the day's next kick-off; "Not supplied…
- D-387 — A team's follower count is printed from one
- D-388 — The leaderboard opens with "How a rating is earned", true for each viewer, and…
- D-389 — The header's and the phone Menu's entry for the prediction league says "Leaderb…
- D-390 — A new member's profile: "Your first steps" for the member, one-line rows for wh…
- D-391 — The calendar and its reminders move into the agents console; a reminder is a We…
- D-392 — The rules get numbered sections from their own lead-ins; About says where the d…
- D-393 — The founder's writing desk draws its form only for the founder role, asked of t…
- D-394 — The Watch page is drawn with the matches page's day strip, blocks and rows; the…
- D-395 — Names, status words and menu entries are whole words: wrap between words, narro…
- D-396 — A match decided on penalties says who won; a penalty in play is "Goal (penalty)…
- D-397 — A finished match's key events are drawn on the server: two named lanes, substit…
- D-398 — Match statistics in four fixed groups; the larger figure of a row is marked, ne…
- D-399 — The pitch marks what happened to each player, writes his surname whole, and rat…

### [`docs/decisions/D-400-D-499.md`](decisions/D-400-D-499.md)

- D-400 — One statement about expected goals per page; the player tables keep their names…
- D-401 — A search result for a team names its league or its ground from our records; kin…
- D-402 — The compare page folds its 49 scope links into one native details by season, an…
- D-403 — A news headline is set in the interface face: the serif keeps the founder's voi…
- D-404 — The news front page: an empty Trending or Debate is one 48px line; the story-pa…
- D-405 — The home page's matches are the matches page's row; Highlights asks the territo…
- D-406 — The coach page: "Coaching now" carries the record's age after seven days, and t…
- D-407 — HSTS raised to six months after a clean week
- D-408 — The public accuracy answer carries the calibration, each published version on i…
- D-409 — In play the match centre's moving modules are drawn on the server and refreshed…
- D-410 — dixon-coles-elo@0.7.0 replaces 0.6.0 on the site, on D-336's two verdicts
- D-411 — The latest list mixes its sources in the API: three in a row at most, no source…
- D-412 — Withdrawn: the Persian site's other-language headlines with a language label
- D-413 — Headlines that invite readers to watch a match live are not listed
- D-414 — A finished match whose stored scores contradict each other shows no score, its…
- D-415 — Where sign-ups start is counted without a cookie, as a monthly aggregate with n…
- D-416 — The standings check leaves out a feed table that is the sum of a season's group…
- D-417 — The post-match run asks more just-finished matches, oldest first and fairly, an…
- D-418 — Line-up coverage is measured by when line-ups arrive: late as a rule is `delaye…
- D-419 — The brand card (B10 "Typographic wall") on every page with no card of its own,…
- D-420 — The club's share card is T1 "Club band": name, crest, main competition and stan…
- D-421 — The brand line: a guest's strap under "Today", the About lead and the first sen…
- D-422 — The live modules are a public GET that Cloudflare keeps for two seconds, not a…
- D-423 — The data providers' comparison travels in the console snapshot, checked twice,…
- D-424 — A teammate request's filer is the existing `created_by`: shown on every card an…
- D-425 — A new teammate request is announced by browser notification to the other consol…
- D-426 — The latest list's mix reaches 150 stories and keeps within the cursor's 160; an…
- D-427 — Posts to X and Instagram: a `social-publishing` module, one `social_post` row p…
- D-428 — The pre-launch checklist in the agents console: two fixed lists in sections, ea…
- D-429 — Football only, from every signal a stored news item carries: the publisher's se…
- D-430 — A mail that is not sent is noted without its text
- D-435 — Suggestions under the search fields, from a public same-origin route
- D-440 — The watchdog reads Highlightly's own refusals apart from our ceiling
- D-441 — The business model canvas in the agents console: nine fixed blocks, bilingual c…
- D-444 — `/ask` answers a question that is wholly a known name with the search, and asks…
- D-445 — People in search are ordered, among equal matches, by the line-ups the site hol…
- D-446 — Duplicate persons are merged by a confirmed judgement into a tombstone with a r…
- D-447 — The watchdog's `data_quality` count leaves short line-ups on a live match, or u…
- D-448 — Two business model canvases in the console: Claude's and the teammate's, as two…
- D-449 — Football only also by the publisher's page section: television, showbiz, cultur…
- D-450 — Recalibrating the published model's three probabilities: a temperature and a dr…
- D-451 — A ground's city is the provider's answer about the ground, not the fixture answ…
- D-452 — A person with several provider ids has his photo place filled, never replaced;…
- D-453 — A tombstone's player and coach reads answer the survivor's whole page with `mov…
- D-454 — Short videos for the social posts: Remotion compositions rendered by a capped w…
- D-455 — Console security hardening after the review of 2026-11-19: free text on standar…
- D-456 — The agents console becomes a place to decide: six improvements built as drawn,…
- D-457 — The agent team is held by mechanisms, not prose: an agent-aware guard, one door…
- D-458 — After the move to a new Claude account: the decision desk lives in the console…
- D-459 — Phase 15 shrinks to security and finishing; a short launch phase invites 20 to…
- D-460 — Site e-mail: a refused send states its cause, the delivery conditions get hyste…
- D-461 — The community rules in plain words are the top of `/rules`, catalogue text besi…
- D-462 — `registration_closed`: the close-sign-ups 403 keeps a code of its own, a second…
- D-463 — The verifier judges only a check the finding's own agent or the engineering ses…
- D-464 — Every decision against a member is shown to them and can be appealed once, in w…
- D-466 — Testers' feedback is an e-mail link to the site's contact mailbox, read from th…
- D-467 — A new account leaves the first run on the day's matches still to pick, with one…
- D-468 — A search's story filed to none of ours is listed only with football evidence be…
- D-469 — Betting pages are left out of the news, filed or not: a betting publisher by it…
- D-470 — Football only: cricket's other "Premier Leagues", rugby league's governing body…
- D-471 — A poll that names no ground keeps the match's ground; one that names a ground w…
- D-472 — A match's ground corrected by an editor is the match's ground until released, a…
- D-473 — A fact about a match that no feed reports is told by an editor's sourced note,…
- D-474 — Stored news is re-linked by an audited job with the linker's rule of the day; i…
- D-475 — The agents' team writes the pre-launch checklist from the server's command line…
- D-476 — Women's and youth football are not filed under men's senior teams, competitions…
- D-477 — CI refuses a high or critical advisory in the production dependencies and an un…
- D-478 — Deploys in the invitation weeks: a match guard with a reasoned override, one pr…
- D-479 — The model's card on a match decided in extra time or on penalties says it forec…
- D-480 — A match's stage can be linked by hand, owned by the administrator until release…
- D-481 — A score the record cannot prove is never printed: the conflict guard on every l…
- D-482 — A past season's table findings are compared again daily; a club seen where we c…
- D-483 — Two ids of one club are merged by an administrator into a tombstone with a redi…
- D-484 — A club's country is set once from the domestic competitions it plays in, by an…
- D-485 — A line-up overtakes an absence report; a line-up place nobody has identified is…
- D-486 — The live tick has its own worker; the post-match backlog is held to twenty whil…
- D-487 — A person named after the coach who shared his number is renamed by an audited c…
- D-488 — Incident switches without a deploy: the chat and the match panels can be paused…
- D-489 — Lite mode turns on by itself for `3g` only when the browser also reports a low…
- D-490 — Every production container has a memory limit and rotated logs; api, web and mo…
- D-491 — An interrupted match is `suspended`, not `live`; a match held in play past the…
- D-492 — The data-quality sweep runs over recent matches every five minutes and over all…
- D-493 — Predictions and pending picks lock at kick-off or once the match has been in pl…
- D-494 — At a peak the api refuses live streams past a ceiling and the page polls; the w…
- D-496 — A `SITE_NOINDEX` switch can take the whole site out of search engines; default…
- D-497 — The competition page opens on the current round: a round the season has moved p…
- D-498 — Photos at the width they are drawn, a live dot on the compositor, the mono role…
- D-499 — A moderator answers a member's appeal once, upheld or overturned with a reason,…

### [`docs/decisions/D-500-D-599.md`](decisions/D-500-D-599.md)

- D-500 — The all-time leaderboard lists only members with a settled prediction in the la…
- D-501 — The API's database pool waits at most 5 seconds for a connection; past the wait…
- D-502 — The web server's heap is 448 MB and it waits at most 10 seconds for one API read
- D-503 — Public catalog and entity-news reads are kept briefly in the API, shared across…
- D-504 — The heavy public pages reach the web 24 at a time; the player and team caches h…
- D-505 — A page whose data did not come is never indexed; its HTTP status stays 200
- D-506 — One mailbox opens one account: a canonical address for uniqueness and lookup, a…
- D-507 — A rollout lets both containers serve for 15 s before the old one stops; the wat…
- D-508 — Background work gets its own database connections; pages are shed before stream…
- D-509 — The home's "How it is doing" lists its competitions by match count, most first
- D-510 — The site declares Archivo, the founder's italic and Markazi Text itself, with o…
- D-511 — Feed highlights are refused by their title, and a daily link check withdraws a…
- D-512 — A moderator's decision may remove one named item; an overturned appeal puts it…
- D-513 — The launch runbook gains section 14 (a failed public launch), and the live comp…
- D-514 — On the match page the moments rail folds to its one line from 1024px too
- D-515 — Sign-ups are also held to a daily ceiling per address and per IPv6 /48: 40 a da…
- D-516 — Performance Rating version 2: a pick on a match the model never forecast adds n…
- D-521 — Automatic social publishing: what is already built and off, and the person's st…

### In full below, newest last

- D-517 — The production data jobs run on the server, not from the maintainer's PC
- D-522 — What the social desk generates: two switches, kinds per network and matches, ap…
- D-524 — Every language-model call the server makes is recorded, and the usage tab shows…
- D-523 — A post Buffer left unanswered is settled from Buffer by the job
- D-525 — The weekly model check: a complete week, at least fifty matches, the page's own…
- D-526 — News lists: volleyball's federation, table football and rugby's forwards name a…
- D-528 — An early forecast written before its league was mapped is asked once more
- D-530 — The project map and the decision log become indexes with their detail in per-ar…
- D-531 — A match turned round by an administrator: sides swapped in place, its forecasts set…
- D-532 — An administrator's corrections: a team's name and code, a season's label, a mat…
- D-533 — A line-up place corrected by an editor: a provider id overridden per match or…
- D-534 — While the provider refuses every request, what it owes says delayed at once
- D-535 — While the provider reports a day too small for the live job, no bulk work is sent
- D-536 — An administrator may mark a finished match awarded, over the result it holds
- D-537 — A match a goal or a coming-on proves counts on the player page, as "at least"
- D-540 — The console's social page is a publishing desk, and the posts tell the match: «میز انتشار» and «قصه‌ی بازی»
- D-541 — A colour for the social cards alone, where a club's official one is not confirmed
- D-542 — Two decision desks on the console, one a person, sorted by what the decision is about
- D-550 — An agent starts with its own queue, the finder closes, and each subject has one owner

<!-- decision-index:end -->

---
## D-517 — The production data jobs run on the server, not from the maintainer's PC

**Status:** Accepted · 2026-12-13 (the maintainer's decision on finding arc-2026-11-27-01; T-2123)

**Context.** Some writes to production data ran only from the maintainer's PC, inside the Claude desktop scheduled task `fmip-server-followup` (one Claude account, Bypass mode, the PC on and the app open): the adoption of API-Football people and grounds once the detail backlog is done (D-079), and the Monday training reload with the training aliases' check. With the PC off, or the account lost (as on 2026-11-27), they stop and nothing says so.

**Options considered.**
1. *Leave them on the PC* — no work, but the risk the finding names stays: one machine and one account carry jobs the site's data depends on, with no watchdog.
2. *BullMQ repeatable jobs in the API* — the API's scheduler is where ingestion runs, but these commands are the catalogue tool (`packages/db/scripts/catalog.mjs`, in the `migrate` image), not API code; moving them into the API would duplicate the adoption logic or make the API run a separate image.
3. *systemd timers on the host, as the backup and the restore drill already are* (chosen) — the same deterministic commands the PC ran, from `scripts/data-jobs/`, with a lock, the journal as the log, and one row per run in `backup_run` for the watchdog.

**Decision.** Option 3.
- `scripts/data-jobs/data-job.sh adoption` (`fmip-person-adoption.timer`, daily 05:20 UTC): adopts people, then grounds, under exactly the PC task's rule — the backlog done, someone waiting, the last API-Football person adopted three days ago or more — and otherwise records why not.
- `scripts/data-jobs/data-job.sh aliases` (`fmip-training-aliases.timer`, Mondays 06:10 UTC): `catalog.mjs --alias-training`, recording any division short of full agreement. The football-data download the PC ran before it is dropped: the model service has reloaded the main leagues daily since T-1770 (D-380).
- Both share one lock (flock, waiting up to an hour), skip while a rollout holds its lock (D-478), name an administrator in every audit row (`DATA_JOBS_BY`, else the account that added the first competition), and write `backup_run` rows of kinds `person_adoption` and `training_aliases` (migration 1765901903600). The watchdog's conditions of the same names age from the newest finished run: adoption degraded past 2 days and failing past 4, aliases degraded past 8 and failing past 15; a failed run is at least degraded at once.
- What needs a language model or judgement stays on the PC (`docs/18-handover.md` section 6.6): the Iran TV channel listings (a web search of the day's broadcast schedule and a judgement on Persian team names), the European cups' stage additions, the health read-out, the model's promotion watch, the agent team and the console.

**Consequences.** The timers are installed by hand after the merge and the deploy (the units' headers and section 6.6). Once a run of each has recorded `ok`, the adoption and the training reload steps leave the PC task `fmip-server-followup`; until the timers are installed, the watchdog's two conditions read `unknown`.

## D-522 — What the social desk generates: two switches, kinds per network and matches, apart from the kill switch

**Status:** Accepted (2026-12-14, the maintainer: two switches and "stop all", the kill switch in the page's top strip, adding beyond the six of the shortlist free).

**Context.** The maintainer asked on 2026-12-14 to stop the video and image generation from the console's social page, to choose what is still made, and to see what it costs. The kill switch (D-427) stops publishing only; the drafting and the renders went on.

**Decision.**
1. Two switches, `clips_on` and `cards_on`, either console person, a reason each, audited with the value before (rule 10). Clips off: no clip is planned and no render starts (the one in hand is still collected); a match gets its card post. Cards off: only a rendered clip's post is drafted, so a match whose clip fails or is late gets none. Both off is "stop all": nothing new is drafted. The queue already drafted stays, and the kill switch still governs publishing. The server's `SOCIAL_VIDEO` key stays the gate beneath `clips_on`: off on the server, no clip whatever the page says, and the page says so.
2. Each content kind (`forecast_pre_match`, `model_verdict`, `result`) can be left out on each network (`x`, `instagram`), as the designer's board draws it: `pairs_off` holds `kind:network`. A clip is a medium of its kind, not a kind of its own here: the matchday-preview clip follows its kind's row and the clip switch.
3. A match can be skipped though shortlisted, or added though not; the gates still apply, and the five daily slots per network still cap what is published. Adding beyond the shortlist's six is allowed.
4. One row (`social_generation`) and one table of choices (`social_generation_match`, keyed by fixture), not a day: a choice holds for the match's posts before and after it.

5. Resource use is shown from what is recorded only (rule 3): clips by outcome and their render time, CPU time and peak memory as the worker measures its own container (cgroup v2, from T-2146 on; earlier clips "not measured"), posts by medium, Buffer post-creation calls by answer, the clip files on the disk. Not measured, and said so: the card pictures drawn, the media bytes served, Buffer's channel reads. Zero by design: data-provider requests and LLM tokens.

**Consequences.** T-2144 (API, migration), T-2145 (the controls on the page), T-2146 (resource usage), T-2147 (the page redesigned on the designer's boards of 2026-12-14). No new dependency or environment variable.

## D-524 — Every language-model call the server makes is recorded, and the usage tab shows its tokens

**Status:** Accepted (2026-12-15, the maintainer: every server call, an estimated cost at the list price, labelled).

**Context.** The maintainer asked for the AI tokens used in making the posts on the usage tab. Today no step of the posts uses a language model (cards and clips are drawn by code, the text is templated); the site's other features (ask, summaries, briefings, moderation help) call Mistral, and the clips' director (T-1939) will.

**Decision.** `llm_call` holds one row per call: purpose, provider, model, outcome, the provider's token counts, duration, and no text. `IntelligenceService.complete` is the one writer. The console's usage tab shows the posts' tokens apart from the site's, by purpose and model, and an estimate in USD at the model's public list price, labelled "estimated, if it were paid" (the plan in use may be free). The Claude sessions on the maintainer's computer are said to be outside the server's sight, with no number.

**Consequences.** T-2150; T-1939 records its calls as `social_script`. Prices are kept in `LLM_LIST_PRICES` with their source and date and must be read again when the model changes.


## D-523 — A post Buffer left unanswered is settled from Buffer by the job

**Status:** Accepted (2026-12-15, the maintainer: "no hand work"; the ids and addresses brought in automatically).

**Context.** D-427 left an `unknown` post (no answer, a timeout) for a person to settle from Buffer's page. On 2026-12-14 both 19:00 clip posts went `unknown` (Buffer still fetching the clip at our 15-second limit, T-2148) though they were published.

**Decision.** The job looks each `unknown` post of the last 48 hours up in Buffer (`posts` on the network's channel since the claim, ours by its text without links) every 5 minutes for two hours, then hourly, and records `published` with Buffer's id, address and time when Buffer lists it as sent, or `refused` when Buffer lists it as an error; queued waits. Audited as `automation` with the previous value. A post published normally gets its address the same way. The address and the lookup clock live in `social_post_lookup`, beside the post, so D-427's rule that a published row never changes stands. The console's manual form stays, folded, as the fallback once the 48 hours pass with nothing found. At most four lookups a tick, well inside Buffer's 150 calls a quarter-hour.

**Consequences.** T-2149. No new dependency or environment variable.

## D-525 — The weekly model check: a complete week, at least fifty matches, the page's own figures

**Status:** Accepted (2026-12-16, the maintainer, on the designer's boards).

**Context.** D-454 point 11 named a third clip format, the model's week, with no clip below ten matches. T-1937 builds it.

**Decision.** The clip draws a week only once the public accuracy page calls it complete (every match scored or past the evaluation window), so its figures never change after it is made; the newest such week of the last three not yet drawn, at least 50 matches (raised from 10 by the maintainer: a holiday week's handful says little). The figures are `GET /model/accuracy?period=week`'s, read, never computed again: matches, the most likely outcome's hits as the page's share of them, the Brier score, the published versions that scored that week. The uniform guess -- one in three right, a Brier score of 2/3 -- is drawn beside them as the reference. Only the statistical model (rule 6). A week's post has no match: it is of the ISO week (`subject = week`), valid three days, approved like any clip.

**Consequences.** T-1937. The clip comes about ten days after its week ends. The match clips' saffron cut bends down the centre below the marks so it never crosses a long name (the same PR; templates raised).

---

## D-526 — News lists: volleyball's federation, table football and rugby's forwards name another sport

**Status:** Accepted (2026-12-16, engineering session, under D-429's rule that the word lists follow what production lists).

**Context.** Re-checking the open news findings on 2026-12-16, /en/news still listed a volleyball story that names only "FIVB" and is filed to a football club of the same name, a rugby league signing that says only "back-row forward", and three stories about a table football champion. None of the existing markers named them.

**Decision.** Three markers join `OTHER_CODE_RULES`, everywhere (not `unfiledOnly`), since association football writing does not use them: `FIVB` in capitals; `table football` with the game's own nouns, and `foosball`; `back-row`, `second-row` and `front-row forward`. "table football" alone is not a marker ("top-of-the-table football"). Applied on read, as D-290; the GNews job also refuses such an item at write, as for every marker without `unfiledOnly`.

**Consequences.** T-2155. A lifestyle story that only mentions "football legends" (an Essex pub, cnt-2026-11-30-01) is still not caught: no word marks it, and a named-list entry (D-413) for a one-off was not judged worth a rule.

## D-528 — An early forecast written before its league was mapped is asked once more

**Status:** Accepted (2026-12-16, engineering session, from finding `ops-2026-12-06-01`; extends D-191's one exception).

**Context.** D-191 retries no `none@0.0.0` version except `cross_competition`, so an outage is not retried every tick. A match created on 2026-10-11, before Super League Greece had a football-data division, kept its early version `competition_not_mapped` after the mapping and had no model forecast until its line-ups came, about 25 minutes before kick-off; the watchdog's `forecast_gap` was degraded for two days.

**Decision.** A newest published version `competition_not_mapped` is due once more, as the same kind and replacing `none@0.0.0`, when the fixture's competition now has a division and the model service answers. With a division the forecast service never writes that reason, so the retry happens once. Old rows stay (rule 5).

**Consequences.** T-2165. No schema change; the trigger's candidates query reads `competition.football_data_division`.

## D-530 — The project map and the decision log become indexes with their detail in per-area and per-range files

**Status:** Accepted · 2026-12-16 (the architect's finding arc-2026-11-27-05; the coordinating session's task) · **Task:** T-2173

**Context.** CLAUDE.md tells every session to read `docs/03-project-map.md` before opening any source file, and to look decisions up in `docs/00-decisions.md`. By 2026-12-16 the map was 967 KB and the log 2.0 MB, growing about 1% a day: neither could be read whole, so the rule could no longer be followed and sessions grepped instead. Most of the growth was each task appending its history to its map row.

**Decision.**
1. `docs/03-project-map.md` is the map's index (a few KB): what the map is for, the table of area files under `docs/map/` with what each covers, which file a path goes in, the dependency rules and "how to find things". It is still the first thing to read.
2. The rows live in `docs/map/<area>.md`: `top-level`, `docs`, `apps`, `api` and the modules in three files by first letter (`api-modules-a-f`, `-g-n`, `-o-z`), `model`, `web`, `web-routes`, `web-components`, `web-lib`, `packages`, `contracts`, `ingestion`, `db`, `env`. They were moved verbatim. A new row is one file or folder in at most about 300 characters (what, responsibility, task and decision ids); history goes in the decision and the task row. A new environment variable goes in `docs/map/env.md` and `.env.example`.
3. `docs/00-decisions.md` is the log's index — one line per decision (id, title cut at 80 characters) grouped by the file holding its text — followed by the newest decisions in full. A new decision is appended, in full, to the end of this file, as before. Older full texts live unchanged in `docs/decisions/D-<n>00-D-<n>99.md` (`D-001-D-099.md` for the first).
4. `node scripts/decisions.mjs --archive` moves every full text but the newest eight into its range file and rewrites the index; any session runs it when about fifteen are in full. `--check` (CI's "Decision record check", with `scripts/decisions.test.mjs`) fails when a decision in an archive is missing from the index, an indexed decision has no text, one is filed in the wrong range or appears twice. The archive files are written only by the script; the append-only rule holds in them as in the log.

**Rejected.** One file per decision (530 files, and every reader and the publisher would walk a folder for each look-up). Archiving by quarter, as the finding proposed (a decision's file would not follow from its id). Shortening the existing map rows now (rewriting about a thousand rows risks losing facts that are written nowhere else; they shorten as they are touched). A generated map index (the area table changes rarely, and a generator would be one more thing to keep fresh).

**Consequences.** Readers that looked a decision up by `^## D-NNN` grep `docs/00-decisions.md docs/decisions/*.md` now: the review checks (`.claude/skills/fmip-review/review-checks.sh`), the architecture and daily-brief skills, and the console publisher (`packages/console-publisher/src/publish.ts`, the newest 25 decisions from both). The review checks accept a change under `docs/map/` as the map update. Open pull requests that edit a row of the old single-file map conflict once and move their row to its area file; ones that append a decision at the end of the log merge as before.

## D-531 — A match turned round by an administrator: sides swapped in place, its forecasts set aside, never changed

**Date:** 2026-12-20. **Task:** T-2187. **Decided by:** the teammate on the desk (d-2026-12-13-02 "swap-exclude", d-2026-12-14-03 "turn-to-provider", 2026-12-19), built by the engineering session.

**Context.** The 2026 Clausura final (fixture 5480022a, provider 1654478) is stored River Plate at home; the Liga Profesional named Rosario Central home (the better group place), and the provider has sent it that way since 2026-12-10. `IngestStore.turnRound` (T-1410) turns a match round only while nothing reads its sides; this one has four forecast versions (two published, two shadow, home 0.46 for River), 46 line-up rows and power-index rows, so every hourly `fixtures` run held it and its kick-off, state and score were never written: eight days after the final its page still said scheduled. Forecasts are immutable (rule 5), and a forecast's `p_home` belongs to the side held at home when it was computed, so after a turn the stored numbers would read against the other club.

**Decision.**
1. **`forecast_exclusion`** (additive migration `1765901943000`): one row per forecast version set aside, with the administrator and the reason; rows are never updated, deleted or truncated (`refuse_change`). The forecast row itself is untouched.
2. **A set-aside version is neither scored nor shown.** `EvaluationStore.unevaluated` never returns it, so no `evaluation` row is written and every accuracy figure leaves it out; `pendingPeriods` does not wait for it. `ForecastStore.versions`, `latestForFixtures` and `preKickoffSummaries` and the model-upset read skip it, so the match page shows the forecast as not supplied rather than numbers under the wrong club.
3. **`packages/db/scripts/fixture-turn.mjs --fixture --reason --by [--dry-run]`** turns the match in one transaction: refused when a member's prediction or a member's pick still pending before kick-off (it becomes a prediction then, rule 8; one left pending after kick-off never will), the founder's or community analysis, a match summary or a panel post reads the sides, or when a version is already evaluated (each its own decision); sets aside every available version not yet set aside (`forecast.excluded` audit row each); swaps the two participant rows' `side` in place, so their ids and every line-up, power index, statistic and incident stay with their own club; swaps the home and away numbers of every stored `fixture_score` line, so a kind the provider no longer sends is not left the other way about; writes one `fixture.sides_turned` audit row with the previous and new sides and scores (rule 10). `fixture_participant_one_per_side` is checked row by row and cannot be deferred (ingestion's `ON CONFLICT (fixture_id, side)` needs an immediate constraint), so the script drops and adds it again around the swap inside the same transaction, under a 5 s lock timeout; nothing outside the transaction sees it missing.
4. After the turn the provider's orientation and ours agree, so the next `fixtures` run writes the kick-off, state and score as usual.
5. **No new forecast version is written for the final.** The match was played on 2026-12-12; a version computed now is after kick-off, which no page shows and no evaluation scores (`computed_at < kickoff_at`). For a match turned round before its kick-off, the forecast job does not yet write a new version by itself: its due rule (`forecast-triggers`) counts the set-aside versions as already written, so a fresh `early` version is asked by hand (`POST /fixtures/:id/forecasts`) until that rule learns to skip them, a follow-up when the first such match comes. The script refuses nothing on this ground.

**Rejected.** *Deleting and re-inserting the participant rows* (as `turnRound` does): `power_index` rows are immutable and the line-ups would be lost. *Swapping `team_id` instead of `side`*: `fixture_participant_team_once` blocks it the same way, and every child row would then sit under the other club. *Making the constraint deferrable*: `ON CONFLICT` refuses a deferrable arbiter. *Re-reading the old forecast with its sides swapped*: it would show a number the model never published for that orientation. *Marking the forecast row itself*: rule 5.

**Consequences.** `EvaluationStore.counted` (the channel's results post) treats a match whose only versions are set aside as having no forecast, so the post never waits for a score that will not come. The script takes an `ACCESS EXCLUSIVE` lock on `fixture_participant` while the constraint's index is rebuilt (a dry run too): run it at a quiet hour. Any later match held as turned round can be settled the same way, by a person, with the reason; one with people's words on it stays held. Turning a match back would need its own decision (the exclusion is permanent by design).

## D-532 — An administrator's corrections: a team's name and code, a season's label, a match's status and kick-off

**Date:** 2026-12-20. **Task:** T-2188. **Decided by:** the engineering session, on the maintainer's request for audited editor verbs in `catalog.mjs`.

**Context.** Four corrections had no tool and were made by hand in SQL or by a migration: a club's English or Persian display name (migration `1765861000000` for Hertha Berlin and others), a season's label (a calendar-year league shown as "2026/27"), a match the provider keeps as scheduled after it was postponed or cancelled, or with a kick-off the competition has moved, and a team's short code, which nothing writes (`team.code`, `team_code_format`). A hand-written `UPDATE` leaves no audit row (rule 10), and for a match's status or kick-off the next poll undoes it.

**Decision.**
1. **Seven verbs in `packages/db/scripts/catalog-editor.mjs`**, reached through `catalog.mjs` like the venue and stage verbs (T-1986, T-2008): `--set-team-name --team --language en|fa --name`, `--set-season-label --season --label`, `--set-status --fixture --status`, `--set-kickoff --fixture --at`, `--release-status`, `--release-kickoff`, `--set-code --team --code`. Every row is named by its UUID (rule 1); each needs an active administrator (`--by`) and a `--reason`, takes `--dry-run` (run in a transaction that is rolled back), and writes one `audit_log` row per change with the value before and after (`team.name`, `season.label`, `fixture.status`, `fixture.kickoff`, `team.code`). An editor without the admin role is refused.
2. **A team's name** is its `entity_alias` row of kind `name` in that language (`entity_alias_one_name_per_language`, read by `localised_name`), inserted or replaced, source `admin`. A name that search already reads as another of the team's spellings (`entity_alias_unique` is on `search_key`) is refused, naming that row, rather than a row being removed silently. Stored news links are not re-checked (migration `1765861000000` did so for a longer English name); that stays a migration's job when a batch of names changes.
3. **A season's label** stays unique in its competition and may be a year ("2027") or a start and end year ("2026/27", "2026/2027", the end the next year). The ingestion finds a match's and a table's season by the label the adapter writes, always `YYYY/YY` from the start year (`IngestStore.seasonId`), and every adapter asks for a season by the label's first year (`seasonYear`). So: a new nullable column `season.provider_label` (migration `1765901945000_season-provider-label`, partial unique index per competition) keeps the providers' label at the first rename and is cleared when the label goes back to it; `seasonId` matches `label` or `provider_label`, our own label first; the backfill's season filter accepts either. The rename must keep the start year, so every request the adapters build from our label still asks for the same season. A competition with a football-data.co.uk division keeps the `YYYY/YY` form, since the model's training store keys and fetches its seasons that way (`season_code`). One other reader matches a season by the providers' label: the committed league list (`packages/contracts/zones/league-zones.json`, D-323), keyed `2026/27` by division, country or `zone_key`, so `StandingsStore.listKey` reads `COALESCE(provider_label, label)` and a renamed season keeps its zones and ranking (rev-2026-12-20-05). The operators' filters (backfill, absence history, settlement) and the leaderboard's season boards (T-641) take our label, so a renamed season's settlements move to the board of its new label.
4. **A match's status and kick-off** get owner columns, `fixture.status_source` and `fixture.kickoff_source` (`provider` or `editor`, default `provider`; migration `1765901944000_fixture-state-source`, additive, checks `NOT VALID`, `lock_timeout` 5 s), the pattern of `venue_source` and `stage_source`. `IngestStore.saveFixture`, the one writer of both fields for every job (fixtures, live, detail), keeps an editor's kick-off (`CASE WHEN kickoff_source = 'editor'`), and reads an editor's status as holding the in-play state, so status, minute, the half-time mark and the scores are kept exactly as the live job's window keeps them (T-2018): a postponed match is not given a live minute or a score by a stale answer. Only the statuses that carry no score can be set by hand: `scheduled`, `postponed`, `cancelled`, `abandoned`. `live` and `suspended` carry a clock, `finished` and `awarded` a score, and while the status is the editor's the feed's scores are held, so a result set by hand would never get its `full_time` line (settlement would stay `not_final`, the evaluation would never come); those stay the feed's, and a match the feed has wrong is released or re-asked (D-110). The minute and the half-time mark are cleared. `--set-status` and `--set-kickoff` take the `fixture_write` advisory lock that `saveFixture` holds from its read of `status_source` to its commit (T-2018), so the two writes never interleave (rev-2026-12-20-06). The hold covers the state and the scores, not the live list's incidents: a match the editor postponed that the feed still lists as live can show its goals and cards until it is released. Releasing hands back the owner, not an earlier value: the value stays until the feed's next answer, and a match outside the fixtures window needs a refetch (D-110), as `--release-venue` says.
5. **A team's code** is 2 to 4 letters or digits, upper-cased, or `none` to clear it.

**Rejected.** *Matching a renamed season by its start year alone*: a competition may hold two seasons starting in one year after a change of format, and the match would be a guess. *Keeping the ingestion's status but hiding it behind an override column*: every reader of `fixture.status` would have to learn the override. *Letting editors (not only administrators) make these changes*: the request names an administrator; the venue verbs stay open to editors as before.

**Consequences.** A status set by hand stops the feed from moving the match's state and score until `--release-status`; an administrator who postpones a match that is then played must release it. Pages read the new values after their cache lifetimes. The model's training store reads `season.label`, so a relabelled season reaches it under the new label at its next load (its rows are keyed by match, not season).

## D-533 — A line-up place corrected by an editor: a provider id overridden per match or per club-season, applied by ingestion before lookup, audited

**Date:** 2026-12-20. **Task:** T-2189. **Decided by:** the architect's paper `E:/FMIP/ops/reports/architect/2026-12-20-lineup-override.md`, option C (match and club-season scopes), built by the engineering session. **Follows:** D-079, D-110, D-218, D-294, D-342, D-446, D-472, D-485, D-531; rules 1, 2, 3 and 10. **From:** aud-2026-11-02-01 (the hand repair of 2026-12-13).

**Context.** API-Football sometimes files a player in a side's line-up under another player's id: Al-Wahda's no. 68 Mohammed Ali Hussein Al-Obaidi under Al-Wasl's goalkeeper's id (19 more rows in 2025/26 after the repair), Panathinaikos' no. 39 Giannis Bokos under PAOK's Michailidis (11 more rows; no Bokos person is held), Arouca's squad listing Kiko Bondoso as no. 97; or it leaves a player out (Musa Barrow came on and scored in f5f60391 but is not in its line-up). Our mapping is right: the same id names the right person on his own club. `IngestStore.saveSideLineup` resolved each place by provider id alone, deleted every stored row the answer did not list and wrote the provider's person back; `saveIncidents` rewrites `person_id` on conflict; `savePlayerStatistics` never deletes. Line-ups are re-asked every 6 hours for 14 days after a match, and any match can be re-asked later (D-110). So the four matches repaired by a hand-written SQL transaction on 2026-12-13 are protected only by being outside the window, and that way of repairing must not be used again.

**Decision.**
1. **`lineup_override`** (migration `1765901946000_lineup-override`, a new table, `lock_timeout` 5 s): `id`, `provider`, `kind` (`person` | `drop` | `add`), and exactly one scope: **a match** (`participant_id` → `fixture_participant`, the club in that match) or **a club-season** (`team_id` + `season_id`, `kind` `person` or `drop` only); `external_id` (required for `person` and `drop`, absent for `add`); `person_id` (required for `person` and `add`); for `add` only `role`, `shirt_number`, `position` under `lineup`'s own checks; `reason` (not blank), `created_by`, `created_at`; `released_at`, `released_by`, `release_reason`, set together, once. The trigger `lineup_override_guard` refuses every other update and every delete except the cascade of a deleted match, club or season (production deletes none); truncate is refused. Partial unique indexes allow one active rule per (participant, provider, external id), per (team, season, provider, external id), and one active `add` per (participant, person). The participant id keeps a rule with its club when a match is turned round (D-531); ingestion's own turn (`IngestStore.turnRound`, T-1410) holds a match with a rule, as it holds one with a line-up. The provider id lives here beside `provider_mapping` and never reaches the API or a contract (rule 2). Two records beside it, written once and never changed (the same guard), make a release exact: `lineup_override_moved` (each row the command moved when it set the rule: `repointed` with its key and both persons, `removed` with the whole row, `inserted` with its key) and `lineup_override_applied` (each side on which ingestion placed or dropped an id by the rule).
2. **Ingestion applies the active rules before lookup, under the fixture's line-up lock.** `saveLineup`, `saveIncidents` and `savePlayerStatistics` each run in one transaction that first takes the fixture's `lineup_write` advisory lock (`pg_advisory_xact_lock(hashtext('lineup_write'), hashtext(<fixture id>))`), the lock `lineup-fix.mjs` holds while it sets or releases a rule and moves rows; the rules are read inside, after the lock, so a correction is either wholly before a write and read by it, or wholly after it (rev-2026-12-20-08; a dedicated key, not `fixture_write`, so a fixture write never waits on a line-up and neither can wait on itself). Each side a rule is applied on is recorded once in `lineup_override_applied`. For each fixture it writes, `IngestStore.lineupOverrides` loads them once (the query in the store; the decisions in `internal/lineup-override.ts`, pure, with its spec): for each side, its match rules and the club-season rules of its club in the fixture's season; a match rule wins (`fixtureOverrides`). A rule's person is read through `person_merged_into` (D-446), so a merge needs no change to `merge_person`; the person-merge "still references the loser" check leaves `lineup_override.person_id` out, and a team merge leaves a club-season rule on the old id, named by that check, to be made again on the survivor.
   - `saveSideLineup`: a ruled id is decided before the placeholder test (D-342) and `resolveRef`, so it never reaches the resolver or the review queue; `person` places that person; `drop` skips the place, with no gap and no `lineup_unidentified` row (D-485). The side's active `add` rules join `listed`, so the "feed is the whole side" delete (T-539) spares them, also on an empty answer; an add the answer lists itself is written from the answer, once. An added player's shirt is his: a feed place given it is written without it, so the shirt does not change hands on every ask. A person is placed once a side (the first place that names him). Then `alignSides` (D-294) runs as before.
   - `saveIncidents`: the rule of the incident's own side applies to `player` and `relatedPlayer`; an incident with no side takes none. An incident whose person is dropped is skipped and reported as unresolved (`person:<id>`), never written without its person (rule 3); a substitution whose player coming on is dropped likewise; another incident whose related player is dropped is written without one.
   - `savePlayerStatistics`: the rule of the stat's side (the lookups are kept per side and id); `drop` skips quietly.
   - The squad sweep (`squad-sweep.ts`, `SquadStore.squadOverrides`): the club-season rules of the club in the seasons swept (the current ones) map a listed id to its person or leave it out; two seasons ruling one id differently is no rule. Match rules never apply to squads. A listed player's photo is still noted by the mapping: the picture is the id's own player's.
3. **The administrator's command: `packages/db/scripts/lineup-fix.mjs`** (not `catalog.mjs`, already 2,708 lines), run in the migrate image. Every writing verb takes `--by` (an active administrator, as D-531 and D-532), `--reason` (source and why), `--dry-run` (the whole work under a savepoint rolled back, printing each row it would move); `--provider` defaults to `api_football`. Every verb holds the `lineup_write` lock of each match it touches, in fixture-id order, before it locks or moves a row. Every row it moves is recorded in `lineup_override_moved`. A verb that moved no row says so in those words and never prints a bare "Done". Entities by UUID only (rule 1).
   - `--correct (--fixture <uuid> | --season <uuid>) --team <uuid> --external-id <id> --to <person uuid> [--from-person <uuid>]`: in one transaction, the club's participant rows locked (every match of the club in the season for the club-season scope). The wrong person W is `--from-person` when given (rows found by person, for a match outside the window whose rows no longer sit under the mapped person), else the one the id is mapped to; when nobody is, the id's `lineup_unidentified` place on that side becomes R's line-up row. W's `lineup` row, `fixture_player_stat` rows and every `incident` of that side naming W as `person_id` or `related_person_id` move to the right person R; club-season, W's `team_squad_member` row of that club moves too (or goes, when R is listed already; audited `lineup.squad_corrected`, target `team`). W's rows on the other side are never touched. Refused, before anything moves, when R already has a line-up row or statistics on a side it would move to, is in the other side's line-up, is merged into another person, when the id is already mapped to R, or while an active rule names the id in that scope. One `lineup.person_corrected` audit row per match moved (target `fixture`, `previous` = W with every moved row, `next` = R) and one `lineup.override_set` (target `lineup_override`).
   - `--drop`, with the same two scopes (and `--from-person`): removes W's line-up row and statistics on that side, or the id's unidentified place (club-season, W's squad row of that club, audited `lineup.squad_removed`). Refused while an incident of that side names W: correct the incident's person first, since a goal is not removed with a phantom place. Audited `lineup.removed` per match and `lineup.override_set`.
   - `--add --fixture --team --person --role starter|bench [--shirt N] [--position ...]`: writes the row and the rule. Refused when the person is already on either side or the shirt is held on that side. Audited `lineup.added` and `lineup.override_set`.
   - `--add-person --name "<name>"`: a person with no provider mapping (Bokos), audited `catalog.person_added`, as `--add-venue` makes a ground (D-472 point 5). Its provider id, if the feed ever sends one, waits in the queue and is placed with `catalog.mjs --map`; until then its photo and profile are `not_supplied`.
   - `--list [--fixture <uuid> | --team <uuid>]`, read only: active and released rules, and for each ruled id the clubs and number of line-ups its mapped person appears in, so a person can tell the provider's misuse (this decision) from a wrong mapping of ours (`--map` or D-446, not a rule).
4. **Release undoes the rule, data included** (rev-2026-12-20-07). `--release --override <uuid>`, in one transaction: it first takes the `lineup_write` lock of every match in the rule's scope (the match, or every match of the club in the season), in fixture-id order, then locks the rule row `FOR NO KEY UPDATE` (so ingestion's foreign-key checks on it, `KEY SHARE`, never wait on it), then reads `lineup_override_moved` and `lineup_override_applied`, which ingestion writes only under those locks (rev-2026-12-20-09). Every row in `lineup_override_moved` is moved back exactly, newest first (a re-pointed line-up row, statistic, incident or squad row back to its person; a removed row inserted again as it was; an inserted row deleted). Then, for a `person` rule, on each side in `lineup_override_applied` the rule's person's line-up row, statistics and that side's incidents go back to W (the person the command moved them from, else the id's mapping; when the id is mapped to nobody the side is named and left to its next ask). It is refused, with nothing changed, when a row would collide with one written since (W has a line-up row or the same statistic there again, a re-pointed row names a third person now, a removed row's place is taken). A row no longer there is named and skipped. One `lineup.restored` audit row per match (the rows moved back) and one `lineup.override_released` (the rule as `previous`; counts, rows gone and unmapped sides in `next`); a second release is refused. The command says whether the match is inside the 14-day window. A wrong correction is undone by releasing it, then correcting again; the rule is never deleted.
5. **No provider request, no contract change, no visible label.** Pages read `lineup`, `incident` and `fixture_player_stat` as today.

**Rejected.** *Editors as well as administrators*: a club-season correction rewrites the scorers, statistics and squad of a season's matches in one command, and `--add-person` makes a person, closer to a merge (D-446, D-483) than to a match's ground (D-472); every other data tool (D-531, D-532) takes an administrator. *A release that moves no row* (the first draft): inside the window the next ask writes W again but never removes R's statistics, and outside it the corrected rows stay; a wrong correction could not be found again by the mapping. *An editor flag per line-up row* (`lineup.source`): the feed keeps sending the wrong id, so ingestion writes the wrong person again beside the editor's row; incidents and statistics would each need their own flag. *Only match-scoped rules*: 30 rows today are 30 commands, and every new match of those clubs this season arrives wrong; the squad row has no match. *Re-mapping the provider id* (`--map`): the id names the right person on his own club. *Overriding at read time*: every reader of line-ups, incidents and statistics would have to join it (D-472's reason). *A general person-id override across all clubs and seasons*: that is a mapping change, not a correction. *Hand-written SQL* (2026-12-13): not reproducible by ingestion, and undone by the next ask inside the window.

**Consequences.** Built as two pull requests, the migration and ingestion first (an empty table changes nothing), the command second: a command shipped before ingestion applied the rules would write a correction the next ask undoes. A club-season rule is per competition season (`season` is a competition's), so a club's cup matches take a rule of the cup's season of their own. A line-up, incidents or statistics write and a correction of the same match never interleave: whichever takes the match's `lineup_write` lock first finishes before the other reads anything (spec `lineup-override-lock.spec.ts`). Each such write is one transaction holding one connection of the jobs pool: the answer's persons are resolved before it, as `saveFixture` does, skipping the ids a rule names; the rules are read again under the lock and only an id a rule released meanwhile is resolved inside (rev-2026-12-20-10). After the deploy, the 19 Al-Wahda and 11 Panathinaikos rows and Arouca's squad row are the teammate's data decision on the desk (T-2137), each settled by one club-season command with its source.

**Addition 2026-12-20 (T-2192; the three open notes of review rev-2026-12-20, round 1, points 1, 2 and 5).** The text above stands; ingestion's reading of a rule is narrowed in three places.
1. **An own goal's scorer takes his own side's rule.** The contract files an incident under the side credited (`NormalisedIncident.side`), so an own goal's scorer is the other side's player; some feeds file it under the scorer's own side (`goals_disagree` accepts both). When a rule of either side names an own goal's player id, `saveIncidents` reads the id on each side (that side's rule, else the mapping) and asks the stored line-ups: only a reading found in the filed side's line-up and not in the other's says the feed filed it under the scorer; otherwise, the same id on both line-ups included, the other side's rule (or the mapping) names the scorer (`ownGoalRuleSide`, `IngestStore.ownGoalSide`). The incident stays under the side the feed filed it under, and the rule is recorded as applied on the scorer's side. The related player keeps the filed side's rule. An id no rule names reads the same on both sides and is unchanged. *Closed by T-2194:* `lineup-fix.mjs` reads an own goal by the same rule (`ownGoalScorerSide`, an identical copy of `ownGoalRuleSide`, since the plain script cannot import it; each names the other). The incidents a side's rule covers for a person (`incidentsOf`) are every incident filed under the side naming him as player or related player, except an own goal whose scorer is the other side's player, plus every own goal filed under the other side whose scorer is this side's, judged from the line-ups as they stand before anything moves: the side reads the id as the person named, the other side as its own active rule for the id (a match rule before a club-season one, a `drop` as nobody), else the same person, as ingestion's `ownGoalSide` reads it. `--correct` moves exactly those (each recorded in `lineup_override_moved` under the incident's own side, so `--release` moves it back by id and column), `--release` hands back exactly those on the sides ingestion applied the rule on, read before it moves any recorded row back (rev-2026-12-20-16: once the corrected line-up row is W's again, the rule's person is in no line-up and an own goal ingestion wrote with him under his own side would read as the other side's), and `--drop` is refused by exactly those. So an own goal credited to the other side but scored by the corrected place moves to R and back, and one filed under the corrected side but scored by the other side's W (the same id on both line-ups) now stays W's, as ingestion writes it.
2. **A rule meets the rows that end under its club.** A rule is a club's (its participant, or its club in a season), and the feed sometimes files a line-up answer's two lists, or its player statistics, under the wrong teams (T-1628, D-294).
   - *Line-ups.* When a fixture has any active rule, `saveLineup` writes under a savepoint; if `align_lineup_sides` then turns the line-ups (`turned`), the write is rolled back to the savepoint and made again the right way round (`lineupTurned`: the two lists of players exchanged, the formation, coach and shirt colour left with their half, a moved player no captain and with no place in the shape, as the function writes him), then aligned again. So each rule is applied, and recorded in `lineup_override_applied`, on the club its rows end under, and an editor's added player stays on his own side. A fixture with no rule is written exactly as before. An id read on the other side of such an answer, unruled there, is resolved inside the lock (an extra connection, only for these rare matches).
   - *Player statistics (rev-2026-12-20-12, -13 and -14).* The first write of a match's player statistics is as before for every fixture: written as filed, then `align_lineup_sides` arbitrates, and its last word (where the match's own minutes put a player) may still turn a line-up of players with no other history (D-294 point 1, the small clubs most of its 200 reversed matches were). A repeat is decided by our own record of that arbitration: a row whose person on its filed side has stored `minutes` in this match on that side stays; a row whose id's person on the other side has them there goes to the other side; nothing else moves (`statisticsOnStoredSides`; each side's person is that side's rule, else the mapping, `IngestStore.statisticsReadings`, `storedMinutes`). The function sees only rows already stored, so before this a repeat of a wrong-way-round answer met the first write's moved rows, failed its own test and moved nothing, keeping each player's numbers on both sides for good (statistics are never deleted), with a rule applied to the other club's player; that ends for every fixture. On a fixture with a rule, the first write is made under a savepoint; when the function moves statistics, it is rolled back and made again with each row on the side the function's arbitration gave its person, and each row of a ruled id turned with the block (such an id names different people on the two sides, so the function cannot move it). No threshold of D-294 is repeated outside the function. Numbers already stored on both sides before this change stay until a data repair: `lineup-fix.mjs --dedupe-stats` (note 4).
3. **A VAR review whose person a `drop` rule removes is kept, with no person.** A review needs no person (the contract's `player` is `null` for one the feed names nobody in, and the match centre then shows the review's kind, side and decision alone), so it is written with `person_id` null and not reported as unresolved; every other incident whose person is dropped is still skipped and named (rule 3: nothing is written as someone it is not, and no review is lost).
4. **The repair of statistics already stored on both sides (T-2193, rev-2026-12-20-13, -15).** `lineup-fix.mjs --dedupe-stats --fixture <uuid>[,<uuid>...] --by <admin e-mail> --reason "<source>" [--dry-run]`, a data repair and not a rule (no `lineup_override` row, so nothing for ingestion to apply and nothing to release): in one transaction, under each match's `lineup_write` lock in fixture-id order, the matches' participant rows held `FOR KEY SHARE`, every refusal (a match unknown or without two sides) before anything changes. For each person with `fixture_player_stat` rows on both sides, his statistics end on the side whose line-up holds him. Before T-2192 a repeat, in-play polls included, updated only the side it was filed under, so either side's number may be the final one: per metric the newer value by `updated_at` is kept (a tie keeps the line-up side's), written into the line-up side's row; a metric only the other side holds moves to the line-up side (its row re-pointed); every other row of the other side is deleted. A person in both line-ups or in neither is left as he is and named (the line-up is the only arbiter used; the minutes vote is `align_lineup_sides`'s, note 2). The run, dry or not, prints per person each value taken from the other side (`metric old -> new`) and each metric moved, and per match how many values change, metrics move and rows go. One `lineup.stats_deduplicated` audit row per match that changed (target `fixture`; `previous` = the two sides and, per person, `updated` (each line-up-side row whose value changed, as it was, with `new_value`), `moved` and `removed` (each row whole, as it was), and the persons left with why; `next` = the counts), and one `fixture_change` notification per such match (`fixture_player_stat` has no notify trigger), so open match pages re-read. `lineup_override_moved` is not used: it belongs to a rule (`override_id` is required) and a release reads it. `--by` an active administrator, as every other verb. **Undo**, from the audit row, in this order: set each `updated` row's `value` back by `id`; set each `moved` row's `participant_id` back by `id`; insert the `removed` rows again with `INSERT INTO fixture_player_stat SELECT (jsonb_populate_record(NULL::fixture_player_stat, r)).* ... ON CONFLICT DO NOTHING` (a row ingestion wrote since keeps its place). The spec runs this recipe and gets every row back. Production on 2026-12-20: 9 matches, about 226 persons, all but 2 (in one match) held by exactly one line-up.

## D-534 — While the provider refuses every request, what it owes says delayed at once

**Date:** 2026-12-23 · **Task:** T-2198 · **Status:** accepted

**Context.** API-Football refused requests from 2026-12-21 20:32 UTC (ops-2026-12-22-01), but for about 100 in the first hour of each UTC day. Matches past their kick-off kept reading "scheduled" with coverage `available` for three hours (D-343), and league tables that had missed results read `available` throughout: rules 3 and 4 broken, though the API had heard the refusal at once (`ProviderQuotaTransport`, T-1997).

**Decision.**
1. **A leaf boundary carries the fact.** `FeedStateService.refusedSince()` (`feed-state`, no imports) answers since when this process has heard the provider refuse everything, or null. `IngestionModule` connects it to `IngestRunsService.providerQuota()` at start. Null (serving, not heard yet, or no such source) leaves every page exactly as it was.
2. **A match** past its kick-off and not finished is `delayed` in the scores list, the ranked scores and the match centre's `scores`. One still `scheduled` is `awaiting_update` at once rather than after three hours, there and on the competition and team pages' lists. A finished match and a match still to come are unchanged: nothing is owed for them.
3. **A table** (overall, groups, conferences, the club page's slice, the homepage's) is `delayed` when its season has a league or group match (or one with no stage) past its kick-off and not finished in our rows, however old: a result still missing does not expire. A season with no such match keeps its state. A match centre's table before kick-off counts only matches that kicked off before that one. What was `not_supplied` stays so.
4. **Nothing stored changes.** Scores, statuses, rows and `last_updated_at` are as stored; the state is derived on each read, after the read cache (D-503), and goes when the provider serves again. The one extra query runs only while it refuses.

**Rejected.** *Every table of a current season delayed*: a league with no match since is not behind. *Shortening D-343's three hours for everyone*: a late kick-off on a working feed would read as our failure. *Writing `delayed` into `coverage_profile`*: that is what a season's feed supplies, not today's outage.

**Consequences.** When the provider answers a few requests at the start of a UTC day the refusal is cleared, and pages read as before until the next refusal, about 46 minutes on 2026-12-22. An open page keeps its words until its next snapshot or reload. A restarted process knows nothing until its first refused request, about a minute with the live job. The provider's "plan" error alone is not read as a refusal; the daily limit is.

## D-535 — While the provider reports a day too small for the live job, no bulk work is sent (T-2218)

Date: 2026-12-23. Extends D-183 (the budget's tiers). Status: accepted.

**Context.** Since 2026-12-21 20:32 UTC API-Football serves about 100 requests a day (finding ops-2026-12-22-01). Our ceiling (`API_FOOTBALL_DAILY_BUDGET`, 70,000) is ours, not the plan's, so the tiers' shares held nothing back: in the first hour of 2026-12-23 the backfills (`player_seasons`, `transfers`) spent part of the day while live and finished matches waited.

**Decision.**

1. While the allowance the provider last reported with an answer is under 1,440 a day (`SMALL_ALLOWANCE`: the live job alone asks once a minute), a `bulk` request is not sent. It is answered as our own budget's refusal, so the run says why.
2. `standard` and `critical` are as they were. The live job goes on asking, so the first answer under a restored plan lifts the hold without a restart or an environment change.
3. An allowance not reported yet holds nothing back. The hold is part of our budget (`BudgetedTransport`), so a deployment that sets no `API_FOOTBALL_DAILY_BUDGET` has none.
4. The auditor's invariant S7 reads the runs refused for the day or for the plan.

**Rejected.** *The shares taken of the reported allowance* (70 of 100 for bulk): bulk would still spend most of so small a day. *Lowering `API_FOOTBALL_DAILY_BUDGET` on the server*: a person must then raise it again when the plan returns (S120 stays the maintainer's).

**Consequences.** It does not bring results back: the free plan does not reach the current seasons ("Free plans do not have access to this season"). It keeps what is served for the work a reader sees. A plan of 1,440 or more a day is under the ordinary tiers.

## D-536 — An administrator may mark a finished match awarded, over the result it holds

**Date:** 2026-12-23 · **Task:** T-2219 · **Status:** accepted · Extends D-532 point 4

**Context.** Kocaelispor v Sivasspor (Turkish Cup, 2025-02-04) was played 0-2 and given 3-0 by a decision. The feed sent both scores and the status `finished`, so the page called the score unclear (D-414). The teammate's answer (d-2026-12-21-04): the result is awarded, and the score played is named.

**Decision.**

1. `catalog.mjs --set-status` also takes `awarded`, only on a match held `finished` with a `current` score stored: that score is the awarded one, printed by the command. Audited and held from the feed as every status set by hand (D-532). No score is typed.
2. The match page of an awarded match says "On the pitch 0–2" beside the status where the ninety minutes differ from the result.

**Rejected.** *A new column for the played score*: `full_time` holds it already, so there is nothing to migrate or backfill. *Typing the awarded score in the command*: a result by hand is what D-532 refused.

**Consequences.** `scoreConflictOf` reads finished matches only, so an awarded one is never in conflict. Like the feed's own awarded matches, it leaves the clubs' and competitions' results lists, the form and the head-to-head. After extra time or a shoot-out nothing is said of the pitch: `full_time` is then only the ninety minutes.

## D-537 — A match a goal or a coming-on proves counts on the player page, as "at least"

**Date:** 2026-12-23 · **Task:** T-2220 · **Status:** accepted

**Context.** The player page counted appearances from line-ups alone, so a match with no line-up was missing even where the player scored in it (finding qa-2026-11-09-04; 69 such matches in 60 days). The teammate's answer (d-2026-12-20-15): count it, labelled "at least".

**Decision.**

1. A match where no line-up names the player and he scored (not an own goal, not a shoot-out kick) or came on as a substitute is counted in `events_only`, apart from starts and substitute appearances. A card alone is not: the bench is booked too.
2. The appearances are then "at least N", the table's row says how many matches came from events, the record is `limited`, and the minutes of those matches are not known. Goals, assists and cards include theirs.
3. Read at request time; nothing is stored.

**Rejected.** *Counting it as a start or a substitute appearance*: the goal does not say which. *Listing it under recent matches only*: the season's total and the list would disagree.

**Consequences.** The squad and leaders' minutes (`minutesByPerson`) still count line-ups only.


## D-540 — The console's social page is a publishing desk, and the posts tell the match: «میز انتشار» and «قصه‌ی بازی»

Accepted · 2026-12-23 · T-2214, T-2215, T-2216

**Context.** The maintainer asked for the agents console to be reviewed page by page and for more attractive designs for the social page. Three directions for the page and three for the posts were drawn on real matches of 21 and 22 December 2026 and shown on the design canvas. The queue drew every post in full at once (593 KB, both captions, both forms and a full-size card each), and the approval stood below them; the cards had two lettered discs, a diagonal and a number, the same for a 0–0 and a 5–2.

**Decision.** The maintainer chose, on 2026-12-23:
1. **The page: «الف · میز انتشار».** One post at a time, in three parts: the queue, the post as the network shows it, and what was checked beside the approval. The kill switch stays on every tab (his word of 2026-12-14). Who may approve, reject, edit, settle, stop or raise a level is unchanged, and so is every server action.
2. **The posts: «۲ · قصه‌ی بازی».** On a light ground, a result draws the score as it grew, a step a goal at its minute for each side; the model's forecast and its check draw a hundred squares shared between the three outcomes. This supersedes, for the social cards and clips only, the Night-only ground of D-351 as applied by D-427 point 11 and the badges and split halves of T-2140; the site's own share cards stay as they are.
3. **What does not change.** The facts come from the post's frozen payload alone; a goal with no minute is never placed (the steps are then left out and the score stands alone); a goal is drawn for the side it counted for; the statistical model is named with its version on every card with its numbers (rule 6); no crest, logo or photo; English captions (D-521).

**Rejected.** *The page as a week's calendar* and *as a feed*: both answer "what went out", while the daily work is "may this go out". *Posts 1 and 3* (a poster and a data sheet): the first says no more than today's card, the second is too small to read in a phone's feed.

**Consequences.** Posts already published keep the picture the network holds; a post still in the queue is drawn in the new design from the day it ships. A published clip keeps its file; one still waiting for approval was drawn by the older template, so the job drafts a match's clip again in the new one (T-2143; the weekly check is made once a week and is not), which is why each format's version in `SOCIAL_VIDEO_TEMPLATE_VERSIONS` goes up with this change.

## D-541 — A colour for the social cards alone, where a club's official one is not confirmed

Accepted · 2026-12-23 · T-2222

**Context.** On the console (d-2026-12-20-18, answered 2026-12-22) the teammate gave three clubs a colour for the cards only, not as the clubs' official ones: Shams Azar `#007A53` in place of the proposed `#233342`, Sanat Naft `#fff200`, Fajr Sepasi `#f6ff00`. A club with no stored colour is drawn on a card in the page's own ink.

**Decision.** The maintainer chose, on cards of three real matches drawn before and after: Shams Azar's green only. It lives in code (`social-publishing/internal/card-colours.ts`), keyed by our team UUID, and is used only when a social post or clip freezes its clubs' colours. `team.colour` stays empty, so no page of the site shows it, and any stored colour wins: an editor's, or one read from the shirts (`refreshTeamColour`).

**Rejected.** *Writing it into `team.colour`*: that column is the club's own colour (D-218) and feeds the site. *The two yellows*: darkened until they read on the light ground (4.5 to 1), they turn olive and no longer say yellow; those clubs keep the page's ink. *A table or a console field*: one club does not earn it.

**Consequences.** Posts drafted before the deploy keep the colour they froze; a clip still queued or rendered with no post yet is planned again with the new colour. A colour later read from the shirts replaces the green without asking.

## D-542 — Two decision desks on the console, one a person, sorted by what the decision is about

Accepted · 2026-12-24 · T-2229, T-2230, T-2231

**Context.** The console had «تصمیم‌ها» for product questions and «تصمیم‌های داده» for questions on football data (T-2137), and the findings nobody had decided on were on a third page. Neither page said whose answer was awaited, and a question on the wrong one could not be moved. The maintainer asked for one page a person.

**Decision.** The maintainer's answers, topic by topic, on 2026-12-24:
1. **Two desks replace the two pages:** «منتظر تصمیم مصطفی» and «منتظر تصمیم محمد». Each holds the open questions and the findings still open, the critical ones first, the minor ones folded. «یافته‌ها» stays, for search and history.
2. **The topic says whose it is.** Mostafa: `web` (development and bugs), `feature` (new features, visual design), `server` (security, server, backup, deploy), `search` (Google). Mohammad: `matches` (matches, players, their data), `names` (Persian names, club colours), `news`, `social`, `marketing` (invitations, growth), `members`, `model`, `costs`, `legal`, `licences`. The map is `CONSOLE_DESK_OF_TOPIC`, in one place.
3. **An item's topic** is the one it was filed with; else `matches` for a question about a match, a team, a player or a competition; else the usual topic of the agent that raised it.
4. **Either person hands an open item to the other's desk,** with a note if they like. Who, when, from where and the note are kept (`console_desk_move`, insert only) and shown on the item; moving it back is another row. A security finding is not moved: only the owner may triage it (D-456).
5. **Either person may answer on either desk.** The answer carries the name of who gave it.

**Rejected.** *Two views of the old pages by a filter*: the reader would still have to know which category is theirs. *Storing the desk on the snapshot*: it is replaced at every publish, and a move would be lost. *An agent naming the person*: a topic stays true when who decides it changes.

**Consequences.** `category` stays in the snapshot for what was filed before, and no longer sorts anything. A change of who decides a topic is one line in the contract, and moves everything of it that nobody moved by hand. This supersedes the two tabs of T-2137.

## D-550 — An agent starts with its own queue, the finder closes, and each subject has one owner

**Date:** 2026-12-24 · **Task:** T-2241 · **Status:** accepted · Extends D-457

**Context.** The review of the sixteen agents (2026-12-24) read 738 findings and 290 runs. 62 findings were `fixed-unverified`, three of them with a `verify`, with a median age of 17 days; most closing lines were the engineering session's own. 21 findings were one fault, a story on the news page that is not football, filed one by one by three agents from the same thirty headlines. 208 of the code reviewer's 247 findings were `major`. The chief of staff read the two newest phase files and so missed the launch file, where 134 of the open rows are, and its "one page" ran to 10–19 KB. In 290 runs the guard refused 327 calls, mostly a path behind a shell variable.

**Decision.**

1. Every scheduled run starts with `team-charter/bin/queue.mjs <agent>`: up to five shipped fixes re-checked and closed or reopened with what was seen, before anything new is looked for. The finder closes; a merged PR is not a re-check. A run for one pull request skips it, but its second round closes the findings of the first, and code-reviewer and designer, which have no scheduled run, end each run with one re-check.
2. One finding per fault, a new example being `seen`; one owner per subject. News stories that are not football and match data: data-auditor. News sources, licences, the filter's rules and moderation: content-community. A page's layout, language, errors and speed: qa-engineer. The server, jobs and the provider's allowance: ops-release.
3. `severity` is the harm now: `major` needs a visitor harmed on some pages or a failure that can be dated or reproduced; in doubt, `minor`.
4. The chief of staff's counts come from `daily-brief/brief-inputs.mjs`, over every task file; the brief is at most 6 KB, and what waits is one line.

**Rejected.** *Closing a finding when its PR merges*: a fix that did not work would read as done, which is what `fixed-unverified` exists for. *One agent that re-checks for all*: it would learn sixteen subjects to look at each once. *A longer guard allow-list*: the refused shapes have accepted equivalents, now listed in the charter.

**Consequences.** Runs cost a few calls more until the queue of 62 is worked off. No schedule, model or guard changed. Existing findings were not rewritten.

## D-560 — Rows the feeds write get ids that rise with time; every other id stays random

Accepted · 2026-12-24 · T-2261

**Context.** An entity's or a record's id is `gen_random_uuid()` (T-010); ten internal tables count with a `bigint`. In a B-tree a random id lands on a random page, so in a large table each new row reads a page of the primary key from the disk and, once per checkpoint, writes that whole page to the write-ahead log. `fixture_player_stat` has 21.3 million rows and a primary key of 847 MB against 512 MB of shared buffers: from 2026-12-18 to 24 its inserts logged 3.3 GB of the database's 7.8 GB, 621,000 full pages for 578,000 rows. PostgreSQL 18, which we run, has `uuidv7()`: a UUID that begins with the time.

**Decision.**
1. `fixture_player_stat`, `fixture_stat`, `lineup`, `incident` and `ingest_run` take `uuidv7()` as the default of `id`. Only the default changes; no stored id is rewritten, and rule 1 of CLAUDE.md is untouched: an id is an internal UUID that means nothing.
2. Everything else keeps `gen_random_uuid()`. In particular whatever belongs to a member, a session, a link or an invitation never takes `uuidv7()`: it tells when the row was made and is easier to guess.
3. No code may read a time out of an id or order by one instead of `created_at` or `started_at`.
4. A new table that a feed fills by the thousand a day may take `uuidv7()` under this decision; its migration says so.

**Rejected.** *Dropping the surrogate id of `fixture_player_stat`*, whose real key is (participant, person, metric): it would free 847 MB, but merging two persons and undoing it name rows by that id (T-1863), and the table would be locked for the change. *Rewriting the stored ids*: hours of locks and write-ahead log for rows that are never touched again. *A `bigint`*, as ten internal tables have: it would change the type of a stored column, a rewrite of the whole table, for a gain of the same order.

**Consequences.** On a copy of the table's shape (1.5 million rows), 20,000 new rows after a checkpoint logged 13 MB against 50 MB. The gain on production is measured after the deploy (T-2261). The old part of each index stays as it is and is read only for old rows.

## D-561 — A club that is not playing gives way to its namesake, and a headline that came cut is not listed

Accepted · 2026-12-25 · T-2264 · Extends D-211, D-215 and D-429

**Context.** Two faults read on production on 2026-12-25. (a) The news linker files a story under every club whose name the headline writes, whatever that club is: 182 stories about Rangers of Glasgow were also filed under another "Rangers" whose last match we hold is of 2023, 92 of Lille's and 84 of Valencia's under a second club of that name, 63 about Andy Burnham, a politician, under Burnham FC (which is what let UK politics onto the football news), 45 about the police under "Police", 48 under «هوادار», the Persian word for a fan. (b) GNews keeps only the longest part of a title around a hyphen, so "10-man Aston Villa stun Chelsea with 2-0 win" is stored as "man Aston Villa stun Chelsea with 2": some 90 of 6,283 items in thirty days.

**Decision.**
1. A club is *idle* at an article's time when we hold no match of it within 180 days on either side (`news_club_idle`). Idleness alone refuses nothing.
2. An idle club is not linked when a club of the same written name, gender and age group is not idle, or when it is in `news_ambiguous_club`, the clubs whose name a headline usually writes as something else. The table's rows come from migrations, each club found by the provider's id.
3. Stored links the rule refuses are removed (615 of 52,035 team links, 2026-12-25), as D-211 and D-215 did: the linker's own function judges each one.
4. A search's item whose headline starts with a lower-case word that is not a name's ("van", "ex", "al"), or ends in a number that its own address continues (the other half of a score, or the noun it counts), is left out of the lists on read (`cutHeadline`). Nothing is deleted, and the lost words are never written back.
5. A publisher's shopping pages (`SHOPPING_SECTIONS`) and an advert for its own magazine are left out too.

**Rejected.** *Refusing every idle one-word club*: it would have removed some 90 right links, Saipa's, Rosenborg's and Havelse's among them, whose leagues we do not carry. *A list alone, without the namesake rule*: every new provider duplicate would need an entry. *Merging the namesakes*: they are different clubs. *Rebuilding a cut headline from its address*: letter case and punctuation would be ours, not the publisher's.

**Consequences.** A merge of two clubs leaves the loser's row in `news_ambiguous_club`, which is about its own name, and the merge says so. Havadar's own reports, a few a month, are filed to nobody until we carry its league again. A cut headline that ends in a word and not a number is not recognised. A story whose first report came cut is not listed even when another publisher's copy of it, filed as a story of its own, is.

## D-562 — A database statement has a time limit

Accepted · 2026-12-25 · T-2269 · Extends D-501 and D-508

**Context.** The database review of 2026-12-24 found no limit on how long a statement or an open transaction may last, and proposed one; the maintainer approved it on 2026-12-25. `pg_stat_statements` on production shows why: of 5,680 runs of the news linker's statement one took 1,222 s, holding one of the three jobs connections for 20 minutes, while the slowest statement of the site's own pages took 9.5 s.

**Decision.**
1. Postgres itself ends a statement past its limit: 30 s for a request (`DATABASE_STATEMENT_TIMEOUT_MS`), 10 minutes for a job or a CLI of the API (`DATABASE_JOBS_STATEMENT_TIMEOUT_MS`). The limits belong to the two pools of D-508, sent as each connection opens.
2. A transaction left open with nothing running is ended after one minute (requests) and five (jobs).
3. A request ended this way is a 503 `busy` with `Retry-After`, as one that found no connection is (D-501), but logged as an error with its stack: it is a statement to mend, not a burst.
4. The migrations, `packages/db`'s scripts, the model service and the backups connect by themselves and have no such limit.

**Rejected.** *A limit on the database role or in `postgresql.conf`*: it would end the nightly dump, whose largest table takes 90 s, and a long migration. *A limit in the web's proxy alone*: the page gives up, the statement goes on and holds its connection.

**Consequences.** A job whose single statement needs more than ten minutes fails until the statement is split or the variable raised; none does today.

## D-563 — The API has its own database role

Accepted · 2026-12-25 · T-2270

**Context.** One role, the database's superuser, served the API, the model service, the migrations and the backups. A fault in the API that let somebody run SQL would have let them take off the guards of the append-only tables (T-2059, T-2069, T-2262), drop a table or read the server's files. The database review of 2026-12-24 proposed a limited role; the maintainer approved it on 2026-12-25.

**Decision.**
1. The API connects as `APP_DB_USER` (`fmip_app`): it reads and writes the rows of `public`, reads `training`, and owns nothing. It cannot create, alter, empty or drop a table, nor write the migrations' record.
2. `deploy/app-role.sh` makes the role, its password and its grants, checks them as the role itself, and writes both names to `.env` only when the check passed. A table or sequence a later migration creates in `public`, and a table it creates in `training`, is granted by default privileges; a new schema needs its own line in `deploy/app-role.sql`. After a restore the script is run again, because a dump is restored without its grants.
3. Without the two names in `.env` the API connects as the owner, as before; taking them out is the way back.
4. The migrations, the model service, `packages/db`'s scripts and the backups stay on the owner: none of them answers a visitor.

**Rejected.** *`SET ROLE` on the owner's connection*: whoever can run SQL can also run `RESET ROLE`. *A role made by a migration*: a role belongs to the server and not to one database, needs a password, and the test databases would share it. *Finer grants, table by table*: every new table would need its own, and a forgotten one is an outage.

**Consequences.** The API can no longer do anything that needs an owner; a feature that wants to must do it in a migration. Rotating the password needs a rollout at once.

## D-564 — The clubs a new reader is offered are those the news is about

Accepted · 2026-12-25 · T-2271

**Context.** The first run asks for favourite teams and listed 4,223 of them by name, so the first screen held clubs almost nobody looks for. Members follow too few teams to rank by. The maintainer approved offering well-known clubs on 2026-12-25.

**Decision.** `GET /teams/popular` ranks clubs by the number of distinct stories of the last 60 days that name them, in the reader's language first and in English after it, and answers with twelve. The page calls them "Most in the news", which is what they are. A story several sources carry counts once. The answer is kept an hour.

**Rejected.** *A list written by hand*: it ages, needs one for each language, and is an opinion. *Followers*: tens of members say nothing yet. *Table position*: a small league's leader is not a club a stranger looks for.

**Consequences.** A club in a scandal rises, one whose league our sources do not cover never appears; the search beside it finds every team. A language without news of its own is offered the English order.

## D-565 — On a phone, today's matches come before the main match

Accepted · 2026-12-25 · T-2272 · Replaces D-373's order of the home page on a phone, and D-377's "every column" on the competition overview

**Context.** The UI review of 2026-12-25 measured the home page on a phone: the day's list began at 1,976 px, 2.3 screens down, under the brand line and the whole model card of a match that may be tomorrow's. On the overview of a league the Persian table's points, goal difference and form, and the English one's points at 360 px, were outside the screen. The maintainer approved both changes from pictures on 2026-12-25.

**Decision.**
1. Below 768 px the home page's order is: what is in play, today by competition, the brand line (guests), the main match, the rest. From 768 px nothing moves.
2. The main match keeps the model's bar and its receipt in sight on a phone; expected goals, likely scores and factors open with a tap (`phone-fold`).
3. The competition overview's league table shows played, goal difference, points and form on a phone and links to the Table tab. That tab keeps every column, sliding sideways, as D-377 has it.

**Rejected.** *The same order on a desktop*: both are in the first screen there. *A shorter main match*: who and when the forecast is of must stay beside its bar (rule 6).

**Consequences.** The order is CSS, so a screen reader and the keyboard still meet the main match first on a phone; each block is a section of its own with a heading, and none refers to its place.

## D-566 — The server's use of itself is sampled each minute and shown on the console

Accepted · 2026-12-25 · T-2274

**Context.** The maintainer asked for a page on the agents console that shows what the server uses and whatever else matters about it. The figures existed only in the daily snapshot an agent takes over SSH, and nothing watched processor, memory or disk: on 2026-12-09 a scraper had the site slow for half an hour before a person saw it.

**Decision.**
1. The API process that polls reads the host's own `/proc` and the disk once a minute and writes a row to `server_sample`: processor, memory, disk, waiting for the disk, its own memory, the database's size and connections, Redis, answers and 5xx. A container sees the host's figures there without any privilege. Rows are kept 90 days (about 130,000).
2. The minute is a plain timer in that process, not a queued job, so a Redis fault does not stop the record of it.
3. `GET /console/server` (a console session) answers now, the history of one of five ranges, the database's largest tables, Redis, this process and every watchdog condition. A part that does not answer is `null`, and the page says so and counts it as a fault. A watchdog that stopped is said beside it with the time of its last check, its levels read as unknown, and samples that could not be read are told from none (`history_read`). A database that is down altogether also fails the console's sign-in check, so the page then cannot open: an outage of that kind is the watchdog's alert to tell.
4. Three watchdog conditions: `server_cpu` (85 and 95 %), `server_memory` (85 and 93 %), both on the lowest of the last ten minutes, and `server_disk` (80 and 90 %) on the newest sample. The page colours by the same constants.
5. The page renews itself each minute while it is on screen, and stops 30 minutes after the last touch, so an open tab cannot hold a session for ever (D-455).

**Rejected.** *Prometheus and Grafana, or a hosted monitor*: two more services on a server of 3.8 GB, or an account and a cost, for one machine. *The Docker socket in the API*, for each container's share: it is root on the host. *A host agent writing to the database*: one more thing to install and keep alive.

**Consequences.** The page does not say which container uses the memory, except the API and the web process, and measures no network traffic; it says so itself. When the API or the whole server is down there is no page: the uptime check outside the server covers that (D-156). History begins with the deploy.

## D-567 — Each network has a daily number of posts, a ceiling, and the better-known match goes first

Accepted · 2026-12-26 · T-2276 · Replaces the order of D-427 point 4 and its fixed five a day as the working limit

**Context.** Every network could take five posts a day and nobody could choose fewer. The order was the competition's before the kind's, read without a locale, so a new forecast could take the place of the verdict of one already published. X's channel had been disconnected in Buffer since 2026-12-18 and neither the log nor the console said so. The maintainer asked to choose the number of posts a day, the better-known matches first.

**Decision.**

1. `social_daily_limit` holds a number for each network and London day, 2 to 5: X 4, Instagram 2 to begin with. It is a ceiling, not a target; a quiet day posts less. Both console people may change it, with a reason, audited (`social.daily_limit`).
2. The order of a day's matches: the English competition order, knockout before league, the distinct English news stories of the last 14 days that name either club, kick-off. It is frozen once a London day (`social_day_match`, kept 90 days); a match that joins later stands behind the others. When the news cannot be read, nothing is frozen until it can.
3. The verdict of a forecast published on a network is owed there: it goes before everything and may pass the number, up to the five slots. It is drafted though its match left the shortlist. A person's "skip", a kind switched off and a rejection still stop it.
4. The number is applied when a post is published. Six matches a day are still drafted, and a clip takes the place of its card. Lowering the number deletes no draft and withdraws no post; what does not fit expires.
5. A network that cannot be posted to is logged once per change and kept in `social_network_state` with since when. The console names it and says what a person does. Only the job's own check writes it: viewing the page asks Buffer nothing.

**Rejected.** *A target to fill*: it would pad a quiet day with matches nobody asked for. *Columns on `social_generation`*: one "changed by" for unrelated settings. *Followers as the measure of a known club*: too few members yet. *Ordering afresh at every tick*: the list would shuffle during the day. *Asking Buffer when the page opens*: calls that count against its limit.

**Consequences.** On a network at 2, two verdicts owed fill the day and new forecasts wait or expire. An approved lesser match may go while a better one waits for approval. The network's state is as old as the last slot that had an approved post; the page shows when it was checked. "Since" begins with the deploy, not with 2026-12-18.

## D-568 — The database pools keep their sizes: seven for requests, three for jobs

Accepted · 2026-12-26 · T-2265 · Settles what D-508 left to the measures

**Context.** D-508 split the connections and left their sizes to be judged on figures. Since T-2265 every wait for a connection is timed. Read on 2026-12-26 from 10:32Z to 16:22Z, a holiday afternoon with 19 matches in play at once and 121,000 requests: requests waited 20 to 27 ms on average in every hour, 407 ms at the longest; jobs 38 to 92 ms, 878 ms at the longest. The night before (00Z to 05Z) the longest were 386 and 874 ms. That is eleven hours of figures, not a day: the API's log keeps about six. They do not include 17:50Z to 18:07Z, the time of D-508's incident. 55 requests of the 121,000 took over a second, and none ended in a 5xx.

**Decision.** The sizes stay: 7 for requests, 3 for jobs.

**Rejected.** *More connections*: ten a process is D-508's ceiling, inside Postgres' 30; the waits are short and each connection costs memory on a server of 3.8 GB with two processors, where more statements at once would make each one slower. *Counting minutes that had a waiter*, as finding ops-2026-12-12-01 did: a full pool for 20 ms and one for 2 s count the same.

**Consequences.** The daily snapshot is read by the longest wait: over 2 s for requests, or over 5 s for jobs, two days running, opens this again. The longest jobs waits stand beside the five-minute data check's query for pairs of matches; making that query cheaper is worth more than a fourth connection.

## D-569 — The match page opens with the forecast until kick-off, then with the match

Accepted · 2026-12-26 · T-2281 · Changes the place, not the content, of the model's card in D-365; D-360's pick stays directly under it · Supersedes, from kick-off on, the place D-272 (point 1) and D-263 (point 4) give the card at the head of the Summary

**Context.** The Summary opened with the model's card in every state. That is right before kick-off, when the forecast is the news. In play it put the goals and cards more than two phone screens down (1,873 px, read on 2026-12-26). The maintainer approved the change with the UI review of 2026-12-25.

**Decision.**
1. While a match is live or suspended, and once it is finished or abandoned, the Summary's order is: key events; on a phone the best rated, from 768 px the sides' statistics; the model's card; the reader's pick; the founder's analysis and the community; the rest, the players' tables first. Those tables are some 1,300 px tall: kept with the statistics they put the model's card four screens down.
2. Before kick-off, and for a match postponed, cancelled or awarded, the order stays as it was. So it does where there are no events to show: an empty card is no opening (rule 3). In play that is read from the season's coverage alone, so the first goal never turns the page round under its reader; once the match is over, from whether it has any event.
3. Once the card is no longer the coming match's headline (from kick-off on, and for a match postponed, cancelled or awarded that has a forecast), on a phone the model's figures and its list of versions are folded under "Forecast details". A desktop browser without `::details-content` folds them too, as D-565's fold does. The bar, the result against it, the model's record and the receipt stay in sight, so what the model said and when is never a tap away (rules 5 and 6).

**Rejected.** *Leaving the forecast out once play begins*: it is what the result is read against. *One order with the events always first*: before kick-off there are none. *A Stats excerpt on the phone's Summary*: the Stats tab has them, and the same figures twice is what D-365 ended.

**Consequences.** A page left open across kick-off changes its order when its state changes; the cards keep their place among their siblings, so a form being written in is not redrawn. On a phone the best rated stand higher by CSS alone, so a screen reader still meets them in the side column.

## D-570 — The "You" tab is a member's own page: picks, rating, follows, then the rest

Accepted · 2026-12-26 · T-2282 · Supersedes, for a member, D-358 (point 5) and where D-267 (point 6) leads the "You" tab; a guest's `/you` is unchanged

**Context.** The phone's fifth tab is called "You" and led a member to Settings, a page visited once. Their picks, the reason to come back, were three taps away under a name in the Menu. The maintainer approved a page of their own with the UI review of 2026-12-25.

**Decision.**
1. `/you` answers both readers: a guest the gate card, a member their page. The tab has one address, so the bar needs no session.
2. The member's page is, in order: the picks to make (the page's one primary button) with the newest three made; the rating with its tier, and below the floor the bar to it; what they follow; then the other member pages, Settings last.
3. It holds nothing of its own. Each part is one of the reads its full page makes, with its own sentence when that read failed or came back empty (rule 3), and it is the community's side alone: no model, no founder (rule 6).

**Rejected.** *Sending the tab to the public profile*: that page is how others see a member, with a share link and an invitation at its head. *A count of matches not yet picked*: no read gives it, and a number over a date window would need the window said beside it.

**Consequences.** Settings is one tap further for a member on a phone; the Menu still has it. From 768 px there is no tab bar and the header's menu under the member's name is as it was.

## D-571 — A result's clip waits for the morning, and its card does not wait for it

Accepted · 2026-12-26 · T-2283 · Changes how long D-454 point 3 waits for a result's clip; its quiet window stays

**Context.** A clip is rendered from 06:00 to 08:15 London, or while no match is in play, and a result's clip was given up two hours after it was queued. On a day full of matches the feed has one in play all afternoon and evening, so the two hours ended before a quiet window opened. From 14 to 24 December, 94 of 132 results' clips were given up that way. The maintainer asked for a remedy on 2026-12-26.

**Decision.**

1. A result's clip stays queued until the end of the morning window (08:15 London) of the day after its match. A preview's deadline is unchanged.
2. The card is still drafted after two hours. No match waits longer for a post than before.
3. When the clip is rendered and the card is as the job drafted it and awaits a person, the card is superseded and the clip's post is drafted, valid until the card's own expiry. A card a person has edited, approved or rejected stands, and a clip still queued for it is discarded unrendered.
4. In the queue a match with no post goes before one whose card is out; then the posts' rank, then age. The ceiling of twenty counts only the clips of matches with no post; one whose card is out is never cut and waits for a free turn until 08:15.

**Rejected.** *Rendering while matches are in play*: it takes a processor of the two the live site uses. *Holding the card until the morning*: an evening's results would lose the evening. *Posting the clip beside the card*: the same result twice on one network.

**Consequences.** A result may show a card in the evening and a clip in its place the next morning. More clips are rendered at night, about 40 seconds of one core each. A morning has room for about 27 renders, so after a very full day the lowest-ranked results may still keep their card.

## D-574 — A suspension ends every session, tells the member why, and can be appealed by e-mail

Accepted · 2026-12-26 · T-2287 · Applies D-464's promise to the one decision its pages cannot show · Follows D-046, D-094

**Context.** Suspending an account wrote its status and an audit row, and nothing else. The member met a sign-in that answered as if the password were wrong. The platform rules promise "which and why" and one appeal, and both live in Settings, which a suspended member cannot open. The sessions were refused while the account was suspended but not ended, so an old cookie worked again on the day it was opened. No check kept the last administrator from being suspended.

**Decision.**
1. A suspension ends every live session and spends every unused password-reset link of the account, in the transaction that writes the status and its audit row; so does opening the account again. The link that confirms the address is left to work: it signs nobody in, and the site sends a new member only one.
2. Once the change has committed, the member gets one e-mail, in Persian if that is their language and in English otherwise: what happened, the reason as the administrator wrote it, that predictions and rating are kept, the rules, and the site's contact mailbox for the one appeal. An address that was never confirmed is not written to, since it may be somebody else's. The administrator is told whether the message left.
3. The form says that the member reads the reason, and the registration page says that messages about the account are among the uses of the address.
4. The last active administrator cannot be suspended, also when two administrators suspend each other at the same moment. A change to the status an account already has is refused and writes nothing.

**Rejected.** *Saying "suspended" at sign-in*: it tells whoever has the password, or guesses at one, that the account exists and its state (OWASP asks for one answer). *An appeal form for people who are signed out*: a new public write with its own abuse, for a decision never yet made. *A moderation decision row for each suspension*: its outcomes and its appeal belong to restrictions, which leave the member able to sign in; those come first (D-053), a suspension last.

**Consequences.** The API reads `SITE_CONTACT_EMAIL`, which only the web read; both compose files pass it. Where it is empty the message names no address. An appeal arrives as an e-mail and is answered by opening the account, with a reason the member reads.

## D-575 — The console manages the site's members, in counts and masks, and acts through a site account

Accepted · 2026-12-26 · T-2288 and T-2289 · Asked for by the maintainer · Follows D-046, D-053, D-094, D-340 and D-542 · Uses D-574

**Context.** The maintainer asked for a page on the agents console to manage the site's members, its content left to the engineering session with the agents' advice. The site has such pages for its administrators (`/admin/members`, `/admin/moderation`), in English first and behind a site session; the console has two people, a session of its own, and an audit of its own. The security engineer, the architect, the business adviser, the designer and the growth analyst were asked.

**Decision.**
1. Two pages. The list counts how the accounts stand, and each number is the length of the list it opens. A member's page says first what waits for an answer, then how the account stands, what the member does in counts, and what moderators and administrators did.
2. An address is shown as `s***@example.org`. It is looked up whole, by a POST, ten times an hour for each console account, and the audit names whom it found and never the address. A part of an address finds nobody, and one in a URL is refused.
3. The pages have no device, IP address, message, single prediction, time zone or country, and do not say who reported a member; a report has its day and no hour, since the hour beside the last visits could point at its writer. They say "not recorded" where a visit is not kept, never "never", and counts, never shares of a few people.
4. A console account acts on a member only through the site account of the same person, which must be active and hold the `admin` role. The link is made on the server's command line, with a reason, and not on the console. Without it the pages are for reading. Nobody acts on their own account here, and a member who holds a role is acted on by the console's owner alone.
5. The actions are: suspend and open again, end every sign-in, send the confirmation mail once more, and see the whole address. Each asks for a reason and is written in both audits in the transaction that does it. Suspending and opening also ask for the console password, counted like a sign-in.
6. There is no button to delete an account, change an address or a password, sign in as a member, export, act on many at once, or give a role: the member does the first three, and roles stay on the server's command line.

**Rejected.** *Acting with the console account alone*: `audit_log` names a site account (D-046), and a second kind of actor in it would leave every reader of that table to guess. *A console password for every action*: people learn to type it without reading; it is asked where a mistake locks a person out. *Moving the moderators' pages here at once*: they work on the site, and the member's page links to them.

**Consequences.** Two people read the members' data in one more place, so the privacy notice names it before it is published (T-1953), and how long the record of who saw an address is kept is for the lawyer. To stop a console account that is in the wrong hands, suspend the site account behind it, take its `admin` role away, or unlink or disable the console account; ending the site account's sessions is not enough, since the console does not use one. What was reported of a member can still be answered after they are suspended: moderators find every account but a deleted one.


## D-577 — The leaderboard waits under More until somebody is on it

Accepted · 2026-12-27 · T-2291 · From the UI review of 2026-12-25, wave two, which the maintainer approved · Amends D-281, follows D-388 and D-389

**Context.** The leaderboard was the third of the header's six entries, and a member is ranked from 30 settled picks. Nobody has them yet, so a visitor's third choice led to a page that says it is empty. The rail above it said "3 live" while its cards showed one of the three, with no way to the others.

**Decision.**
1. The header has five entries: Matches, Competitions, The model, News, Highlights. More has the leaderboard first, then the founder's analysis and Watch. The footer, the phone's tabs and every link to the leaderboard stay.
2. The picks to make (`/scores?unpicked=1`) belong to Matches in the header, since they are a view of its page; on a phone they stay the Predict tab's.
3. When the leaderboard has ranked members, its entry returns to the header. A person moves it: the header does not ask the API who is ranked on every page.
4. With a match in play the rail's live count is a link to every live match of the day; with none it is text. That list, the Live view of today, asks for the day before as well: a match that began at 23:15 in Tehran is in play after midnight there.

**Rejected.** *Hiding the leaderboard*: it explains how the ranking works, and members who are collecting picks look for it. *Every live match as a card*: the rail picks a few by what is happening in them (D-300).

**Consequences.** The task row keeps a box open for the way back.

## D-578 — A match in play belongs to today until it ends

Accepted · 2026-12-27 · T-2291 and T-2292 · Follows D-270, D-300 and D-302

**Context.** The site's days are the reader's own (D-207). For a reader in Tehran the evening's matches in England, Spain and Belgium begin around 23:00 and end after midnight. At 00:00 they became yesterday's: the home page and the rail's first card went on to the next afternoon, and today's Live view said that nothing was in play, while three matches were.

**Decision.** A match in play counts as today's until it ends, whatever day it began on: on the home page, on the rail, in the competitions menu and in today's Live view. When it ends it is under the day it began on, as before; the day strip and every date filter are unchanged. A match the provider has stopped answering for (`awaiting_update`, D-491) is not held past midnight: it may have ended hours ago. Of two in play, the day each began on decides nothing; the bigger leads.

**Rejected.** *A day that begins at 05:00*: the matches of the next day in Asia and America would then be under the wrong date. *Yesterday's finished matches too*: the home page is about what is on and what comes.

**Consequences.** The home page asks for the day before as well, so it looks 13 days ahead from today instead of 14, the most one request may span.


## D-576 — Settings is four parts, each at its own address

Accepted · 2026-12-26 · T-2290 · From the UI review of 2026-12-25, wave two, which the maintainer approved · Follows D-203, D-092 and D-570

**Context.** Settings was one column of about six phone screens: the profile first, deleting the account last, and between them the appearance, the viewing territory, the follows, the decisions about the account and the password. A member who came for one of them scrolled past the others, and the page asked the API for all of them each time.

**Decision.**
1. Four parts under the site's own section tabs: **Account** (profile, viewing territory, password), **Appearance**, **Following** and **Privacy** (who sees what, decisions about the account, a copy of the data, deletion last).
2. A part is `/settings?section=…`; Account is `/settings` without it, so every address already out there still opens the page. Links with an anchor name the part before it, through `settingsHref`.
3. Each part asks the API for its own data only. A guest has Appearance alone, as before.

**Rejected.** *Folded sections on one page*: the page would still ask for everything, and a folded form that was refused would hide its own answer. *Separate routes (`/settings/privacy`)*: the forms refresh `/settings`, and one address with a parameter keeps that true for all of them. *Alerts as a fifth tab*: that page has a table of its own and is reached from Following and from the notifications page.

**Consequences.** An old link to `/settings#restrictions`, `#download-data` or `#delete-account` now opens Account. The site writes none of them any more.


## D-579 — All competitions is one list at every width

Accepted · 2026-12-26 · T-2293 · Supersedes D-283 (the tiles and the cards) and D-301 item 7's exception for the page from 768px · Follows D-207, rules 1, 3, 4 and 7

**Context.** From 768px the page showed its competitions twice: a tile for each country, then every country again with a card for each competition. Of its 25 countries 15 have one competition, so the reader scrolled past the same list two times, and neither said what a competition does today. A phone has read one list since D-301, by region, with each competition's next match, and the header's menu shows that list on a desktop. The interface review of 2026-12-25 proposed the phone's form for the desktop, and the maintainer approved its proposals.

**Decision.**
1. The page is the menu's list at every width: one column on a phone, two from 768px, three from 1280px, each region a card that is never broken across two columns. The order, the statuses, the filter and the All / Today / Live toggles are the menu's.
2. The filter is still a form a reader without a script can send (`?q=`), and the address still follows what is typed.
3. An older address of a country (`?country=eng`) opens the list filtered by that country's name; a country we do not follow, or a region's old word, opens the whole list.
4. The tiles, the cards, the region marks, the flag component and their six catalogue entries are removed. The API still sends a country's flag and a competition's season.

**Rejected.** *Keeping the tiles above the one list*: a chooser as long as what it chooses from. *The header panel's five tracks on the page*: they need the menu's width, and leave a long empty column under the short regions. *Flags beside the group names*: a group is a region, not a country.

**Consequences.** The season a competition is in is read on its own page and no longer in the list. The page and the header's menu cannot disagree, because one component draws both.


## D-580 — The mark of a match's result has one drawing on the whole site

Accepted · 2026-12-27 · T-2294 · Extends D-367 item 1 and D-377 · Follows the interface review of 2026-12-25, whose proposals the maintainer approved

**Context.** A won, drawn or lost match was drawn five ways: ink squares told apart by shape in the match page's context and in the tables (D-367, D-377); saffron, grey and red outline in a club's own rows; and green, grey and red in the match page's recent form and in a club's season. A reader who learned one had to learn the next, and two of the five rested on hue.

**Decision.** One component, `ResultSquare`, draws a result everywhere, as D-367 decided: won filled, drawn outlined, lost dashed, in ink, always with its letter. It is 24px beside a row and 17px in a table's run. A spec refuses a second table of looks in any page or component. Where a result is a word of a sentence, not a mark, it stays the letter in bold: the home page's line on a followed club ("Last match · W 2–1").

**Rejected.** *Green and red everywhere, as other sites do*: the match page keeps colour for what is live and for the reader's own pick, and red with green is the pair most often confused. *A word instead of the letter*: it does not fit a run of five.


## D-581 — A goal is a ball, on the timeline, on its axis and on the pitch

Accepted · 2026-12-27 · T-2295 · Amends D-399 (the glyphs on a player's disc) · Follows D-580 and the interface review of 2026-12-25

**Context.** A goal was a saffron dot in the key events, a black dot on their axis and a black dot on the pitch, and a missed penalty was a dashed ring. A dot says nothing by itself, and the same dot in saffron means "live" elsewhere on the site.

**Decision.** One component, `GoalMark`, draws it in all three places, in ink: a ball for a goal and for a scored penalty, the ball in broken line for an own goal, a crossed ring for a missed penalty. Cards, substitutions and the kick-off keep their marks. The words beside a mark say the kind; the mark is hidden from assistive technology.

**Rejected.** *The ball emoji*: every system draws its own, some in colour. *A penalty mark of its own*: the line already says "penalty", and at 14px a letter inside the ball cannot be read.


## D-582 — One follow button: "Follow", then "Following"

Accepted · 2026-12-27 · T-2296 · Amends D-364 (the match page's follow on a phone keeps its place, with the bell) · Follows the interface review of 2026-12-25, whose proposals the maintainer approved

**Context.** Following was drawn seven ways: a filled button with a bell on a club, a competition and a player; an outlined one without it on a match and on the rail; underlined words under a story, in Settings and among the suggestions. Once followed, some said it in a line of their own above "Stop following", others beside "Unfollow", and Settings only offered to stop.

**Decision.**
1. One component, `FollowSubmit`, is the button of every form that follows a team, a competition, a player or a match: a bell and "Follow"; once followed, in the same place and size, a check and "Following". A second press stops it, and the button's name says so ("Following · Stop following").
2. It is filled only on the page of the thing itself, and only while it is not followed; everywhere else it is outlined. A guest's button to sign in carries the same bell; under a story, and on a match from 768px, a guest reads one sentence that is the link. A club's next-match card, which stands under the club's own button, says a followed club is followed and offers no second way to stop.
3. In Settings a followed one stays one row on a phone: its favourite control is a star there, with its words as its name.

**Rejected.** *Two controls, a word and a way to stop*: twice the space on a phone, for something pressed rarely and undone with one more press. *The same button for the author of a post*: that one stands in a line of text, beside a name, and follows a member, not a team. *A question before stopping*: following again costs one press and loses nothing.

**Consequences.** "Unfollow" and three other words for the same act leave the catalogues. In Persian the state reads «دنبال می‌کنید».


## D-583 — The news page is one lead, then headlines with a crest

Accepted · 2026-12-27 · T-2297 · Amends D-284 (the row of four cards, and the picture of a list row) and D-404 · Follows the interface review of 2026-12-25, whose proposals the maintainer approved

**Context.** D-284 gave every story a picture: a licensed photo, else a panel of pitch lines with its crests. One story in forty has a photo, so the page was the same pitch forty times, and on a phone four large ones stood between the lead and the list. The crest was drawn twice in a row, in the panel and in the chip under the headline.

**Decision.**
1. A first page is the lead and the list, in the section's own order; the row of four cards is gone.
2. A list row without a photo has only its marks: the crests, logos or player photos we hold, two at most, or the tab bar's newspaper when we hold none. A licensed photo is still drawn, with its credit.
3. A row is its headline and one line: the source, the time, and what the story is filed under, each name a link by id, 24px tall at every width (WCAG 2.5.8) where a chip was 44px on a phone: at 44px the line would be as tall as the chips it replaces, and the headline, the row's own link, is the large target. The chips and the summary stay on the lead.
4. The home page's rows change with it, being the same picture; its lead and two cards keep the panel.
5. The headline's direction is said by its heading alone. The link inside said `dir="auto"` too, which leaves it out of the heading's own reading, so every Persian headline was laid out left to right.

**Rejected.** *Drop the lead's panel as well*: with one on the page it marks the first story and repeats nothing. *A stand-in photo*: rule 3.

**Consequences.** On the day of the change the page of forty stories went from 8,300 to 5,800 pixels on a phone, from 7,000 to 4,300 on a desktop.


## D-572 — What a finished match has no data for is one line, not a card each

Accepted · 2026-12-26 · T-2284 · Extends D-366 (the one card before kick-off) to the match that is over; from full time on it supersedes the empty card's own badge in D-384 and its sentence in D-272 and T-1364, and with D-644 point 3 a reader finds the missing summary named in this card, on every finished match while no summary is shown

**Context.** A module without data draws its own card to say so (rule 3). A Persian Gulf Pro League match showed seven of them a day after it was played: statistics, player statistics, expected goals, line-ups, absences, key players and the written summary, some 730 px of a desktop page that each said "nothing". Of the 328 matches finished in the two weeks to 2026-12-26, 37 had no statistics. The maintainer approved one line for them with the UI review of 2026-12-25.

**Decision.**
1. Once a match is finished or abandoned, every module of its payload with no data, and what the page's own reads came back without (key players, the written summary), is named in one card, "Not available for this match", after what the match has. None of them draws a card of its own.
2. A module whose state is `delayed` is named apart under "Data delayed": it may still come, and that is a different answer from "not supplied" (rule 3). So is a summary the writer has not come to yet, for the three days it still tries. The data footer keeps saying what the season's declared coverage of its modules is, as before; it does not name the key players or the summary.
3. In play nothing changes: a module says "Not in yet" on its own card, because the feed may still send it. Nor for a match postponed, cancelled or awarded, whose cards say it was not played.
4. A read that failed is not an absence and keeps its own card. An editor keeps the summary's card, which says why there is none and asks for one.
5. On a phone the Stats and Line-ups tabs hold a copy of the line for their own modules; from 768 px their links land on it.

**Rejected.** *Leaving the empty modules out*: a reader could not tell "none" from "forgotten" (rule 3). *Folding them behind "Show what is missing"*: a tap for a line that is shorter than its own fold. *The same line in play*: a module would jump out of it when its first figure arrives.

**Consequences.** The sentence that said why there is no expected goals by player when the side's total is known is read in play alone; after the match the line's own words, "Expected goals by player", say which part is missing.

## D-573 — On a phone a player's record keeps two columns, goals and assists; the rest stands under the competition

**Status:** Accepted · 2026-12-26 (agent, under the maintainer's approval of the UI review of 2026-12-25, wave two) · **Task:** T-2285 · **Amends T-1500's table on a phone**

**Context.** The career by season is a table of eight columns (ten on the Stats tab) with a floor of 640 px in its own scrolling box. At 390 px a reader saw the season, the club and the competition; starts, goals, assists and minutes all began past the edge of the screen, with nothing to say they were there. What a reader opens a player's page for was the part they could not see. The feed's own season table on the Stats tab had the same shape and the same fault.

**Decision.**
1. Below 768 px both tables have no minimum width and keep two figures as columns: goals and assists, so a reader compares seasons down the page.
2. The club stands over its competition, and under them every other figure the table holds, each behind its column's own word. Minutes keep "at least" with the matches it covers, and a figure the feed did not give stays a dash (rule 3).
3. On a phone the Overview draws the three newest seasons and links to the Career tab for the rest. The rows are taller than they were, and the whole career there would push the last matches a screen and a half further down. The Career and Stats tabs draw every season.
4. From 768 px nothing changes. A figure is read once at every width: its column is not drawn on a phone, or the list is not drawn above it. `components/phone-figures.tsx` is the list for both tables.

**Rejected.** *Every figure in the list under the name*, the first build: the figures did not line up, so two seasons could not be compared, and the table was twice as tall. *Goals and assists moved next to the season, still scrolling*: the club and the competition would leave the screen instead. *Single-letter columns*: they need a key, in each of the nine languages. *Leaving out zeros*: a zero is an answer, and its absence would read as missing data.

**Consequences.** On the Stats and Career tabs a long career is about twice as tall on a phone as it was, in exchange for never scrolling sideways. A new column has to be added to the list as well as to the table; a spec compares the two.

## D-584 — The agents console is read in Persian or in English

Accepted · 2026-12-27 · T-2299, T-2320 · Amends D-352 (Persian only) and D-441 (the canvas's own language) · The maintainer's request of the same day · Replaces the paused T-1922

**Context.** D-352 made the console Persian only, and the canvas alone was read in English since D-441. The console is now read by people for whom English is easier, and by the maintainer himself beside documents written in English.

**Decision.**
1. Every page of the console, its sign-in and its error pages are in both languages. Persian is what a browser gets that never chose.
2. The choice belongs to the browser, as the theme does: a cookie of the console's own, `fmip_console_lang`, a year, under the console's base path. It is set by a button in the menu, on the sign-in page and on an invitation, named in the language it leads to.
3. Both languages stand side by side where they are used: `t('فارسی', 'English')`, from `await consoleT()` in a page and `useT()` in any component, server or client. A table of words holds `{ fa, en }`. There is no catalogue and no key, so a sentence cannot lose its other half, and the compiler refuses a table shown without its language.
4. Numbers, days, clocks and relative times come from the same `t`. English writes the Gregorian calendar first and Persian the Solar Hijri; hours are Tehran's in both.
5. What people and agents wrote (findings, reports, requests, posts, the research's own words) is shown as it was written, each with its own direction (`t.own(text)`, or `<Own>` inside a line). Nothing is translated by a machine. What the console sends is the same from either language: a reason it writes for a person is stored in Persian, and worded again where it is read.
6. The canvas opens in the console's language, and `?lang=` still asks for the other.
7. A drawing whose order follows the reading direction is mirrored in English; a chart's axes run left to right in both.

**Rejected.** *The site's catalogues*: next-intl belongs to the site's locales in the address, and the console has one address for both. *A language on the account*: it needs a migration and a call before the first paint, for two people on their own browsers; it can be added without touching a page. *An English console at an address of its own*: every link in a mail or a reminder would need to know who opens it.

**Consequences.** A new page of the console is written in both languages, and `console-persian.spec.tsx` renders every page in each: no English word in the Persian one, no Persian in the English one but what the data brought. It also refuses Persian that takes the direction of the English line around it. Reminders and pushes are worded by the API and stay Persian for now.


## D-585 — An invitation to the console names its origin to the console itself

Accepted · 2026-12-27 · T-2322 · Amends the invitation page of D-340 (T-1696)

**Context.** The invitation's address is a key, so its page asked for no referrer at all. Under that policy a browser that posts a form itself sends `Origin: null`, and Next refuses a server action whose origin is not the host's. The account form and the language button there did nothing until the page's script had loaded, and nothing at all without it.

**Decision.** The page asks for `same-origin`, as the rest of the console does. Another site still learns nothing, the origin included; only requests to the console's own host carry the address, which that host has just served.

**Rejected.** *`null` among Next's allowed origins*: a sandboxed frame on any site sends the same. *The group invitation of the site*: the same fault, in a page that a spec holds to no referrer (T-1021); a task of its own, T-2323.


## D-590 — The site's settings are changed from one page of the console

Accepted · 2026-12-27 · T-2300 to T-2307 · The maintainer asked for the page on 2026-12-27 and left its content to the engineering session with the agents' advice · Extends D-488, D-153, D-154, D-207 and D-155; acts as D-575 decided

**Context.** What the site does can be changed at run time in some fifteen places: pages under `/admin` on the site, two command-line tools on the server, and the environment file with a rollout. Nobody can see them together, and some ask for an id nobody has at hand. `docs/20-site-settings.md` lists every one, with who may change it, how it is recorded and how soon readers see it. Of the seven this page changes, production had used two by that day: the competitions' order (62 times, mostly by the script) and the chat switch, once, in a drill.

**Decision.**
1. The console gets one page, «مدیریت سایت», in the group «سامانه». It **changes** what exists already and is safe at run time: the chat and the match panels paused and opened, a news story hidden and shown again, the match put first on the home page, the competitions' order for every language and for English alone, and a ready language held back.
2. It **shows** seven states that only the server sets: sign-ups open or closed, search engines allowed or not, the contact mailbox set or not, and whether e-mail, browser notifications, the Telegram post and the written summaries leave. One word each, from a fixed list of named fields. It never shows a value, a provider, an error's text or which part is missing, and no code walks the environment to fill it.
3. It **links** to everything else that is a setting. Rating thresholds, a publisher's feed, coverage, the viewing lists, rate limits, story labels and campaigns stay where they are: they cannot be undone, or claim a right or a fact somebody has to check, or weaken a protection.
4. Every change needs the person's own site administrator account behind the console account (D-575), a reason, and both audit rows in the change's own transaction. Holding a language is the console owner's. No change here asks for the console password: a stop must stay possible while somebody else locks the name by typing wrong ones.
5. The page keeps no copy: it reads each setting from its owner, so a change made under `/admin` or on the server is there at the next load, with who made it, when and why. What could not be read says so, and is never drawn as "off".
6. Undo is a new, ordinary change with its own reason. A change that takes back somebody's (opening what was paused, showing what was hidden, ending a feature, offering a held language) names the state it saw, and is refused when that has changed meanwhile. The competitions' order is saved whole, with the list the page showed.

**Rejected.** *A table of settings, one row each*: it would move six tables' data, lose their own checks and rewrite the readers. *Calling the `/admin` routes*: they need a site session made for the console, and the two audits could part. *An announcement line, a maintenance notice, the site's name and footer*: nobody asked for one, and each is a sentence every reader sees without a review. *Rate limits here*: raising one opens a door, and lowering one lets a stranger lock members out with it.

**Consequences.** Two ceilings a clock hour for a console account: `console_site_publish` (5), the one change that puts new words before readers, and `console_site_change` (20), the rest. Pausing is under neither, since each needs a counted opening between. Whether the console may also close sign-ups is the maintainer's to decide (T-2308): it would put a second switch beside the server's.


## D-591 — A module's change can run inside the console's transaction

Accepted · 2026-12-27 · T-2301 and T-2302 · Extends D-575 points 3 and 4

**Context.** The console's actions on a member already ran as one transaction: the right to act, the ceiling, the change, the right again, two audits. The settings page needs the same for changes that five modules own, and each of those opened a transaction of its own, so the console's audit row could not commit with it.

**Decision.**
1. What was the members' own code is the module `console-acting`: its service reads which administrator stands behind a console account, counts the ceiling, runs a step and writes the console's audit. It owns no table and knows no setting.
2. A module whose change the console makes exposes it on its public service as `…Within(client, …)`, the same function its own route and the server's command call in their own transaction. It writes the site's audit row itself and takes the lock the change needs, so the three ways in are ordered by one lock.
3. A step neither takes a second connection nor makes a request. What a process keeps in memory is forgotten after the commit.
4. A change that comes with what the page showed gives it to the owner's function, which compares it under that lock.

**Rejected.** *The console writing the tables itself*: two places would know a setting's rules. *An event the owner applies later*: the console would say "saved" before it was.


## D-600 — How our posts were received is read from Buffer, kept by us, and off until a person turns it on

Accepted · 2026-12-27 · T-2330, T-2331 · Amends D-427 point 10 (one file knew Buffer) · The maintainer asked on 2026-12-27 for a page that shows how the social posts are received and helps to improve them

**Context.** The posts go out through Buffer (D-427), and nothing told us whether anyone saw them. Three sources could: Buffer's API, which gives each sent post's counts on every plan with the key that already publishes, once a day for 30 days (20 on X); Instagram's Graph API, free, but a Meta developer app and a new token; X's API, paid per read, with a developer account. Buffer gives no followers and no totals of a channel. It documents one trap: a metric the network left out of its report is listed with 0, so a 0 is "nothing, or not reported".

**Decision.**
1. Buffer is the source. No new account, key, cost or dependency. If the stored key turns out to lack the `insightsRead` scope, the page says so, and a new key is a person's to make.
2. Reading is a port of its own, `SocialInsightsSource`, beside `SocialPublisher`. What the two share is `internal/buffer-client.ts`: the key, one request at a time, and the pause a 429 names, which is the account's. A reading refused for its key or its permission is never held against publishing. Only `internal/buffer-*.ts` knows Buffer.
3. It reads the posts we sent, by the reference publishing recorded, and leaves out any other. A reading under way when a person turns reading off ends within its ten requests and keeps nothing. The names we keep are a closed list; an unknown one, or a value that cannot be, is left out and counted. A 0 is kept as Buffer's 0; when it may be shown as none is D-601's.
4. Each reading is a new row with the time Buffer took it (rule 5's way, for the same reason: what a post had on its seventh day must stay readable). Reading happens on a job of its own, at most every eleven hours and 40 requests a day, and never while the page is opened.
5. Reading is off until a person turns it on in the console, with a reason, audited; turning it off is as easy, and one action deletes everything read. Buffer's API terms (read 2026-12-27) keep performance data out of public pages and other services, and ask for every copy to be deleted when the agreement ends. The figures are therefore shown on the console alone, never in a finding, a public page or this repository.

**Rejected.** *Instagram's own API*: more metrics and the followers, for a new app, a review and a token to keep; it can be added behind the same port. *X's API*: paid. *Reading when the page is opened*: a person's visit would spend the account's requests and could pause publishing. *A row overwritten each day*: posts could only be compared at whatever age they happen to be.

**Consequences.** Migration `1765901980000`. X may supply little: Buffer says X does not report impressions through its API, and the page says "not supplied" there. The followers are not in it (T-2333). On 2026-12-28 the maintainer chose this source, with the present key, over asking Buffer first and over reading nothing; the switch stays a person's to turn on the page.

## D-592 — Sign-ups are closed from the console, and opened with the console password

Accepted · 2026-12-27 · T-2308 · The maintainer chose it on 2026-12-27 over closing alone and over leaving it on the server · Extends D-590 and D-591; amends D-590 point 4 for this one change; D-459 and D-462 stand

**Context.** Closing sign-ups took an edit of the server's environment and a rollout of the API: a minute for somebody at a computer with the key, and not at all from a phone while bots are making accounts. Every other stop is on the page «مدیریت سایت» since D-590. This one differs in the other direction: opening sign-ups lets strangers in, which opening the chat does not.

**Decision.**
1. Sign-ups are closed when the server says so (`SIGNUPS_CLOSED=on`) **or** the console does (`signup_switch`, one row at most). The console neither opens nor closes them while the server has them closed; its own row stays as it was and holds again when the server opens.
2. Closing takes a reason and nothing else, from any console account with an active site administrator behind it, and no ceiling refuses it. Opening takes a reason, the closing it saw, **and the console password**, under the sign-in's own count of five wrong ones, and counts in `console_site_change`. A name locked from the sign-in form can still close, in a session that is open. The fifth wrong password typed inside the console ends that person's sessions too (D-575), so for those 15 minutes the other person closes, or the server does. A wrong one is audited with what it was asked for, and the fifth as the lock it brings.
3. The row is read at every sign-up and kept in no memory: a copy of a few seconds is right for a pause of the chat and wrong for a door. A read that fails is a sign-up refused, never one let through, and the page then says it does not know.
4. The identity module owns the row, because it owns the door. What a visitor is told is unchanged: 403 `registration_closed` and the same sentence for both switches, so nobody outside learns which one it was.
5. The audit has `signups.close` and `signups.open` with the reason and what was before, and the console's audit its own row. The password is in neither.

**Rejected.** *A third name in `incident_switch`*: that module asks identity who is signed in, so identity cannot ask it back, and its readers keep a copy for five seconds. *The console writing the environment file*: it would give a page the server's secrets. *The password for closing too*: a stop would then wait for whoever locked the name. *Opening from here what the server closed*: the server's switch is what is left when the console itself is not trusted.

**Consequences.** Migration `1765901971000`. One short read more for a sign-up refused here, two for one that goes through. A registration already being written when the door closes is finished. The server's command line has no command for this switch: with the console out of reach, `SIGNUPS_CLOSED` closes, and a closing made on the console waits for the console to be opened. A release from before this one does not know the row, so a rollback to it opens what the console had closed: `SIGNUPS_CLOSED=on` goes first (runbook section 6).

## D-586 — A group's invitation names its origin to the site itself

Accepted · 2026-12-28 · T-2323 · Amends the page of an invite link in D-132 (T-1021), as D-585 did the console's

**Context.** D-585 left this page out. A group's invite link is a key as well, so its page asked for no referrer. A browser that posts the button's form itself, before the page's script has loaded or without it, then sends `Origin: null`, and Next refuses the server action: whoever opened the link on a slow phone and pressed the button at once got an error.

**Decision.** The page asks for `same-origin`. Another site still learns nothing, the origin included. Only requests to our own host carry the address, which that host has just served and has in its access log already. The one page that reads a `Referer` is the sign-up page (D-415), which keeps the kind of page for one of ours and never its path.

**Rejected.** *The same change on a "called it" card*: it has no form of its own. Its `no-referrer` costs only the header's sign-out button before the script has loaded, and stays.

## D-630 — The Stadio Mind logo, the ball on the line, and a stand with the slogan on the home page

Accepted · 2026-12-27 · T-2400 · Supersedes D-262's wordmark and mark in the header and the footer, and D-421's strap on the home page · Amends D-263 and D-267 (turquoise is no longer the model's alone: the logo has its own), D-281 and T-1991 (the header's search field), D-435 point 6 (the results page's own field) and D-376 (the home page's header, point 4) · The maintainer chose the logo, the menu and the slogan's design from pictures on 2026-12-26 and 2026-12-27

**Context.** The maintainer brought a logo of their own (two arcs over "Stadio Mind", a football for the last o) and chose, from ten each, the menu "the ball on the line" and the slogan "Where football thinks together" set as supporters' dots. The amber and the grounds stay as they are.

**Decision.**
1. The logo is one drawing in the theme's colours (`BrandLogo`, the `--token-mark` colours), in the header and the footer. The product's name stays "Stadiomind", as text beside it: titles, addresses and what a screen reader says do not change.
2. The logo's turquoise is a token of its own. It colours the logo, the stand and the slogan's second line and no figure, label or control; what the model says keeps `--token-model` and its word "Model" (rule 6).
3. In the bar the current entry is ink, with the ball under it on the header's line; below 1024px the ball rolls along the line as the page is read, by the browser's scroll timeline and no script, and not where less motion is asked for.
4. The home page alone has a stand over the header: rows of seats round the logo, a few lit, and the slogan in the same dots. It scrolls away, and the header then shows the logo. One copy of every link: the header's home link lies over the stand's logo, and on a phone the header itself lies over the stand. A script says when the stand has gone; without one the home page's header does not stick on a phone, and on a desktop it sticks without its logo.
5. The slogan is English in every language, as the logo is, and is text for a screen reader. A lite page (D-205) and one whose colours the reader forces show it as words, with no picture asked for.
6. "A forecast model that shows its record in public" leaves the home page, in every language, with its link. The model's record is one press away in the header ("The model"). The line stays in the page description, on About and on the share cards until the maintainer says otherwise.
7. From 1280px search is a magnifier that opens into the same field, 18rem wide, over the nav's end. In the row it had 112px beside a guest's two buttons. A results page therefore keeps its own field with the term at every width; D-435 left it to the header's from 1280px.

**Rejected.** *The logo as a picture file for each theme*: a request more, and a flash when the theme changes. *The seats as markup*: 20 KB in every page; they are masks a page asks for only where they are drawn. The logo is markup all the same, 3 kB of it in the header, because it follows the theme; the footer points at the header's paths instead of repeating them. *A second header for the home page's phone*: every link twice for a keyboard and a screen reader.

**Consequences.** The favicon, the app icons, the share cards, the social pictures and the clips still wear D-262's mark (T-2401). The origin of the drawing and the likeness to other marks are open questions on the decision desk (d-2026-12-27-03 to -05, -07, -08): a changed letter or ball changes `brand-logo.tsx` alone.

**Addition 2026-12-28 (T-2402, the maintainer's word: "yes, take it off").** The line of point 6 leaves the rest of the site too, which ends D-421 but for the home page's title (its point 3). About opens with the paragraph that stood under it; the site's description is what followed it, "Live football scores, match centres and the model's published accuracy, match by match."; the brand card (D-419, B10) says the slogan, with "together" lit, over the same strap. Nothing new is claimed in its place, and the model's record stays where it was, on its own pages. The card's alt text names the slogan in English inside each language's words. The card keeps D-262's mark until T-2401.

**Addition 2026-12-29 (T-2401, the maintainer's word: "do all of it, all of it is approved").** The logo reaches the icons and the pictures, and D-262's three bars leave the site.
1. *The small sign.* The whole logo cannot be read at 32px, so the favicon and the app icons are the logo's roof over a football, on the ink tile, in the logo's own turquoise. The ball is a plain one drawn for this file and not the logo's: it is read at 16px, and it does not hang on the desk's open question about where the logo's ball came from (d-2026-12-27-03).
2. *The cards.* Every share card, the "called it" card and the social pictures carry the logo in fixed colours, Night on ink and Day on paper, from the same paths as the pages; the name in capitals beside it goes, since the logo is the name. A chat shows a card at a third of its size, so its ball is the one with fewer lines under 100px.
3. *Rule 6.* On a card, too, the logo's turquoise says nothing about the model: the model's words keep their colour and the word "model".

*Rejected:* the logo's own ball in the icon (its lines run into a grey disc at 32px), the letter S under the roof (it is not in the logo as a sign of its own), and an amber ball (amber is the site's accent, not the logo's).

The clips follow (T-2414): they carry the same paths, held to the site's by a test, as template 2.1.0. A clip already rendered keeps its look, approved or still waiting: `SOCIAL_VIDEO_TEMPLATE_VERSIONS` is not raised, because one post was waiting on the day and the renderer is built after the API, so the older renderer could have drawn a clip under the new number.


## D-601 — How our posts' counts are read against each other: few claims, each with its posts

Accepted · 2026-12-27 · T-2332 · Builds on D-600 · Asked of the growth analyst, the social editor and the business adviser on the same day

**Context.** We publish a handful of posts a day and have published a few dozen. At that size a mean is one lucky post, a "best hour" is noise, and a page of such figures teaches the wrong lesson. Two groups of our posts also tend to differ in several ways at once: so far every clip was a preview and every card a result. And the counts come with a trap (D-600): a 0 may mean "not reported".

**Decision.**
1. **One count a network, never pooled.** Instagram's posts are compared by the people they reached, X's by times shown. Every other count is shown beside it and ranks nothing.
2. **At one age.** A post is compared by its count as first read on its seventh or eighth day. Younger, it is "still counting" with the date it will be ready; first read later, it is "late" and shown but never compared.
3. **Medians, and how often one beats the other.** Five posts before a middle is given. Eight a side before a direction, said in words, by a ratio or by which stands first, and then only when the middle is at least 1.3 times the other's, seven of ten pairs agree, and both hold without each side's best post. Twelve a side, three of four pairs and no other difference before it becomes a suggestion.
4. **What else differs is named.** Two groups whose mix of format, moment, time of day, day, match or period is more than about a third apart, or of which one is mostly one competition, are "different in more than one way": the page then asks for the missing mix instead of naming a winner.
5. **A 0 is shown as none** only for an action (a like, a save), on a post somebody is known to have seen, when the network gave that count for another post of ours like it in the last 30 days, and the post never had more. Otherwise it is "0, or not reported", and a group with more than a quarter of those has no middle.
6. **A missing count says why**: the network does not offer it, it has not been counted yet, it should have been and was not (two days), the service does not list the post, or we never asked. Never 0, never an estimate.
7. **The way to publication is counted in stories** (one match and one thing said of it) by the week of the first draft, and an approved post that ended unpublished gets one cause from what was recorded: approved when no publishing time was left, every time after it taken by others, the day's limit as it was that day, the network not connected, publishing stopped by a person, the forecast changed, a check, the network's refusal. Nothing that happened after the post's end is a cause, and an age is counted to the moment we read, not to today. When a time was free and none of these is on record, it says so.
8. **A suggestion is only shown.** Each says what it rests on and how many posts, a person decides, and nothing in the publisher reads this module.

**Rejected.** *An engagement rate*: a ratio of two small numbers, one of which may be a false 0. *A best-time chart and a ranking of competitions*: months away from enough posts. *Significance tests*: a p-value on eight posts chosen by hand says more than it knows. *Changing the order or the limits by what was learned*: the maintainer asked for suggestions a person accepts.

**Consequences.** On the first day nearly every comparison says "too few posts" and how many are missing; what the page can say at once is how approved posts are lost. The thresholds are constants in the contract, so the page can state them.

## D-602 — What we learn from our posts is written down by a person: marks, experiments and followers

Accepted · 2026-12-27 · T-2333 · Builds on D-600 and D-601 · The maintainer asked for a page to "get feedback from and improve by"

**Context.** Counts say how a post was received, never why, and with a few posts a day most comparisons stay "too few" for weeks. What the two people who approve the posts see at once (a caption that cannot be read on a phone, a match nobody follows) was kept nowhere, and a change was made with nothing written before it, so nobody could say later whether it helped. The followers are in no source we have.

**Decision.**
1. **A mark**: on a published post each console person may say *good* or *weak*, one thing that made it so from a closed list (the match, the angle, the caption, readability on a phone, a clip's pace, the timing, a wrong or old fact) and a note. One a person a post; changed or taken back by that person alone. Two people may disagree, and both marks are shown.
2. **An experiment**: one change on one network, from a day to a day (one to eight weeks), with what is expected. It is written before its first day (tomorrow at the earliest, so no post already sent is of it), and what was written never changes, by a trigger in the database: an expectation adjusted afterwards proves nothing. One at a time a network, and until it is ended with a conclusion the page offers no other change there, since two at once cannot be told apart.
3. **Its result** is worked out when the page is read, never stored: its posts against those of as many days before it (28 at most), at seven days of age and by D-601's own rules, so "too few posts" and "no clear difference" are results too. Posts that went out and have no count at that age are said to be that, not too few, and whatever else differs between the two sides (format, moment, time of day, competition) is named beside the result. It can be read nine days after its last day. The page says "after", never "because of": the matches changed as well.
4. **Followers** are typed by a person from the network's own page, a number a network a day, up to a week back; typed again, it is corrected. Counts only, and nobody's name is ever asked for.
5. **The switch and the deletion of D-600** are here: reading is turned on or off with a reason; one action deletes every reading and turns reading off in the same transaction, holding the switch so a run under way keeps nothing. The runs stay: they hold what we asked. An experiment loses its result with the readings it was made of. The nightly off-site backups keep what was deleted for as long as any backup is kept (90 days); after a restore the deletion is done again.
6. Every one of these is one transaction with its row in `console_audit` (who, when, why, the value before), under names of its own (`social_learning.*`), so a day of marking old posts does not push approvals off the social tab's trail. Marks, experiments and followers share a ceiling of 60 writes a person an hour; the switch and the deletion have none, so stopping is never refused.
7. **None of it changes what is posted.** No route here writes to publishing's tables or settings, and publishing reads none of these.

**Rejected.** *Marks as a score that orders the queue*: two people's taste would become a rule nobody decided. *A result kept when the experiment ends*: a second copy of figures the agreement may ask us to delete. *Instagram's API for the followers*: D-600. *A split test*: both halves would need the same match and the same hour, and we post one of each.

**Consequences.** Migration `1765901981000`. The ceiling is counted by `overCeiling` of `console-acting` (D-591), as the console's other writes are.

## D-603 — The page on how the posts were received: first what to do, then the evidence, then each post

Accepted · 2026-12-27 · T-2334 · Builds on D-600 to D-602 and D-584 · Asked of the designer, the growth analyst and the social editor on the same day

**Context.** Two people approve the posts, mostly on a phone, a few minutes at a time. An analytics page usually opens on totals and lines, and leaves "so what?" to its reader. With a few dozen posts the totals say little, and the largest loss we can see today is before a post is ever published.

**Decision.**
1. **`/social/analytics`, a page of its own** beside the approval queue and linked from its tabs, not a tab: it is read weekly, the queue daily, and it has its own read of the API. Opening it never asks Buffer, and there is no refresh button: the page says that Buffer is read once or twice a day, and when it last was.
2. **In the order a person asks.** Can I trust the numbers (on, off, refused, older than two days, each in words)? Then **what to try next**, so that a phone's first screen says what to do, with links to the posts and the forms beside it. Four numbers of our own work follow: published, approved and never published, the wait for an approval, waiting now; then **why approved posts did not go out** and the same work week by week. Only then how each post was seen, what is seen more and the list of posts. What a person writes comes after the evidence, and the switch of reading, touched once or twice a year, last.
3. **Every post is drawn, no average line.** One plot a network with its own scale: a circle for a card, a diamond for a clip, hollow while it has no seventh-day count, a dashed middle only from five comparable posts. The shape and the fill carry it, never a colour alone; the list under it is the same data as a table. Teal stays the model's and amber a warning's.
4. **A comparison is a question with its posts under it**: both groups on one scale, then one sentence saying what they allow. One with too few posts is a line with how many it has, not a chart.
5. **A post has an address** (`?post=`): its sheet opens under its own line without a script, with every count the network gives, those it does not named as "not supplied", a 0 that may mean "not reported" said so, its count at days 1, 3 and 7, whether it is still counted, and a link to it on the network.
6. **Nothing invented to fill a space.** The first day's page says what is off and what is not there yet; an API that does not answer gives one sentence and no zeros; weeks from before any approval show a dash.
7. **Both languages from the start** (D-584), with the page's words in tables of its own (`social-insights-words.ts`). Time runs left to right on the plots in both.

**Rejected.** *A best-hour heat map and a ranking of competitions*: with our number of posts most cells hold none or one (D-601). *One score a post*: it would hide which count is missing. *Both networks on one axis*: people reached and times shown are different things.

**Consequences.** The page shows figures that Buffer's terms keep off public pages: it is behind the console's session, marked `no-store`, and no screenshot of it goes in this repository. T-2335 adds the forms to the same page.


## D-610 — Twelve robots are member accounts, marked as robots, and counted nowhere as people

Accepted · 2026-12-27 · T-2350 to T-2369, T-2390, T-2391 · The maintainer chose the accounts and the number on 2026-12-27; what a visitor sees waits for its own yes · Touches CLAUDE.md rules 3, 6, 8 and 10 · Leaves D-036, D-063, D-094 and D-108 as they are

**Context.** The maintainer wants a team of agents who use the site as members do: they predict, say why, and can be followed. On 2026-12-27, asked with the trade-off named, the maintainer chose ordinary member accounts with a label over a separate module. The site then held 6 active accounts and 10 predictions of people. Twelve robots on about 28 covered matches a day make about 330 predictions a day. The code reads the six tables a robot can appear in at 317 points, and most of the reads that count people never reach `user_account`.

**Decision.**
1. `user_account.kind` is `person` or `robot`, `person` by default, and never changes. A robot has no e-mail, no country, no accepted rules, no password and no session, and the database refuses each. Its username is `agent-` and a word; the hyphen is refused to people.
2. The database refuses a robot's row in every table where a member acts, except its predictions, its profile and its privacy setting. A person may follow or block a robot. A notification to a robot, or about one, is not written.
3. A read that counts or lists people uses `person_account`, `person_prediction` or `person_settlement`. Three specs hold it: every foreign key to `user_account` is closed or named open with its reason; every raw read of the prediction tables, and every read that starts at `user_account`, is listed with its reason; and every `GET` route and every measuring script answers the same before and after twelve robots are added, except those named.
4. Each robot is a fixed, versioned rule on facts we hold. It never reads the model's forecast, the founder's analysis, the community's consensus or any odds. Too little data means it passes and says why (rule 3). Its words come from written sentences, never from a language model.
5. A robot predicts through the same service, lock and hourly ceiling as a person, once per match, about 24 hours ahead, and never changes it.
6. **Rule 6.** The robots' picks are a fourth thing beside the statistical model, the founder's analysis and the community's consensus. They are never blended with any of them, never counted in the consensus, and always shown under their own heading and label.
7. **Rule 8.** A robot has no Performance Rating, no career points and no achievement, and no place on a members' board. Its record is counted from its stored predictions and settlements when it is read, in a table of its own. Members' ratings do not change by one digit.
8. A robot never sends a message or a friend request, never reacts, votes, reports, replies to a person or wins anything.
9. A robot's pick is shown to a member after their own pick, and to everyone after the lock.
10. Robots are created by a command on the server that names an administrator and a reason. They start stopped and hidden. Stopping and hiding, one or all, are the console's, with the reason in `console_audit` (rule 10).
11. No robot exists in production before the three specs are merged and deployed. No robot is shown to a visitor before three weeks in shadow, a lawyer's answer on the points of T-2390, and the maintainer's yes on screenshots.

**Risk accepted.** The robots live in the people's tables, so a new query that forgets them gives a plausible wrong number and no error. Points 2 and 3 are the answer, not a guarantee: the third spec proves only what its data reaches. A wrong day in `activity_daily`, or a wrong consensus in a match summary, stays for good.

**Rejected.** *The column alone*: most of the counting reads never see it. *Row-level security, or a view under the table's own name*: CI and the scripts connect as the owner and bypass it, and the ceiling and lock triggers read the tables by name. *A Performance Rating for robots*: the recomputation reads a member's whole history after every match, about 840,000 forecast reads a day after 90 days. *Robots in the match conversation*: it needs an earned grant, and its posts count in trending news.

**Consequences.** `email`, `country_id`, `accepted_rules_at` and `accepted_rules_version` become nullable, guarded by a check that keeps all four for a person. No backfill. A new table with a member in it fails a spec until somebody decides about robots. One more sentence in CLAUDE.md rule 6 waits for the maintainer: "The robots' picks are labelled as robots' and are never counted as the community's."

## D-611 — What the first five robots look at, and the numbers in their rules

Accepted · 2026-12-28 · T-2359 · Carries out D-610 point 4

**Context.** D-610 fixes that a robot is a rule on facts we hold. The numbers in the rules had to be chosen, and each one is part of what a visitor will be told the robot does.

**Decision.**
1. A robot knows, of each side, its last ten finished matches, its place in the league's or the group's own table, and a strength; and whether the first side plays at its own ground. A match counts by the score its own page gives (D-317): after extra time where it was played, and never the shoot-out. Nothing else is gathered, and what was gathered is kept with a shape number.
2. The strength is a plain Elo of the robots' own: everybody begins at 1500, a result moves both sides by at most 20, the home side counts 60 more, and goals make no difference. Its results are those after ninety minutes, which is what a pick is settled by; of a production's 78,412 results 973 ended otherwise after extra time. It is worked out again from four seasons of stored results each time and kept nowhere, so it cannot drift from them. It shares nothing with the forecast model's ratings. In the past results the side named first is taken for the home side unless the ground was marked neutral: a wrong sixty there moves a strength by two points at most.
3. Whose ground it is has three answers. The feed does not say when a ground is neutral, and of a year's 11,539 matches one was marked by hand. So it is the home side's own when the match is one of a league's own rounds, when the venue is the club's own in our records, or when the side was at home there in one of its league's own rounds within the year; not its own when an editor marked the ground neutral; and otherwise not known. Only a league's round vouches for a ground: a semi-final on somebody else's would make a home of it for the final. Of a year's cup matches with a stored venue that names nine in ten; a national side's ground is not known unless it is marked. A robot that counts the ground passes where it is not known.
4. Homeside: 2-1 to the home side, always; it passes on neutral ground and where the ground is not known. Form: the points of the last six matches, and a side must lead by more than three points over the six, half a point a match, or it is 1-1. It is counted in whole points, since sixths are not exact. Ledger: under 40 points apart is 1-1. Skeptic: only when form, table and strength name the same side, with confidence 4. Coin: one of three results from the match's own id, with confidence 1.
5. Fewer than six matches for Form, fewer than ten for a strength, and no table for Skeptic are a pass with the reason, never a guess (rule 3).
6. A changed number is a new version of the rule in `robots.json` and beside its function, with new examples in the spec.

**Rejected.** *The model's own ratings*, which are ready and better: the robots would then repeat the model under other names (rule 6). *A strength kept in a table*: it would need a repair each time a stored result is corrected. *A national side's qualifiers as proof of its ground*: a side that may not play in its own country is named first on another's, qualifier after qualifier.

## D-612 — A robot speaks from a written list, or is quiet

Accepted · 2026-12-28 · T-2360 · Carries out D-610 point 4

**Context.** A robot's pick may carry a sentence. A sentence written by a language model at the moment of the match could claim something nobody checked, and the site would have said it.

**Decision.**
1. Every sentence is written beforehand in `sentences.ts`, in English and Persian, and reviewed like code. A figure enters only through a named hole filled from the stored facts. The two languages hold the same figures.
2. A spec refuses a figure written by hand, a number in words that is not the rule's own, "today" (the words are a day older than the match), a word of betting, a claim to have watched, felt or been sure, a word on injuries, referees or suspensions, and the site's own name.
3. A robot never uses a sentence twice within seven days. With none left it says nothing, and the pick stands without words. Unless the match is known to be on the home side's ground it says nothing, since the sentences speak of hosts and visitors.
4. A sentence's key is its place in the list: sentences are added at the end, never reordered, and the words said are stored with the pick.
5. No robot is shown to a visitor before a person has read the Persian.

**Rejected.** *A language model writing each time*: livelier, but it cannot be checked before it is read. *Repeating a sentence sooner*: it makes the robot look like a broken form.

## D-613 — When a robot answers, and what is kept of it

Accepted · 2026-12-28 · T-2361 · Carries out D-610 points 4, 5 and 8

**Context.** D-610 fixes that a robot predicts once a match, about a day ahead, through the members' own service. How many matches, how fast, and what happens when the job was down had to be settled before the first robot runs.

**Decision.**
1. Every ten minutes the job takes three matches at most, the soonest first, of those that begin between one and 24 hours from now. That is 18 picks an hour a robot, under the ceiling a person has. A day's matches are the first forty by the competitions' own order.
2. A match's facts are gathered once and stored, and every robot answers on the same ones. The answer is a pick, a pass with its reason, or a miss, once a match, and is never changed.
3. A match not answered on an hour before kick-off is written down as missed and never predicted. Misses are written apart from the three, so that after an outage they hold up no match still in time. Nothing is written of a match that was not the robot's while there was time: one from before it was started, one the feed told us of too late, and one that came into the forty when another was put off. Three rarer cases may still be written down as missed though the match was not the robot's: a match moved to another day, or later in its own, in the last hours leaves no trace of its old place, and the next in line takes it; and a competition made active again brings its last two days with it.
4. A pick is written before the note of it. Where the note was lost, the pick stands and its note is written at the next look, not a miss, if the rule still makes that pick; if not, the job fails and says so, since a note names the rule's version.
5. A pick is made by the version of the rule it is kept under. A robot whose rule in the database has another version than the running code makes no pick, and the job fails until `robot.mjs --rule` has written the new one. One robot or one match that fails stops no other.
6. The words of a pick stand in `robot_call`, in both languages. The prediction's own `explanation` stays empty: it is one text in one language, and a member's.
7. The job runs where the other scheduled jobs run. It needs no switch of its own: with no robot started, a tick reads one table and ends.
8. A pick tells no friend and sends no notification.

**Cost.** `fixture-turn.mjs` refuses a match somebody has predicted, and the robots predict a day's first forty a day ahead: a match whose sides the feed turns after that can no longer be turned by the command. Until T-2392 it has to be turned before then, or stands as it is.

**Rejected.** *All of a day's matches at once*: it would meet the hourly ceiling and lose picks. *Predicting late rather than writing a miss*: a pick made with the line-ups known is another kind of pick, and the record would mix them.

## D-614 — What the other seven robots look at, and the numbers in their rules

Accepted · 2026-12-28 · T-2362 · Carries out D-610 point 4, adds to D-611

**Context.** Five robots stand (D-611). The other seven of D-610 needed facts the first five do not: goals, draws, the last meetings, days of rest and expected goals.

**Decision.**
1. Besides what D-611 names, a robot now knows of each match of a side's last ten its expected goals, made and allowed, where our licensed feed measured them (nought for both sides, four matches on production, is not measured); when the side's match before this one kicked off, one decided at a desk left out; and the two sides' last five meetings. The scores are read as D-611 has it. The shape's number is 2.
2. Wall: the side that let in fewer over ten matches, 1-0; both under eight is 0-0. Underdog: the weaker side when the gap is 40 to 150 points, 1-1 beyond that. Deadlock: 1-1 when over six of the two sides' last twenty were draws, or their strengths are within 25. Goals: 3-2 to the side with over three goals more in ten matches, or 2-2. Fresh Legs: the side with two days more of rest by the clock, a week at most counted; whole days are for its sentences alone, since twenty-five hours can be two of them. Memory: the side that won more of the last five meetings. Chances: expected goals made less allowed over the last six measured matches, by over half a goal a match.
3. Every comparison is made in whole numbers: goals and draws over ten matches, expected goals in hundredths. A mean compared with a fraction came out wrong for two pairs of points in Form (D-611).
4. A robot that lacks what its rule asks for passes, with a reason of its own: `too_even`, `no_sign_of_a_draw`, `rested_alike`, `too_few_meetings`, `chances_not_measured`.
5. Rest and meetings are counted in our records alone, and the rules and the sentences say so: a cup we do not cover leaves no trace in either.
6. Two sentences say what most matches do: that they have a winner, and that they have fewer goals than Goals says. Of our 47,851 finished matches of four years, 24.2 per cent ended level and 68 per cent had under four goals.

**Rejected.** *Line-ups and injuries for Fresh Legs*: they are known an hour before the match, and a robot answers a day ahead. *Expected goals estimated where none were measured*: a value nobody supplied (rule 3).

## D-615 — The console shows what the robots do, stops them, and hides them

Accepted · 2026-12-28 · T-2363 · Carries out D-610 point 10

**Context.** D-610 lets the team stop and hide the robots at once. Until now that was a command on the server, which one person runs, and nobody could see a robot's record without a query.

**Decision.**
1. A page of the agents console lists the robots: each one's rule in its newest version, how many matches it picked, passed on and missed, and how its picks came out. A robot's own page has every version of its rule, why it did not pick, and its answers match by match.
2. The record is counted when the page is read, from the stored answers and the newest settlement of each pick (rule 8). It is right results and exact scores out of settled picks, never a rating or points, and it stands beside no forecast and no member's record (rule 6).
3. The page changes three things, for one robot or for all: stop, start, hide. Each asks for a reason, is made as the linked site administrator (D-591), and leaves one row a robot in the site's audit and one in the console's, with what was before.
4. A stopped robot answers on no new match from its next look on, ten minutes at most. What it said stands and is settled. Matches that go by meanwhile are not written down as missed.
5. Starting is on the page as well as on the server, so that a stop can be taken back by the one who made it. It names the last switch the person saw, and is refused when somebody has stopped or started one since. It is one of the twenty changes of the site an hour, counted together with those of the settings page; stopping and hiding never count.
6. Hiding all is one statement in one transaction: nobody sees half of them gone. Hiding does not stop, and stopping does not hide: a robot may work unseen, as in its first weeks.
7. No button shows a robot to visitors. That waits for the pages that name it as a robot (T-2391) and for the maintainer's word.
8. Making a robot and changing its rule stay with the command: both need the code that has the rule.
9. A share of right results is written only from thirty settled picks; below that the counts stand alone. Beside the shares stands the coin's, as the mark to compare with, and the page says that with few results ten or twenty points between them may be chance, and that each robot picks its own matches. Thirty is few: with thirty settled picks each, a rule that is right 45 times in 100 is behind the robots' three-sided coin about once in seven, and not ahead of it about once in five.
10. «On» is a switch, not proof of work. The page says so when a match that came up over five hours ago still waits for a robot that is on, and names the robot. One day's forty matches take under two and a half hours at eighteen an hour, and two days' at once, eighty, up to four and a half. The watchdog sees a job that fails, this sees one that does not run.

**Cost.** The records are counted anew on each read: about forty answers a day a robot. A year of twelve robots is 175,000 rows; when the page takes over a second, the counts get a table of their own.

**Rejected.** *A button that shows a robot*: one press would put it before every visitor before the pages say what it is. *One switch that stops and hides*: the shadow weeks need a robot that works and is not seen. *The records in the members' rating tables*: D-610 keeps the two apart.

## D-620 — The console's page of competitors: pictures taken by people, kept privately for a set time; no automatic capture without a site's written permission

Accepted · 2026-12-27 · T-2370 to T-2378 · Follows D-340, D-357, D-454, D-575 · Amended by D-661 and D-663 · The business adviser's paper of the day is not legal advice; how the pictures come in is confirmed by the maintainer with the page's screenshots, before it is deployed

**Context.** The maintainer asked for a console page with pictures of competitors' sites and social accounts, seen one by one, side by side and in time, for the console's two people. The business adviser read the terms on 2026-12-27: seven of fourteen sites forbid automatic access or copying, two more refuse programs, none of the other five gives clear permission, and every social network forbids it. The server has 2 cores and about 1.75 GB available, a clip render peaks at 859 MB, and the off-provider backup holds 6.46 of 10 GB and never deletes.

**Decision.**
1. **People take the pictures** in their own browser and add them on the console, beside a plain link to each page or account. Nothing is embedded, and nothing signs in.
2. **A picture is stored only with** its page, the day it was seen and a note of what is compared. A source whose terms also restrict copying by hand is `link_only`, and the API refuses its pictures.
3. **Freshness.** Up to 30 days old `available`, older `delayed`, `link_only` `limited`, none or expired `not_supplied`. The day is always shown.
4. **Retention.** A site's picture goes after 180 days and a social one after 90, or at once by hand with a reason. The row, its notes and the link stay.
5. **Storage.** A volume of its own, `competitor-pictures`, at most 1 GB, in neither the nightly off-provider copy nor `pull-copy.sh`, so a deletion is a deletion. Served to a console session only. No command line and no agent reads these pictures. A picture past its day leaves the page that day, whenever the daily pass deletes its files.
6. **Module.** `competitors` owns the `competitor_*` tables and takes only the session check, the audit writer and, for an idea that becomes a request, `ConsoleRequests` from `agents-console`, and the ceiling count from `console-acting`. Nothing in it opens an address, and a spec reads its source for that. The picture code moves to `apps/api/src/pictures/` with a profile per use and one queue for the process. Every write has its `console_audit` row and its ceiling.
7. **No automatic capture** unless a site has given written permission, recorded on the page's row, and never for a social network. If one does, it is a browser container on our server with no network but an egress gate and no link to the API but two spool directories, taking one picture at a time while no match is in play and no clip is rendering. It is measured on the server before it is used.

**Rejected.** *A job on the maintainer's computer*: a stranger's page beside the production key. *GitHub Actions*: outside the purpose of its runners, a public write door on the console, and no free minutes left if the repository becomes private. *A paid screenshot service*: money, and the same terms. *The browser on Redis, as the renderer is, or calling the API with a token*: a hostile page would hold a way in. *Reusing the renderer*: it runs without internet on purpose. *The `media` volume*: copied off the server and never deleted there. *Keeping compared pictures for ever*: it would undo point 4.

**Consequences.** Two additive migrations: the tables, and the first nineteen of them (our own site and eighteen rivals the product strategist opened that day, with their pages and the accounts their own sites name); no backfill. A new volume in the compose file and its directory in `apps/api/Dockerfile`. Comparison in time reaches back six months at most. The page is as fresh as the two people keep it; the list of pages due for a picture is what holds that. Losing the server's disk loses the pictures.

**Links only at the start:** the sites of FotMob, OneFootball, the BBC, ESPN and Flashscore, and every X account, whose terms also restrict copying by hand. The page's row says who read which terms and when, and changing it is audited.

## D-640 — Matches put off from earlier rounds stand over the round a league's page opens on

Accepted · 2026-12-28 · T-2393 · Amends D-497 (point 1, and what it calls a round played) · From the walk's finding qa-2026-12-28-01

**Context.** D-497 opens a league's page on the round the season is in, and leaves the matches of a round it has moved past in that round. On 28 December 2026 the Persian Gulf Pro League's page therefore opened on Matchweek 18, on 12 January, while two matches of Matchweek 13 were a day away: they were on the scores page and the home page, and on the league's own page only behind the rounds' menu.

**Decision.**
1. The page still opens on D-497's round. Over it, on the Overview and on the Matches tab's Upcoming, a card lists the matches of the rounds moved past that are being played, or are to come before the first match to come of the rounds that are not. Each day and round is a heading; the row and the model's bar are the round's own (D-378).
2. A match with no new date, one awaiting an update, and one to be played after the next match of the rounds not moved past are not in it: they are in their own round, as before.
3. The round shown is never in the card, since it lists its own matches. Another round the reader picks stands alone. With no such match there is no card and no sentence.
4. A later round moves the season past the ones before it only when it has at least half as many results as the stage's rounds commonly have matches (their median, so one unusually large round changes nothing). D-497 asked for one result with nothing left to come, so one match brought forward, its round stored with it alone or with the rest postponed, would have headed whole ordinary rounds "Rearranged matches".
5. While a match of a round moved past and one of a round that is not are both being played, the page opens on the second, its header names that one, and the card holds the first. D-497 opened on the first of the two in the season's order, and the other was on neither list.

**Rejected.** *Opening on the earliest match's round*: D-497 left that for its reasons, a page headed "Matchweek 11" in December. *A line saying "2 matches come sooner"*: it names the lack and sends the reader to a menu for the matches. *Mixing them into the round's list*: a match would stand under a round it is not of.

**Consequences.** Up to one more request for forecasts on a page with such a card.

## D-641 — A headline cut inside a hyphenated word is told by its address

Accepted · 2026-12-28 · T-2394 · Amends D-561 (point 4, and its last consequence but one) · From the walk's finding qa-2026-12-25-01

**Context.** D-561 leaves out a searched headline that GNews cut at a hyphen when its lost end is a number's. "Premier League: Joao Pedro's Hat" ends in half a word instead, and D-561 says such a one is not recognised. It was among the first twenty headlines of the English news page on 28 December 2026.

**Decision.**
1. The end is lost too when the headline ends in a letter and its own address goes on with the other half of a hyphenated word: any word after "ex", "al", "ait", "non", "pre" and "anti", and a listed pair for a first half that can end a headline ("hat-trick", "must-win", "play-off", "match-fixing", "semi-final").
2. "Ex" or "non" as the last word is taken for a cut without the address's word, unless the address ends there as well.
3. A pair that also stands in a plain sentence ("stand in", "sell out") is not listed: a cut headline that stays is a smaller fault than a whole one that goes.

**Rejected.** *Every headline whose address goes on*: most such headlines are whole, with a site's own code or a longer address. *A list of hyphenated words from a dictionary*: most first halves are whole words.

**Consequences.** Of the 7,937 English headlines of the 40 days to 28 December, fifteen more are left out, each read: fourteen are plainly cut, and one ("... sparks worries for ex") could be read as whole. A cut that neither a listed pair nor the address shows stays in the list.


## D-642 — A network at fault is asked about again every two hours, whether or not a post waits

Accepted · 2026-12-28 · T-2395 · Amends D-567 (point 5, and its consequence on the state's age)

**Context.** D-567 records whether a network can be posted to when the job is about to send an approved post. On 27 December 2026 at 16:25Z Buffer had no usable X channel, and the console said so. The channel was reconnected, but no post was approved after that, so nothing asked again: the console went on saying that X was not connected, and the maintainer reported it.

**Decision.**
1. While a network's record names a fault, the job asks again two hours after the last look, with or without a post to send, and while sending is stopped: reading the channels posts nothing. A look of this kind that Buffer does not answer counts as one; before a post it is still tried again every quarter of an hour, as before. A network with nothing against it is asked about as before, only before a post.
2. The account's organizations are kept for a day, so reading the channels is one request, not two. The list of channels is kept for an hour, as before.
3. The record's last look is the time the channels were read, not the time the kept list was looked at.
4. The console's message says that it is looked at again about every two hours and goes by itself.

**What it costs.** Buffer allows 1,000 requests a channel in 30 days for everything, 2,000 with our two channels: that is the limit a fault standing for weeks meets, not the 600 a day. Twelve looks a day are about 400 a month; an approved post that waits all that time makes it about 750 (the hour of the kept list). Reading the posts' figures (T-2330) may take up to 1,200.

**Rejected.** *Every half hour*, this change's first version: in a simulated month with X at fault the 2,000 were gone on day 22, and Instagram stopped too (the review of 2026-12-28). *Asking when the page is opened*, as in D-567: a visit would spend the account's requests. *A button to look now*: a route, an audit row and a limit of its own; it can be added if two hours are too long.

**Consequences.** A channel reconnected in Buffer is seen within about two hours (140 minutes at most in the review's trials), or within an hour when an approved post waits; one connected under another Buffer organization, within a day. While Buffer has set a pause, or does not answer, the console's last look can be older than that. A network that breaks while nothing is approved is still found only at the next post.

## D-643 — One news item's error is its own, and a story left without its place is placed later

Accepted · 2026-12-28 · T-2396 · From the review of T-2298

**Context.** A news run wrote its feed's items one after another with no guard between them: one item's error closed the publisher's run as failed, with nothing seen and nothing written, and the items after it were not read, hour after hour while the item stayed in the feed. In December Mehr News' runs failed so twenty times in two days over one photo (T-2298). An item that failed after its words were written also left its story with no original: the next run found the same words and passed it by. On 28 December 2026 there were 41 such stories, the oldest of 11 October.

**Decision.**
1. An item that cannot be written is counted and logged, and the run goes on. Such a run is `partial`, with the count and the first reason in its record.
2. The run stops after five failures in a row: that is the database or the disk, not the items. It keeps the count of what it had written, and is `failed` only when every item it tried failed.
3. After each hourly reading of the publishers, stories whose words are fifteen minutes old and that have no original are placed as a first-seen report is: an original of their own, or joined to the report they repeat. Fifty a run, in no order, and the first failure ends it for that hour. One that another has joined meanwhile stays where it is. No follower is told of them, and a story an administrator hid is left alone: joined to another it would be shown again.
4. The same guard holds for GNews' run.

**Rejected.** *A command for the 41 alone*: the next cause would leave others. *Placing on the feed's next reading of the item*: most of the 41 have left their feeds.

**Consequences.** A joined story's own address stops answering, as it does for any joined story; an editor's marks on it would go with it (none of them is hidden, marked breaking, typed or under debate; counted 2026-12-28). A publisher with one bad item shows as partial, not failed, on the news sources page, and its other stories appear. A follower who asked for transfer or injury news is not told of a story whose item failed after its words were written.

## D-644 — A machine-written match summary is not shown until its sentences are checked

Accepted · 2026-12-28 · T-2399 · Amends the gate of T-411 (D-070 stands); takes effect with the maintainer's yes to the deploy

**Context.** Since October a language model has written a short report after each match, and a gate published it when every name and every number in it was in the record. The gate never asked what was said *with* them. On 28 December 2026 the twelve texts published in the last fourteen days were read against their records. Ten say something their record contradicts: Juventus v Monza, 1–2, is told as a 2–1 win for Juventus; corners of 8–2 are given to the wrong side; players who went off are said to have come on; a 1–1 is called restoring a two-goal lead. An eleventh praises the defence of a side that conceded in the second minute. The gate also turned down 238 of the 250 texts, many for a possessive ("Gent’s") or for two names side by side, so a match page almost never had one. A gate rewritten to read names properly passed 147 of the 238, and the six of those read had the same mistakes.

**Decision.**
1. No text of a prompt is shown until a person has read that prompt's texts against their records. The prompts that passed are listed in the code (`SHOWN_PROMPTS`); today the list is empty, so the 98 published texts are no longer served. Their rows stay as they are.
2. The model is not asked by itself while the current prompt is not in the list. An editor may still ask for one match: the text is stored as held back, which is how a new prompt or model is tried.
3. The reader sees the sentence already on most match pages, that there is no written summary; an editor sees that the draft was held back. A prompt's version stands for its model too: another model takes a new version.

**Rejected.** *Correcting the gate for possessives alone*: it would have put about ten times as many wrong texts on the site. *Checking the result only*: the winner was wrong once in twelve, other statements in nine more. *Deleting the texts*: versions are immutable, and they are the evidence. *A reason of its own in the answer*: the web still serving while a release replaces it fails on a reason it does not know, so the page of every finished match would have broken for about a minute (the review of 2026-12-28).

**Consequences.** No match page has a written report for now. The tokens of about eighteen texts a day are saved. What could replace it is a report put together by rule from the timeline, which cannot say what the record does not, or a stronger model tried as in point 2; neither is decided here. Before any trial the record must say which player came on and which end of the recent form is the newest: today it says neither, so no model could know.

## D-604 — A Persian number is drawn with its digits' own widths, never tabular ones

Accepted · 2026-12-29 · T-2338 · Corrects point 3 of D-498; widens to the whole web app what D-603 did for one page · The designer's review is of the same day

**Context.** The site and the console ask for tabular digits in about ninety files, so that numbers stand in columns and a changing score does not move. In Vazirmatn, tabular Persian digits all take the width of the widest one. Measured in Chromium from the shipped files, at weight 400: ۱ goes from 0.289 to 0.659 em, ۰ from 0.422 and ۲ from 0.523, so «۲۰» reads as «۲ ۰» and «۱۵:۳۰» falls apart, worst in the tables. The Latin digits of the same face are 0.562 em each with or without the feature. D-498 said that the Persian digits are of one width without it, 0.526 em each. They are not: that is the width of a Persian digit in Times New Roman, so a face of the device was most likely measured that day.

**Decision.** `font-feature-settings: 'tnum' 0` on `<html>` of a Persian or an Arabic page, in the base layer of `globals.css`. It is inherited and is applied after `font-variant-numeric`, so no component names a language, and `tabular-nums` keeps its meaning everywhere else. The console's social page drops its own exception.

**Rejected.** *Tabular digits kept inside tables*: that is where the gaps hurt most, and those columns are centred or aligned at one end as they were. *An exception in each file*: ninety places, and the ninety-first would forget it. *A cut of the face with narrower tabular digits*: a font of our own to keep.

**Consequences.** Persian digits no longer stand exactly under one another, which a column of long numbers may miss. A figure that changes on the screen may change its width: a two-digit minute by at most 0.74 em, about 10 px at 14 px, at the moment it changes; in the lists of matches the time stands in a column of fixed width. An English page of the console that holds a Persian number someone typed keeps the wide digits, and so would a tabular number inside `code` or `pre`, where Tailwind's base styles reset the property; there is none today.

## D-645 — A match the robots predicted can be turned round: their picks are set aside for good

Accepted · 2026-12-28 · T-2392 · Extends D-531; ends the cost named in D-613

**Context.** `fixture-turn.mjs` swaps a match's home and away when the competition itself says the stored sides are wrong, and refuses while a prediction reads those sides. The robots answer on a day's first forty matches a day ahead, so from the day they start the command would refuse almost every match that needs it.

**Decision.**
1. The command refuses for a person's pick, as before. A robot's pick is set aside: a void `settlement` row with the reason `sides_turned`, and a `prediction.voided` audit row with who and why. The pick itself is not changed (rule 8).
2. The other four reasons of a void end when the match is played after all. This one never does: the pick is of a match that was not played that way round. Settlement passes over it whatever the match becomes.
3. A robot's pick already settled refuses the turn, as an evaluated forecast does: that is history, and undoing it is its own decision.
4. The facts the robots keep of a match now name its two teams. When the match has been turned since they were gathered, by this command or by the feed, the robots that had not answered yet write a miss with the reason `sides_turned`, and make no pick on them. Facts are gathered once a match, so there are no second ones. A robot's pick is written under the lock the command takes, and only while the side it saw at home is there: a turn sets it aside or stops it, and none stands on the old sides.

**Rejected.** *Turning the pick round with the match*: Homeside picked the home side because it was at home; the other way round it is not its pick. *Deleting the picks*: a robot's record would lose matches without a word. *Gathering the facts again*: the robots that answered first would stand beside others that answered on something else.

## D-646 — "Agent …" and «ربات …» are the robots' names, and nobody else takes one

Accepted · 2026-12-28 · T-2364 · Carries out D-610 point 1

**Context.** A robot's display name begins with "Agent" or «ربات» and its username with `agent-`, whose hyphen the database refuses to people. Nothing stopped a person from the display name "Agent Form" or the username `agent_form`.

**Decision.**
1. At sign-up, and when the name is changed in the settings, a name whose first word reads as "agent" or «ربات» («روبات» too) is refused, in the username too. The answer says that such names are kept, and says nothing of robots, which no visitor has been shown.
2. The word is read as an eye reads it: invisible characters, accents, width, case and capitals inside it do not matter, and Greek, Cyrillic and Arabic letters drawn like its own count as its own.
3. What only begins alike is free: Agnes, Agentur, رباتی. So is the word later in a name.
4. A name taken before this stands. The settings form sends the name with every save, so an unchanged one is let through.

**Rejected.** *Only the twelve names*: "Agent Forms" would pass, and a thirteenth robot would find its name taken. *Refusing the word anywhere in a name*: it takes "Real estate agent" from people and stops no confusion. *A rule in the database*: it cannot read look-alike letters without a table of them, and no other way in writes these two fields.

## D-647 — The founder's call and the members' picks are read at ninety minutes too, and say so

Accepted · 2026-12-28 · T-2415 · Carries out what D-317 and D-479 left; the settlement rules and rule 6 stand

**Context.** D-317 says that all three products are set against the ninety minutes, and members' picks are settled by them. D-479 made the model's card say so and left the other two. They were still handed the score after extra time when the ninety minutes' is not stored, and named no minute when it is: under a score band reading 1–0 after extra time, the founder's draw "matched the result".

**Decision.**
1. The founder's analysis and the community's panel take the score the model's card takes (`modelResult`): after ninety minutes, or none. Neither takes the score after extra time.
2. When the match went past ninety minutes each says so in its own words, with that score. When the score after ninety is not supplied, each says that, and shows no verdict and no share (rule 3).
3. "How the forecast was reached" names the ninety minutes in its evaluation line as well.

**Rejected.** *Reading the founder's call as who goes through*: it has a draw among its answers, and a tie has none. *One sentence over the three*: each product speaks for itself (rule 6).

**Consequences.** Six catalogue keys, English and Persian; the other languages show the English, marked untranslated. Nothing stored changes, and no rating.

---

## D-648 — A headline that names nothing, and the darts, stay out of the news lists

Accepted · 2026-12-29 · T-2416 · Beside D-561 and D-641 (headlines cut at a hyphen) and T-2273 (cricket)

**Context.** The news lists showed two kinds of story that tell a reader nothing about football. Some stories are titled with the words of the trade alone: "Match Report & Highlights" stood twenty times in sixty days, and 27 headlines of 44,722 had no name in them. And the darts have a Premier League and a World Championship too, so a search files their stories to our competitions by name alone.

**Decision.**
1. A headline made only of the words of the trade (`namesNothing`) is not listed, whoever wrote it. One name in it, of a team, a player or a competition, and it is.
2. A story that names the darts and is filed to no club or person of ours needs a word of football beyond the names the two sports share. A football publisher's own story is left alone, as with cricket.
3. A footballer at the darts is football's story: a "Premier League star", an "ex-Premier League" or "former England" player, a Premier League manager. "Champion" and "winner" are not such words; the players of the darts are called that.
4. Both are judged when a list is read. No story is deleted, and undoing a rule brings its stories back.

**Rejected.** *Building a headline from the teams the story is filed to*: it would put words in the publisher's mouth. *Leaving out every darts story*: of the thirteen in those sixty days, four were about a footballer thrown out of the hall, four about a club's own supporter, one about a football game. Four are left out.

**Consequences.** A darts story whose headline does not say darts is still shown when it is filed to a competition; so is one that calls a player of the darts a "Premier League star".

---

## D-649 — A robot's pick is held back in every answer, by the match's own lock

Accepted · 2026-12-29 · T-2367, T-2368 · Builds on D-610 point 9 · Touches CLAUDE.md rules 3, 5 and 6

**Context.** D-610 says that a member sees a robot's pick after their own, and everyone after the lock. A person's public history shows a pick before the lock, so a robot's would have been open to anybody who opened `GET /users/:username/predictions`, however careful the match page was.

**Decision.**
1. The API holds the pick back, not the page: in the robot's own answer, in its prediction history, and in the robots' picks on a match. Each says how many are held back, never what they are. One rule in all three: the match has reached the lock every prediction has (`prediction_lock_reached`), or the reader has a prediction on it.
2. A pick that waits for the e-mail confirmation is no prediction, and opens nothing.
3. The robots' picks on a match are listed one by one. There is no majority, no share and no sum of them: twelve rules on the same facts would read as a forecast, which they are not (rule 6).
4. A robot has no favourite teams. None is kept, and one would be made up (rule 3).
5. A pick set aside because the match's two sides were turned round (D-645) is on no visitor's page and in no count there: under the sides as they stand now it would say the opposite of what the robot said. The console keeps it, void, with its reason, and it was never in the robot's record.

**Accepted.** A match postponed and past its old kick-off is locked until it has a new one. In between the robot's pick is public, as every member's is; with the new date it is held back again. A member may see a robot's pick after their own and then change theirs: the rule protects the first answer, as the community's split does (D-206).

**Rejected.** *Hiding it on the page alone*: the answer would still carry it. *Showing it once the reader says they will not predict*: that is a click, and no answer.

---

## D-650 — A robot can be reported from its page; it cannot be warned, restricted or blocked there

Accepted · 2026-12-29 · T-2390 · Builds on D-610 points 2, 8 and 10 · Leaves D-053 and D-488 as they are

**Context.** The platform rules promise that anybody can report what they read and that a person reads every report. A robot writes sentences too, but its page had no such button. The queue it would land in offers a moderator a warning and a restriction. The database refuses a robot the restriction, and a robot reads no warning.

**Decision.**
1. A robot's page carries the same report as a member's: for anybody signed in, with the same reasons. The robots' list and a match show no button of their own; every robot's name there leads to its page.
2. The queue names it "Robot of the site, not a member", and its history offers nothing to take down: it writes no message and no post. There are two answers: the report does not hold, or it does and the robot should be hidden. The API refuses the others. The answer changes nothing by itself: hiding is the console's (D-610 point 10). What a robot has said is stored for good (`robot_call`), so hiding the robot is the only way to take a sentence off the site; the words it will use next are changed in the code.
3. The page offers no block. A block stops what one member can do to another: a message, a friend request, a follow. A robot does none of them, so not following it is all a block would give. The API still accepts one, as D-610 says.
4. A hidden robot cannot be reported, as it cannot be read.

**Rejected.** *A block that also takes the robot out of the match page and the list for that member*: nobody has asked for it, and it is a setting of its own ("hide the robots"), for all twelve and not for one. It can be added later without undoing this. *A report on every sentence*: a report has no place for which sentence is meant, for members' messages either; the words of the reporter say it.

**Consequences.** The rules' text and the risk assessment's paragraph about robots still wait for the lawyer (T-2390).

---

## D-651 — A league's home, away and last-five tables are switches on the Table tab, and mark no places

Accepted · 2026-12-29 · T-2420, T-2421 · The third wave of the design review of 2026-12-26 · Beside D-171, D-319 and D-377

**Context.** A reader before a match asks how the one side does at home and the other away. The team page has its own figures for that; the league's page had only the whole table. We hold every finished league match, so the three tables need no new data.

**Decision.**
1. The Table tab of a league with one table has four links over it: all matches, home, away, last five. Each is an address (`?tab=table&table=home`), so it works without a script and can be shared.
2. The part tables are counted by the same code and the same ranking as the whole one, from fewer matches. A home match is the listed home side's, wherever it was played.
3. They mark no qualification or relegation places, and say that they do not decide the league's places. (Not that the whole table does: a points deduction or a split of the league can.) On a phone they show played, goal difference, points and form, so the points are in sight without a swipe in Persian too; the whole table keeps every column (D-377).
4. A part table that cannot be read says so. The whole table is never shown under its name (rule 3).
5. A league of conferences or groups, and a cup's league phase, keep the page they have.

**Rejected.** *Home and away columns in the one table*: ten columns already slide on a phone. *Counting in the browser*: the page holds only the results it shows.

## D-653 — A member puts the leagues they follow in their own order, and the matches page keeps it

Accepted · 2026-12-29 · T-2423, T-2424 · The third wave of the design review of 2026-12-26 · Beside D-207

**Context.** The matches page lists leagues in the order the product states for a language, and lifts the ones a member follows. Among those it could not say which comes first, and each member wants their own league at the top.

**Decision.**
1. The order is of the competitions the member follows, kept on the follow itself (`followed_entity.place`, 1 first). Unfollowing takes the place with it.
2. It is saved whole (`PUT /me/competition-order`) or not at all: an id the member does not follow refuses it. An empty list clears it.
3. A league with a place comes before every one without, whatever lifted that one. The pinned block, of favourite teams and competitions, stays on top; two favourite competitions stand in the member's order there.
4. A member who has said nothing sees what they saw before, and so does a guest.

**Rejected.** *An order of every competition we hold*: forty-nine rows to sort for a reader who opens four. *Order by how often a league is opened*: it changes under the reader's hand, and it needs a record of what they read.

---

## D-652 — After a follow, an iPhone is shown how to put the site on its home screen

Accepted · 2026-12-29 · T-2422 · The third wave of the design review of 2026-12-26 · Extends D-221

**Context.** Push is offered beside the followed state (D-221), only where the browser can take it. On an iPhone or iPad no browser tab can: push exists only for a site opened from its home screen icon, from iOS 16.4 on. Those readers were offered nothing, and Settings told them that their browser does not support push.

**Decision.**
1. Where push is missing and the device is an iPhone or iPad with iOS 16.4 or later, in a full browser and not yet on the home screen, the offer after a follow shows three steps: Share, Add to Home Screen, open from the icon and turn push on.
2. The rules of D-221 hold: after a follow only, once per click, never on a page load, never on a deployment without push, and "Got it" quiets it for sixty days as "Not now" does.
3. Settings, Notifications shows the same steps in place of "not supported".
4. The browser inside another app (Instagram, Telegram) has no such button and is shown nothing. Telegram's gives Safari's own name, so it is known by the object it puts in every page.
5. The steps keep the menu's English name in Persian too, because iOS has no Persian menus. The way to the switch is given in the site's own names, not "Notifications", which is a part of the phone's own settings. They say to sign in "if it asks": from iOS 17.2 the icon starts with the browser's cookies.

**Rejected.** *A banner on every page*: a nag, and it is useful to a member who follows something, not to every reader. *A picture of the menus*: they change with each iOS version.

## D-654 — How hard the next matches are is counted from the league table, and is no forecast

**Status:** Accepted for the API's half, which nobody sees; the mark on the page waits for the maintainer's yes on pictures · 2026-12-29 · **Tasks:** T-2426, T-2427 · The third wave of the design review of 2026-12-26 · Beside D-035, D-038, D-195, D-651

**Context.** A reader of a club's page asks how hard its next matches are. The model forecasts seven days ahead, so 13% of the clubs' next five matches have a forecast. On 130 league-seasons a grade from the table alone put clubs' later results in order: 1.69 points a match against the easier third, 0.99 against the harder. Our own Elo did little better (1.72 and 0.96) and is part of the model.

**Decision.**
1. A match to come is marked harder, middle or easier by its opponent and the ground: the opponent's points a match in the league's season so far, plus half the league's own gap between home and away points a match when the opponent is at home, less it when away. All clubs of the league, each at home and away, are ranked together and cut in thirds; level values share their middle rank.
2. It is the same mark for every club that meets that opponent there. It says nothing of who will win and is never written as a chance.
3. It is counted when the page is read, from stored results, and stored nowhere. The rule carries a version; a changed number is a new version.
4. Only a match that a league's one table counts is marked (`LEAGUE_ROUND`, T-1678: a relegation tie, a play-off or a final of the league's own season is not one). An opponent with fewer than five league matches this season has no mark (`not_supplied`, with the reason); from five to nine it is `limited`; a league needs at least 30 finished matches. A club with fewer than five is ranked all the same: were it left out, a third of the league would, in the middle of round five, be a third of the few who have played it, and the leader could read "easier" (review of PR 1367). A cup, a match between leagues and a league played in groups have none, and say why (rule 3).
5. The mark stands in the list of coming matches with the opponent's place in the table (the points a match are in the API's answer: beside the place they broke every line on a phone), over one sentence that it comes from the table and is not a forecast. It is not in the next-match card and uses neither the model's bar nor its colours (rule 6).
6. The word "difficulty" stays the members' rating's (D-035); here it is the opponent's level.

**Rejected.** *Our own Elo*: better from the first round and no better after it to a reader's eye, but it is the model's rating under another name, and two leagues' ratings are not on one scale. *The fitted strengths*: a forecast in disguise that would need its own immutable record. *Forecasting five weeks ahead*: not measured; D-655's first gate measures it. *The opponent's home or away table alone*: half the matches, and the weakest of the three grades. *Last season's table before five matches*: promoted clubs are not in it.

**Consequences.** One read of the results the page already reads serves the table and the levels (`StandingsService.tableWithLevels`); one small query by id says which matches to come are the table's (`matchesOfTable`). `apps/api/src/modules/standings/internal/opponent-level.ts` and `StandingsService`; `catalog` attaches the level to the club page's coming matches (no new edge between modules); `packages/contracts/src/catalog.ts`; `apps/web/src/components/club-overview.tsx`. No migration, no job, no request.

---

## D-655 — The chances of the title and of relegation are measured in the lab against a mark set beforehand, and nothing is built or shown until they pass

**Status:** Accepted for the measurement · 2026-12-29 (the maintainer's general approval of 2026-12-28; the mark was set before any run) · **Tasks:** T-2428, T-2429 (and T-2430, T-2431 for points deducted) · The third wave of the design review of 2026-12-26 · Follows D-016, D-038, D-139, D-171, D-303 · Touches rules 3, 5 and 6

**Context.** A league's page could say how likely each club is to win or go down. It is asked of the model, which forecasts single matches seven days ahead and has never been measured further. Of 49 competitions 26 are leagues; in 11 of them today the fixture list is whole, one table decides, and the model forecasts better than a guess. Points deducted and all but one league's tie-breaks are not stored. The leader at half-way ended first in 68% of 92 past seasons, so a plain count is already hard to beat.

**Decision.**
1. A simulation of the rest of a season is written in `apps/model` for the lab alone: the day's fit, a drift of strengths learned from 2021/22 and 2022/23, 10,000 runs from a stated seed, the league's own tie-breaks and deductions from a committed list with sources.
2. It is judged once, at a quarter, half and three quarters of each season, on 2023/24 to 2025/26 and on 2011/12 to 2019/20 of nine leagues, whose files are read for the run and stored nowhere (rows added to the lab store would move its own Elo), against (a) how past seasons ended from the same place and gap and (b) the same simulation with strengths from the table alone.
3. It passes when all hold: matches over eight weeks ahead beat the league's own shares by D-139's interval; the log loss is below (a) with the paired interval over league-seasons wholly below zero, and not above (b); the calibration slope's interval contains 1, with at least nine in ten of the 95% claims and at most one in ten of the 5% claims coming true; worse than (a) in at most a third of the leagues with five seasons. Title and relegation pass or fail apart.
4. Failing the first gate ends the work. A second look needs new seasons and is named a second look.
5. Passing allows a further decision, not a page: stored versions that are never changed, with their inputs, strengths and seed; four weeks in secret; then a league at a time, from a season's start. Cups, leagues that split, play-off titles, leagues with an incomplete list, and leagues where the model is no better than a guess stay out until each has its own rule and its own measurement.
6. If it is ever shown, it is the statistical model's, with its version and time. "Certain" and "impossible" come from arithmetic only.

**Rejected.** *Building the tables and the nightly job now*: a store and a job for a product that may fail its first gate, and one season's 11 champions judge nothing. *Judging on this season live*: the same. *Stored match forecasts as the source*: seven days. *A mark chosen after a first run.* *The provider's own predictions or bookmakers' prices for the title*: not ours to show as the model's (rules 2 and 6).

**Consequences.** `apps/model/fmip_model/season/`, `apps/model/fmip_model/backtest/season.py`, a report under `apps/model/reports/`, `docs/15-model.md`. The run writes to `fmip_lab` and the operator's report folder, never to `fmip`.

---

**Verdict (2026-12-29, T-2429; one run, `apps/model/reports/season-outlook/`).** 117 league seasons were judged (112 for relegation), with a drift of 0.06 a week.

| Mark | Title | Relegation |
|---|---|---|
| 1. Matches over eight weeks ahead | met: 0.073 below the league's own shares (21,164 matches) | the same |
| 2. Better than past seasons / than the table alone | met: −0.185 (−0.285 to −0.086) / −0.099 | met: −0.011 (−0.019 to −0.003) / −0.024 |
| 3. Honest | **not met**: slope 1.173 (1.002 to 1.433) | met: 0.896 (0.793 to 1.031); 111 of 117 sure ones, 30 of 3,991 unlikely ones |
| 4. Broad | met: worse in 1 of 9 leagues | met: worse in 2 of 8 |
| | **Not passed** | **Passed** |

- *The title does not go further.* Its chances were too cautious: what they called likely came true more often than they said. It missed by a hair, and the mark is not moved for that: point 4 holds, and a second look waits for seasons this run has not seen (2026/27 on).
- *Relegation may go to a further decision*, as point 5 says, and to no page. The gain over past seasons is small (about a twentieth of the loss). On the 71 seasons before 2020/21 alone its interval reaches zero (−0.018 to 0.001), and in Portugal and Turkey past seasons did better. Whoever decides should weigh a store, a nightly job and four weeks in secret against that.
- *Changed before the run, none of it on a judged season:* the older files are read for the run and stored nowhere; twelve deductions, clubs of awarded matches paired by hand and the marks' whole-number comparisons came from the review of the code. Five of the 148 listed seasons were left out, with their reasons in the report.

---

## D-656 — The Europa League's and the Conference League's league phases are marked as the Champions League's is, each from its own regulations

**Status:** Accepted · 2026-12-29 · shown to visitors after the maintainer's yes on pictures · **Tasks:** T-2095 · Approved with the competitor pass of 2026-12-11 · Extends D-381, D-378

**Context.** D-381 marked the 36-club table of the Champions League only, keyed by our own code. The Europa League and the Conference League have the same shape and said "places not in our records".

**Decision.**
1. Two entries join `league-zones.json` for 2026/27, `UEL` and `UECL`: places 1 to 8 go to the round of 16, 9 to 24 to the knockout phase play-offs, 25 to 36 are out. The source of each is Article 17 of that competition's own regulations on documents.uefa.com. The Conference League's clubs play six matches, not eight.
2. The codes are set by migration `1765905000000` on the two competitions found by the provider's id in `provider_mapping`, never by a name.
3. What the provider calls their "Round of 32" is the knockout phase play-offs, as in the Champions League (T-1763): eight ties, and the eight best clubs of the league phase are not in them. Another competition's Round of 32 keeps its name.
4. A new season needs its own entry from its own regulations; until then its table says that no places are listed.

**Rejected.** *One entry for the three*: their regulations are three documents and one of them plays six matches. *Copying the places to earlier seasons*: not read, so not stated (rule 3).

**Consequences.** Clubs level after goal difference and goals scored are listed by name here, while UEFA counts more (Article 18); the note under the table says so.
---

## D-657 — A match that moved leaves its old day in the training store, and a load that read too little takes nothing away

**Status:** Accepted · 2026-12-29 · **Tasks:** T-2436 (arc-2026-12-29-01) · Extends D-083, D-111 · Touches no stored forecast (rule 5)

**Context.** Our own records are written to `training.match` by division, day and the two clubs. A match put on another day, or taken out of our records, was written again on its new day and stayed on the old one: three rows of 17,916 between leagues on 2026-12-29, one of them a result counted twice in the fit across leagues and in our own Elo.

**Decision.**
1. A load of our records reads its whole division, so when it succeeds the rows it did not write are taken away, in the same transaction.
2. When more than 20 rows would go, or for a small division more than 5% of what was read (three may always go), nothing goes and the log warns: that is not matches that moved but a load that read too little, or a competition taken out of training, which someone should look at.
3. The log says each time how many rows went, as a warning, since the service prints nothing lower.
4. The next daily fit and the next computation of our own Elo read the store as it then is. Forecasts already stored keep their inputs and are not changed.

**Rejected.** *Deleting the division before each load*: a load that failed half-way in its reading would leave the model with nothing. *Marking the rows instead*: every reader of the store would have to know the mark.

---

## D-658 — Twenty more robots use the whole site as members do, labelled, counted nowhere, and removable

**Status:** Accepted · 2026-12-29 · **Tasks:** T-2441 to T-2472 · The maintainer's request and answers of 2026-12-29 · Beside D-610, which stays as it is for the twelve · For this crew alone, points 4, 5, 8 and 11 of D-610 and D-612 do not hold · Touches CLAUDE.md rules 3, 5, 6, 8 and 10

**Context.** The maintainer wants robots that use everything a member can, with real members too, to find what does not work, and wants to be able to take all of it away again. Asked on 2026-12-29, the maintainer chose: active for everybody and with everybody from the first day, since the site is a trial and its seven members are the team; and the words from the language model the server already has, to be compared later. The twelve robots of D-610 only predict, by fixed rules, and the database closes everything else to them. The code reads the tables a crew would open at 222 places in 42 files, most of which never ask what kind of account a row belongs to.

**Decision.**
1. `user_account.kind` gets a third value, `crew`. A crew account has no e-mail, country, password or accepted rules, and a username `agent-crew-…`. It never changes kind.
2. The database refuses a crew row in every guarded column that is not on one list, `crew_open_columns()`. Ratings, points, achievements, grants, roles, sanctions, passwords, pushes, briefings and campaigns are not on it.
3. The label stands wherever a crew member is named. The community's consensus, members' ratings, boards and every measure of people count people only. Where both are shown, they are two numbers.
4. The crew acts through the site's own routes, from inside the API process, one act at a time, with a session only the server can issue. Every act is journalled with its answer, its time and what refused it.
5. Code decides who does what and when, from written traits and a seed. A language model writes only the words, and each text is checked before it is posted: no claim to have watched, been there or be human, no betting word, nothing that is not in its facts.
6. The crew writes to, and answers, only members on a named list, which begins with the members of the day it starts. Only their words may reach the model. The list stays until the privacy notice is published. One person gets at most two approaches and twelve answers a day from the whole crew, and a room with only robots in it at most twelve messages a day.
7. What the crew does reaches a member inside the site only, never by push or e-mail.
8. A crew member's pick is held back until the lock or the reader's own pick, as a robot's is (D-649). An analysis states its writer's pick, a robot's as a member's does: it is read once an editor publishes it.
9. All of it can be removed, the activity alone or with the accounts, from a preview, with a reason, audited. Eight tables that refuse deletion let a crew author's row go while a removal is running, and no other row. A person's words are never deleted: a crew message a person answered stays as "removed", and a group that people joined passes to a person in it, a moderator before whoever has been there longest. An account that such a line still names is kept without its name, and goes with the first removal of accounts after which nothing names it. A robot whose account stays stays in the private conversations a person wrote in, so that it can answer there if it is started again. The crew's own journal, without any member's words, stays on the console for 90 days more, and so do the ids of whom an act was with; after a removal that was given up as well, since part of what they said is gone by then. Its start, what became of each group, and its end are each on the audit record under the administrator who asked.
10. The crew can be stopped at once, one or all, on the console. Starting a removal stops each of them too, with its own line in the audit. Its calls to the model have a daily ceiling. A text begins only in a minute in which nobody has asked the model, and its second try is the one other call: the plan answers two a minute for the whole site (measured, T-2484). It waits its turn before it reads what it speaks about. What one of them wrote to one member in private, and the name of a group that is not public, are shown on the console to a linked administrator alone.
11. A match conversation is opened by an administrator, as before: the console proposes up to five matches a day. The whole crew writes one analysis a day at most.
12. No crew account exists in production before the guards, the specs and the reads that count people are deployed (T-2441 to T-2450) and a removal has been tried on a copy.

**Risk accepted.** Twenty robots will write more than seven people, and a visitor will see mostly robots until members come. The check of the words is patterns and lists: it cannot see a player's name in Persian, which has no capitals, nor what is said of a side in words alone, and it holds a figure to what it counts and to its side only in the usual ways of saying it (T-2488), so a wrong line can be posted. A read that forgets the crew gives a plausible wrong number; the source list and the third world of the spec are the answer, not a guarantee. The crew meets the API's faults, not the pages'. The lawyer's answer asked for in T-2390 covers the crew too, and by the maintainer's word does not hold it back.

**Rejected.** *Marking the crew inside `kind = 'robot'`*: the sentence "a robot only predicts" would stop being true in 46 guards and three specs. *Calling the services directly*: it skips the rules that live in the controllers and finds nothing. *Letting the model choose the acts*: no ceiling, no comparison, and one bad answer could write to anybody. *Granting the crew the contributor's right*: a grant cannot be undone and shows a badge. *Only marking its words as removed*: the conversations would fill with removed lines and the picks would stay.

**Consequences.** Every new table with a member in it is decided for three kinds. `AuthUser.email` and the country can be empty. Changing who the crew may talk with is a change on the console with a reason. A backup restored after a removal brings the crew back, and the removal is run again.

---

## D-659 — A member the crew may not talk with is refused as `robot_not_open`, the third 403 with a code of its own

**Status:** Accepted · 2026-12-29 · **Tasks:** T-2460 · Follows D-658 point 6 · The third exception to D-108, as D-462 asks

**Context.** Until the privacy notice is published the crew talks only with the members on its list. A member who is not on it can still find a crew member's page and ask for friendship, write to it or invite it into a group. D-108 has every 403 answer `forbidden`, whose sentence begins "You are not allowed to"; that would read as something the member did.

**Decision.**
1. A friend request, a private message and a group invitation between one of the crew and a person who is not on the list answer 403 `robot_not_open`, in both directions. The page shows its own sentence, in the reader's language: for now this robot talks only with a few members who are trying it out.
2. It is asked by the routes themselves, from the list as it stands at that moment, not by the crew's plan.
3. The answer says nothing of the list: it is the same for every member who is not on it.
4. When the list goes, the code goes with it.

**Rejected.** *Answering `forbidden`*: the wrong sentence, and the crew's journal could not tell this refusal from a fault. *Letting the invitation through and declining it*: the member waits for an answer and is never told why.

**Consequences.** `ApiError.error` gains `robot_not_open`. A fourth exception needs its own decision.

---
## D-660 — A social post Buffer answers late counts as what it turns out to be, not as an error

**Status:** Accepted · 2026-12-31 (the maintainer's choice) · **Tasks:** T-2495 · Amends D-427 point 6 · Follows D-523

**Context.** The maintainer opened "Change level" and found "Automatic" locked for every kind. A kind becomes eligible after 14 clean posts in a row, and D-427 ended the run when the network did not answer in time, whatever was found later. Buffer reads the picture or the clip from our server before it answers, and seven times between 14 and 31 December it took longer than we wait. All seven posts had gone out within a minute. The job found five of them in Buffer's list five minutes later (D-523), and the first two, clips of 14 December, the next day, when that job first ran. Each had already set its kind's count to zero. By the rule below the verdict posts stand at 21 and the forecast clips at 13.

**Decision.**
1. No answer (`unknown`) changes neither the run nor the level. The run waits until the post is settled, by the job from Buffer's list or by a person.
2. Settled as published, the post counts like any other: one more if nobody edited it. Settled as refused, it is a publishing error: the run ends and an automatic kind goes back to approval.
3. A post nobody has settled an hour after its claim is a publishing error too, once, audited as `social.unanswered`. So a kind that is automatic never goes on for more than an hour over an answer nobody has seen. If the post is settled later, that settlement counts by point 2.
4. Making a post waits 90 seconds for its answer, for a card as for a clip. Every other request to Buffer waits 15.
5. The counts the old rule cost are worked out again from `console_audit`, once, by a migration, with every end the rule knows: an edit, a rejection, a refusal, an edited post that went out, a post unsettled for an hour. It raises a count or leaves it, and never touches a level. Each count it changes has its audit row (`social.recount`).
6. The rest of D-427 stands: 14 in a row, a reset by an edit, a rejection or a refusal, only the owner raises a kind, with a reason, and the database holds the 14.

**Rejected.** *Lowering the 14*: the number was not the fault. *Only waiting longer*: a dropped connection would still end a run over a post that went out. *Letting an unanswered post never count*: an automatic kind would go on publishing while nobody knows what became of the last one.

**Consequences.** One kind, the verdict posts, becomes eligible at the release; the forecast clips are one clean post short of it. The console says how many more clean posts a locked kind needs, and what counts as one.

---

## D-661 — The first pictures of competitors are taken by the engineering session by hand, from two sites whose terms do not forbid it; thirty pages become links only

**Status:** Accepted · 2026-12-31 (the maintainer's request) · **Tasks:** T-2496 · Amends D-620 points 1 and 7 · Points 1, 2 and 4 replaced by D-663 · The business adviser's paper of the day is not legal advice

**Context.** The maintainer asked the engineering session to take the pictures of the competitors' page itself. D-620 had them taken by people and named no program. The business adviser read the terms again, this time asking who holds the camera: most of these sites forbid any automated means, and a browser driven by a program is one even for a single picture. Only Varzesh3 and Tarafdari showed no such bar. The same reading found that some sites also forbid a copy taken by a person.

**Decision.**
1. On the maintainer's request the engineering session may take a picture in its own browser, one page at a time, of our own site, of Varzesh3 (no address with a query) and of Tarafdari (nothing under `/sites/default/files/`). Signed out, cookies declined, no terms accepted, no names, faces or messages of users and no writers' names, and through the console's own form, where the maintainer had signed in himself.
2. It takes none of any other site, of a social network or of a store, and none of a site that answers a program with a refusal or a robot test. A person adds those that are `by_hand`.
3. Nothing is taken on a schedule, by a script on the server or by an agent of the team. D-620 stands on that, on embedding, on signing in and on agents not reading the pictures.
4. Thirty pages become `link_only`, by a migration with an audit row each. Twenty-two because the terms, read that day, reach a person's copy: Superbru 2, Sports Mole 5, GOAL 5 and the App Store 10, also for competitors whose own site is `by_hand`. Eight because a search index says so of terms we could not open: 365Scores 6, Forebet 1, WhoScored 1. A person who reads those terms may set a page back on the page itself.

**Rejected.** *Taking a picture of every site once, slowly*: the clauses are about the means, not the number. *Leaving the thirty as they were*: the console would go on asking people for pictures its own rule (D-620 point 2) refuses.

**Consequences.** 27 pictures were added on 2026-12-31: ours 14, Varzesh3 9, Tarafdari 4. They go after 180 days like any other.

---

## D-662 — The forecast practice page: a person sets how much of each kind of data's learned effect is used; past matches are practice, coming matches judge, and nothing on the site changes by it

**Status:** Accepted · 2027-01-01 (points 1, 3, 4, 5 and 7 carry the maintainer's four answers, «بله، شروع کن»; the rest is how it is built) · **Tasks:** T-2498 to T-2512 · **Follows:** D-009, D-014, D-082, D-139, D-303, D-334, D-517, D-620 · Touches CLAUDE.md rules 2, 3, 5, 6 and 10

**Context.** The maintainer wants a console page where a person chooses data, says how much each counts, and sees the result on past and coming matches. On 31,807 of our own league matches, shares that add up to 100 did worse than team strength alone; a dial on each family's learned effect did best (72.8 against 68.1 points; a point is 0.001 of log loss). The best of 100 chance settings looked 3.7 points better in the season it was picked on and was 1.6 worse in the next two. So the page must count tries, and only matches not yet played can judge.

**Decision.**
1. **The dial.** Each kind of data (a family; 23 of them, made of 35 numbers) has a dial from 0 to 150%, in steps of 5, on the effect the machine learned for it in log-odds, with team strength as the base; strength's own dial runs from 50 to 150. There are no shares. A family at 0 is not in the fit at all, and each number first loses what team strength already says, so 100% is what this kind of data adds beyond strength. Everything is measured against strength alone.
2. **The practice table is made in editions.** An edition holds every past match's numbers, and for each half-year the sums of a fit made only on earlier matches, from which a run solves the weights of just the families it uses (within 0.2 points of the whole fit, and in under 0.1 s); and the same for coming matches. It is never changed. A new one is made only when a family is added or corrected, or a half-year closes, with a reason. A run names its edition, so it can be recomputed. A match may know only the matches that kicked off before 21:00 UTC on its eve.
3. **Runs.** A result is shown only after its run is stored, with a number. There is one count for both founders, all editions, leagues and periods, and it never starts again. The bar a gain must clear rises with it. The bar is Student's point of 0.05/(t(t+1)) for run t, by weeks of matches, so that the chance of ever calling chance a gain stays under one in twenty however many are tried; a gain under one point is not called one. There are four answers: better, worse, no difference seen, and too few matches (under 2,500, or 40 weeks). An answer is final. The same question asked again gives the stored run and is not counted.
4. **Coming matches.** Either founder may freeze a run's setting into one of five shared places. Before each match its forecast is recorded, and the database refuses a change of a run, a setting or a forecast, and a forecast once the match has begun. The page shows the number of matches so far and nothing of the result until one verdict, after 1,000 matches. The first five settings ever frozen are held to 1% each, and the n-th, for n over five, to 5%/n. The half-year from 2026-07-01 on is sealed: no run is scored on it.
5. **The road to the site.** A "better" is a candidate and no more: D-139, shadow (D-082) and the maintainer's yes. The page has no button for it.
6. **Apart from the site's model.** Nothing here writes to the forecast tables, the training store, `model_version` or the evaluation, and nothing outside reads `practice_*`. The verdict reads the published forecast of the same matches, through the forecast module's public service, as one more line to compare with.
7. **Bookmaker prices** are a line to compare with, on the matches that have one (53%), never a family and never shown for a match (D-303).
8. **A family's definition never changes in place.** A corrected one is a new version beside the old, which stays while a frozen setting uses it. Expected goals are not read by this code before the result of D-334's test.
9. **Where it runs.** `apps/model/fmip_model/practice` makes editions and, twice a day, the numbers for coming matches, in a container of its own started by a timer of the server (D-517); the model service has no part in it. The API's module `practice` does the arithmetic of a dial, for runs and frozen settings alike. A console session is needed for everything; no agent and no command line runs or freezes. Each change has its audit row and its ceiling.

**Risk accepted.** 1,000 matches catch a bad setting, not a usual gain: the whole benefit measured on the past (7 points for all 23 families) would be seen about one time in seven. Most verdicts will be "no difference seen", and the page says so before a setting is frozen.

**Rejected.** *One stored effect a family, from a fit on all of them together*: a setting of few families would be undervalued (shots 4.1 points instead of 5.9). *A new table every night*: two runs of different days would not be on the same matches. *A schema of its own*: the API's rights, the backup's count, the restore drill and the append-only check know only `public` and `training`. *The features in TypeScript*: a winner needs them in Python for D-139. *Arithmetic in the browser*: the count could be passed by. *Not storing the forecasts, since they follow from stored inputs*: a later fault in the arithmetic would rewrite them.

**Consequences.** Seven tables, two ceilings (each with its own route's migration), one timer, no backfill, about 6 MB an edition. Nothing is deleted while the page lives. It is removed by stopping the timer and dropping the module, the package and the seven tables; nothing else refers to them.

---

## D-663 — Every competitor's page may hold pictures, and the engineering session takes them: the maintainer's decision and responsibility

**Status:** Accepted · 2027-01-01 (the maintainer: "on my own responsibility, go and add all the pictures yourself") · **Tasks:** T-2516 · Replaces points 1, 2 and 4 of D-661; amends D-620 points 1, 2 and 7

**Context.** D-620 and D-661 left 65 pages as links only, because the terms of those sites limit a copy, even one a person makes (for eight of them a search index says so; nobody has read those terms), and named two sites the engineering session may photograph. The maintainer has read which sites and why, and wants the page complete.

**Decision.**
1. Every page of the list may hold pictures. What a site's terms say stays in the page's `terms_note`, with the maintainer's decision beside it. A migration does it, with an audit row each, and leaves a page a person has set. A page added later may hold pictures too, an X account among them, unless the person who adds it says it is a link alone.
2. On the maintainer's request the engineering session opens each page, one at a time in a site and signed out, again only when the picture came out empty, and adds it through the console's own route, in the maintainer's session. Optional cookies are declined, and a window the site lets a visitor close is closed.
3. It signs in nowhere, accepts no terms and answers no robot test. A site that refuses the visit or asks for a sign-in is left for a person, and the page says it has no picture yet.
4. Unchanged: the pictures are seen only in the console, by its people, for 180 or 90 days; nothing is taken on a schedule or by the server; nothing is embedded; no agent of the team reads them; no names, faces or messages of a site's users, which are cut out of a picture before it is added. Of D-661's two sites, the limits on addresses stay. A writer's name in a page's own byline may be seen: it is the public page.

**Risk accepted by the maintainer.** A site may object to the copy or to the visit. The answer is then to take its pictures away on the page and set it back to a link, which takes a minute.

**Rejected.** *Changing 65 pages by hand on the console*: an hour of the same form, and the same rows in the audit.

**Consequences.** One migration, no new table. A page goes back to a link alone only when it holds no picture.

---

## D-664 — The simple checks of the six-hourly follow-up are the watchdog's, on the server

**Status:** Accepted · 2027-01-01 (the maintainer: yes to moving them) · **Tasks:** T-2515 · **Follows:** D-095, D-517

**Context.** A scheduled task on the maintainer's computer opened a Claude session every six hours to ask the production database whether the ingestion repeated an unexpected error, whether the tables agree with the provider, and whether the next cup rounds have their stage. Each is a query and a rule. With the computer off, nobody asked.

**Decision.**
1. Three watchdog conditions, read every minute like the others: `ingest_errors` (the same unexpected error of one job three times in six hours), `table_behind` (a club's matches played differ from the provider's table in the last twelve standings runs, or a current season has been played without a complete table) and `stage_gap` (a cup match of the next seven days in a round no stage holds, in a season that has stages).
2. The errors that are usual are named in the code, each with the condition or the queue that already holds it. A new usual one is added there.
3. One key for every job: while one error is open, another's first one sends no mail of its own; the page shows the worst, and the next level says so.
4. What needs judgement stays with a session: choosing a new stage's kind, legs and order, and reading the pull requests.
5. The task on the computer goes on beside the new conditions until both have said the same for a week, and is then made smaller or switched off.

**Rejected.** *A session on the server*: it needs a model's key there and money a call, for three queries. *Alerting on the first error or the first gap*: the provider's table moves before our result does, so every match day would alert; the thresholds are from thirty days of production's own runs.

**Consequences.** No table, no job, no migration. Three queries of about 5 ms a minute.

---

## D-665 — The practice command has a database role of its own, and a password for each run

**Status:** Accepted · 2027-01-01 · **Tasks:** T-2506 · **Follows:** D-563, D-662

**Context.** The command that writes the practice page's table of past matches and, twice a day, its matches to come runs in the model's image, which connects to the database as its owner. What kept it to three tables was its own text. From a timer it would have run so every day, unwatched.

**Decision.**
1. A role `fmip_practice` reads the eleven tables the numbers come from, two columns of a person and of a run's and a setting's rows, and adds rows to `practice_edition`, `practice_column` and `practice_coming`. It changes and deletes nothing. `deploy/practice-role.sql` is the whole list: it takes back what was given besides, and keeps nothing if the role may still do more.
2. It has no password and cannot log in. `scripts/data-jobs/practice.sh` gives it one for a run, good for 45 minutes, hands it to the container by name in the environment, and takes it away at the end. So there is no new secret in `.env`, none to turn over, and a copy of the database or of the file brings no way in. One run at a time, by a lock of its own: a second one waits five minutes, and then gives up before it touches the first.
3. The API's role no longer adds to those three tables: it reads them.
4. `bash deploy/app-role.sh` sets both roles, once and again after a restore. An edition is made by hand through the same script, never as the owner.

**Rejected.** *A second password in `.env`*, as the API's role has: one more secret to keep and turn over, for a command that runs two minutes a day. *The owner with `SET ROLE`*: the command could set it back.

**Consequences.** One file of grants, one script, no new environment variable. A new table the numbers read is added to the list with the code that reads it; the model's test runs both commands as the role and fails without it. The model service itself still connects as the owner.

## D-666 — A frozen setting's one verdict: by days of matches, two days after its count is full, kept with the matches it was made from

**Status:** Accepted · 2027-01-01 · **Tasks:** T-2510 · **Follows:** D-662

**Context.** D-662 gives a frozen setting one verdict after 1,000 coming matches, held to 1% for each of the first five settings and to 5%/n after them. It left open how the error is measured on so few weeks, which day is the last one, what becomes of a match that was put off or corrected, and what the site's own forecast is compared on.

**Decision.**
1. **When.** Day D is the first whole UTC day by which the matches needed are counted. The verdict is on every match counted up to the end of D, and is made two whole days after D, so that late results are in. Nobody is shown a result before it, and it is made once: it, the setting's end and the audit row are one transaction.
2. **What counts** is a league match of the edition's leagues played to its end, with the setting's forecast written before it began, for the day and the way round it was really played. Matches put off to another day, broken off, awarded or without a result in time are left out and counted as such; a match with no forecast in time is counted as missed. Over a tenth missed is said beside the verdict.
3. **The error is between days, not weeks.** A thousand matches hold about fifty days and only seven weeks. A gain is the mean of a match's points; its range is as many standard errors as Student's point for the setting's own level, with a degree less than there are days. "Better" is a range wholly above zero, "worse" one wholly below. A run's least gain of one point is not asked here: that guards against many tries, which the level does here.
4. **Two comparisons:** strength alone, whose answer is the verdict, and the machine's setting. Both are worked out from the same stored numbers and the same fit as the setting's own forecasts, so a setting that is the machine's own says exactly zero against it. Where a setting is better than strength alone and worse than the machine's, the page calls the machine's setting the candidate, if there is one.
5. **The site's published forecast** is a line with no answer: the newest one computed when the match's numbers were stored, on the matches that had one. It is read through `ForecastService.publishedAt` and nowhere else.
6. **It can be worked out again.** The rows and the endings it used are kept with it. A result corrected later changes neither the verdict nor the page.

**Risk accepted.** On windows of past matches with the gain taken out, a level of 1% was crossed 2.6% of the time at 1,000 matches, since a gain drifts between months. The page says so of each of the two answers: "up to about 3 times in 100".

**Consequences.** The match's score is read in one file of the practice module, and a test holds it there. Nothing on the site changes by a verdict.

---

## D-667 — The site's method over the past is walked from our own records, as the page's other lines are kept

**Status:** Accepted · 2027-01-01 · **Tasks:** T-2511 · **Follows:** D-303, D-662, D-665

**Context.** The approved practice page sets a run beside the site's method on the same past matches. The site's own forecasts began in 2026 and are immutable (rule 5), so for the years before they cannot be that line, and nobody may make them up afterwards. The training store the site learns from holds the eleven big leagues from 2023 only, and the published fit climbs without a gradient: a walk of four seasons was put at 10 to 20 hours.

**Decision.**
1. `fmip_model.backtest.practice_line` walks the published version's file (0.7.0: its constants, its window of 1,100 days, our own Elo as its prior) over our own finished matches, by our ids, for every league it forecasts. It is fitted anew for every day with a match, from what kicked off before 21:00 UTC on the eve, as the page's own numbers are.
2. It climbs the same objective with its exact gradient, and a test holds the two ends to each other, and the walk to what the service itself answers. The site's own fit is not touched. The walk takes minutes.
3. Its chances are two columns of an edition, as a bookmaker's price: a line to compare with, never an input. They come as a file, so that the page's arithmetic still imports nothing of the site's model; the version walked is written with the edition's reason. A file that is not a whole walk (a league with a part of its matches, or few of all) is refused, since an edition cannot be taken back, and so is a version that recalibrates its chances, which the walk does not do.
4. A league the published version does not forecast (Austria, Poland and Qatar), a club our records had never met before that day (81 matches), and a match put on another day since the walk have no line, and the page says "limited".
5. The page names it the site's method on past matches, never the site's forecast. What the site really said before a match stays a line of its own, on coming matches only.
6. Nothing of the sealed half-year is walked.
7. Two things about the line are known and said here. Its past is shorter at first: our records of most leagues begin in the autumn of 2020, so 28% of its matches, those of its first season and a few months, were answered with less than the window the site now has, which is against it. Its constants by league and its list of leagues were chosen with the seasons from 2024/25 on in sight, which is for it. Neither can be undone; the coming matches, where the site's own forecasts are the line, are free of both.

**Rejected.** *The training store as it is*: two of the four seasons would have no line in the big leagues. *Loading older seasons into it*: the site's own fits would then read them. *A new fit for the site*: another change, with another bar.

**Consequences.** A new edition carries the line; the first stays as it is, and its runs too. When the site publishes another version, the line is walked again for the next edition.

## D-668 — The images are still built on the server, behind the site

**Status:** Accepted · 2027-01-01 · **Tasks:** T-2525 · **Follows:** D-048, D-490

**Context.** A rollout on 2026-12-30 made pages take up to 9.6 s for about five minutes, with 303 MB of memory left (ops-2026-12-30-01). The build's own processes get Docker's default share of the two cores, 100 each, and three images compile at once; the web container has 59. The limits of D-490 order the containers among themselves and say nothing of a build. The cores are not all of it: beside four busy processes `/en` took 0.41 s with them in the slice below, 0.52 s without, 0.33 s with none (six asks each, 2027-01-01). The memory of two Node builds at once, and the swap they push the site into, is taken for the larger part.

**Decision.** `rollout.sh` builds the four images one after another in a systemd slice, `fmipbuild.slice`, with a tenth of the weight of the slice that holds every container. It is a share, not a limit: on an idle server each image builds as fast as before, and the four of them longer, as one waits for another. Where the slice is not active the build is as it was, so a new server needs nothing first.

**Rejected.** *Building in CI and pulling*: a registry, and a credential for it on the server, for a build that is minutes a day; to be looked at again if the measure below is not met. *A BuildKit builder in a container of its own*: limits are easy there, but it has another cache on a disk that builds filled once (T-1344), and every image is carried over as an archive. *Only deploying in quiet hours*: done already where it can be, and a fix cannot always wait.

**Consequences.** A build takes longer, and longer still while the site is busy. The match guard asks once, before it, and looks 30 minutes ahead: a rollout is started with that in mind. The next rollouts are measured: `/en` under 2 s all through the build, and the build's own minutes.

**Measured** in the first rollout of this kind (2027-01-01, 21:58 UTC, 35 asks eight seconds apart): `/en` took 1.30 s at most and 0.41 s in the middle during the 5 min 6 s of the build, and 2.00 s once, when the new web container had just taken over. At the least, 329 MB of memory were free while the web image was built, with 1.3 GB in swap, so memory is what the next one is watched for.
