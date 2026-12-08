-- Up Migration

-- ---------------------------------------------------------------------------
-- The scoring tables refuse TRUNCATE, and a prediction keeps its owner and
-- its match (T-2059; the security engineer's sec-2026-12-07-02 and
-- sec-2026-12-08-03, defence in depth: no code path does either today).
--
-- The immutability triggers (rule 5) are row triggers for UPDATE and DELETE;
-- a TRUNCATE fires neither, and the application's role may truncate. One
-- statement (an injected query, a bad migration, a script) would empty the
-- settlements and versions a Performance Rating is recomputed from (rule 8),
-- or the audit trail (rule 10). Each of those tables now refuses it with
-- `refuse_change()`, which works per statement as well as per row.
--
-- `user_prediction` holds no content (that is `prediction_version`, already
-- immutable) but it names the member and the match every version and
-- settlement hangs on, and settlement reads the owner from it: an UPDATE of
-- `user_id` would move a prediction and its settlements to another member
-- with no audit row. Only `updated_at` may change (the upsert touches it).
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION user_prediction_keep_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.fixture_id IS DISTINCT FROM OLD.fixture_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a prediction keeps its member and its match (sec-2026-12-08-03)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION user_prediction_keep_identity() IS
  'Trigger function: a user_prediction row may change its updated_at only (T-2059).';

CREATE TRIGGER user_prediction_identity_immutable
  BEFORE UPDATE ON user_prediction FOR EACH ROW EXECUTE FUNCTION user_prediction_keep_identity();

CREATE TRIGGER input_snapshot_no_truncate
  BEFORE TRUNCATE ON input_snapshot FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER forecast_no_truncate
  BEFORE TRUNCATE ON forecast FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER evaluation_no_truncate
  BEFORE TRUNCATE ON evaluation FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER user_prediction_no_truncate
  BEFORE TRUNCATE ON user_prediction FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER prediction_version_no_truncate
  BEFORE TRUNCATE ON prediction_version FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER settlement_no_truncate
  BEFORE TRUNCATE ON settlement FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER settlement_run_no_truncate
  BEFORE TRUNCATE ON settlement_run FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER rating_snapshot_no_truncate
  BEFORE TRUNCATE ON rating_snapshot FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER points_transaction_no_truncate
  BEFORE TRUNCATE ON points_transaction FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Down Migration

SET LOCAL lock_timeout = '5s';
DROP TRIGGER audit_log_no_truncate ON audit_log;
DROP TRIGGER points_transaction_no_truncate ON points_transaction;
DROP TRIGGER rating_snapshot_no_truncate ON rating_snapshot;
DROP TRIGGER settlement_run_no_truncate ON settlement_run;
DROP TRIGGER settlement_no_truncate ON settlement;
DROP TRIGGER prediction_version_no_truncate ON prediction_version;
DROP TRIGGER user_prediction_no_truncate ON user_prediction;
DROP TRIGGER evaluation_no_truncate ON evaluation;
DROP TRIGGER forecast_no_truncate ON forecast;
DROP TRIGGER input_snapshot_no_truncate ON input_snapshot;
DROP TRIGGER user_prediction_identity_immutable ON user_prediction;
DROP FUNCTION user_prediction_keep_identity();
