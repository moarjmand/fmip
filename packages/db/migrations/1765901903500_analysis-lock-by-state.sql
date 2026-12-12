-- Up Migration
-- T-2104 (sec-2026-12-06-06, D-493): the founder's analysis and the community
-- analyses lock by the same rule as predictions. Until now both triggers
-- compared only the kick-off time, so a match already in play whose kick-off
-- read in the future (a late kick-off the feed had not moved yet) still took a
-- "before the match" analysis written with the score in view. Both now ask
-- prediction_lock_reached(kickoff_at, first_live_at, status), the one rule;
-- the SQLSTATE stays PL002 and the API's answers are unchanged.

CREATE OR REPLACE FUNCTION refuse_analysis_after_kickoff() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  f_kickoff timestamptz;
  f_first_live timestamptz;
  f_status text;
BEGIN
  SELECT f.kickoff_at, f.first_live_at, f.status INTO f_kickoff, f_first_live, f_status
    FROM founder_analysis a
    JOIN fixture f ON f.id = a.fixture_id
   WHERE a.id = NEW.analysis_id;

  IF f_kickoff IS NULL THEN
    RAISE EXCEPTION 'analysis % has no fixture', NEW.analysis_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF prediction_lock_reached(f_kickoff, f_first_live, f_status) THEN
    RAISE EXCEPTION 'a founder analysis is locked at kick-off (%, status %)', f_kickoff, f_status
      USING ERRCODE = 'PL002', HINT = 'kick-off has passed by the database clock, or the match has been in play';
  END IF;

  RETURN NEW;
END
$$;

COMMENT ON FUNCTION refuse_analysis_after_kickoff() IS
  'Refuses a founder_analysis_version once prediction_lock_reached() holds for its fixture: kick-off passed by the database clock, the match ever in play, or not scheduled or postponed (T-2104, D-493). SQLSTATE PL002.';

CREATE OR REPLACE FUNCTION refuse_community_analysis_after_kickoff() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  f_kickoff timestamptz;
  f_first_live timestamptz;
  f_status text;
BEGIN
  SELECT f.kickoff_at, f.first_live_at, f.status INTO f_kickoff, f_first_live, f_status
    FROM community_analysis a
    JOIN fixture f ON f.id = a.fixture_id
   WHERE a.id = NEW.analysis_id;

  IF f_kickoff IS NOT NULL AND prediction_lock_reached(f_kickoff, f_first_live, f_status) THEN
    RAISE EXCEPTION 'this match has kicked off'
      USING ERRCODE = 'PL002', HINT = 'kick-off has passed by the database clock, or the match has been in play';
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION refuse_community_analysis_after_kickoff() IS
  'Refuses a submission or a publication once prediction_lock_reached() holds for its fixture: kick-off passed by the database clock, the match ever in play, or not scheduled or postponed (T-260, T-2104, D-493). SQLSTATE PL002.';

-- Down Migration

CREATE OR REPLACE FUNCTION refuse_analysis_after_kickoff() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kickoff timestamptz;
BEGIN
  SELECT f.kickoff_at INTO kickoff
    FROM founder_analysis a
    JOIN fixture f ON f.id = a.fixture_id
   WHERE a.id = NEW.analysis_id;

  IF kickoff IS NULL THEN
    RAISE EXCEPTION 'analysis % has no fixture', NEW.analysis_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF now() >= kickoff THEN
    RAISE EXCEPTION 'a founder analysis is locked at kick-off (%)', kickoff
      USING ERRCODE = 'PL002', HINT = 'kick-off has passed by the database clock';
  END IF;

  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION refuse_community_analysis_after_kickoff() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kickoff timestamptz;
BEGIN
  SELECT f.kickoff_at INTO kickoff
    FROM community_analysis a
    JOIN fixture f ON f.id = a.fixture_id
   WHERE a.id = NEW.analysis_id;

  IF kickoff IS NOT NULL AND kickoff <= now() THEN
    RAISE EXCEPTION 'this match has kicked off'
      USING ERRCODE = 'PL002', HINT = 'kick-off has passed by the database clock';
  END IF;
  RETURN NEW;
END
$$;
