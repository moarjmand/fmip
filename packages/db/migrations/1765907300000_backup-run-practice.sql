-- Up Migration

-- ---------------------------------------------------------------------------
-- T-2506 (D-662, D-665): the numbers of the matches to come, for the console's
-- practice page, are written twice a day by scripts/data-jobs/data-job.sh
-- (fmip-practice.timer). It says what happened as the other data jobs do: one
-- row per finished run in `backup_run`, kind `practice`.
--
-- Additive: the kind constraint is widened, no row changes, no backfill. The
-- lock waits at most 5 s, as in 1765901903600.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

ALTER TABLE backup_run
  DROP CONSTRAINT backup_run_kind,
  ADD CONSTRAINT backup_run_kind
    CHECK (kind IN ('backup', 'restore_drill', 'person_adoption', 'training_aliases', 'practice'));

COMMENT ON TABLE backup_run IS
  'One row per finished host job run, written via psql by scripts/backup/*.sh (backup, restore_drill; T-805) and scripts/data-jobs/data-job.sh (person_adoption, training_aliases; T-2123; practice; T-2506). The watchdog reads it for the condition of the same name.';

-- Down Migration

SET LOCAL lock_timeout = '5s';

DELETE FROM backup_run WHERE kind = 'practice';

ALTER TABLE backup_run
  DROP CONSTRAINT backup_run_kind,
  ADD CONSTRAINT backup_run_kind
    CHECK (kind IN ('backup', 'restore_drill', 'person_adoption', 'training_aliases'));

COMMENT ON TABLE backup_run IS
  'One row per finished host job run, written via psql by scripts/backup/*.sh (backup, restore_drill; T-805) and scripts/data-jobs/data-job.sh (person_adoption, training_aliases; T-2123). The watchdog reads it for the condition of the same name.';
