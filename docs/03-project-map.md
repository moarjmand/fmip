# Project map

**Purpose.** This file exists so that neither a human nor an agent has to scan
the repository to find anything. Read it first, whole; it is the index, and the
detail lives in one file per area under `docs/map/` (D-530). Open only the area
file you need, or search it: `grep -n "src/modules/news" docs/map/api-modules-g-n.md`.
For the exhaustive list of every tracked file with its own header line, see
`docs/17-file-index.md` (generated); for why something is built as it is, the
decision index in `docs/00-decisions.md`.

**Maintenance rule.** Any PR that adds a file, removes a file, or moves a
responsibility must update the row in its area file below in the same PR. A PR
that does not is incomplete. A new area (a new app, package or top-level folder)
also gets a row in the table below.

**A row** is one file or folder, at most about 300 characters: what it is, its
responsibility, its task and decision ids. The history of a change goes in its
decision and its task row, not in the map. Older rows are longer; shorten one
when you touch it, never by dropping a fact that is nowhere else.

Entries marked *(planned)* do not exist yet.

---

## Areas

| File | Area | What it covers | KB |
|---|---|---|---|
| [`docs/map/top-level.md`](map/top-level.md) | Top level | root files and folders: `CLAUDE.md`, `README.md`, `docker-compose.yml`, `deploy/`, `scripts/`, `.claude/` (agents, the finding tools, hooks), `package.json`, `turbo.json`, `.env.example`, `.github/` (CI, uptime, audit allowlist) | 52 |
| [`docs/map/docs.md`](map/docs.md) | docs/ | every file in `docs/`: what it holds and when to read it | 11 |
| [`docs/map/apps.md`](map/apps.md) | apps/ (overview) | one row per app (`apps/web`, `apps/api`, `apps/model`, `apps/renderer`) and the rows written at this level | 11 |
| [`docs/map/api.md`](map/api.md) | apps/api (outside the modules) | `apps/api` outside `src/modules/`: `scripts/` (backtests, load tests), `src/main.ts`, `src/app.module.ts`, the deploy specs, `src/security`, `src/cli`, `src/observability`, `src/database`, `src/text`, the Dockerfile, the dev scripts and the test conventions (database cleanup, settled picks) | 25 |
| [`docs/map/api-modules-a-f.md`](map/api-modules-a-f.md) | apps/api modules a to f | `apps/api/src/modules/`: activity, admin, agents-console, analysis, ask, briefings, campaigns, catalog, channel-post, consensus, console-acting, console-members, console-model, console-reminders, console-server, console-site, conversations, data-quality, delivery, failure-counts, fixtures, following-feed, forecast, founder | 103 |
| [`docs/map/api-modules-g-n.md`](map/api-modules-g-n.md) | apps/api modules g to n | `apps/api/src/modules/`: groups, health, homepage, identity, incident, ingestion, intelligence, locale-holds, localised-names, match-alerts, media, model-upset, moderation, moderation-assist, moments, news, notifications | 114 |
| [`docs/map/api-modules-o-z.md`](map/api-modules-o-z.md) | apps/api modules o to z | `apps/api/src/modules/`: panel, predictions, profile, rate-limits, rating-thresholds, reputation, retention, search, social, social-insights, social-publishing, standings, summaries, viewing, watchdog | 91 |
| [`docs/map/model.md`](map/model.md) | apps/model | the Python forecast model service: setup, training-store loaders, Dixon-Coles, backtest harness, FastAPI service, lab | 37 |
| [`docs/map/web.md`](map/web.md) | apps/web (outside routes, components and lib) | `apps/web` outside routes, components and lib: build and config (`next.config.ts`, `src/proxy.ts`, Dockerfile, lint configs, perf budgets), `public/`, `src/i18n` and its scripts, `tests/e2e` (journeys, a11y, RTL, SEO, budgets) | 25 |
| [`docs/map/web-routes.md`](map/web-routes.md) | apps/web routes | `apps/web/src/app/`: the App Router pages, layouts, route handlers, the console pages | 101 |
| [`docs/map/web-components.md`](map/web-components.md) | apps/web components | `apps/web/src/components/` | 114 |
| [`docs/map/web-lib.md`](map/web-lib.md) | apps/web lib | `apps/web/src/lib/` | 81 |
| [`docs/map/packages.md`](map/packages.md) | packages/ (overview) and packages/config | one row per package (`contracts`, `ingestion`, `db`, `console-publisher`, `social-video`, `ui`, `config`, the `training` schema) and `packages/config` (tsconfig, eslint, prettier) | 28 |
| [`docs/map/contracts.md`](map/contracts.md) | packages/contracts | the API types, enums and coverage states | 19 |
| [`docs/map/ingestion.md`](map/ingestion.md) | packages/ingestion | the normalised model, the adapter contract and the provider adapters | 31 |
| [`docs/map/db.md`](map/db.md) | packages/db | migrations, seeds, the migrate image, the database tools | 80 |
| [`docs/map/env.md`](map/env.md) | Environment variables | every variable in `.env.example` and what reads it | 32 |

## Which file a path goes in

- A path under `apps/api/src/modules/<module>/`: by the module's first letter,
  `api-modules-a-f.md`, `api-modules-g-n.md` or `api-modules-o-z.md`; anything
  else in `apps/api`: `api.md`.
- `apps/web/src/app/`: `web-routes.md`; `apps/web/src/components/`:
  `web-components.md`; `apps/web/src/lib/`: `web-lib.md`; anything else in
  `apps/web`: `web.md`.
- `apps/model`: `model.md`; another app, or a row about a whole app: `apps.md`.
- `packages/contracts`, `packages/ingestion`, `packages/db`: their own file; a row
  about a whole package, `packages/config`, or a package without a file
  (`console-publisher`, `social-video`): `packages.md`.
- `docs/`: `docs.md`. A new environment variable: `env.md` (and `.env.example`).
- The repository root, `.claude/`, `.github/`, `deploy/`, `scripts/`: `top-level.md`.

---

## Dependency rules

```
apps/web      →  packages/contracts, packages/ui
apps/api      →  packages/contracts, packages/ingestion, packages/db
apps/model    →  (independent; contract defined in packages/contracts)
packages/*    →  packages/config only
```

`apps/web` must **never** import from `apps/api` or `packages/db`. If a type is
needed on both sides, it belongs in `packages/contracts`.

---

## How to find things

| I need to… | Go to |
|---|---|
| Change what the API returns | `packages/contracts` first, then the module |
| Add a data provider | `packages/ingestion/adapters/` |
| Change the database shape | `packages/db/migrations/` |
| Change how a match page looks | `apps/web/app/[locale]/match/` |
| Change rating maths | `apps/api/src/modules/reputation/` |
| Change the forecast model | `apps/model/`; a collaborator starts at `docs/15-model.md` (candidate file + `scripts/model-backtest.sh`) |
| Add an environment variable | `.env.example` **and** `docs/map/env.md` |
