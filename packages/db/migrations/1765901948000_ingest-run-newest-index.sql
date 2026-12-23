-- Up Migration

-- migration-check: allow big-table: ingest_run holds 206k rows (56 MB with its indexes) on production; a full scan and top-50 sort of it took 37 ms (2026-12-23), T-2217

-- ---------------------------------------------------------------------------
-- The newest runs, readable from an index (T-2217, finding ops-2026-12-12-01).
-- `run-store.ts` `recent()` asks for the newest N runs of every job at once.
-- The only index leads with (provider, job), so each ask scanned and sorted
-- the whole table: 31,000 calls at 96 ms each in five days, a parallel scan
-- that also held two worker processes.
--
-- Built plainly, not CONCURRENTLY: node-pg-migrate runs every pending
-- migration in one transaction (docs/09-deploy.md section 6).
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE INDEX ingest_run_newest_idx ON ingest_run (started_at DESC, id DESC);

-- Down Migration

DROP INDEX ingest_run_newest_idx;
