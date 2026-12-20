-- Up Migration

-- T-2188 (D-532): who owns a match's status and its kick-off time.
-- `provider`, what every row is today and what a new row gets, is the value
-- `IngestStore.saveFixture` writes from each answer; `editor` is a value an
-- administrator set by hand with `catalog.mjs --set-status` or
-- `--set-kickoff` (audited, `audit_log` actions `fixture.status` and
-- `fixture.kickoff`), which the ingestion never overwrites until
-- `--release-status` or `--release-kickoff` hands it back. While the status
-- is an editor's, the match's in-play state (status, minute, the half-time
-- mark) and its scores are held as they are, the way the live job's window
-- holds them (T-2018). The pattern of `fixture.venue_source` (T-1986, D-472)
-- and `fixture.stage_source` (T-2008, D-480): one value, one owner column,
-- the history in `audit_log`.
-- Additive: NOT NULL columns with a constant default, so no rewrite and no
-- backfill. The checks are added NOT VALID, so they hold for every row
-- written from now on without a scan of the table under ACCESS EXCLUSIVE:
-- every existing row gets the default 'provider', which satisfies them, so
-- there is nothing a VALIDATE could find. A lock is waited for at most 5 s
-- (`docs/09-deploy.md` section 6).
SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture
  ADD COLUMN status_source text NOT NULL DEFAULT 'provider',
  ADD COLUMN kickoff_source text NOT NULL DEFAULT 'provider',
  ADD CONSTRAINT fixture_status_source_known
    CHECK (status_source IN ('provider', 'editor')) NOT VALID,
  ADD CONSTRAINT fixture_kickoff_source_known
    CHECK (kickoff_source IN ('provider', 'editor')) NOT VALID;

COMMENT ON COLUMN fixture.status_source IS
  'Who owns status (T-2188, D-532): provider (written by the ingestion from every answer) or editor (set by catalog.mjs --set-status, audited as fixture.status; the ingestion then holds status, minute, at_half_time and the scores until --release-status).';
COMMENT ON COLUMN fixture.kickoff_source IS
  'Who owns kickoff_at (T-2188, D-532): provider (written by the ingestion from every answer) or editor (set by catalog.mjs --set-kickoff, audited as fixture.kickoff, never overwritten by the ingestion until --release-kickoff).';

-- Down Migration

SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture
  DROP CONSTRAINT fixture_kickoff_source_known,
  DROP CONSTRAINT fixture_status_source_known,
  DROP COLUMN kickoff_source,
  DROP COLUMN status_source;
