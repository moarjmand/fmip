-- D-667 (T-2511): our finished matches, exported read-only from production for the walk of the
-- site's method over the past. Every match of a league with a division, and every one across
-- leagues as `XL`, the same ones `training.records` reads, by kick-off, up to 1 July 2026: the
-- half-year after it is sealed (the practice page scores nothing in it). Ids and scores only.
-- Written as CSV to stdout for `python -m fmip_model.backtest.practice_line --matches`.
--
--     bash .claude/skills/data-audit/run.sh apps/model/fmip_model/backtest/practice_line_export.sql > matches.csv
--
-- The runner's session is read-only already; the transaction says so again, and is rolled back.
BEGIN READ ONLY;
\copy (SELECT f.id, extract(epoch FROM f.kickoff_at)::bigint AS kickoff, CASE WHEN c.kind <> 'league' OR c.scope <> 'domestic' THEN 'XL' ELSE c.football_data_division END AS division, h.team_id AS home, a.team_id AS away, x.home AS home_goals, x.away AS away_goals FROM fixture f JOIN season s ON s.id = f.season_id JOIN competition c ON c.id = s.competition_id JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home' JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away' JOIN fixture_score x ON x.fixture_id = f.id AND x.kind = 'full_time' WHERE f.status = 'finished' AND c.model_training AND f.kickoff_at < TIMESTAMPTZ '2026-07-01 00:00:00+00' AND (c.kind <> 'league' OR c.scope <> 'domestic' OR c.football_data_division IS NOT NULL) ORDER BY f.kickoff_at, f.id) TO STDOUT WITH (FORMAT csv, HEADER)
ROLLBACK;
