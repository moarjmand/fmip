-- The crew's watch (T-2467, D-658): what the robots met on the site in the last two days, read-only.
-- Run it through the data auditor's read-only runner and keep the output for faults.mjs:
--   bash .claude/skills/data-audit/run.sh .claude/skills/crew-watch/crew-watch.sql > <scratchpad>/crew.txt
-- It reads the crew's own five tables and no other (crew-watch.spec.ts, below, holds it to that): no
-- member's account, message or prediction. The journal holds no member's words. A robot's own words are
-- printed only for a match's public conversation and its analyses; what it wrote to one member or in a
-- group is counted, never shown, and neither are the ids of whom or what an act was about.
-- "Two days" is the last 48 hours by when an act ended. Days are UTC, as the crew's plan has them.
-- apps/api/src/crew-watch.spec.ts reads this file and runs it on a planted journal.
\pset format unaligned
\pset tuples_only on
\pset fieldsep ' | '
SET TIME ZONE 'UTC';

\echo == taken
SELECT to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

\echo == crew (robots | with an account | acting | on the contact list | last act ended | a removal runs)
SELECT count(*), count(user_id), count(*) FILTER (WHERE acting),
       (SELECT count(*) FROM crew_contact),
       (SELECT to_char(max(finished_at), 'YYYY-MM-DD HH24:MI') FROM crew_action WHERE status <> 'skipped'),
       (SELECT coalesce(max(state || coalesce(', waits: ' || held, '')), 'no') FROM crew_removal WHERE state = 'running')
  FROM crew_member;

\echo == days (day | planned | done | refused as expected | refused | broke | not done | waiting)
SELECT day, count(*), count(*) FILTER (WHERE status = 'done'),
       count(*) FILTER (WHERE status = 'refused' AND expected),
       count(*) FILTER (WHERE status = 'refused' AND NOT expected),
       count(*) FILTER (WHERE status = 'failed'), count(*) FILTER (WHERE status = 'skipped'),
       count(*) FILTER (WHERE status IN ('planned', 'running'))
  FROM crew_action WHERE day > current_date - 8 GROUP BY day ORDER BY day DESC;

-- One line a fault. The key is what makes two faults the same: the kind, the route (the act, when there
-- is no route), the status and what the site called it. faults.mjs matches it with the findings.
--   door     an act that had to be refused was let in
--   broke    the site answered 5xx or not at all, or the robot itself broke
--   refused  a refusal the act did not expect
--   lost     the site said done, and a second look did not find it
--   slow     an answer over two seconds, three times or more
\echo == faults (key | times | of | robots | acts | first | last | days in 14 | slowest ms)
WITH ended AS (
  SELECT *, coalesce(route, act) AS place FROM crew_action
   WHERE finished_at > now() - interval '14 days' AND status <> 'skipped'
     AND reason IS DISTINCT FROM 'cut_off'),
fault AS (
  SELECT name, act, finished_at, took_ms, place, 'door' AS kind, http_status::text AS status, reason AS code
    FROM ended WHERE reason = 'let_in'
  UNION ALL
  SELECT name, act, finished_at, took_ms, place, 'broke', coalesce(http_status::text, '-'), coalesce(refusal, reason)
    FROM ended WHERE status = 'failed' AND reason <> 'let_in'
  UNION ALL
  SELECT name, act, finished_at, took_ms, place, 'refused', http_status::text, coalesce(refusal, '-')
    FROM ended WHERE status = 'refused' AND NOT expected
  UNION ALL
  SELECT name, act, finished_at, took_ms, place, 'lost', http_status::text, '-'
    FROM ended WHERE status = 'done' AND seen = false
  UNION ALL
  SELECT name, act, finished_at, took_ms, place, 'slow', '-', '-' FROM ended WHERE took_ms > 2000),
tried AS (
  SELECT place, count(*) AS n FROM ended WHERE finished_at > now() - interval '48 hours' GROUP BY place)
SELECT '[' || concat_ws('; ', kind, place, status, code) || ']' AS key,
       count(*) FILTER (WHERE finished_at > now() - interval '48 hours') AS times, max(tried.n) AS "of",
       count(DISTINCT name) FILTER (WHERE finished_at > now() - interval '48 hours') AS robots,
       string_agg(DISTINCT act, ', '), to_char(min(finished_at), 'YYYY-MM-DD HH24:MI'),
       to_char(max(finished_at), 'YYYY-MM-DD HH24:MI'), count(DISTINCT finished_at::date),
       coalesce(max(took_ms)::text, '-')
  FROM fault JOIN tried USING (place)
 GROUP BY kind, place, status, code
HAVING count(*) FILTER (WHERE finished_at > now() - interval '48 hours') >= CASE kind WHEN 'slow' THEN 3 ELSE 1 END
 ORDER BY array_position(ARRAY['door', 'broke', 'lost', 'refused', 'slow'], kind), 2 DESC, 1;

\echo == stuck (robots acting | acts over 30 minutes late | under way over 15 minutes | cut off in two days)
SELECT (SELECT count(*) FROM crew_member WHERE acting),
       count(*) FILTER (WHERE a.status = 'planned' AND a.planned_for < now() - interval '30 minutes'),
       count(*) FILTER (WHERE a.status = 'running' AND a.started_at < now() - interval '15 minutes'),
       count(*) FILTER (WHERE a.reason = 'cut_off' AND a.finished_at > now() - interval '48 hours')
  FROM crew_action a JOIN crew_member m USING (name) WHERE m.acting OR a.reason = 'cut_off';

\echo == acts in seven days (act | planned | done | refused | broke | not done | the commonest reason it was not done | times)
WITH week AS (SELECT * FROM crew_action WHERE day > current_date - 7 AND status NOT IN ('planned', 'running')),
why AS (
  SELECT DISTINCT ON (act) act, reason, count(*) AS n FROM week WHERE status = 'skipped'
   GROUP BY act, reason ORDER BY act, count(*) DESC, reason)
SELECT w.act, count(*), count(*) FILTER (WHERE w.status = 'done'), count(*) FILTER (WHERE w.status = 'refused'),
       count(*) FILTER (WHERE w.status = 'failed'), count(*) FILTER (WHERE w.status = 'skipped'),
       coalesce(max(why.reason), '-'), coalesce(max(why.n), 0)
  FROM week w LEFT JOIN why USING (act) GROUP BY w.act ORDER BY 3, 1;

\echo == expected refusals in two days (route | status | what the site called it | times | robots)
SELECT route, http_status, coalesce(refusal, '-'), count(*), count(DISTINCT name)
  FROM crew_action WHERE status = 'refused' AND expected AND finished_at > now() - interval '48 hours'
 GROUP BY 1, 2, 3 ORDER BY 4 DESC, 1 LIMIT 20;

\echo == answers in two days (route | times | half under ms | 95 of 100 under ms | slowest ms)
SELECT route, count(*), percentile_disc(0.5) WITHIN GROUP (ORDER BY took_ms),
       percentile_disc(0.95) WITHIN GROUP (ORDER BY took_ms), max(took_ms)
  FROM crew_action WHERE route IS NOT NULL AND took_ms IS NOT NULL AND finished_at > now() - interval '48 hours'
 GROUP BY route ORDER BY 4 DESC, 1;

\echo == the language model in two days (language | texts written | tokens in | tokens out | texts rejected | why)
SELECT coalesce(p.persona ->> 'language', '-'), count(*) FILTER (WHERE a.model IS NOT NULL),
       coalesce(sum(a.tokens_in), 0), coalesce(sum(a.tokens_out), 0),
       count(*) FILTER (WHERE a.reason LIKE 'words\_%' OR a.reason IN ('too_long', 'empty')),
       coalesce(string_agg(DISTINCT a.reason, ', ')
         FILTER (WHERE a.reason LIKE 'words\_%' OR a.reason IN
           ('too_long', 'empty', 'model_failed', 'model_failing', 'no_calls_left', 'no_tokens_left')), '-')
  FROM crew_action a JOIN crew_persona p ON p.name = a.name AND p.version = a.persona_version
 WHERE a.finished_at > now() - interval '48 hours' GROUP BY 1 ORDER BY 1;

\echo == what they wrote in public in two days, the last twenty (robot | act | words, one line, cut at 280)
SELECT name, act, left(regexp_replace(said, '\s+', ' ', 'g'), 280)
  FROM crew_action
 WHERE act IN ('post_panel', 'reply_panel', 'write_analysis') AND status = 'done' AND said IS NOT NULL
   AND finished_at > now() - interval '48 hours'
 ORDER BY finished_at DESC LIMIT 20;
