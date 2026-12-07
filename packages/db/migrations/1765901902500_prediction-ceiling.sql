-- Up Migration

-- ---------------------------------------------------------------------------
-- A ceiling on prediction versions (T-2037, sec-2026-12-06-02).
--
-- `PUT /fixtures/:fixtureId/prediction` was exempt from the rate-limit
-- inventory as "replaced in place", but every submission appends a permanent
-- `prediction_version` (they refuse UPDATE and DELETE), so a script could
-- write unbounded rows per member per match. Two halves:
--
-- - The API writes nothing for a submission identical to the newest version
--   (`isSameSubmission`), so pressing Save again costs no row and no count.
-- - This trigger is the ceiling, the same mechanism as every member write
--   (T-213, D-103) and the same figure as `pending_pick`: sixty versions an
--   hour per member, across all their matches. A member working through a
--   full matchday and changing their mind is a few dozen; a script is not.
--
-- `refuse_over_rate()` reads the actor from a column of the new row, and a
-- version has none (its member is on `user_prediction`), so this is the same
-- body with the member looked up. The count is in `rate_window` like every
-- other ceiling; a refused version rolls its own count back, and the API
-- counts the refusal on the 429 (`refusalCountedOnResponse`).
--
-- Named `prediction_version_volume_guard` so it fires after
-- `prediction_version_lock` (BEFORE triggers run in name order): a locked
-- match is told it is locked, not that a ceiling is in force. The lock
-- (T-2026, D-493, migration 1765901902400) is not changed.
--
-- No backfill: the ceiling counts from now; versions already stored stay.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

INSERT INTO rate_limit (action, per_hour) VALUES ('prediction', 60);

CREATE FUNCTION refuse_prediction_over_rate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ceiling integer;
  taken   integer;
  actor   uuid;
  bucket  timestamptz := date_trunc('hour', now());
BEGIN
  SELECT per_hour INTO ceiling FROM rate_limit WHERE action = 'prediction';
  -- No row means the action is not limited. An absent ceiling is not zero.
  IF ceiling IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.user_id INTO actor FROM user_prediction p WHERE p.id = NEW.prediction_id;
  -- No prediction: the foreign key refuses the row; nothing to count.
  IF actor IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO rate_window (user_id, action, window_start, count)
  VALUES (actor, 'prediction', bucket, 1)
  ON CONFLICT (user_id, action, window_start)
  DO UPDATE SET count = rate_window.count + 1
  RETURNING count INTO taken;

  IF taken > ceiling THEN
    RAISE EXCEPTION 'more than % of this an hour', ceiling
      USING ERRCODE = 'PL005', HINT = 'a rate limit is in force';
  END IF;

  RETURN NEW;
END
$$;

COMMENT ON FUNCTION refuse_prediction_over_rate() IS
  'Counts one member''s prediction versions within the current hour, across all matches, and refuses the one past the `prediction` ceiling (T-2037). SQLSTATE PL005, as refuse_over_rate().';

CREATE TRIGGER prediction_version_volume_guard
  BEFORE INSERT ON prediction_version
  FOR EACH ROW EXECUTE FUNCTION refuse_prediction_over_rate();

-- Down Migration

SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS prediction_version_volume_guard ON prediction_version;
DROP FUNCTION IF EXISTS refuse_prediction_over_rate();
DELETE FROM rate_window WHERE action = 'prediction';
DELETE FROM rate_limit WHERE action = 'prediction';
