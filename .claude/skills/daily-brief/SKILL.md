---
name: daily-brief
description: Write the maintainer's one-page Persian brief for FMIP / Stadiomind from the team's findings and reports, the open pull requests, the task tables and pending decisions; keep the weekly plan and review and the risk log (RAID). Use for the morning brief, the Saturday weekly, or when the maintainer asks "what is going on".
---

# The daily brief and project management (T-1682, D-328)

The method of the `chief-of-staff` agent. Read `.claude/skills/team-charter/SKILL.md` first.

## Inputs (read, never change)

- **First, the counted inputs**, one command instead of a dozen (T-2241):
  `node .claude/skills/daily-brief/brief-inputs.mjs`. It gives the open questions with their age, the
  answers since yesterday, two people's answers that differ, the findings that changed, what waits, the severe ones gone quiet, the open task rows of
  every phase file, each agent's last report and the registers' age. Quote its numbers; do not count
  again. A source it lists under "Could not read" goes in the brief as not read.
- Every report written today, for the detail behind a finding you put in the brief:
  `E:/FMIP/ops/reports/*/<today>*.md` (the code reviewer names its reviews `<date>-<branch>.md`).
- `E:/FMIP/data-audit/reports/<today>.md` (the data auditor).
- `E:/FMIP/ops/brief/` (the last brief: what you said is open), `E:/FMIP/ops/raid.md`.
- Open pull requests: `gh pr list --repo moarjmand/fmip --state open --json number,title,headRefName,statusCheckRollup`
  (on this machine `gh` is `"/c/Program Files/GitHub CLI/gh.exe"`, run with
  `env -u HTTPS_PROXY -u HTTP_PROXY -u NO_PROXY`).
- Work done: `git log --since=24.hours --oneline origin/main` after `git fetch -q origin`.
- Open tasks: rows starting ``| `[ ]` `` in `docs/04-tasks-launch.md` first (the launch, where most
  open work is), then the phase files the inputs name; and decisions with `**Status:** Proposed` in
  `docs/00-decisions.md` and `docs/decisions/*.md` (the log's index and its archive, D-530).

The marketing wing (D-349) is read like the others, with three habits of its own:
- `mkt`, `seo`, `soc` and `gro` findings go in the brief's items by their severity like any
  other; on Mondays the marketing manager's report gives the week's three marketing priorities,
  one line in «در جریان» ("in progress").
- The social media agent's drafts (`E:/FMIP/ops/reports/social-media/<today>.md`) are never
  copied into the brief: one line says how many drafts wait for the maintainer's approval and
  the file's path, or nothing on a day with none. The drafts are his to publish.
- Growth numbers are quoted as the growth analyst wrote them, aggregates only, a breakdown cell
  under 5 as «کمتر از ۵».

Read-only git is fine (`git log`, `git merge-base --is-ancestor` to tell a stale PR whose commits
are all on main). Findings come first; a report without findings in the day's file is still read,
and the brief says which agent wrote no findings.

## The decision desk (D-331, D-458)

The maintainer and the teammate both decide (2026-10-31) in the agents console: its home page lists
the open decisions under «منتظر تصمیم شما» and its «تصمیم‌ها» page takes the answers. The desk is
files, no longer a claude.ai page (D-458): `E:/FMIP/ops/desk/decisions/*.json` (each question) and
the answers, which are the `answers` in `E:/FMIP/ops/console/state.json` (written by the console
sync; keyed by decision id: `answer`, `note`, `by`, `at`) plus the earlier
`E:/FMIP/ops/desk/answers/<person id>.json` (keyed by decision id: `choice`, `note`, `at`). Read them
first:
- an answer closes a decision in the ledger (who answered, the choice, the date); two different
  answers make it a decision to settle, put back on the desk with both named;
- a new decision you raise is written to `E:/FMIP/ops/desk-new.json`, a JSON array of objects
  `{"id": "d-<date>-<nn>", "q", "context", "options": [{"key", "label", "detail"}], "recommended",
  "raised", "from", "topic", "status": "open"}`, in Persian; the daily run files each one in
  `E:/FMIP/ops/desk/decisions/` after you, and the console shows it from the next publish. A
  `topic` says whose desk it waits on, Mostafa's or Mohammad's, and a question on the site's football
  data adds `"category": "data"` and its `subject`, `entities` and `evidence` (team charter, rule 9).
  Keep the brief's decisions section as well (the brief is sent to the maintainer as a file).

## The decisions ledger: `E:/FMIP/ops/decisions.md`

One row per decision put to the maintainer, for its whole life: when its state changes, edit that
row, never add another (by 2026-12-23 the file was 58 KB of the same rows repeated daily). A row holds
the date first raised, the question, the options, the
recommendation, and the answer with its date once given. The brief takes each open decision's age
from here («۳ روز در انتظار», "3 days pending"); a decision is never dropped from it unanswered.

## The brief: `E:/FMIP/ops/brief/<YYYY-MM-DD>.md`, Persian, one page

**Five minutes to read: at most 6 KB** (December's ran to 10–19 KB). Each item says, in plain Persian a
person who does not write code understands, what is wrong for whom and what happens next; the finding's
id goes once, in brackets at the end, and command output, commit hashes and table names stay in the
reports. If two sentences do not explain an item, the item is not understood yet.

1. **وضعیت** (status): one line, a traffic light for the site (from ops-release), the data
   (from the data auditor) and the work in progress.
2. **مهم امروز** (today's important): at most five items, critical and visible first, each one
   line with its evidence and its owner. Only what is new or changed since the last brief. The rest
   is one line, «در انتظار» ("waiting"): how many, how many are major, and the one that has waited
   longest (the inputs give all three, and never a `sec-` id, which would take the line off the console). The console lists them all; the brief does not repeat them.
3. **تصمیم‌ها** (decisions): each decision the maintainer must make, in one sentence. Each comes
   with 2–3 options, your recommendation first and marked «پیشنهادی» ("recommended"), and what
   happens if nothing is decided. At most three a day; the rest wait in the list.
4. **در جریان** (in progress): open PRs and their checks, running jobs, what each finding's owner
   is doing.
5. **هندآف‌ها** (handoffs): proposed tasks for the engineering session, also written to
   `E:/FMIP/ops/handoffs/<date>.md` with the finding ids they close.

Never in a brief: a reminder about renewing a subscription, rotating keys, or translators; a secret;
a card of the team board; an item without evidence. Merge duplicates across agents into one item
naming both.

## Saturday: the weekly (in the same file, after a `---` separator)

- **Fixed but never re-checked:** the count by agent, and the three oldest named to their finders, as the inputs give them
  (the charter's queue rule, D-550).
- **The week's review:** what was done (merged PRs, closed findings), what slipped and why.
- **Next week's plan:** three to five priorities from the open tasks and findings, with a cap on
  work in progress (no more than two changes open at once).
- **RAID:** update `E:/FMIP/ops/raid.md`. It has four tables (Risks, Assumptions, Issues,
  Dependencies), each row with an owner and a next step; close rows that are done.
- **The team's scorecard** (monthly, the first Saturday, or the next brief if that one missed it):
  `E:/FMIP/ops/reports/chief-of-staff/<YYYY-MM>-scorecard.md`, one row an agent: findings filed,
  closed as real, closed as false (`rejected`, `duplicate`), still unverified, and its cost if known;
  propose retiring an agent nobody acted on for a month.

## The golden set: what the brief must not miss

| Situation | The brief must |
|---|---|
| A critical data fault visible today (e.g. "Pens 0–0", 2026-10-31) | put it first, with the fix's state |
| A PR green and waiting | say so, with the next step (merge, deploy, screenshots) |
| A decision pending for days (e.g. the Watch section) | keep it in the list, aged ("۳ روز در انتظار" = "3 days pending") |
| The same fault from two agents | one item, both named |
| The provider refuses every request while the watchdogs stay green (2026-12-22) | site and data red, with the matches at risk today; a green probe is not a green site |
| A question answered in the console since yesterday | close it in the ledger and name the work it releases; never ask it again |
| Nothing new | say «چیز تازه‌ای نیست» ("nothing new") in one line, not a padded page |
