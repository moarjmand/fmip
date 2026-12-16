---
name: watch-baselines
description: Model-watch baselines as of 2026-12-14 (match-counted) - 0.7.0 published, 0.9.0 D-450 count 854/1000 (look ~12-21), drift first judgeable 12-28, calibration bands, competition counts, ruled-out alarms, guard/SQL quirks
metadata:
  type: project
---

Baselines at the 2026-12-14 watch. Every figure counts MATCHES (T-1772).

**Versions**
- 0.7.0 is PUBLISHED since 2026-11-13 (D-410). On 12-14: n=942, LL 0.9875, acc 51.8.
- 0.9.0 is in shadow under D-450 (one look, see [[recalibration-d450]]). Paired count 854 on 12-14, about 227-277 a week. The look is most likely at the 12-21 watch. Before it, report counts only and never compute its figures.
- Closed: 0.6.0 (n~869, LL 0.952), 0.7.0 pre-promotion shadow (n=700, LL 0.941), 0.5.0, 0.1.0. A late match or two still lands on them, which is harmless.
- The ledger entry `version_0_9_0_recalibration` is `running`, with counts only and due_on 12-21.

**Drift**
- The previous 28-day window reaches 300 on 12-25, so the first judgement is at the 12-28 watch.
- Weekly LL climbed: 0.928, 0.977, 1.013, 1.021, from the week of 11-16 to the week of 12-07. This is context, not a verdict.

**Calibration** (mod-2026-10-31-03 is `planned`, a person's status, so the watch writes no seen line)
- Since 11-30, no band with 100+ matches fails.
- away 40-50 is at the edge: n=119, gap -7.86, interval upper end 44.77 against 44.00 said. Its direction is reversed from October.

**Competitions** (0.7.0 published, bar 50)
- Championship was judged weak once on 12-14 (mod-2026-12-14-01): n=72, LL 1.089 [0.98, 1.20].
- Premier League: 49 matches, accuracy 42.9. It is judged at the 12-21 watch.
- Eredivisie 34, FA Cup 20.

**False alarms ruled out**
- The fall of `elo_used` from 98% to 71% is the cup mix. Division XL (cups) never uses Elo; all leagues use it 100%.
- Inputs are fresh: `input_snapshot.model_inputs.fit_date` lags kick-off by about 1 day.

**Where things are**
- `forecast.input_snapshot_id` points to `input_snapshot`, which has `model_inputs` (fit_date, elo_used, matches_used, history_from, data_completeness) and `request` (division, xi_strength).
- The fixture score column is not `home_score`; it is still unknown.

**SQL quirks after a promotion** (mod-2026-11-16-01): the paired and coverage blocks compare 0.7.0 with its own old shadow rows (n=29, coverage 170). The extreme-draw block mixes versions. Drill by version.

**Guard (team-guard) quirks**
- `finding.mjs` paths must be literal; a `$VAR` is refused.
- Python that writes files from a loop variable is refused (T-1984). Write evidence files with the Write tool, one file each.

**How to apply:**
- Use D-139's paired percentile bootstrap for a verdict: 2,000 resamples, numpy default_rng(1101), plain python run from a scratchpad subfolder.
- Edit the ledger with targeted Edit calls, never with json.dumps, which rewrites small floats.
- Run lab-check afterwards. A clean run says "N entries, M judgements, 0 left out".
