---
name: baselines
description: Growth baselines at 2026-12-14 and where schema pieces are
metadata:
  type: project
---

2026-12-14: 4 members, 1 staff, 1 deleted (dashboard snapshot is stale, 11-27, users=5). 9 predictions from 1 member (last 2026-10-09, 66 days). 2 follows; push 0.
Funnel 4 registered / 2 verified / 4 first run / 2 follow / 1 predicted / 1 returned. Sign-ups: weeks 09-28, 10-05, 11-09, 12-07 (one each). Both 11-09 and 12-07 members unverified (site mail down since 10-29, D-460).
Channel 28d: forecast 27, results 25, weekly_accuracy 2.
D-459 inputs (invitation date, E:/FMIP/data-audit/launch-internal-ids.txt) still missing on 12-14; launch-measure.sh not run.
signup_source_monthly: November closed with 1 sign-up (under 5); cells stay folded. snapshot.json is a list of {"set": ...} objects (community set has users, predictions); read with encoding utf-8.
No locale column on `session`; language only on user_account.preferred_language (cells under 5).
Scratchpad file names (e1.txt etc.) can be overwritten by other agents: use unique names. finding.mjs args must be literal paths, no $VAR (guard refuses).
Ad-hoc SQL goes through data-audit/run.sh. Runner's "unterminated quoted string" heading glitch is harmless.
