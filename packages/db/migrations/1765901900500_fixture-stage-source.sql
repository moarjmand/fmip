-- Up Migration

-- T-2008 (D-480): who owns a match's stage. `provider`, what every row is
-- today and what a new row gets, is the stage `IngestStore.stageId` derives on
-- every poll from the provider's stage name or round; `editor` is a stage an
-- administrator linked by hand with `catalog.mjs --link-stage` (audited,
-- `audit_log` action `fixture.stage`), which `IngestStore.saveFixture` never
-- overwrites and `catalog --add-stage` never re-attaches, until
-- `--release-stage` hands it back. The pattern of `fixture.venue_source`
-- (T-1986, D-472): one value, one owner column, the history in `audit_log`.
-- Found on Liga Profesional Argentina 2026/27 (aud-2026-12-02): two
-- semi-finals under the provider's bare "Semi-finals" round beside a stage
-- "Clausura - Semi-finals" that no round rule reaches.
-- Additive: a NOT NULL column with a constant default, so no rewrite and no
-- backfill. The two checks are added NOT VALID, so they hold for every row
-- written from now on without a scan of the table under ACCESS EXCLUSIVE:
-- every existing row gets the default 'provider', which satisfies both, so
-- there is nothing a VALIDATE could find. A lock is waited for at most 5 s
-- (`docs/09-deploy.md` section 6).
SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture
  ADD COLUMN stage_source text NOT NULL DEFAULT 'provider',
  ADD CONSTRAINT fixture_stage_source_known
    CHECK (stage_source IN ('provider', 'editor')) NOT VALID,
  -- An editor's link always names a stage.
  ADD CONSTRAINT fixture_editor_stage_named
    CHECK (stage_source = 'provider' OR stage_id IS NOT NULL) NOT VALID;

COMMENT ON COLUMN fixture.stage_source IS
  'Who owns stage_id (T-2008, D-480): provider (derived by the ingestion from the provider''s stage or round on every poll) or editor (linked by catalog.mjs --link-stage, audited as fixture.stage, never overwritten by the ingestion or catalog --add-stage until --release-stage).';

-- Down Migration

SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture
  DROP CONSTRAINT fixture_editor_stage_named,
  DROP CONSTRAINT fixture_stage_source_known,
  DROP COLUMN stage_source;
