-- The data audit's invariants (T-1680, D-326): statements that must always hold.
-- Each query prints one row: check | severity | violations | sample (up to five subjects).
-- Run only through run.sh, which opens a READ ONLY session: nothing here may write.
-- A check reads our canonical tables only (rule 2) and says what it found, never the answer.
-- Add a check for every new class of defect found (the golden set, golden.md), with its
-- task id in the comment, and keep each query cheap: the whole file runs in seconds.

\pset footer off
\pset tuples_only on
\pset format unaligned
\pset fieldsep ' | '

-- R1 (D-317): a match that went to extra time stores 90' + extra time = the score after play.
-- The site shows a match breaking R1 or R7 with no score, its coverage limited (T-1819, D-414).
WITH x AS (
  SELECT f.id, c.name || ' ' || s.label || ' ' || f.kickoff_at::date AS label
    FROM fixture f
    JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
    JOIN fixture_score e ON e.fixture_id = f.id AND e.kind = 'extra_time'
    JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
    JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
   WHERE f.status = 'finished'
     AND (cur.home <> ft.home + e.home OR cur.away <> ft.away + e.away))
SELECT 'R1 extra_time_sum', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- R2 (D-317): a shoot-out follows a level score after play, over both legs where the tie had a
-- first leg: the same two clubs, season and round within 45 days before, itself not settled by
-- a shoot-out. A match level by itself is never a finding (MLS's best-of-three games are each
-- settled alone, though two of them may share a round).
WITH sh AS (
  SELECT f.id, f.season_id, f.kickoff_at, f.round, c.name || ' ' || s.label || ' ' || f.kickoff_at::date AS label
    FROM fixture f
    JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
    JOIN fixture_score p ON p.fixture_id = f.id AND p.kind = 'penalties'
    JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
   WHERE f.status = 'finished' AND cur.home <> cur.away),
legs AS (
  SELECT sh.id AS tie, sh.label, g.id AS fixture_id
    FROM sh
    JOIN LATERAL (
      SELECT sh.id UNION ALL
      (SELECT f2.id FROM fixture f2
        WHERE f2.season_id = sh.season_id AND f2.status = 'finished'
          AND f2.kickoff_at < sh.kickoff_at AND f2.kickoff_at > sh.kickoff_at - interval '45 days'
          AND f2.round IS NOT DISTINCT FROM sh.round
          AND NOT EXISTS (SELECT 1 FROM fixture_score p2 WHERE p2.fixture_id = f2.id AND p2.kind = 'penalties')
          AND (SELECT array_agg(team_id ORDER BY team_id) FROM fixture_participant WHERE fixture_id = f2.id)
            = (SELECT array_agg(team_id ORDER BY team_id) FROM fixture_participant WHERE fixture_id = sh.id)
        ORDER BY f2.kickoff_at DESC LIMIT 1)) g(id) ON true),
goals AS (
  SELECT l.tie, l.label, fp.team_id,
         sum(CASE fp.side WHEN 'home' THEN cur.home ELSE cur.away END) AS scored
    FROM legs l
    JOIN fixture_participant fp ON fp.fixture_id = l.fixture_id
    JOIN fixture_score cur ON cur.fixture_id = l.fixture_id AND cur.kind = 'current'
   GROUP BY l.tie, l.label, fp.team_id),
x AS (
  SELECT tie, label || ' ' || string_agg(scored::text, '-') AS label
    FROM goals GROUP BY tie, label HAVING min(scored) <> max(scored))
SELECT 'R2 shootout_after_level', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- R3 (D-322): the marked shoot-out kicks scored per side never exceed the shoot-out score
-- (critical: a kick marked that was not one, or a goal of play hidden); fewer is minor, the
-- kick the feed never stored (the one-short reading, D-318).
WITH k AS (
  SELECT i.fixture_id,
         count(*) FILTER (WHERE i.kind = 'penalty_goal' AND fp.side = 'home') AS home,
         count(*) FILTER (WHERE i.kind = 'penalty_goal' AND fp.side = 'away') AS away
    FROM incident i JOIN fixture_participant fp ON fp.id = i.participant_id
   WHERE i.in_shootout GROUP BY i.fixture_id),
x AS (
  SELECT f.id, k.home > p.home OR k.away > p.away AS over,
         c.name || ' ' || s.label || ' ' || f.kickoff_at::date || ' kicks ' || k.home || '-' || k.away
         || ' score ' || p.home || '-' || p.away AS label
    FROM k JOIN fixture f ON f.id = k.fixture_id
    JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
    JOIN fixture_score p ON p.fixture_id = f.id AND p.kind = 'penalties'
   WHERE k.home <> p.home OR k.away <> p.away)
SELECT 'R3a shootout_kicks_over_score', 'critical', count(*) FILTER (WHERE over),
       string_agg(label, '; ') FILTER (WHERE over AND rn <= 5)
  FROM (SELECT x.*, row_number() OVER (PARTITION BY over) AS rn FROM x) y
UNION ALL
SELECT 'R3b shootout_kicks_short', 'minor', count(*) FILTER (WHERE NOT over),
       string_agg(label, '; ') FILTER (WHERE NOT over AND rn <= 5)
  FROM (SELECT x.*, row_number() OVER (PARTITION BY over) AS rn FROM x) y;

-- R4 (D-322, T-1679): penalties at 120' or later in a shoot-out match, none marked: they count as goals.
WITH x AS (
  SELECT f.id, c.name || ' ' || s.label || ' ' || f.kickoff_at::date AS label, s.is_current
    FROM fixture f
    JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
    JOIN fixture_score p ON p.fixture_id = f.id AND p.kind = 'penalties'
   WHERE f.status = 'finished'
     AND EXISTS (SELECT 1 FROM incident i WHERE i.fixture_id = f.id
                  AND i.kind IN ('penalty_goal', 'penalty_missed') AND i.minute >= 120)
     AND NOT EXISTS (SELECT 1 FROM incident i WHERE i.fixture_id = f.id AND i.in_shootout))
SELECT 'R4 shootout_kicks_unmarked', CASE WHEN bool_or(is_current) THEN 'major' ELSE 'minor' END,
       count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER (ORDER BY is_current DESC) AS rn FROM x) y;

-- R6 (D-326, the first audit): a shoot-out has a winner, so its score is never level; a 0-0 row is
-- a period the feed reported as zeros that never happened, and the match page shows "Pens 0-0".
WITH x AS (
  SELECT f.id, c.name || ' ' || s.label || ' ' || f.kickoff_at::date || ' ' || f.status AS label
    FROM fixture f
    JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
    JOIN fixture_score p ON p.fixture_id = f.id AND p.kind = 'penalties'
   WHERE p.home = p.away)
SELECT 'R6 level_shootout_score', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- R7 (D-317, the first audit): the score after 90 minutes never exceeds the score after play.
-- The site shows a match breaking R1 or R7 with no score, its coverage limited (T-1819, D-414).
WITH x AS (
  SELECT f.id, c.name || ' ' || s.label || ' ' || f.kickoff_at::date || ' 90min ' || ft.home || '-' || ft.away
         || ' final ' || cur.home || '-' || cur.away AS label
    FROM fixture f
    JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
    JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
    JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
   WHERE f.status = 'finished' AND (ft.home > cur.home OR ft.away > cur.away))
SELECT 'R7 ninety_exceeds_final', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- R5: a score no football match has (negative, or above 20 a side).
WITH x AS (
  SELECT f.id, sc.kind || ' ' || sc.home || '-' || sc.away || ' ' || f.id AS label
    FROM fixture_score sc JOIN fixture f ON f.id = sc.fixture_id
   WHERE sc.home < 0 OR sc.away < 0 OR sc.home > 20 OR sc.away > 20)
SELECT 'R5 impossible_score', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- R8 (aud-2026-12-02-04, T-2008): a postponed match of a current season whose kick-off was more than
-- 14 days ago: a rescheduled match the feed never moved, a cancelled one nobody closed, or the
-- postponed shell beside its own replay (Rangers v Aberdeen). The sample is
-- `competition season date fixture-uuid`.
-- T-2012 (D-482): a postponed shell is not counted: the same season holds the same meeting (same
-- round, same home club, same away club; never the sides swapped, which is a two-legged tie's
-- other leg) scheduled, live, finished or awarded under another fixture, and the lists leave
-- the shell out. The NOT EXISTS is the database function
-- `fixture_is_postponed_shell()` (migration 1765901900700) written inline, so R8 runs on a
-- database that does not have the function yet.
WITH x AS (
  SELECT f.id, c.name || ' ' || s.label || ' ' || f.kickoff_at::date || ' ' || f.id AS label
    FROM fixture f JOIN season s ON s.id = f.season_id AND s.is_current
    JOIN competition c ON c.id = s.competition_id
   WHERE f.status = 'postponed' AND f.kickoff_at < now() - interval '14 days'
     AND NOT (f.round IS NOT NULL AND EXISTS (
       SELECT 1
         FROM fixture_participant fh
         JOIN fixture_participant fa ON fa.fixture_id = f.id AND fa.side = 'away'
         JOIN fixture o ON o.season_id = f.season_id AND o.id <> f.id AND o.round = f.round
                       AND o.status IN ('scheduled', 'live', 'finished', 'awarded')
         JOIN fixture_participant oh ON oh.fixture_id = o.id AND oh.side = 'home'
         JOIN fixture_participant oa ON oa.fixture_id = o.id AND oa.side = 'away'
        WHERE fh.fixture_id = f.id AND fh.side = 'home'
          AND oh.team_id = fh.team_id AND oa.team_id = fa.team_id)))
SELECT 'R8 postponed_long_ago', 'minor', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- R9 (rev-2026-12-02-01, T-2010, D-480): a stage an administrator linked by hand
-- (`stage_source = 'editor'`, `catalog --link-stage`) that the provider's round no longer agrees
-- with: the round now reaches a different existing stage of the season (the round rule of
-- `IngestStore.stageId` and `catalog.mjs`'s `roundStageOf`: the stage named as the round or as
-- its first words, the longest first), or the linked stage is gone or in another season. A round
-- that reaches no stage is the reason links exist and is not a violation. Every season, since no
-- poll moves a past one. The fix is `catalog --release-stage`, which sets the derived stage.
-- A football-data.org match is left out: its stage name is not the round's words and is not
-- stored, so the round rule cannot say what a poll would derive.
-- The LATERAL below is the round rule of IngestStore.stageId (apps/api/.../ingest-store.ts)
-- and of catalog.mjs's roundStageOf; packages/db/src/round-stage-twins.spec.ts pins all three.
-- The sample is `competition season "round" linked -> derived fixture-uuid`.
WITH x AS (
  SELECT f.id, c.name || ' ' || s.label || ' "' || coalesce(f.round, '') || '" '
         || coalesce(st.name, 'missing stage') || ' -> ' || coalesce(d.name, 'none') || ' ' || f.id AS label
    FROM fixture f JOIN season s ON s.id = f.season_id
    JOIN competition c ON c.id = s.competition_id
    LEFT JOIN stage st ON st.id = f.stage_id AND st.season_id = f.season_id
    LEFT JOIN LATERAL (
      -- round-stage-rule (twins: IngestStore.stageId, catalog.mjs roundStageOf).
      SELECT d.id, d.name FROM stage d
       WHERE d.season_id = f.season_id
         AND (f.round = d.name OR left(f.round, length(d.name) + 3) = d.name || ' - ')
       ORDER BY length(d.name) DESC
       LIMIT 1) d ON true
   WHERE f.stage_source = 'editor'
     AND NOT EXISTS (SELECT 1 FROM provider_mapping pm
                      WHERE pm.entity_type = 'fixture' AND pm.internal_id = f.id
                        AND pm.provider = 'football_data_org')
     AND (st.id IS NULL OR (d.id IS NOT NULL AND d.id <> st.id)))
SELECT 'R9 editor_stage_drift', 'minor', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- R10 (aud-2026-12-03-02, T-2012, D-482): a team the reviewers set aside (`catalog --ignore`,
-- T-1338) whose last sighting is a club competition (scope not 'international') with a current
-- season: a real club whose matches the ingestion drops quietly. Gangwon FC, set aside on
-- 2026-10-01 in the batch of the friendlies' youth, women's and club sides, left AFC Champions
-- League Two group H with three clubs and six of its twelve matches. The condition is
-- `catalog.mjs`'s `COVERED_SIGHTING_SQL`, which `--ignore` now refuses without `--allow-covered`;
-- a team set aside that way on purpose is listed too, and judged by hand. The fix is the
-- operator's `catalog --unignore` (audited), then `--adopt-teams` or `--map` on its next
-- sighting. The sample is `provider-id "name" in competition (set aside date)`.
WITH x AS (
  SELECT u.external_id || ' "' || coalesce(u.payload->>'name', '?') || '" in ' || c.name
         || ' (set aside ' || coalesce(u.resolved_at::date::text, '?') || ')' AS label
    FROM unresolved_entity u
    JOIN competition c ON c.id::text = u.payload->>'seenIn' AND c.scope <> 'international'
   WHERE u.entity_type = 'team' AND u.status = 'ignored'
     AND EXISTS (SELECT 1 FROM season s WHERE s.competition_id = c.id AND s.is_current))
SELECT 'R10 ignored_team_in_covered_competition', 'major', count(*),
       string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- S1 (rule 4): a match still live four hours after kick-off.
WITH x AS (
  SELECT f.id, c.name || ' ' || f.kickoff_at || ' minute ' || coalesce(f.minute::text, '?') AS label
    FROM fixture f JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
   WHERE f.status = 'live' AND f.kickoff_at < now() - interval '4 hours')
SELECT 'S1 live_too_long', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- S2 (rule 4): a current-season match still scheduled six hours after its kick-off.
WITH x AS (
  SELECT f.id, c.name || ' ' || f.kickoff_at AS label
    FROM fixture f JOIN season s ON s.id = f.season_id AND s.is_current
    JOIN competition c ON c.id = s.competition_id
   WHERE f.status = 'scheduled' AND f.kickoff_at < now() - interval '6 hours')
SELECT 'S2 scheduled_in_the_past', 'major', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- S3: a match finished before it kicked off.
WITH x AS (
  SELECT f.id, f.id || ' ' || f.kickoff_at AS label FROM fixture f
   WHERE f.status = 'finished' AND f.kickoff_at > now())
SELECT 'S3 finished_in_the_future', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- S4 (rule 4): a job of the last week whose latest run failed, or that has not run for 26 hours
-- (the daily jobs' interval and two hours). `partial` is a run that worked and found disagreements.
-- A job run fewer than three times in the week is an operator's command (absence_history), not a schedule.
-- A scoped standings run (`standings <season> <competition>`: the operator's `backfill.js
-- --standings`, or since T-2012 the daily recheck of one past season after the hourly run) is
-- not the schedule's and is left out, so its failure does not hide the hourly run's success.
-- (The fixtures job's daily `schedule` sweep is scoped too and is still read.)
WITH latest AS (
  SELECT DISTINCT ON (job) job, status, started_at
    FROM ingest_run
   WHERE started_at > now() - interval '7 days'
     AND (job <> 'standings' OR scope IS NULL OR btrim(scope) = '')
     AND job IN (SELECT job FROM ingest_run WHERE started_at > now() - interval '7 days'
                  GROUP BY job HAVING count(*) >= 3)
   ORDER BY job, started_at DESC),
x AS (
  SELECT job, job || ' ' || status || ' ' || to_char(started_at, 'MM-DD HH24:MI') AS label
    FROM latest WHERE status = 'failed' OR started_at < now() - interval '26 hours')
SELECT 'S4 job_failing_or_stopped', 'major', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- S5 (rule 4, T-2018, D-486): a gap of more than 75 seconds between two live runs of the last
-- 24 hours, where the later run had a match to ask about (`items_seen > 0`): the live tick ran
-- every minute, so a goal reached the pages late. Before T-2018 it waited behind the post-match
-- run (48 such gaps a day, the longest 298 s). The sample is the longest five, `MM-DD HH:MI:SS gap`.
WITH runs AS (
  SELECT provider, started_at, items_seen,
         lag(started_at) OVER (PARTITION BY provider ORDER BY started_at) AS prev
    FROM ingest_run
   WHERE job = 'live' AND started_at > now() - interval '24 hours'),
x AS (
  SELECT started_at - prev AS gap,
         to_char(started_at, 'MM-DD HH24:MI:SS') || ' '
           || round(extract(epoch FROM started_at - prev))::int || 's' AS label
    FROM runs
   WHERE prev IS NOT NULL AND items_seen > 0 AND started_at - prev > interval '75 seconds')
SELECT 'S5 live_gap', 'minor', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER (ORDER BY gap DESC) AS rn FROM x) y;

-- S6 (rule 4, T-2022, D-491, aud-2026-12-05-01): a match held live or suspended whose kick-off is
-- over 6 hours old and that nothing has asked the provider about in 24 hours -- neither the live
-- job's follow-up (`fixture_in_play_ask.asked_at`, every 15 minutes to 3 hours by its back-off, 5 around a moved kick-off)
-- nor an after-the-whistle ask (`fixture_detail_fetch`). Rayo Vallecano v Athletic Club sat
-- `live` for two months this way. The sample is `competition kick-off status, row changed, asked`.
WITH x AS (
  SELECT f.id, c.name || ' ' || to_char(f.kickoff_at, 'YYYY-MM-DD HH24:MI') || ' ' || f.status
           || ', row changed ' || to_char(f.updated_at, 'MM-DD HH24:MI') || ', asked '
           || coalesce(to_char(GREATEST(d.fetched_at, a.asked_at), 'MM-DD HH24:MI'), 'never') AS label
    FROM fixture f JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
    LEFT JOIN fixture_detail_fetch d ON d.fixture_id = f.id
    LEFT JOIN fixture_in_play_ask a ON a.fixture_id = f.id
   WHERE f.status IN ('live', 'suspended') AND f.kickoff_at < now() - interval '6 hours'
     AND (GREATEST(d.fetched_at, a.asked_at) IS NULL
          OR GREATEST(d.fetched_at, a.asked_at) < now() - interval '24 hours'))
SELECT 'S6 in_play_not_asked', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- S7 (T-2218, D-535, aud-2026-12-23-02): the newest run of a job that keeps the current season, in
-- the last 24 hours, was told by the provider that the day's requests are spent or that the plan
-- does not reach the season. Such a run ends `partial`, so S4 and the `ingest:<job>` conditions
-- stay quiet while no result moves. A scoped standings run is a past season's, as in S4: the plan
-- may not reach it while the current ones are served. The sample is `job started`.
WITH latest AS (
  SELECT DISTINCT ON (job) job, started_at, error
    FROM ingest_run
   WHERE provider = 'api_football' AND job IN ('fixtures', 'standings', 'post_match', 'lineups')
     AND requests > 0 AND started_at > now() - interval '24 hours'
     AND (job <> 'standings' OR scope IS NULL OR btrim(scope) = '')
   ORDER BY job, started_at DESC),
x AS (
  SELECT job || ' ' || to_char(started_at, 'MM-DD HH24:MI') AS label
    FROM latest WHERE error ~ '(quota: requests|unsupported: plan)')
SELECT 'S7 provider_refusing_current_data', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- S8 (T-2223, aud-2026-12-14-01): a match the provider turned round after it gathered forecasts,
-- predictions or detail is held for a person, and neither its state nor its score is written until
-- `fixture-turn.mjs` settles it (D-531). S2 sees it only six hours after kick-off; the newest
-- `fixtures` runs name it from the day it is turned. The sample is the provider's fixture ids.
WITH runs AS (
  SELECT error FROM ingest_run
   WHERE job = 'fixtures' AND started_at > now() - interval '24 hours'
     AND error LIKE '%left for review%'),
x AS (
  SELECT DISTINCT m[1] AS label
    FROM runs, regexp_matches(error, '([0-9]+): home and away swapped by the provider', 'g') AS m)
SELECT 'S8 match_held_for_review', 'major', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- T1 (D-325): in an ended league season, every club played as many regular-season matches.
WITH played AS (
  SELECT f.season_id, fp.team_id, count(*) AS n
    FROM fixture f
    JOIN season s ON s.id = f.season_id AND NOT s.is_current
    JOIN competition c ON c.id = s.competition_id AND c.kind = 'league'
    JOIN fixture_participant fp ON fp.fixture_id = f.id
   WHERE f.status IN ('finished', 'awarded') AND f.round ILIKE 'Regular Season%'
   GROUP BY 1, 2),
x AS (
  SELECT p.season_id, c.name || ' ' || s.label || ' ' || min(p.n) || '..' || max(p.n) AS label
    FROM played p JOIN season s ON s.id = p.season_id JOIN competition c ON c.id = s.competition_id
   GROUP BY p.season_id, c.name, s.label
  HAVING max(p.n) - min(p.n) > 1 AND count(*) >= 8)
SELECT 'T1 uneven_league_season', 'minor', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- T2 (D-319): a season with conferences names one for every club that played its league matches.
WITH conf AS (SELECT DISTINCT season_id FROM season_conference),
clubs AS (
  SELECT DISTINCT f.season_id, fp.team_id
    FROM fixture f JOIN conf ON conf.season_id = f.season_id
    JOIN fixture_participant fp ON fp.fixture_id = f.id
   WHERE f.round ILIKE 'Regular Season%'),
x AS (
  SELECT cl.season_id, c.name || ' ' || s.label || ' ' || t.name AS label
    FROM clubs cl
    JOIN season s ON s.id = cl.season_id JOIN competition c ON c.id = s.competition_id
    JOIN team t ON t.id = cl.team_id
   WHERE NOT EXISTS (SELECT 1 FROM season_conference sc
                      WHERE sc.season_id = cl.season_id AND sc.team_id = cl.team_id))
SELECT 'T2 club_without_conference', 'major', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- N1 (D-320, T-1676): a current-season match with neither a stage nor a round has no name to show.
WITH x AS (
  SELECT f.id, c.name || ' ' || f.kickoff_at::date AS label
    FROM fixture f JOIN season s ON s.id = f.season_id AND s.is_current
    JOIN competition c ON c.id = s.competition_id
   WHERE f.stage_id IS NULL AND coalesce(f.round, '') = '' AND f.status <> 'cancelled')
SELECT 'N1 match_without_stage_or_round', 'minor', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- N2 (T-1946): a current league season's round with no stage is one of its own rounds
-- ("Regular Season - 12"). Any other stage-less round is a play-off the season has no stage
-- for: shown under the provider's cup words (MLS's "Round of 16"), or with no stage at all.
-- One violation per season and round; the sample is `competition season "round" (matches)`.
-- Left out by name: "Round One", the MLS Cup's best-of-three series, which keeps its name on the
-- round and has no stage on purpose until stages can describe a series (`stage.legs` is 1 or 2;
-- golden.md, "Accepted"). Remove that line when it gets its stage.
WITH x AS (
  SELECT c.name || ' ' || s.label || ' "' || f.round || '" (' || count(*) || ')' AS label
    FROM fixture f JOIN season s ON s.id = f.season_id AND s.is_current
    JOIN competition c ON c.id = s.competition_id AND c.kind = 'league'
   WHERE f.stage_id IS NULL AND coalesce(f.round, '') <> ''
     AND f.round !~* '^regular season - [0-9]+$' AND f.round !~* '^round one$'
     AND f.status <> 'cancelled'
   GROUP BY c.name, s.label, f.season_id, f.round)
SELECT 'N2 league_round_without_stage', 'minor', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- N3 person_named_as_coach (T-2020, D-487; aud-2026-12-04-01..03, D-230): a person with a bare
-- api_football player number whose coach twin ("coach:<same number>", another person) has the
-- same surname, and whose player profile answered as another man (`name_differs`, with another
-- surname): a player
-- adopted under the coach's name before coaches had their own ids ("Chris Wilder" for Leonardo
-- Balerdi). Critical when any has a line-up. The fix is `catalog --rename-persons` from the
-- list `packages/db/scripts/coach-named-persons.sql` prints. The sample is the three names with
-- the most line-ups.
WITH plain AS (
  SELECT pm.internal_id AS pid, pm.external_id AS ext, p.full_name AS pname
    FROM provider_mapping pm JOIN person p ON p.id = pm.internal_id
   WHERE pm.entity_type = 'person' AND pm.provider = 'api_football'
     AND pm.external_id NOT LIKE 'coach:%'),
tw AS (
  SELECT pl.pid, pl.pname, (SELECT count(*) FROM lineup l WHERE l.person_id = pl.pid) AS lu
    FROM plain pl
    JOIN provider_mapping c ON c.entity_type = 'person' AND c.provider = 'api_football'
                           AND c.external_id = 'coach:' || pl.ext
    JOIN person cp ON cp.id = c.internal_id AND cp.id <> pl.pid
    JOIN person_bio_fetch b ON b.person_id = pl.pid AND b.outcome = 'name_differs'
   WHERE split_part(reverse(search_key(pl.pname)), ' ', 1)
           = split_part(reverse(search_key(cp.full_name)), ' ', 1)
     -- ... and the profile's surname is not ours: "Álex Grimaldo" for "Alejandro Grimaldo" is one man.
     AND split_part(reverse(search_key(coalesce(substring(b.detail FROM 'profile is of "([^"]+)"'), ''))), ' ', 1)
           <> split_part(reverse(search_key(pl.pname)), ' ', 1))
SELECT 'N3 person_named_as_coach',
       CASE WHEN count(*) FILTER (WHERE lu > 0) > 0 THEN 'critical' ELSE 'minor' END,
       count(*), (SELECT string_agg(pname, '; ') FROM (SELECT pname FROM tw ORDER BY lu DESC LIMIT 3) s)
  FROM tw;

-- N3b person_fa_named_as_coach (T-2020, D-487; review of #1025): a person with a bare
-- api_football player number whose Persian name is his coach twin's Persian name ("coach:<same
-- number>", another person), or shares its last word: a translation made from the coach's name
-- the player once carried. Persian pages show it first (`localised_name`), so it stays wrong after
-- `catalog --rename-persons` puts the English name right, and N3 no longer sees it. The fix is
-- the translators' (a new Persian name). The sample is `person-uuid «name»`.
WITH x AS (
  SELECT pm.internal_id AS pid, pa.alias
    FROM provider_mapping pm
    JOIN provider_mapping c ON c.entity_type = 'person' AND c.provider = 'api_football'
                           AND c.external_id = 'coach:' || pm.external_id
                           AND c.internal_id <> pm.internal_id
    JOIN entity_alias pa ON pa.entity_type = 'person' AND pa.entity_id = pm.internal_id
                        AND pa.kind = 'name' AND pa.language = 'fa'
    JOIN entity_alias ca ON ca.entity_type = 'person' AND ca.entity_id = c.internal_id
                        AND ca.kind = 'name' AND ca.language = 'fa'
   WHERE pm.entity_type = 'person' AND pm.provider = 'api_football'
     AND pm.external_id NOT LIKE 'coach:%'
     AND (search_key(pa.alias) = search_key(ca.alias)
          OR split_part(reverse(search_key(pa.alias)), ' ', 1)
             = split_part(reverse(search_key(ca.alias)), ' ', 1)))
SELECT 'N3b person_fa_named_as_coach', 'major', count(*),
       string_agg(pid || ' «' || alias || '»', '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- I1 (rule 1): two club entities with one name that both played in one competition: a likely
-- duplicate. (Clubs carry no country yet, I4, so a name shared across leagues -- Valencia of Spain
-- and of the AFC Champions League Two -- is not a finding.)
WITH played AS (
  SELECT DISTINCT fp.team_id, s.competition_id
    FROM fixture_participant fp JOIN fixture f ON f.id = fp.fixture_id
    JOIN season s ON s.id = f.season_id),
x AS (
  SELECT DISTINCT LEAST(t1.id, t2.id), t1.name || ' (' || c.name || ')' AS label
    FROM team t1 JOIN team t2 ON t2.name = t1.name AND t2.id <> t1.id AND t2.kind = 'club'
         AND t2.gender = t1.gender AND t2.age_group IS NOT DISTINCT FROM t1.age_group
    JOIN played p1 ON p1.team_id = t1.id
    JOIN played p2 ON p2.team_id = t2.id AND p2.competition_id = p1.competition_id
    JOIN competition c ON c.id = p1.competition_id
   WHERE t1.kind = 'club')
SELECT 'I1 duplicate_club_in_competition', 'major', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 8)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- I4 (rule 3): active clubs with no country: a same-name club cannot be told apart, and a page
-- cannot say where a club is from. Counted for triage; filling it is a task of its own.
SELECT 'I4 club_without_country', 'info', count(*), ''
  FROM team WHERE kind = 'club' AND is_active AND country_id IS NULL;

-- I2: one person on both sides' line-ups of a match.
WITH x AS (
  SELECT fp1.fixture_id, 'fixture ' || fp1.fixture_id || ' person ' || p.full_name AS label
    FROM lineup l1 JOIN fixture_participant fp1 ON fp1.id = l1.participant_id
    JOIN fixture_participant fp2 ON fp2.fixture_id = fp1.fixture_id AND fp2.side <> fp1.side
    JOIN lineup l2 ON l2.participant_id = fp2.id AND l2.person_id = l1.person_id
    JOIN person p ON p.id = l1.person_id
   WHERE fp1.side = 'home')
SELECT 'I2 person_on_both_sides', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- I3: a match whose two sides are one club, or with other than one home and one away side.
WITH x AS (
  SELECT f.id, c.name || ' ' || f.kickoff_at::date AS label
    FROM fixture f JOIN season s ON s.id = f.season_id AND s.is_current
    JOIN competition c ON c.id = s.competition_id
    JOIN fixture_participant fp ON fp.fixture_id = f.id
   GROUP BY f.id, c.name, f.kickoff_at
  HAVING count(*) <> 2 OR count(DISTINCT fp.team_id) <> 2
      OR count(*) FILTER (WHERE fp.side = 'home') <> 1)
SELECT 'I3 sides_malformed', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- V1 (T-1875, D-451): a ground shows the city the provider's latest answer about the ground gave.
-- A city differing from it is a write that went wrong (production's Mestalla in "Valdivia", 142
-- matches). Only API-Football answers about grounds (D-229); the provider is named so a second
-- answering provider would not make the two answers' cities disagree here. `to_jsonb(vf)->>'city'`
-- reads the column added by migration 1765901875000 without failing the file on a database that
-- does not have it yet (then V1 is 0 and V2 counts every ground with a city).
WITH x AS (
  SELECT v.name || ' (' || coalesce(v.city, 'no city') || ', answer ' || (to_jsonb(vf) ->> 'city') || ')' AS label
    FROM venue v JOIN venue_detail_fetch vf ON vf.venue_id = v.id AND vf.provider = 'api_football'
   WHERE to_jsonb(vf) ->> 'city' IS NOT NULL AND v.city IS DISTINCT FROM to_jsonb(vf) ->> 'city')
SELECT 'V1 ground_city_not_its_answer', 'major', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- V2 (T-1875): grounds with matches and a city that no answer about the ground has confirmed: the
-- city is still the one fixture answer it was queued from. Info. It falls as the monthly club and
-- ground pass describes each ground after the T-1875 deploy, but never to zero: a ground with no
-- API-Football mapping (never asked), one the provider has no entry for (`answered_by = 'none'`)
-- and one whose answer gives no city stay counted for good. A V2 that stops falling at that floor
-- is not a fault; one that does not fall at all after a month is.
SELECT 'V2 ground_city_unconfirmed', 'info', count(*), ''
  FROM venue v
 WHERE v.city IS NOT NULL
   AND EXISTS (SELECT 1 FROM fixture f WHERE f.venue_id = v.id)
   AND NOT EXISTS (SELECT 1 FROM venue_detail_fetch vf
                    WHERE vf.venue_id = v.id AND vf.provider = 'api_football'
                      AND to_jsonb(vf) ->> 'city' IS NOT NULL);

-- V3 (T-1875): grounds with matches and no city at all (rule 3: the page says nothing rather than
-- inventing one). Info, counted apart from V2.
SELECT 'V3 ground_without_city', 'info', count(*), ''
  FROM venue v
 WHERE v.city IS NULL AND EXISTS (SELECT 1 FROM fixture f WHERE f.venue_id = v.id);

-- M1 (rule 5): a published forecast's three probabilities do not sum to one.
WITH x AS (
  SELECT fc.id, fc.fixture_id || ' ' || (fc.p_home + fc.p_draw + fc.p_away) AS label
    FROM forecast fc
   WHERE fc.role = 'published' AND fc.p_home IS NOT NULL
     AND abs(fc.p_home + fc.p_draw + fc.p_away - 1) > 0.002)
SELECT 'M1 forecast_not_summing', 'critical', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- M2: a match of a modelled league kicking off in the next 24 hours with no published forecast row.
WITH x AS (
  SELECT f.id, c.name || ' ' || f.kickoff_at AS label
    FROM fixture f JOIN season s ON s.id = f.season_id AND s.is_current
    JOIN competition c ON c.id = s.competition_id AND c.football_data_division IS NOT NULL
   WHERE f.status = 'scheduled' AND f.kickoff_at BETWEEN now() AND now() + interval '24 hours'
     AND NOT EXISTS (SELECT 1 FROM forecast fc WHERE fc.fixture_id = f.id AND fc.role = 'published'))
SELECT 'M2 forecast_missing_24h', 'major', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- P1 (the provider watch, T-1684): today's request budget against the plan, from the watchdog.
SELECT 'P1 request_budget', CASE WHEN coalesce(observed, 0) >= 80 THEN 'major' ELSE 'info' END,
       round(coalesce(observed, 0))::int, note
  FROM watchdog_condition WHERE key = 'request_budget';

-- P2 (rule 1): provider entities waiting for an identity (players and clubs the ingestion could not resolve).
SELECT 'P2 unresolved_pending', CASE WHEN coalesce(sum(n), 0) > 2000 THEN 'major' ELSE 'info' END,
       coalesce(sum(n), 0)::int, string_agg(entity_type || ' ' || n, '; ')
  FROM (SELECT entity_type, count(*) AS n FROM unresolved_entity WHERE status = 'pending' GROUP BY 1) u;

-- P3 (coverage, rule 3): matches finished in the last 26 hours with no line-up stored, by competition.
WITH x AS (
  SELECT c.name, count(*) AS played,
         count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM fixture_participant fp JOIN lineup l ON l.participant_id = fp.id
                                             WHERE fp.fixture_id = f.id)) AS without
    FROM fixture f JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
   WHERE f.status = 'finished' AND f.kickoff_at BETWEEN now() - interval '26 hours' AND now() - interval '2 hours'
   GROUP BY c.name)
SELECT 'P3 finished_without_lineup', CASE WHEN sum(without) * 10 > sum(played) * 3 THEN 'major' ELSE 'info' END,
       coalesce(sum(without), 0)::int,
       string_agg(name || ' ' || without || '/' || played, '; ' ORDER BY without DESC) FILTER (WHERE without > 0)
  FROM x;

-- A1 (T-2015, D-485, aud-2026-12-03-08): a stored "out" report for a player in the same match's
-- line-up. Since T-2015 the match centre and the key players leave such a report out (the line-up
-- overtakes it), so this counts the provider's contradictions, not what a page shows: info. A
-- player in the sample still shown "Out" on his match page is a regression of the read rule.
WITH x AS (
  SELECT a.fixture_id || ' ' || coalesce(pe.known_as, pe.full_name) || ' (' || l.role || ')' AS label
    FROM fixture_absence a
    JOIN fixture f ON f.id = a.fixture_id AND f.status = 'finished'
    JOIN fixture_participant lp ON lp.fixture_id = a.fixture_id
    JOIN lineup l ON l.participant_id = lp.id AND l.person_id = a.person_id
    JOIN person pe ON pe.id = a.person_id
   WHERE a.status = 'out')
SELECT 'A1 absent_player_in_lineup', 'info', count(*), string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- A2 (T-2015, D-485, aud-2026-12-03-11): names that look like doubled UTF-8 ("MartÃ­nez"). The
-- Highlightly adapter now puts such text right as it reads it; what was stored before is put right
-- by `name-repair.mjs` (audited). Above zero after that repair is a new source of doubled text.
WITH x AS (
  SELECT 'person ' || full_name AS label FROM person WHERE full_name ~ 'Ã.|Â.|Ä.|Å.'
  UNION ALL SELECT 'person ' || known_as FROM person WHERE known_as ~ 'Ã.|Â.|Ä.|Å.'
  UNION ALL SELECT 'team ' || name FROM team WHERE name ~ 'Ã.|Â.|Ä.|Å.'
  UNION ALL SELECT 'queued ' || (payload->>'name') FROM unresolved_entity
             WHERE status = 'pending' AND payload->>'name' ~ 'Ã.|Â.|Ä.|Å.')
SELECT 'A2 mojibake_name', CASE WHEN count(*) > 0 THEN 'minor' ELSE 'info' END, count(*),
       string_agg(label, '; ') FILTER (WHERE rn <= 5)
  FROM (SELECT x.*, row_number() OVER () AS rn FROM x) y;

-- A3 (T-2015, D-485, aud-2026-12-03-07): line-up places the feed names that nobody has identified
-- yet, on matches of the last 7 days, by competition. Each is listed on the match page by the
-- source's name, unlinked; the cure is resolving the person (P2), after which the next line-up
-- answer moves him into `lineup`.
WITH x AS (
  SELECT c.name, count(*) AS n
    FROM lineup_unidentified u
    JOIN fixture_participant fp ON fp.id = u.participant_id
    JOIN fixture f ON f.id = fp.fixture_id AND f.kickoff_at > now() - interval '7 days'
    JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id
   WHERE u.role = 'starter'
   GROUP BY c.name)
SELECT 'A3 lineup_unidentified_starters', 'info', coalesce(sum(n), 0)::int,
       string_agg(name || ' ' || n, '; ' ORDER BY n DESC)
  FROM x;

-- Q1: the platform's own checks (T-820): open findings by kind, for the agent to triage.
SELECT 'Q1 open_findings', 'info', coalesce(sum(n), 0),
       string_agg(check_kind || ' ' || n, '; ' ORDER BY n DESC)
  FROM (SELECT check_kind, count(*) AS n FROM data_quality_finding
         WHERE resolved_at IS NULL AND reviewed_at IS NULL GROUP BY 1) q;
