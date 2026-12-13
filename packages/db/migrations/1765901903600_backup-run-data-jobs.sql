-- Up Migration

-- ---------------------------------------------------------------------------
-- T-2123 (D-517): the production data jobs that ran only from the
-- maintainer's PC (a Claude desktop scheduled task) now run on the server,
-- from systemd timers like the backup's (scripts/data-jobs/). They say what
-- happened the same way the backup and the restore drill do: one row per
-- finished run in `backup_run`, which the watchdog already reads.
--
--   person_adoption   daily: API-Football people and grounds adopted once the
--                     detail backlog is done (D-079), or why not
--   training_aliases  weekly: the training names' bridge re-applied and checked
--                     against our results
--
-- Additive: the kind constraint is widened, no row changes, no backfill. The
-- table is written a few times a day by the host and read once a minute by the
-- watchdog: the lock waits at most 5 s, as in 1765901900300.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

ALTER TABLE backup_run
  DROP CONSTRAINT backup_run_kind,
  ADD CONSTRAINT backup_run_kind
    CHECK (kind IN ('backup', 'restore_drill', 'person_adoption', 'training_aliases'));

COMMENT ON TABLE backup_run IS
  'One row per finished host job run, written via psql by scripts/backup/*.sh (backup, restore_drill; T-805) and scripts/data-jobs/data-job.sh (person_adoption, training_aliases; T-2123). The watchdog reads it for the condition of the same name.';

-- Down Migration

SET LOCAL lock_timeout = '5s';

DELETE FROM backup_run WHERE kind IN ('person_adoption', 'training_aliases');

ALTER TABLE backup_run
  DROP CONSTRAINT backup_run_kind,
  ADD CONSTRAINT backup_run_kind CHECK (kind IN ('backup', 'restore_drill'));

COMMENT ON TABLE backup_run IS
  'One row per finished backup or restore drill (T-805), written by scripts/backup/*.sh via psql. The watchdog reads it for the backup and restore_drill conditions.';
