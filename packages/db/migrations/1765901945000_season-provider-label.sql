-- Up Migration

-- T-2188 (D-532): a season's label as the providers name it, kept when an
-- administrator renames the season (`catalog.mjs --set-season-label`).
-- The ingestion finds a match's and a table's season by the label the
-- adapter reads (`IngestStore.seasonId`), and every adapter writes it as
-- `YYYY/YY` from the start year ("2026/27"). A season shown as "2026" (a
-- calendar-year league) would no longer be found, and its matches would be
-- queued as an unknown season. So the first rename keeps the label it had
-- here, and `seasonId` matches either. NULL, what every row is today, means
-- the label is the providers' own. The rename keeps the start year
-- (`seasonYear`), so every request the adapters build from the label asks
-- for the same season.
-- Additive: a nullable column, no default, no rewrite. The partial unique
-- index keeps one season per provider label in a competition; the table is
-- small (a row per competition per year). A lock is waited for at most 5 s
-- (`docs/09-deploy.md` section 6).
SET LOCAL lock_timeout = '5s';

ALTER TABLE season ADD COLUMN provider_label text;

CREATE UNIQUE INDEX season_provider_label_unique
  ON season (competition_id, provider_label)
  WHERE provider_label IS NOT NULL;

COMMENT ON COLUMN season.provider_label IS
  'The label the providers give this season (T-2188, D-532), kept when catalog.mjs --set-season-label renames it; NULL when label is still the providers''. IngestStore.seasonId matches label or provider_label.';

-- Down Migration

SET LOCAL lock_timeout = '5s';

DROP INDEX season_provider_label_unique;
ALTER TABLE season DROP COLUMN provider_label;
