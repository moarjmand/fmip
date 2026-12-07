-- Up Migration

-- ---------------------------------------------------------------------------
-- Predictions lock by the match's state as well as its kick-off (T-2026,
-- D-493, sec-2026-12-06-01).
--
-- The lock (T-051, migration 1758900000000) and the pending-pick guard
-- (T-1740, migration 1765901300000) looked at `kickoff_at` only. Ingestion
-- takes `kickoff_at` from the provider whatever the stored status, so a match
-- stopped in play and given a later kick-off (T-2022 follows such matches),
-- or a match in play whose kick-off is wrong, read as open again.
--
-- `fixture.first_live_at`: when this database first held the match in play
--   or over (live, suspended, finished, abandoned, awarded). Stamped once by
--   the trigger below, its only writer, and never cleared or moved. One
--   stamp here before the trigger exists (security review sec-2026-12-06-04,
--   the maintainer's choice of 2026-12-07): every match held live or
--   suspended now, and every scheduled or postponed match that already has a
--   period or a current or half-time score (a match stopped in play and put
--   back on the calendar before this ran: on 2026-12-07 Rayo v Athletic,
--   Sion v Lausanne and Botswana v Tunisia), at its first period's start, or
--   else the earlier of its kick-off and now. A match already over is locked
--   by its status. Postponed and cancelled are not play: a match postponed
--   before it was ever played, and given a new date, stays open until then.
--
-- `prediction_lock_reached(kickoff, first_live, status)`: the one rule, used
--   by both guards here and by the API's reads, so the page, the API and the
--   database cannot disagree:
--     now() >= kickoff OR first_live IS NOT NULL
--     OR status NOT IN ('scheduled', 'postponed')
--
-- Settlement judges the newest version submitted before
-- COALESCE(first_live_at, kickoff_at) (the API's settlement store).
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture ADD COLUMN first_live_at timestamptz;

COMMENT ON COLUMN fixture.first_live_at IS
  'When the match was first held in play or over (live, suspended, finished, abandoned, awarded). Set once by fixture_first_live_stamp, never cleared (T-2026, D-493). Null: never seen in play since the column was added.';

-- The one stamp before the trigger (above): a few dozen rows, no table scan
-- beyond the status and the two small EXISTS probes.
UPDATE fixture f
   SET first_live_at = COALESCE(
         (SELECT min(p.started_at) FROM fixture_period p WHERE p.fixture_id = f.id),
         LEAST(f.kickoff_at, now()))
 WHERE f.first_live_at IS NULL
   AND (f.status IN ('live', 'suspended')
        OR (f.status IN ('scheduled', 'postponed')
            AND (EXISTS (SELECT 1 FROM fixture_period p WHERE p.fixture_id = f.id)
                 OR EXISTS (SELECT 1 FROM fixture_score s
                             WHERE s.fixture_id = f.id AND s.kind IN ('current', 'half_time')))));

CREATE FUNCTION stamp_fixture_first_live() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.first_live_at IS NOT NULL THEN
    NEW.first_live_at := OLD.first_live_at;
    RETURN NEW;
  END IF;
  -- The trigger is the column's only writer: a value a write brings is
  -- ignored (sec-2026-12-06-05); a wrong stamp is repaired by a migration.
  NEW.first_live_at := NULL;
  IF (NEW.status IN ('live', 'suspended', 'finished', 'abandoned', 'awarded')
          OR (TG_OP = 'UPDATE'
              AND OLD.status IN ('live', 'suspended', 'finished', 'abandoned', 'awarded'))) THEN
    NEW.first_live_at := now();
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION stamp_fixture_first_live() IS
  'Stamps fixture.first_live_at the first time the match is written in play or over, and keeps it ever after (T-2026, D-493).';

CREATE TRIGGER fixture_first_live_stamp
  BEFORE INSERT OR UPDATE ON fixture
  FOR EACH ROW EXECUTE FUNCTION stamp_fixture_first_live();

CREATE FUNCTION prediction_lock_reached(kickoff timestamptz, first_live timestamptz, status text)
RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT now() >= kickoff OR first_live IS NOT NULL OR status NOT IN ('scheduled', 'postponed')
$$;

COMMENT ON FUNCTION prediction_lock_reached(timestamptz, timestamptz, text) IS
  'Whether predictions on a match are locked: kick-off passed by the database clock, the match was ever in play, or its status is not scheduled or postponed (T-2026, D-493).';

CREATE OR REPLACE FUNCTION refuse_prediction_after_kickoff() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  f_kickoff timestamptz;
  f_first_live timestamptz;
  f_status text;
BEGIN
  SELECT f.kickoff_at, f.first_live_at, f.status INTO f_kickoff, f_first_live, f_status
    FROM user_prediction p
    JOIN fixture f ON f.id = p.fixture_id
   WHERE p.id = NEW.prediction_id;

  IF f_kickoff IS NULL THEN
    RAISE EXCEPTION 'prediction % has no fixture', NEW.prediction_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF prediction_lock_reached(f_kickoff, f_first_live, f_status) THEN
    RAISE EXCEPTION 'predictions are locked (kick-off %, status %)', f_kickoff, f_status
      USING ERRCODE = 'PL001', HINT = 'kick-off has passed by the database clock, or the match has been in play';
  END IF;

  RETURN NEW;
END
$$;

COMMENT ON FUNCTION refuse_prediction_after_kickoff() IS
  'Refuses a prediction_version once prediction_lock_reached() holds for its fixture: kick-off passed by the database clock, the match ever in play, or not scheduled or postponed (T-051, T-2026). SQLSTATE PL001.';

CREATE OR REPLACE FUNCTION refuse_pending_pick_not_open() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'pending' OR NEW.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'a pending pick is made waiting'
      USING ERRCODE = 'PL023', HINT = 'status';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM fixture f
     WHERE f.id = NEW.fixture_id
       AND NOT prediction_lock_reached(f.kickoff_at, f.first_live_at, f.status)
  ) THEN
    RAISE EXCEPTION 'picks lock at kick-off'
      USING ERRCODE = 'PL023', HINT = 'kickoff';
  END IF;
  PERFORM 1 FROM user_account u
    WHERE u.id = NEW.user_id AND u.email_verified_at IS NULL
      FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a member whose e-mail address is confirmed predicts; there is nothing to wait for'
      USING ERRCODE = 'PL023', HINT = 'verified';
  END IF;
  RETURN NEW;
END
$$;

-- Down Migration

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION refuse_pending_pick_not_open() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'pending' OR NEW.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'a pending pick is made waiting'
      USING ERRCODE = 'PL023', HINT = 'status';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM fixture f WHERE f.id = NEW.fixture_id AND f.kickoff_at > now()
  ) THEN
    RAISE EXCEPTION 'picks lock at kick-off'
      USING ERRCODE = 'PL023', HINT = 'kickoff';
  END IF;
  PERFORM 1 FROM user_account u
    WHERE u.id = NEW.user_id AND u.email_verified_at IS NULL
      FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a member whose e-mail address is confirmed predicts; there is nothing to wait for'
      USING ERRCODE = 'PL023', HINT = 'verified';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION refuse_prediction_after_kickoff() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kickoff timestamptz;
BEGIN
  SELECT f.kickoff_at INTO kickoff
    FROM user_prediction p
    JOIN fixture f ON f.id = p.fixture_id
   WHERE p.id = NEW.prediction_id;

  IF kickoff IS NULL THEN
    RAISE EXCEPTION 'prediction % has no fixture', NEW.prediction_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF now() >= kickoff THEN
    RAISE EXCEPTION 'predictions are locked at kick-off (%)', kickoff
      USING ERRCODE = 'PL001', HINT = 'kick-off has passed by the database clock';
  END IF;

  RETURN NEW;
END
$$;

DROP FUNCTION IF EXISTS prediction_lock_reached(timestamptz, timestamptz, text);
DROP TRIGGER IF EXISTS fixture_first_live_stamp ON fixture;
DROP FUNCTION IF EXISTS stamp_fixture_first_live();
ALTER TABLE fixture DROP COLUMN IF EXISTS first_live_at;
