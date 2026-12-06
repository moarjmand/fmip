-- Up Migration

-- ---------------------------------------------------------------------------
-- The data-quality sweep in two scopes (T-2025, D-492, amending D-097).
--
-- The sweep read every stored fixture every five minutes: about 21 s of
-- database time a sweep on production (2026-12-06 slow log). It now runs
-- over the recent matches every five minutes and over every stored fixture
-- hourly. A recent sweep must never read as a check of the whole history
-- (rule 4), so it has its own stamp:
--
-- `checked_at`: the newest run of the check over all stored fixtures (or a
--   season's, in the specs and the standings job). Now nullable: a check the
--   recent sweep ran before any full sweep has no full run yet.
-- `recent_checked_at`: the newest run of the check over the recent window;
--   null until one has run.
--
-- Additive: no backfill (null is "not run yet").
-- ---------------------------------------------------------------------------

-- A rollout gives up rather than queue every query behind the lock
-- (docs/09-deploy.md section 6).
SET LOCAL lock_timeout = '5s';
ALTER TABLE data_quality_check_run ALTER COLUMN checked_at DROP NOT NULL;
ALTER TABLE data_quality_check_run ADD COLUMN recent_checked_at timestamptz;
ALTER TABLE data_quality_check_run ADD CONSTRAINT data_quality_check_run_some_run
  CHECK (checked_at IS NOT NULL OR recent_checked_at IS NOT NULL);

COMMENT ON COLUMN data_quality_check_run.checked_at IS
  'The newest run of the check over all stored fixtures (T-820; a season''s for the standings job). Null: only recent runs so far (T-2025).';
COMMENT ON COLUMN data_quality_check_run.recent_checked_at IS
  'The newest run of the check over the recent window (T-2025, D-492); checked_at is the newest run over all stored fixtures. Null: never.';

-- Down Migration

DELETE FROM data_quality_check_run WHERE checked_at IS NULL;
ALTER TABLE data_quality_check_run DROP CONSTRAINT IF EXISTS data_quality_check_run_some_run;
ALTER TABLE data_quality_check_run DROP COLUMN IF EXISTS recent_checked_at;
ALTER TABLE data_quality_check_run ALTER COLUMN checked_at SET NOT NULL;
COMMENT ON COLUMN data_quality_check_run.checked_at IS NULL;
