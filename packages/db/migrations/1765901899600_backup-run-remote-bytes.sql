-- Up Migration

-- ---------------------------------------------------------------------------
-- T-1997: the off-provider backup's size, where the API can read it.
--
-- The remote (Backblaze B2's free tier) holds at most 10 GB, dumps, media/
-- and the point-in-time base together; on 2026-11-02 it filled and the day's
-- upload failed (T-1724). backup.sh measured the remote to prune it but kept
-- the number to itself, so nothing warned before the cap was reached. It now
-- records the remote's size at the end of each run here, and the watchdog's
-- `backup_size` condition reads the newest one against the cap.
--
-- Additive: one nullable column, no backfill (a run before T-1997, a failed
-- run and a local-only run record none). A drill has no remote size of its
-- own. The table is written once a day by the host and read once a minute by
-- the watchdog: the lock waits at most 5 s, as in 1765901898600, and on a
-- timeout the whole run rolls back.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

ALTER TABLE backup_run
  ADD COLUMN remote_bytes bigint,
  ADD CONSTRAINT backup_run_remote_bytes_check
    CHECK (remote_bytes IS NULL OR (remote_bytes >= 0 AND kind = 'backup'));

COMMENT ON COLUMN backup_run.remote_bytes IS
  'The off-provider remote''s whole size in bytes when this backup finished (T-1997): dumps, media/ and the point-in-time base. NULL for a drill, a failed or local-only run, or a run before T-1997.';

-- Down Migration

SET LOCAL lock_timeout = '5s';

ALTER TABLE backup_run
  DROP CONSTRAINT backup_run_remote_bytes_check,
  DROP COLUMN remote_bytes;
