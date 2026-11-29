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
-- backfill.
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

ALTER TABLE fixture
  DROP CONSTRAINT fixture_editor_venue_named,
  DROP CONSTRAINT fixture_venue_source_known,
  DROP COLUMN venue_source;
