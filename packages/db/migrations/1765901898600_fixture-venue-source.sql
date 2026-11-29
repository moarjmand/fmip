-- Up Migration

-- T-1986 (D-472): who owns a match's ground. `provider`, the feed's, is what
-- every row is today and what a new row gets; `editor` is a ground a person
-- set with `catalog.mjs --set-venue` (audited, `audit_log` action
-- `fixture.venue`), which `IngestStore.saveFixture` never overwrites until
-- `--release-venue` hands it back -- the D-218 pattern of `team.colour_source`,
-- one value and one owner column, the history in `audit_log`.
-- `is_neutral_venue` is the editor's statement too: written by the insert
-- (false) and by those two commands only.
-- Additive: a NOT NULL column with a constant default, so no rewrite and no
-- backfill. The two checks read the table once under ACCESS EXCLUSIVE, and
-- `rollout.sh` migrates while the jobs still poll: a long read on `fixture`
-- would hold the ALTER, and every query behind it, in the lock queue. So a
-- lock is waited for at most 5 s, for the rest of the run's transaction
-- (node-pg-migrate runs every pending migration in one); on a timeout it all
-- rolls back, `rollout.sh` stops before rolling any service, and the release
-- is run again in a quieter minute (`docs/09-deploy.md` section 6).
SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture
  ADD COLUMN venue_source text NOT NULL DEFAULT 'provider',
  ADD CONSTRAINT fixture_venue_source_known
    CHECK (venue_source IN ('provider', 'editor')),
  -- An editor's correction always names a ground: deleting a venue an editor
  -- chose is refused rather than leaving a match with no ground that the feed
  -- may not fill.
  ADD CONSTRAINT fixture_editor_venue_named
    CHECK (venue_source = 'provider' OR venue_id IS NOT NULL);

COMMENT ON COLUMN fixture.venue_source IS
  'Who owns venue_id and is_neutral_venue (T-1986, D-472): provider (the feed''s, written by the ingestion) or editor (set by catalog.mjs --set-venue, audited as fixture.venue, never overwritten by the ingestion until --release-venue).';

-- Down Migration

SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture
  DROP CONSTRAINT fixture_editor_venue_named,
  DROP CONSTRAINT fixture_venue_source_known,
  DROP COLUMN venue_source;
