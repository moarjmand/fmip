-- Up Migration

-- ---------------------------------------------------------------------------
-- Four checks on `fixture` were added NOT VALID, so that the table was not
-- scanned under their lock, and were never validated (T-2261). They hold for
-- every new or changed row; validating them says they hold for the old rows
-- too, which production already satisfies (0 of 82,195 break any of the four,
-- 2026-12-24). VALIDATE reads the table once and blocks neither reads nor
-- writes.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture VALIDATE CONSTRAINT fixture_status_source_known;
ALTER TABLE fixture VALIDATE CONSTRAINT fixture_kickoff_source_known;
ALTER TABLE fixture VALIDATE CONSTRAINT fixture_stage_source_known;
ALTER TABLE fixture VALIDATE CONSTRAINT fixture_editor_stage_named;

-- Down Migration

-- Nothing to undo: a validated check is the same check, and Postgres has no
-- statement that forgets it was validated.
