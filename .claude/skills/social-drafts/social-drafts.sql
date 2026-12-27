-- The social media agent's weekly read (T-1721, D-349), read-only through the data auditor's runner:
-- bash .claude/skills/data-audit/run.sh .claude/skills/social-drafts/social-drafts.sql
-- What the system already posted to the channel (never drafted again), and the founder's analyses
-- published lately (drafted only as his, linking to the match page). No member data is read.
\pset footer off

\echo == posts of the channel itself, last 3 days (kind | day | state | matches | with a forecast | model versions)
SELECT kind, day, state, fixtures, forecasts, array_to_string(model_versions, ', ')
  FROM channel_post WHERE day >= current_date - 2 ORDER BY day DESC, kind;

\echo == the newest forecast and results post, as sent (kind | day | first message, first 700 characters)
SELECT DISTINCT ON (kind) kind, day, left(messages[1], 700)
  FROM channel_post WHERE state = 'sent' AND kind IN ('forecast', 'results') AND day >= current_date - 2
 ORDER BY kind, day DESC;

\echo == analyses of the founder published in the last 7 days (match page | kick-off UTC | version | published)
SELECT '/en/match/' || a.fixture_id, f.kickoff_at, v.version_number, v.published_at
  FROM founder_analysis_version v
  JOIN founder_analysis a ON a.id = v.analysis_id
  JOIN fixture f ON f.id = a.fixture_id
 WHERE v.published_at > now() - interval '7 days'
 ORDER BY v.published_at DESC LIMIT 10;

\echo == matches today and yesterday (UTC) by status
SELECT kickoff_at::date AS day, status, count(*)
  FROM fixture WHERE kickoff_at >= current_date - 1 AND kickoff_at < current_date + 1
 GROUP BY 1, 2 ORDER BY 1 DESC, 3 DESC;

\echo == the console queue for X and Instagram (T-2125: the shortlist of the day, templates v2), last 2 days (state | kind | network | posts)
SELECT state, kind, network, count(*)
  FROM social_post WHERE created_at >= current_date - 1
 GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

\echo == waiting for a person (fixture | kind | network | template | sensitive | home v away | expires UTC)
SELECT p.fixture_id, p.kind, p.network, p.template_version, coalesce(p.sensitive_reason, '-'),
       (p.payload->'home'->>'name') || ' v ' || (p.payload->'away'->>'name'), p.expires_at
  FROM social_post p
 WHERE p.state = 'pending_approval' AND p.expires_at > now()
 ORDER BY p.expires_at, p.kind, p.network LIMIT 20;

-- T-2240: the review of the queue against our own records, since a match page answers this team's
-- browser with Cloudflare's challenge. A verdict is judged on the 90 minutes, a result on the score
-- after play (D-317); a forecast against the last one published before kick-off, whatever its
-- status, as the page takes it: an unavailable one holds no forecast. One row a fixture, kind and network. "differs" is a lead to report, never a correction.
\echo == the waiting posts against our records (fixture | kind | network | home v away | status | score in the post | score we hold | home-draw-away % in the post | % we hold | model in the post | model we hold | verdict)
WITH waiting AS (
  SELECT DISTINCT ON (p.fixture_id, p.kind, p.network) p.fixture_id, p.kind, p.network, p.payload, p.model_version
    FROM social_post p
   WHERE p.state = 'pending_approval' AND p.expires_at > now() AND p.fixture_id IS NOT NULL
   ORDER BY p.fixture_id, p.kind, p.network, p.created_at DESC
), held AS (
  SELECT w.*, f.status, s.home AS s_home, s.away AS s_away,
         l.model, l.p_home, l.p_draw, l.p_away
    FROM waiting w
    JOIN fixture f ON f.id = w.fixture_id
    LEFT JOIN fixture_score s ON s.fixture_id = w.fixture_id
         AND s.kind = CASE w.kind WHEN 'model_verdict' THEN 'full_time' ELSE 'current' END
    LEFT JOIN LATERAL (
      SELECT CASE WHEN o.status = 'available' THEN o.p_home END AS p_home, o.p_draw, o.p_away, v.model_id AS model
        FROM forecast o JOIN model_version v ON v.id = o.model_version_id
       WHERE o.fixture_id = w.fixture_id AND o.role = 'published'
         AND NOT EXISTS (SELECT 1 FROM forecast_exclusion x WHERE x.forecast_id = o.id)
         AND o.computed_at < f.kickoff_at
       ORDER BY o.computed_at DESC LIMIT 1) l ON true
)
SELECT fixture_id, kind, network, (payload->'home'->>'name') || ' v ' || (payload->'away'->>'name'), status,
       coalesce((payload->'score'->>'home') || '-' || (payload->'score'->>'away'), '-'),
       coalesce(s_home || '-' || s_away, '-'),
       coalesce((payload->'percent'->>'home') || '-' || (payload->'percent'->>'draw') || '-' || (payload->'percent'->>'away'), '-'),
       CASE WHEN payload->'percent'->>'home' IS NULL THEN '-'
            ELSE coalesce(round(100 * p_home, 1) || '-' || round(100 * p_draw, 1) || '-' || round(100 * p_away, 1), 'none') END,
       coalesce(model_version, '-'), CASE WHEN model_version IS NULL THEN '-' ELSE coalesce(model, 'none') END,
       CASE WHEN payload->'score'->>'home' IS NOT NULL AND s_home IS NULL THEN 'no score held'
            WHEN payload->'score'->>'home' IS NOT NULL
                 AND (s_home <> (payload->'score'->>'home')::int OR s_away <> (payload->'score'->>'away')::int) THEN 'score differs'
            WHEN payload->'percent'->>'home' IS NOT NULL AND p_home IS NULL THEN 'no forecast held'
            WHEN payload->'percent'->>'home' IS NOT NULL
                 AND greatest(abs(100 * p_home - (payload->'percent'->>'home')::numeric),
                              abs(100 * p_draw - (payload->'percent'->>'draw')::numeric),
                              abs(100 * p_away - (payload->'percent'->>'away')::numeric)) > 0.15 THEN 'forecast differs'
            WHEN model_version IS NOT NULL AND model IS NOT NULL AND model_version <> model THEN 'model differs'
            WHEN payload->'score'->>'home' IS NULL AND payload->'percent'->>'home' IS NULL THEN 'nothing to compare'
            ELSE 'agrees' END
  FROM held ORDER BY 1, 2, 3;

\echo == publishing: the switch and whether a key is set (never the key)
SELECT stopped, changed_at::date, reason,
       (SELECT count(*) FROM social_credential) AS keys_set
  FROM social_switch;
